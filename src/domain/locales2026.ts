import type { BaseDatos } from './db';
import { ErrorDominio, siguienteOrden } from './db';
import { anadirAlias } from './callejeros';
import { crearLocalDistinto } from './conciliacionPosterior';
import { estaBloqueado } from './bloqueo';
import { direccionVigente } from './consultas';
import type { Id, Observacion, RegistroOrigen } from './types';

/**
 * Locales PROPIOS del censo 2026 (sin mezclar años).
 *
 * La incorporación de los Excel de 2026 dejó sin local las filas cuyo portal ya tenía un local del censo
 * 2025 («local-existente-en-direccion») y las filas cuya calle no reconoció. Por decisión del responsable
 * (17-12-2026) el censo 2026 NO se vincula a locales de 2025: cada fila de 2026 crea su propio local de 2026.
 *
 * - `conciliarCalles2026`: una persona confirma «denominación del Excel → calle del callejero». Se registra
 *   como alias de la calle (con fuente) y las filas con esa denominación reciben su observación de 2026,
 *   igual que la habría creado la incorporación. Nada se aplica solo: cada correspondencia es explícita.
 * - `localesPropios2026`: crea un local de 2026 para cada fila pendiente cuyo portal solo tiene locales de
 *   OTRAS campañas. Usa `crearLocalDistinto` (misma traza y mismo «deshacer» que la conciliación manual).
 *   Se dejan pendientes, con su motivo, las filas que podrían ser un duplicado dentro de 2026.
 *
 * Nunca toca locales, observaciones ni ocupaciones de otras campañas.
 */

export interface FirmaLocales2026 { porId: Id; ahora?: string; fuente: string }

export interface CorrespondenciaCalle { denominacion: string; calleId: Id }

export type MotivoOmision =
  | 'itinerario-cerrado'
  | 'sin-observacion'
  | 'sin-numero'
  | 'estado-desconocido'
  | 'local-2026-en-el-portal'
  | 'portal-en-varios-itinerarios'
  | 'candidato-de-2026'
  | 'excluida';

export const MOTIVO_OMISION_TXT: Record<MotivoOmision, string> = {
  'itinerario-cerrado': 'El itinerario tiene la revisión cerrada.',
  'sin-observacion': 'La fila no tiene calle reconocida.',
  'sin-numero': 'Sin número de portal no se crea un local.',
  'estado-desconocido': 'No consta si el local está vacío u ocupado.',
  'local-2026-en-el-portal': 'Ya hay un local de 2026 en ese portal: posible duplicado, lo decide una persona.',
  'portal-en-varios-itinerarios': 'Filas de varios itinerarios en el mismo portal: posible duplicado, lo decide una persona.',
  'candidato-de-2026': 'La fila tiene como candidato un local de 2026: lo decide una persona.',
  'excluida': 'La fila está excluida del censo.',
};

const normal = (s: string) => s.trim().replace(/\s+/g, ' ').toUpperCase();
const motivoVinculo = (criterio: string) => /\(([a-z-]+)\)/.exec(criterio)?.[1];

/** Filas de 2026 de la campaña (incorporaciones confirmadas de itinerario). */
function filas2026(db: BaseDatos, campanaId: Id): RegistroOrigen[] {
  const imps = new Set(Object.values(db.importaciones).filter((i) => i.campanaId === campanaId && i.estado === 'confirmada').map((i) => i.id));
  return Object.values(db.registros).filter((r) => imps.has(r.importacionId) && !!r.itinerarioId).sort((a, b) => a.id.localeCompare(b.id));
}

/** Celda efectiva de un registro: la interpretación guardada si la hay; si no, el original (lectura directa). */
function celda(r: RegistroOrigen, k: string): unknown {
  const i = r.interpretacion?.celdas?.[k] as { estado: string; valor?: unknown } | undefined;
  if (i) return (i.estado === 'valido' || i.estado === 'transformado') ? i.valor : undefined;
  const o = (r.original as Record<string, { t: string; v?: unknown } | undefined>)[k];
  return !o || o.t === 'vacio' ? undefined : o.v;
}

/** Fecha del día (AAAA-MM-DD), como la guarda la incorporación; nunca se inventa. */
function fechaDia(v: unknown): string | undefined {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : undefined;
}

function portalDe(r: RegistroOrigen): { numero: number; sufijo?: string } | null {
  const v = celda(r, 'numero');
  if (v && typeof v === 'object' && (v as { tipo?: string }).tipo === 'numero') {
    const p = v as { numero: number; sufijo?: string };
    return Number.isInteger(p.numero) ? { numero: p.numero, ...(p.sufijo ? { sufijo: p.sufijo } : {}) } : null;
  }
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? { numero: v } : null;
}

const obsDe = (db: BaseDatos, campanaId: Id, registroId: Id) =>
  Object.values(db.observaciones).find((o) => o.registroId === registroId && o.campanaId === campanaId);

export interface ResultadoCalles2026 {
  db: BaseDatos;
  aliasCreados: { calleId: Id; denominacion: string }[];
  observaciones: Id[];
  porDenominacion: Record<string, number>;
}

/** Aplica correspondencias de calle CONFIRMADAS por una persona a las filas de 2026 sin calle reconocida. */
export function conciliarCalles2026(db0: BaseDatos, campanaId: Id, correspondencias: CorrespondenciaCalle[], f: FirmaLocales2026): ResultadoCalles2026 {
  const camp = db0.campanas[campanaId];
  if (!camp) throw new ErrorDominio('regla', 'La campaña no existe.');
  if (!db0.personas[f.porId]) throw new ErrorDominio('regla', 'Lo decide una persona registrada.');
  const ahora = f.ahora ?? new Date().toISOString();
  const mapa = new Map<string, Id>();
  for (const c of correspondencias) {
    const calle = db0.calles[c.calleId];
    if (!calle || calle.municipioId !== camp.municipioId) throw new ErrorDominio('regla', `La calle «${c.calleId}» no es del municipio de la campaña.`);
    const k = normal(c.denominacion);
    if (mapa.has(k) && mapa.get(k) !== c.calleId) throw new ErrorDominio('regla', `«${c.denominacion}» tiene dos calles distintas.`);
    mapa.set(k, c.calleId);
  }
  let db: BaseDatos = { ...db0, observaciones: { ...db0.observaciones }, negocios: { ...db0.negocios } };
  const aliasCreados: ResultadoCalles2026['aliasCreados'] = [];
  for (const [k, calleId] of mapa) {
    const literal = correspondencias.find((c) => normal(c.denominacion) === k)!.denominacion.trim().replace(/\s+/g, ' ');
    const ya = (db.calles[calleId].alias ?? []).some((a) => !a.retirado && normal(a.nombre) === k);
    if (!ya) {
      db = anadirAlias(db, calleId, { nombre: literal, tipo: 'alternativo', fuente: f.fuente }, { porId: f.porId, ahora });
      aliasCreados.push({ calleId, denominacion: literal });
    }
  }
  const observaciones: Id[] = [];
  const porDenominacion: Record<string, number> = {};
  for (const r of filas2026(db, campanaId)) {
    const v = db.vinculos[`vin-${r.id}`];
    if (!v || v.localId || motivoVinculo(v.criterio) !== 'calle-sin-correspondencia' || r.exclusion) continue;
    if (estaBloqueado(db, r.itinerarioId!) || obsDe(db, campanaId, r.id)) continue;
    const den = celda(r, 'direccion');
    if (typeof den !== 'string') continue;
    const calleId = mapa.get(normal(den));
    if (!calleId) continue;
    const local = r.interpretacion?.local;
    if (local !== 'vacio' && local !== 'ocupado') continue;
    const vacio = local === 'vacio';
    const portal = portalDe(r);
    const nombre = celda(r, 'nombre');
    const conNombre = !vacio && typeof nombre === 'string' && !!nombre.trim();
    const fecha = fechaDia(celda(r, 'fecha'));
    const metros = celda(r, 'fachada');
    const sufijoId = r.id.replace(/^reg-/, '');
    let negocioId: Id | null = null;
    if (conNombre) {
      negocioId = `neg-${sufijoId}`;
      if (db.negocios[negocioId]) throw new ErrorDominio('regla', `Ya existe el negocio «${negocioId}».`);
      db.negocios[negocioId] = { id: negocioId, nombre: String(nombre), procedencia: 'importado' };
    }
    const obsId = `obs-${sufijoId}`;
    if (db.observaciones[obsId]) throw new ErrorDominio('regla', `Ya existe la observación «${obsId}».`);
    const codigo = db.itinerarios[r.itinerarioId!]?.codigo ?? '';
    const obs: Observacion = {
      id: obsId, campanaId, localId: null, calleId, ...(fecha ? { fecha } : {}), registrado: ahora, fuente: 'importacion', tipo: vacio ? 'vacio' : 'confirmado',
      datos: { numero: portal?.numero ?? null, ...(portal?.sufijo ? { sufijo: portal.sufijo } : {}), ...(conNombre ? { nombre: String(nombre) } : {}), negocioId, vacio, ...(typeof metros === 'number' ? { metrosFachada: metros } : {}) },
      itinerarioId: r.itinerarioId!, registroId: r.id, orden: siguienteOrden(db),
      nota: `Itinerario ${codigo}: Excel de campo (fila ${r.fila}). Calle conciliada después de la incorporación: «${den.trim()}» → «${db.calles[calleId].nombre}» (${f.fuente}).`,
      verificacion: 'pendiente',
    };
    db.observaciones[obsId] = obs;
    observaciones.push(obsId);
    porDenominacion[den.trim()] = (porDenominacion[den.trim()] ?? 0) + 1;
  }
  return { db, aliasCreados, observaciones, porDenominacion };
}

export interface ResultadoLocales2026 {
  db: BaseDatos;
  creados: { registroId: Id; localId: Id; itinerarioId: Id }[];
  omitidas: { registroId: Id; motivo: MotivoOmision }[];
}

/** Crea un local de 2026 para cada fila pendiente cuyo portal solo tiene locales de OTRAS campañas. */
export function localesPropios2026(db0: BaseDatos, campanaId: Id, f: FirmaLocales2026): ResultadoLocales2026 {
  if (!db0.campanas[campanaId]) throw new ErrorDominio('regla', 'La campaña no existe.');
  const municipioId = db0.campanas[campanaId].municipioId;
  const clave = (calleId: Id, numero: number, sufijo?: string) => `${calleId}|${numero}|${(sufijo ?? '').toUpperCase()}`;
  // Portales con algún local de ESTA campaña (vigente o creado por cualquier itinerario de 2026).
  const portales2026 = new Set<string>();
  const de2026 = (localId: Id) => (db0.locales[localId]?.direcciones ?? []).some((d) => d.desdeCampanaId === campanaId);
  for (const l of Object.values(db0.locales)) {
    if (l.municipioId !== municipioId || !de2026(l.id)) continue;
    const d = direccionVigente(l);
    if (d.numero !== null) portales2026.add(clave(d.calleId, d.numero, d.sufijo));
  }
  const omitidas: ResultadoLocales2026['omitidas'] = [];
  const aptas: { r: RegistroOrigen; k: string }[] = [];
  for (const r of filas2026(db0, campanaId)) {
    const v = db0.vinculos[`vin-${r.id}`];
    if (!v || v.localId) continue;
    const motivo = motivoVinculo(v.criterio);
    const obs = obsDe(db0, campanaId, r.id);
    const calleConciliada = motivo === 'calle-sin-correspondencia' && !!obs;
    if (motivo !== 'local-existente-en-direccion' && !calleConciliada) continue;
    const omitir = (m: MotivoOmision) => omitidas.push({ registroId: r.id, motivo: m });
    if (r.exclusion) { omitir('excluida'); continue; }
    if (estaBloqueado(db0, r.itinerarioId!)) { omitir('itinerario-cerrado'); continue; }
    if (!obs) { omitir('sin-observacion'); continue; }
    if (obs.datos.numero === null) { omitir('sin-numero'); continue; }
    if (r.interpretacion?.local !== 'vacio' && r.interpretacion?.local !== 'ocupado') { omitir('estado-desconocido'); continue; }
    if ((v.candidatos ?? []).some((c) => de2026(c.localId))) { omitir('candidato-de-2026'); continue; }
    const k = clave(obs.calleId, obs.datos.numero, obs.datos.sufijo);
    if (portales2026.has(k)) { omitir('local-2026-en-el-portal'); continue; }
    aptas.push({ r, k });
  }
  // Mismo portal en varios itinerarios: posible duplicado entre itinerarios; no se decide aquí.
  const itsPorPortal = new Map<string, Set<Id>>();
  for (const a of aptas) itsPorPortal.set(a.k, (itsPorPortal.get(a.k) ?? new Set()).add(a.r.itinerarioId!));
  let db = db0;
  const creados: ResultadoLocales2026['creados'] = [];
  for (const { r, k } of aptas) {
    if (itsPorPortal.get(k)!.size > 1) { omitidas.push({ registroId: r.id, motivo: 'portal-en-varios-itinerarios' }); continue; }
    db = crearLocalDistinto(db, campanaId, r.id, { porId: f.porId, ahora: f.ahora, motivo: f.fuente });
    creados.push({ registroId: r.id, localId: `loc-g5-${r.id}`, itinerarioId: r.itinerarioId! });
  }
  return { db, creados, omitidas };
}
