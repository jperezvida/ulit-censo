import type { SupabaseClient } from '@supabase/supabase-js';
import type { BaseDatos } from '../domain/db';
import { crearBaseEspacio } from '../domain/espacios';
import { altaMunicipio, crearCampana } from '../domain/municipios';
import { aplicarCarga } from '../domain/callejeros';
import { leerOsmMunicipio } from '../domain/fuentesCallejero';
import { prepararExcelReal, type PreparacionExcelReal } from '../domain/flujoExcelReal';
import type { DecisionesIncorporacion } from '../domain/incorporacion';
import { CONFIG_TERRITORIAL, territorioComoDato } from '../domain/territorio';
import type { Id } from '../domain/types';
import { ConflictoRemoto, diferencia, partir } from './almacenSupabase';

/**
 * Municipios y censos nuevos (migración 0023). Cada municipio es un espacio propio del servidor. Medina no pasa
 * por aquí: conserva sus operaciones específicas.
 */
export const REGLAS_CENSOS = 23;

export interface EspacioCenso { id: string; nombre: string; version: number; rol: string; personaId: Id; gestionCensos: boolean }
export interface CapacidadCensos { puedeCrear: boolean; espacios: EspacioCenso[] }
export type OperacionCenso = 'alta' | 'censo' | 'excel' | 'terminar';

/** Municipios con callejero incluido en la aplicación. */
export const MUNICIPIOS_DISPONIBLES = [{
  ine: '47186', nombre: 'Valladolid', provincia: 'Valladolid', callejero: '/data/valladolid-callejero.json',
  territorio: territorioComoDato(CONFIG_TERRITORIAL['mun-valladolid']),
}] as const;
export type MunicipioDisponible = (typeof MUNICIPIOS_DISPONIBLES)[number];

async function rpc<T>(cliente: SupabaseClient, nombre: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await cliente.rpc(nombre, args);
  if (error) {
    if (error.code === 'PT409') throw new ConflictoRemoto();
    throw new Error(error.message.replace(/^ULIT Censo:\s*/, ''));
  }
  return data as T;
}

/** `null` si el servidor no tiene la migración 0023 o no responde: la aplicación sigue solo con Medina. */
export async function consultarCensos(cliente: SupabaseClient): Promise<CapacidadCensos | null> {
  const { data, error } = await cliente.rpc('ulit_censo_capacidad_censos');
  const x = data as (CapacidadCensos & { reglas?: number }) | null;
  if (error || !x || (x.reglas ?? 0) < REGLAS_CENSOS || !Array.isArray(x.espacios)) return null;
  return { puedeCrear: x.puedeCrear === true, espacios: x.espacios };
}

/** Envía SOLO la diferencia entre dos estados, por partes, y la aplica en una única transacción. */
export async function guardarCensos(
  cliente: SupabaseClient, espacioId: string, operacion: OperacionCenso, antes: BaseDatos | null, despues: BaseDatos, version: number,
): Promise<number> {
  const partes = partir(diferencia(antes, despues));
  if (!partes.length) throw new Error('No hay cambios que guardar.');
  const lote = globalThis.crypto.randomUUID();
  for (const [i, parte] of partes.entries()) {
    await rpc(cliente, 'ulit_censo_lote_subir', { p_espacio: espacioId, p_lote: lote, p_parte: i, p_cambios: parte });
  }
  const nueva = Number(await rpc(cliente, 'ulit_censo_guardar_censos', {
    p_espacio: espacioId, p_operacion: operacion, p_version_esperada: version, p_lote: lote, p_partes: partes.length,
  }));
  if (nueva !== version + 1) throw new Error('El servidor respondió con una confirmación inesperada. Recarga la página antes de seguir.');
  return nueva;
}

/** Base inicial de un municipio: la persona que lo crea, el municipio y su callejero comprobado. */
export function baseMunicipio(m: MunicipioDisponible, callejero: { json: unknown; texto: string }, espacioId: string,
  persona: { id: Id; nombre: string }, ahora = new Date().toISOString()): { db: BaseDatos; municipioId: Id } {
  const lectura = leerOsmMunicipio(callejero.json, m);
  if (!lectura.ok) throw new Error(lectura.motivo);
  const o = { prefijo: 'real', porId: persona.id, ahora };
  const base = crearBaseEspacio('real', {
    persona: { nombre: persona.nombre, roles: ['administrador'] }, personaId: persona.id, calles: [], detalleCallejero: '', espacioId, ahora, incluirMedina: false,
  });
  const alta = altaMunicipio(base, { nombre: m.nombre, provincia: m.provincia, ine: m.ine, territorio: m.territorio }, o);
  const { db } = aplicarCarga(alta.db, alta.municipioId, lectura,
    { archivo: m.callejero.split('/').pop()!, contenido: callejero.texto, fuente: 'OpenStreetMap vía Overture Maps', licencia: 'ODbL 1.0' }, o);
  return { db, municipioId: alta.municipioId };
}

/** Crea el municipio con su callejero y abre su primer censo. Si se corta antes de guardar, se puede repetir. */
export async function crearMunicipioConCenso(
  cliente: SupabaseClient, m: MunicipioDisponible, anio: number, nombrePersona: string,
): Promise<string> {
  const r = await fetch(m.callejero);
  if (!r.ok) throw new Error(`No se ha podido leer el callejero de ${m.nombre}.`);
  const texto = await r.text();
  const e = await rpc<{ espacioId: string; personaId: Id; version: number }>(cliente, 'ulit_censo_crear_municipio', { p_ine: m.ine, p_nombre: m.nombre });
  const { db, municipioId } = baseMunicipio(m, { json: JSON.parse(texto), texto }, e.espacioId, { id: e.personaId, nombre: nombrePersona });
  const v = await guardarCensos(cliente, e.espacioId, 'alta', null, db, e.version);
  const c = crearCampana(db, { municipioId, anio, nombre: `Censo ${m.nombre} ${anio}`, clase: 'operativa', tipoOperativa: 'nuevo' },
    { prefijo: 'real', porId: e.personaId });
  await guardarCensos(cliente, e.espacioId, 'censo', db, c.db, v);
  return e.espacioId;
}

export interface ExcelElegido { nombre: string; bytes: Uint8Array; codigo: string; exclusiones?: NonNullable<DecisionesIncorporacion['exclusiones']> }
export interface PasoExcel { archivo: ExcelElegido; antes: BaseDatos; error?: string; analisis?: PreparacionExcelReal }

/** Comprueba varios Excel seguidos en memoria: cada uno parte del resultado del anterior, como se guardarán. */
export async function prepararExceles(db: BaseDatos, campanaId: Id, personaId: Id, archivos: ExcelElegido[]): Promise<PasoExcel[]> {
  const pasos: PasoExcel[] = [];
  let actual = db;
  for (const archivo of archivos) {
    const paso: PasoExcel = { archivo, antes: actual };
    try {
      paso.analisis = await prepararExcelReal(actual, campanaId, personaId, archivo.nombre, archivo.bytes, archivo.codigo, false,
        archivo.exclusiones?.length ? { exclusiones: archivo.exclusiones } : undefined);
      if (paso.analisis.lote.aplicable && paso.analisis.lote.dbResultado) actual = paso.analisis.lote.dbResultado;
      else paso.error = paso.analisis.lote.archivos[0]?.avisos[0] ?? 'No se puede incorporar.';
    } catch (e) { paso.error = e instanceof Error ? e.message : String(e); }
    pasos.push(paso);
  }
  return pasos;
}

export const anadirPersona = (cliente: SupabaseClient, espacioId: string, version: number, d: { correo: string; nombre: string; rol: string }) =>
  rpc<{ version: number }>(cliente, 'ulit_censo_alta_persona', { p_espacio: espacioId, p_version_esperada: version, p_correo: d.correo, p_nombre: d.nombre, p_rol: d.rol });
