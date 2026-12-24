import type { BaseDatos } from './db';
import type { CorreccionRegistro, RegistroOrigen } from './types';
import { PERFIL_CENSO_27, PERFIL_ITINERARIO_28 } from './xlsx/perfilesImportacion.js';

/**
 * Fase 1 · auditoría no destructiva de las FILAS ORIGINALES de los Excel de la campaña.
 * No se infiere ocupación a partir del nombre ni se concilian locales en esta fase.
 * Se conservan todas las celdas originales y cada aviso apunta a su importación y fila.
 */
export type TipoIncidenciaGeneral =
  | 'estado-ausente' | 'estado-invalido' | 'vacio-con-nombre'
  | 'vacio-sin-fachada' | 'vacio-con-clasificacion' | 'vacio-con-franquicia'
  | 'vacio-con-digital' | 'vacio-con-observaciones' | 'ocupado-sin-nombre' | 'ocupado-con-fachada'
  | 'numero-ausente' | 'numero-invalido' | 'negocio-repetido-en-portal';

export interface IncidenciaGeneral {
  tipo: TipoIncidenciaGeneral;
  titulo: string;
  detalle: string;
}
export interface FilaRevisionGeneral {
  id: string;
  registro: RegistroOrigen;
  archivo: string;
  itinerario: string;
  direccion: string;
  numero: string;
  nombre: string;
  estado: 'vacio' | 'ocupado' | 'desconocido';
  correccion?: CorreccionRegistro;
  incidencias: IncidenciaGeneral[];
}
export interface ResultadoRevisionGeneral {
  filas: FilaRevisionGeneral[];
  examinadas: number;
  conIncidencias: number;
  sinIncidencias: number;
  incidenciasPorTipo: Partial<Record<TipoIncidenciaGeneral, number>>;
}

const normalizar = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
const ALIAS = new Map<string, string[]>([['observaciones', ['observaciones', 'observacion', 'notas del negocio']]]);
for (const perfil of [PERFIL_CENSO_27, PERFIL_ITINERARIO_28]) {
  for (const c of perfil.columnas) {
    const actual = ALIAS.get(c.clave) ?? [];
    for (const cabecera of [c.cabecera, ...(c.alias ?? [])]) {
      if (!actual.includes(normalizar(cabecera))) actual.push(normalizar(cabecera));
    }
    ALIAS.set(c.clave, actual);
  }
}

/** Accede al contenido original cuando existe, con compatibilidad con importaciones antiguas. */
export function datoRevisionGeneral(r: RegistroOrigen, clave: string, valores?: Record<string, string>): string {
  if (valores && Object.prototype.hasOwnProperty.call(valores, clave)) return valores[clave];
  const original = r.original?.[clave];
  if (original) {
    switch (original.t) {
      case 'vacio': return '';
      case 'booleano': return original.v ? '1' : '0';
      case 'numero': return String(original.v);
      case 'texto':
      case 'fecha':
      case 'error': return original.v.trim();
    }
  }
  const alias = ALIAS.get(clave) ?? [];
  const entrada = Object.entries(r.datos).find(([k]) => k === clave || alias.includes(normalizar(k)));
  return (entrada?.[1] ?? '').trim();
}

const CLASIFICACION = ['grupoActividad', 'grupoComercio', 'subgrupo', 'actividad', 'descripcionActividad'];

/** Solo información del ocupante: no se borran dirección, portal, fecha ni datos estructurales. */
export const CAMPOS_DEL_NEGOCIO = [
  ...PERFIL_ITINERARIO_28.columnas.slice(PERFIL_ITINERARIO_28.columnas.findIndex((c) => c.clave === 'nombre'))
    .map((c) => c.clave),
  'observaciones',
] as const;

/** «LV» no es un comercio. Tampoco valida la existencia de un negocio ocupado. */
export function nombreEsMarcaDeVacio(nombre: string): boolean {
  return /^(?:l\.?\s*v\.?|local\s+vac[ií]o|vac[ií]o|sin\s+ocupante|sin\s+actividad)$/iu.test(nombre.trim());
}

/**
 * Propuesta explícita de limpiar un vacío. Requiere confirmación humana y metros,
 * y descarta correcciones anteriores de campos incompatibles con el vacío.
 * La fuente importada se conserva y permite restauración supervisada.
 */
export function propuestaVacioLimpio(
  metros: string,
): Record<string, string> {
  const normalizados = metros.trim();
  const numero = Number(normalizados.replace(',', '.'));
  if (!/^\d{1,5}([,.]\d{1,3})?$/.test(normalizados) || numero <= 0) {
    throw new Error('Para confirmar el vacío hay que indicar metros positivos de fachada.');
  }
  const salida: Record<string, string> = { vacio: '1', fachada: normalizados };
  for (const clave of CAMPOS_DEL_NEGOCIO) salida[clave] = '';
  return salida;
}

const DIGITAL = [
  'web', 'googleBusiness', 'ventaOnline', 'numResenas', 'respondeResenas',
  'instagram', 'seguidoresInstagram', 'facebook', 'seguidoresFacebook',
  'twitter', 'seguidoresTwitter', 'numRedes',
];

/** Ceros y respuestas negativas no implican presencia real; sí los valores positivos o textos no vacíos. */
function indicioPositivo(valor: string): boolean {
  const v = normalizar(valor);
  return !!v && !['0', '0.0', '0,0', 'no', 'n', 'false', 'falso', '-'].includes(v);
}

/**
 * Incidencias que la Revisión general aún no puede corregir desde la aplicación (no hay corrección
 * de número de portal ni exclusión de filas en el servidor). Se muestran como errores, pero no
 * impiden empezar la categorización hasta que exista esa corrección.
 */
export const INCIDENCIAS_SIN_CORRECCION: ReadonlySet<TipoIncidenciaGeneral> = new Set<TipoIncidenciaGeneral>([
  'numero-ausente', 'numero-invalido', 'negocio-repetido-en-portal',
]);

/** Filas de un itinerario con incidencias de Fase 1: las que bloquean y las que solo se avisan. */
export function pendientesFase1(resultado: ResultadoRevisionGeneral, itinerario: string): { bloquean: number; avisan: number } {
  let bloquean = 0; let avisan = 0;
  for (const f of resultado.filas) {
    if (f.itinerario !== itinerario || !f.incidencias.length) continue;
    if (f.incidencias.some((i) => !INCIDENCIAS_SIN_CORRECCION.has(i.tipo))) bloquean++;
    else avisan++;
  }
  return { bloquean, avisan };
}

/**
 * Número de portal. «s/n» es un dato válido: el local no tiene número. Una celda vacía, un cero o un
 * texto que no es un portal son errores que se revisan antes de categorizar (no se inventa el número).
 * Si la columna está vacía pero la dirección incluye cifras, el número puede venir en la dirección: no se avisa.
 */
export function revisarNumeroPortal(numero: string, direccion = ''): IncidenciaGeneral | null {
  const v = numero.trim();
  if (!v) {
    if (/\d/.test(direccion)) return null;
    return { tipo: 'numero-ausente', titulo: 'Falta el número de portal',
      detalle: 'La columna del número está vacía. Indicar el número o «s/n» si el local no tiene número.' };
  }
  if (/^s\s*\/\s*n\.?$/i.test(v)) return null;
  const valido = /^\d{1,5}(?:[.,]0+)?\s*(?:[a-z]{1,3}|bis|dup\.?)?$/i.test(v) && Number.parseInt(v, 10) > 0
    || /^\d{1,5}\s*[-–/]\s*\d{1,5}$/.test(v) && Number.parseInt(v, 10) > 0
    || /^km\.?\s*\d+([.,]\d+)?$/i.test(v);
  if (valido) return null;
  return { tipo: 'numero-invalido', titulo: 'Número de portal no válido',
    detalle: `El valor «${v}» no es un número de portal. Si el local no tiene número, debe constar «s/n».` };
}

export function revisarRegistroGeneral(r: RegistroOrigen, valores?: Record<string, string>): { estado: FilaRevisionGeneral['estado']; incidencias: IncidenciaGeneral[] } {
  const dato = (clave: string) => datoRevisionGeneral(r, clave, valores);
  const vacio = dato('vacio');
  const nombre = dato('nombre');
  const fachada = dato('fachada');
  const incidencias: IncidenciaGeneral[] = [];
  const aviso = (tipo: TipoIncidenciaGeneral, titulo: string, detalle: string) => incidencias.push({ tipo, titulo, detalle });
  const portal = revisarNumeroPortal(dato('numero'), dato('direccion'));
  if (portal) incidencias.push(portal);

  // No inventar estado ante celdas ausentes, ambiguas o incorrectas.
  if (!vacio) {
    aviso('estado-ausente', 'Falta indicar si el local está vacío', 'La columna «Local Vacío» debe contener 1 (vacío) o 0 (ocupado).');
    return { estado: 'desconocido', incidencias };
  }
  if (vacio !== '0' && vacio !== '1') {
    aviso('estado-invalido', 'Valor incorrecto en «Local Vacío»', `El valor «${vacio}» no es 0 ni 1. Comprobarlo en el registro original.`);
    return { estado: 'desconocido', incidencias };
  }

  if (vacio === '1') {
    if (nombre) aviso('vacio-con-nombre',
      nombreEsMarcaDeVacio(nombre) ? 'Nombre usado como indicador de vacío' : 'Local vacío con nombre de negocio',
      nombreEsMarcaDeVacio(nombre)
        ? '«LV» o «Vacío» debe quedar en blanco en la columna Nombre del negocio.'
        : 'Confirmar si sigue ocupado o si se ha conservado el nombre anterior.');
    const metros = Number(fachada.replace(',', '.'));
    if (!fachada || !Number.isFinite(metros) || metros <= 0) {
      aviso('vacio-sin-fachada', 'Faltan metros válidos de fachada', 'Un local vacío necesita una longitud de fachada mayor que cero.');
    }
    const rellenos = CLASIFICACION.filter((k) => !!dato(k));
    if (rellenos.length) {
      aviso('vacio-con-clasificacion', 'Local vacío con categorización', `Hay ${rellenos.length} campo(s) de actividad o descripción rellenados. Revisar sin borrar automáticamente.`);
    }
    if (indicioPositivo(dato('franquicia'))) {
      aviso('vacio-con-franquicia', 'Local vacío marcado como franquicia', 'La condición de franquicia corresponde a un negocio, no a un local vacío.');
    }
    const digitales = DIGITAL.filter((k) => indicioPositivo(dato(k)));
    if (digitales.length) {
      aviso('vacio-con-digital', 'Local vacío con presencia digital', `Hay ${digitales.length} dato(s) positivos de web, Google o redes. Comprobar si pertenecen al ocupante anterior.`);
    }
    if (dato('observaciones')) {
      aviso('vacio-con-observaciones', 'Local vacío con observaciones del negocio',
        'La revisión de vacío retira las observaciones asociadas al ocupante.');
    }
    return { estado: 'vacio', incidencias };
  }

  if (!nombre || nombreEsMarcaDeVacio(nombre)) aviso('ocupado-sin-nombre', 'Local ocupado sin nombre', 'Completar el nombre del establecimiento o comprobar que su estado sea correcto.');
  if (fachada) aviso('ocupado-con-fachada', 'Local ocupado con metros de fachada', 'La columna «Long fachada» se utiliza para los locales vacíos; comprobar si se ha conservado por error.');
  return { estado: 'ocupado', incidencias };
}

/** Sólo las importaciones CONFIRMADAS de la campaña activa; sin cruzar con 2025 ni otras campañas. */
/**
 * `todasLasImportaciones`: incluye también el censo histórico importado de la campaña (solo lo usa
 * el Excel final; la revisión general de Oficina sigue limitada a itinerarios y actualizaciones).
 */
export function auditarRevisionGeneral(db: BaseDatos, campanaId: string, opciones: { todasLasImportaciones?: boolean } = {}): ResultadoRevisionGeneral {
  const importaciones = new Map(Object.values(db.importaciones)
    .filter((i) => i.campanaId === campanaId && i.estado === 'confirmada'
      && (opciones.todasLasImportaciones ? i.tipo !== 'B-itinerarios-kml' && i.tipo !== 'E-conciliacion' : i.tipo === 'C-excel-itinerario' || i.tipo === 'D-actualizacion'))
    .map((i) => [i.id, i]));
  const filas = Object.values(db.registros)
    .filter((r) => importaciones.has(r.importacionId) && !r.exclusion)
    .sort((a, b) => (db.itinerarios[a.itinerarioId ?? '']?.codigo ?? '').localeCompare(db.itinerarios[b.itinerarioId ?? '']?.codigo ?? '', 'es', { numeric: true }) || a.importacionId.localeCompare(b.importacionId) || a.fila - b.fila)
    .map((registro): FilaRevisionGeneral => {
      const correccion = db.correccionesRegistros?.[registro.id];
      const vigente = correccion?.campanaId === campanaId ? correccion : undefined;
      const valores = vigente?.valores;
      const { estado, incidencias } = revisarRegistroGeneral(registro, valores);
      return {
        id: registro.id, registro,
        archivo: importaciones.get(registro.importacionId)?.archivo ?? 'Excel importado',
        itinerario: db.itinerarios[registro.itinerarioId ?? '']?.codigo ?? 'Sin itinerario',
        direccion: datoRevisionGeneral(registro, 'direccion', valores) || 'Sin calle consignada',
        // Sin número consignado no es «s/n» (que sí es un dato): se muestra como tal.
        numero: datoRevisionGeneral(registro, 'numero', valores) || 'sin número',
        nombre: nombreEsMarcaDeVacio(datoRevisionGeneral(registro, 'nombre', valores))
          ? '' : datoRevisionGeneral(registro, 'nombre', valores),
        estado, incidencias, correccion: vigente,
      };
    });
  // El mismo negocio dos veces en el mismo portal del mismo itinerario suele ser una fila copiada.
  // Varios negocios DISTINTOS en un portal son normales y no se avisan; tampoco varios vacíos.
  const porNegocio = new Map<string, FilaRevisionGeneral[]>();
  for (const f of filas) {
    if (f.estado !== 'ocupado' || !f.nombre.trim() || !f.registro.itinerarioId) continue;
    const k = [f.registro.itinerarioId, normalizar(f.direccion), normalizar(f.numero), normalizar(f.nombre)].join('|');
    porNegocio.set(k, [...(porNegocio.get(k) ?? []), f]);
  }
  for (const grupo of porNegocio.values()) {
    if (grupo.length < 2) continue;
    for (const f of grupo) {
      const otras = grupo.filter((g) => g !== f).map((g) => g.registro.fila).join(', ');
      f.incidencias.push({ tipo: 'negocio-repetido-en-portal', titulo: 'Negocio repetido en el mismo portal',
        detalle: `«${f.nombre}» aparece también en la fila ${otras} de este itinerario, en el mismo portal. Comprobar si es una fila copiada.` });
    }
  }
  const incidenciasPorTipo: ResultadoRevisionGeneral['incidenciasPorTipo'] = {};
  for (const f of filas) for (const inc of f.incidencias) {
    incidenciasPorTipo[inc.tipo] = (incidenciasPorTipo[inc.tipo] ?? 0) + 1;
  }
  const conIncidencias = filas.filter((f) => f.incidencias.length > 0).length;
  return { filas, examinadas: filas.length, conIncidencias, sinIncidencias: filas.length - conIncidencias, incidenciasPorTipo };
}
