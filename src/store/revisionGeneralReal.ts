import type { CorreccionRegistro } from '../domain/types';
import { CAMPOS_DEL_NEGOCIO, numeroPortalCorregido } from '../domain/revisionGeneral';
import type { Cambio } from './almacenSupabase';
import { clienteServidor } from './clienteSupabase';

/** Espacio real; nunca se usa la escritura genérica para Fase 1. */
export const ESPACIO_REVISION_2026 = 'real-medina-del-campo-2026';
const CAMPANA_2026 = 'real-camp-medina-2026-censo-medina-del-campo-2026';

export interface CapacidadRevisionGeneral {
  habilitada: boolean;
  version?: number;
  motivo?: string;
  alcance?: string;
  respaldoAutomatico?: boolean;
}

/** Resultado firmado por la RPC, con la entidad efectiva completa para no releer 9.000 entidades. */
export interface CambioRevisionGeneralReal {
  registroId: string;
  version: number;
  correccion: CorreccionRegistro | null;
  accion?: 'guardar' | 'ocupar' | 'vaciar' | 'deshacer' | 'limpiar-fachada' | 'numero';
  /** Todas las entidades guardadas en la operación (número de portal: también el local y su vínculo). */
  entidades?: Cambio[];
}

const RPC = 'ulit_censo_revision_fase1_2026';

/** La capacidad es específica del servidor y exige que la RPC declare su alcance. */
export async function capacidadRevisionGeneral(): Promise<CapacidadRevisionGeneral> {
  const cliente = clienteServidor();
  if (!cliente) return { habilitada: false, motivo: 'Conexión institucional no configurada.' };
  const { data, error } = await cliente.rpc(RPC, {
    p_espacio: ESPACIO_REVISION_2026,
    p_accion: 'estado', p_version_esperada: 0, p_registro_id: '', p_metros: '',
  });
  if (error) return { habilitada: false, motivo:
    ['PGRST202','42883'].includes(error.code ?? '')
      ? 'El guardado supervisado aún no está instalado en el servidor.'
      : 'No se pudo comprobar la autorización de guardado.' };
  const estado = data as CapacidadRevisionGeneral | null;
  return estado?.habilitada === true && estado.alcance === 'revision-vacios-completa'
    ? estado : { habilitada: false, motivo: estado?.motivo || 'Autorización no verificable.' };
}

/**
 * Lista blanca: (a) fachada positiva en un vacío, o (b) vacío→ocupado y retirar
 * fachada. El backend vuelve a comprobar rol, campaña, estado, nombre y versión.
 */
export async function guardarCorreccionRevisionGeneral(
  registroId: string,
  version: number,
  valores: Record<string, string>,
  _motivo?: string,
): Promise<CambioRevisionGeneralReal> {
  const cliente = clienteServidor();
  if (!cliente) throw new Error('No se puede conectar con el servidor.');
  const claves = Object.keys(valores).sort();
  const ocupar = claves.join(',') === 'fachada,vacio'
    && valores.vacio === '0' && valores.fachada === '';
  const fachada = claves.join(',') === 'fachada'
    && /^[0-9]{1,5}([,.][0-9]{1,3})?$/.test((valores.fachada ?? '').trim())
    && Number(valores.fachada.replace(',','.')) > 0;
  const limpiarFachadaOcupado = claves.join(',') === 'fachada' && valores.fachada === '';
  const fachadaLimpieza = valores.fachada ?? '';
  const vaciar = claves.length === CAMPOS_DEL_NEGOCIO.length + 2
    && valores.vacio === '1'
    && /^[0-9]{1,5}([,.][0-9]{1,3})?$/.test(fachadaLimpieza)
    && Number(fachadaLimpieza.replace(',','.')) > 0
    && CAMPOS_DEL_NEGOCIO.every((clave) => valores[clave] === '');
  if (!registroId || !Number.isSafeInteger(version) || version < 8
    || (!ocupar && !fachada && !vaciar && !limpiarFachadaOcupado)) {
    throw new Error('Solo se permiten metros válidos, confirmar ocupado o limpiar un vacío.');
  }
  const accion = vaciar ? 'vaciar' : ocupar ? 'ocupar' : limpiarFachadaOcupado ? 'limpiar-fachada' : 'guardar';
  const { data, error } = await cliente.rpc(RPC, {
    p_espacio: ESPACIO_REVISION_2026,
    p_accion: accion,
    p_version_esperada: version,
    p_registro_id: registroId,
    p_metros: ocupar ? '' : valores.fachada.trim(),
  });
  if (error?.code === 'PT409') throw new Error(
    'Otra corrección ha actualizado el censo. Recarga la ficha antes de volver a guardar.',
  );
  if (error) throw new Error(error.message.replace(/^ULIT Censo: /, ''));
  const resultado = data as {
    version?: unknown;
    registroId?: unknown;
    correccion?: CorreccionRegistro;
    accion?: string;
  } | null;
  const entidad = resultado?.correccion;
  if (!entidad || resultado?.registroId !== registroId
    || Number(resultado.version) !== version + 1
    || resultado.accion !== accion
    || entidad.id !== registroId || entidad.registroId !== registroId
    || entidad.campanaId !== CAMPANA_2026 || !entidad.porId || !entidad.fecha
    || !entidad.valores || !Array.isArray(entidad.historial)
    || (ocupar && entidad.valores.vacio !== '0')
    || (fachada && entidad.valores.fachada !== valores.fachada.trim())
    || (limpiarFachadaOcupado && entidad.valores.fachada !== '')
    || (vaciar && (entidad.tipoRevision !== 'vaciar'
      || entidad.valores.vacio !== '1'
      || entidad.valores.fachada !== valores.fachada.trim()
      || !CAMPOS_DEL_NEGOCIO.every((clave) => entidad.valores[clave] === '')
      || entidad.historial.length !== 0))) {
    throw new Error('El servidor no confirmó la corrección. Comprueba la ficha antes de repetirla.');
  }
  return { registroId, version: version + 1, correccion: entidad, accion };
}


/** Revierte solo una limpieza de vacío, mediante el historial técnico protegido.
 * No solicita ni expone datos anteriores en la interfaz ni en la exportación. */
export async function deshacerLimpiezaVacio(
  registroId: string, version: number,
): Promise<CambioRevisionGeneralReal> {
  const cliente = clienteServidor();
  if (!cliente || !registroId || !Number.isSafeInteger(version) || version < 8) {
    throw new Error('No se puede verificar la autorización para deshacer.');
  }
  const { data, error } = await cliente.rpc(RPC, {
    p_espacio: ESPACIO_REVISION_2026, p_accion: 'deshacer',
    p_version_esperada: version, p_registro_id: registroId, p_metros: '',
  });
  if (error?.code === 'PT409') throw new Error('El censo cambió. Actualiza antes de deshacer.');
  if (error) throw new Error(error.message.replace(/^ULIT Censo: /, ''));
  const resultado = data as {
    version?: number; registroId?: string; accion?: string; correccion?: CorreccionRegistro | null;
  } | null;
  if (resultado?.version !== version + 1 || resultado.registroId !== registroId
    || resultado.accion !== 'deshacer'
    || (resultado.correccion != null &&
      (resultado.correccion.registroId !== registroId
        || resultado.correccion.campanaId !== CAMPANA_2026))) {
    throw new Error('No se confirmó la restauración. Comprueba la ficha.');
  }
  return { registroId, version: version + 1, correccion: resultado.correccion ?? null, accion: 'deshacer' };
}

const RPC_NUMERO = 'ulit_censo_numero_portal_2026';

/** Capacidad independiente (migración 0022): sin ella, el número se muestra como error pero no se edita. */
export async function capacidadNumeroPortal(): Promise<CapacidadRevisionGeneral> {
  const cliente = clienteServidor();
  if (!cliente) return { habilitada: false, motivo: 'Conexión institucional no configurada.' };
  const { data, error } = await cliente.rpc(RPC_NUMERO, {
    p_espacio: ESPACIO_REVISION_2026, p_accion: 'estado', p_version_esperada: 0, p_registro_id: '', p_numero: '',
  });
  if (error) return { habilitada: false, motivo: ['PGRST202', '42883'].includes(error.code ?? '')
    ? 'Guardar el número de portal aún no está activado en el servidor (migración 0022).'
    : 'No se pudo comprobar la autorización para guardar el número.' };
  const estado = data as CapacidadRevisionGeneral | null;
  return estado?.habilitada === true && estado.alcance === 'numero-portal'
    ? estado : { habilitada: false, motivo: 'Autorización no verificable.' };
}

/** Guarda el número (o «s/n») de una fila sin número válido y crea su local de 2026 en la misma operación. */
export async function guardarNumeroPortal(registroId: string, version: number, numero: string): Promise<CambioRevisionGeneralReal> {
  const cliente = clienteServidor();
  if (!cliente) throw new Error('No se puede conectar con el servidor.');
  const valor = numeroPortalCorregido(numero);
  if (!valor || !registroId || !Number.isSafeInteger(version)) throw new Error('Indica un número de portal (por ejemplo 12 o 12B) o «s/n».');
  const { data, error } = await cliente.rpc(RPC_NUMERO, {
    p_espacio: ESPACIO_REVISION_2026, p_accion: 'guardar', p_version_esperada: version, p_registro_id: registroId, p_numero: valor,
  });
  if (error?.code === 'PT409') throw new Error('Otra corrección ha actualizado el censo. Recarga la ficha antes de volver a guardar.');
  if (error) throw new Error(error.message.replace(/^ULIT Censo: /, ''));
  const r = data as { version?: unknown; registroId?: unknown; accion?: unknown; correccion?: CorreccionRegistro; entidades?: Cambio[] } | null;
  const enLista = (c: string, id?: string) => !!r?.entidades?.some((x) => x.c === c && !!x.v && (!id || x.id === id));
  if (!r?.correccion || r.registroId !== registroId || r.accion !== 'numero' || Number(r.version) !== version + 1
    || r.correccion.registroId !== registroId || r.correccion.campanaId !== CAMPANA_2026 || r.correccion.valores?.numero !== valor
    || !Array.isArray(r.entidades) || !enLista('correccionesRegistros', registroId) || !enLista('locales') || !enLista('observaciones')) {
    throw new Error('El servidor no confirmó el número. Comprueba la ficha antes de repetirlo.');
  }
  return { registroId, version: version + 1, correccion: r.correccion, accion: 'numero', entidades: r.entidades };
}
