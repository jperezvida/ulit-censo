import type { BaseDatos } from './db';
import { kNC, kRev } from './db';
import {
  anioDe, direccionVigente, itinerariosDe, observacionEn, ocupacionEn, revisionDe, type IndiceObservaciones, type IndiceOcupaciones,
} from './consultas';
import { comprobarAlcance, comprobarEditable, estadoOficina, estaBloqueado, prepararOperacionNegocio, type Alcance } from './bloqueo';
import { indicePertenencia } from './ambito';
import { importacionesDeCampana } from './campanaOperativa';
import { censoDeCalle } from './cicloCenso';
import { catalogoDeCampana, clasificar } from './clasificacion';
import { AVISO_SIN_CLASIFICAR, avisosClasificacion } from './avisosClasificacion';
import { revisionFranquicia } from './franquicias';
import { prepararRevisionCategoriaIT1 } from './revisionCategoriaIT1';
import { prepararFranquiciasIT1 } from './revisionFranquiciaIT1';
import { auditarRevisionGeneral, pendientesFase1 } from './revisionGeneral';
import { prepararDigitalRegistros } from './revisionDigitalRegistros';
import { problemasDigitales, type EstadoDigital } from './digital';
import { estadoTramo, progresoItinerario } from './planificacion';
import type { ClasificacionCampana, Confianza, EstadoOficinaItinerario, FranquiciaCampana, Id, Itinerario, LocalFisico, Negocio, Observacion, Revision } from './types';
import { rutaActividad } from './taxonomy';
import { normalizar } from './text';

export interface FilaOficina {
  localId: Id;
  calleId: Id;
  calle: string;
  numero: number | null;
  sufijo?: string;
  negocioId: Id | null;
  nombre: string;
  vacio: boolean;
  metros?: number;
  actividadId?: Id;
  actividad?: string;
  grupo?: string;
  /** Descripción breve de la clasificación de ESTA campaña. */
  descripcion?: string;
  /** Origen de la clasificación de ESTA campaña (o ausente si no hay). */
  clasificacion?: Pick<ClasificacionCampana, 'origen' | 'confirmada'>;
  /** Nombre de cadena (dato descriptivo del negocio; no implica franquicia). */
  cadena?: string;
  /** Franquicia de ESTA campaña (Sí/No comprobado), si se ha registrado. */
  franquicia?: Pick<FranquiciaCampana, 'respuesta' | 'origen' | 'porId' | 'fecha'>;
  obs?: Observacion;
  rev: Revision;
  digital: EstadoDigital | 'no-aplica';
  vinculo?: Confianza;
  /**
   * registrado: observado (o con revisión) en la campaña.
   * pendiente-visita: local de la campaña de referencia aún no observado. Se muestra con los
   * datos de referencia para que no desaparezca del seguimiento.
   */
  situacion: 'registrado' | 'pendiente-visita';
  /** Itinerarios cuyo ámbito efectivo (calle, acera y segmento) incluye el local. */
  itinerarioIds: Id[];
  /** Códigos de esos itinerarios, para mostrar. */
  itinerario?: string;
  /** Algún itinerario del local tiene la revisión cerrada o está validado. */
  bloqueado: boolean;
  errores: string[];
  /** Incidencias y contradicciones que requieren decisión de oficina. */
  incidencias: string[];
  /** Avisos NO bloqueantes de clasificación sospechosa (revisión humana). */
  avisos: string[];
  /** Observaciones de la campaña con cronología incierta (requieren fecha). */
  cronologiaIncierta: Id[];
  duplicado: boolean;
  nuevoNegocio: boolean;
}

export interface OpcionesFilas {
  /** Solo los registros cuyo ámbito efectivo pertenece a este itinerario. */
  itinerarioId?: Id;
}

/**
 * Registros de Oficina para una campaña: los observados (o con revisión) en ella y los locales
 * de la campaña de referencia que todavía no se han visitado. La pertenencia a itinerarios se
 * calcula con el ámbito efectivo del local (calle, acera según el número y segmento).
 */
export function filasOficina(db: BaseDatos, campanaId: Id, ix: { obs: IndiceObservaciones; ocu: IndiceOcupaciones }, opciones: OpcionesFilas = {}): FilaOficina[] {
  const camp = db.campanas[campanaId];
  if (!camp) return [];
  const ref = camp.campanaReferenciaId;
  const ambito = new Set(camp.ambitoCalleIds);
  const its = Object.values(db.itinerarios).filter((it) => it.campanaId === campanaId);
  for (const it of its) for (const t of it.tramos) ambito.add(t.calleId);
  const codigo = new Map(its.map((it) => [it.id, it.codigo]));
  const bloqueados = new Set(its.filter((it) => estaBloqueado(db, it.id)).map((it) => it.id));
  const vincPorLocal = new Map<Id, Confianza>();
  for (const v of Object.values(db.vinculos)) {
    if (v.origen.tipo !== 'observacion' || !v.localId) continue;
    const o = db.observaciones[v.origen.id];
    if (o?.campanaId === campanaId) vincPorLocal.set(v.localId, v.confianza);
  }
  const anio = anioDe(db, campanaId);
  const catalogo = catalogoDeCampana(db, campanaId);
  const conDigitalPrevio = new Set<Id>();
  for (const r of Object.values(db.digital)) if (anioDe(db, r.campanaId) < anio) conDigitalPrevio.add(r.negocioId);

  // Universo: registrados en la campaña + referencia pendiente de visita (dentro del ámbito).
  const candidatos: { l: LocalFisico; obsL?: Observacion[]; obs?: Observacion; situacion: FilaOficina['situacion'] }[] = [];
  for (const l of Object.values(db.locales)) {
    if (l.municipioId !== camp.municipioId) continue;
    const obsL = ix.obs.get(l.id);
    const obs = observacionEn(obsL, campanaId);
    const tieneRev = !!db.revisiones[kRev(campanaId, l.id)];
    if (obs || tieneRev) candidatos.push({ l, obsL, obs, situacion: 'registrado' });
    else if (ref && ambito.has(direccionVigente(l).calleId) && observacionEn(obsL, ref)) candidatos.push({ l, obsL, situacion: 'pendiente-visita' });
  }
  const pertenencia = indicePertenencia(db, campanaId, candidatos.map((c) => c.l));
  // Un itinerario que ya ha llegado de la calle se ha revisado entero: del censo anterior no le queda nada por visitar.
  const deCalle = censoDeCalle(db, campanaId);
  const recorridos = new Set(deCalle ? importacionesDeCampana(db, campanaId).map((i) => i.c1!.itinerario!.id) : []);

  const filas: FilaOficina[] = [];
  for (const { l, obsL, obs, situacion } of candidatos) {
    const itinerarioIds = pertenencia.get(l.id) ?? [];
    if (opciones.itinerarioId && !itinerarioIds.includes(opciones.itinerarioId)) continue;
    if (situacion === 'pendiente-visita' && itinerarioIds.length && itinerarioIds.every((i) => recorridos.has(i))) continue;
    const d = direccionVigente(l);
    const oc = ocupacionEn(db, l.id, campanaId, ix.ocu) ?? (deCalle && situacion === 'pendiente-visita' && ref ? ocupacionEn(db, l.id, ref, ix.ocu) : undefined);
    const neg = oc?.negocioId ? db.negocios[oc.negocioId] : undefined;
    const cla = neg ? db.clasificaciones[kNC(neg.id, campanaId)] : undefined;
    const ruta = rutaActividad(cla?.actividadId);
    const rev = revisionDe(db, campanaId, l.id);
    const dig = neg ? db.digital[kNC(neg.id, campanaId)] : undefined;
    const estadoDig: EstadoDigital = dig ? dig.estado : neg && conDigitalPrevio.has(neg.id) ? 'solo-historico' : 'sin-datos';
    const errores: string[] = [];
    const incidencias: string[] = [];
    if (situacion === 'registrado') {
      if (!neg && !oc?.metrosFachada) errores.push('Vacío sin metros de fachada');
      if (neg && !neg.nombre.trim()) errores.push('Sin nombre');
    }
    if (d.numero === null) errores.push('Sin número');
    const cronologiaIncierta = (obsL ?? []).filter((o) => o.campanaId === campanaId && o.cronologia === 'incierta').map((o) => o.id);
    if (cronologiaIncierta.length) incidencias.push('Cronología incierta');
    if (rev.pendienteComprobacion && !cronologiaIncierta.length) incidencias.push(rev.motivoComprobacion ?? 'Pendiente de comprobación');
    const vinculo = vincPorLocal.get(l.id);
    if (vinculo === 'dudosa' || vinculo === 'probable') incidencias.push('Conciliación pendiente');
    if (obs?.tipo === 'dudoso') incidencias.push('Marcado como dudoso en campo');
    if (obs?.tipo === 'posible-desaparicion') incidencias.push('Posible desaparición');
    if (dig) for (const p of problemasDigitales(dig)) if (p.tipo === 'contradiccion') incidencias.push(`Contradicción digital: ${p.mensaje}`);
    if (itinerarioIds.length > 1) incidencias.push('Pertenece a varios itinerarios');
    if (cla?.origen === 'migrado' && !cla.confirmada) incidencias.push('Clasificación migrada: confirmar');
    const avisos = neg && situacion === 'registrado' ? avisosClasificacion(catalogo, cla, neg.nombre) : [];
    const fr = neg ? db.franquicias?.[kNC(neg.id, campanaId)] : undefined;
    filas.push({
      localId: l.id, calleId: d.calleId, calle: db.calles[d.calleId]?.nombre ?? '¿?', numero: d.numero, sufijo: d.sufijo,
      negocioId: neg?.id ?? null, nombre: neg?.nombre ?? 'Vacío', vacio: !neg, metros: oc?.metrosFachada,
      actividadId: cla?.actividadId, actividad: ruta.at(-1)?.nombre, grupo: ruta[0]?.nombre, descripcion: cla?.descripcion, cadena: neg?.cadena,
      franquicia: fr ? { respuesta: fr.respuesta, origen: fr.origen, porId: fr.porId, fecha: fr.fecha } : undefined,
      clasificacion: cla ? { origen: cla.origen, confirmada: cla.confirmada } : undefined,
      obs, rev, digital: !neg ? 'no-aplica' : estadoDig,
      vinculo, situacion, itinerarioIds,
      itinerario: itinerarioIds.map((i) => codigo.get(i)).join(' · ') || undefined,
      bloqueado: itinerarioIds.some((i) => bloqueados.has(i)),
      errores, incidencias, avisos, cronologiaIncierta, duplicado: false,
      nuevoNegocio: !!(obs && (obs.tipo === 'nuevo-negocio' || obs.tipo === 'nuevo-local')),
    });
  }
  // Posibles duplicados: misma dirección Y nombre parecido, o dos vacíos sin nombre en el mismo portal.
  // Un mismo número con negocios distintos es habitual (varios bajos) y NO se marca.
  const grupos = new Map<string, FilaOficina[]>();
  for (const f of filas) {
    if (f.situacion !== 'registrado') continue;
    const k = `${f.calleId}|${f.numero}|${f.sufijo ?? ''}`;
    grupos.set(k, [...(grupos.get(k) ?? []), f]);
  }
  for (const g of grupos.values()) {
    if (g.length < 2) continue;
    for (const f of g) {
      if (g.some((x) => x !== f && posibleDuplicado(x, f))) {
        f.duplicado = true;
        f.incidencias.push('Posible duplicado');
      }
    }
  }
  return filas.sort(compararFilas);
}

/** Orden por calle y numeración (con sufijo). */
/**
 * Dos filas del MISMO portal solo son «posible duplicado» si el nombre se parece (o ambas son vacíos).
 * Un mismo número con negocios distintos es habitual (varios bajos) y no se marca.
 */
export function posibleDuplicado(x: Pick<FilaOficina, 'nombre' | 'vacio'>, f: Pick<FilaOficina, 'nombre' | 'vacio'>): boolean {
  if (x.vacio || f.vacio) return x.vacio && f.vacio;
  const a = normalizar(x.nombre).slice(0, 5), b = normalizar(f.nombre).slice(0, 5);
  return !!a && a === b;
}

export function compararFilas(a: FilaOficina, b: FilaOficina): number {
  return a.calle.localeCompare(b.calle, 'es') || (a.numero ?? 9999) - (b.numero ?? 9999) || (a.sufijo ?? '').localeCompare(b.sufijo ?? '');
}

// ───────────── Progreso por itinerario ─────────────

export interface Contador {
  hechos: number;
  pendientes: number;
}

export interface ResumenItinerario {
  itinerarioId: Id | null; // null = registros fuera de cualquier itinerario
  codigo: string;
  nombre: string;
  estado: EstadoOficinaItinerario['estado'];
  /** Último cierre o validación: quién y cuándo. */
  cierre?: { accion: string; porId: Id; fecha: string; motivo?: string };
  calles: { total: number; completadas: number; sinLocales: number; enCurso: number; pendientes: number; parciales: number };
  campo: Contador; // locales registrados frente a pendientes de visita
  categorizacion: Contador; // locales físicos ocupados registrados; estado de Oficina independiente
  /** Filas ocupadas del Excel IT1 revisadas y confirmadas por RPC. Nunca valida locales físicos. */
  categorizacionExcel?: Contador;
  /** Franquicias confirmadas por fila del Excel, independientes de locales físicos. */
  franquiciasExcel?: Contador;
  /** Revisión de los seis campos básicos por fila del Excel, no de locales físicos. */
  digitalExcel?: Contador;
  /** Revisión general (Fase 1): filas del Excel sin incidencias frente a filas por corregir. */
  revisionGeneral?: Contador;
  /** Filas cuya corrección es obligatoria antes de empezar la categorización y las franquicias. */
  revisionBloquea?: number;
  digital: Contador; // ocupados registrados
  franquicias: Contador; // ocupados registrados
  incidencias: number;
  /** Registros con avisos de clasificación sospechosa (no bloqueantes; sin contar los no clasificados). */
  avisos: number;
  errores: number;
  cronologiaIncierta: number;
  total: number;
}

const cuenta = (filas: FilaOficina[], ok: (f: FilaOficina) => boolean): Contador => {
  let hechos = 0;
  for (const f of filas) if (ok(f)) hechos++;
  return { hechos, pendientes: filas.length - hechos };
};

export function resumenDeFilas(filas: FilaOficina[]) {
  const registrados = filas.filter((f) => f.situacion === 'registrado');
  const ocupados = registrados.filter((f) => !f.vacio);
  return {
    total: filas.length,
    campo: { hechos: registrados.length, pendientes: filas.length - registrados.length },
    categorizacion: cuenta(ocupados, (f) => f.rev.categorizacion === 'revisado'),
    digital: cuenta(ocupados, (f) => f.rev.digital === 'revisado'),
    franquicias: cuenta(ocupados, (f) => revisionFranquicia(f.rev) === 'revisado'),
    incidencias: filas.filter((f) => f.incidencias.length).length,
    // «Ocupado sin clasificar» ya cuenta como categorización pendiente: aquí solo lo sospechoso.
    avisos: filas.filter((f) => f.avisos.some((a) => a !== AVISO_SIN_CLASIFICAR)).length,
    errores: filas.filter((f) => f.errores.length).length,
    cronologiaIncierta: filas.filter((f) => f.cronologiaIncierta.length).length,
  };
}

/** Progreso independiente de cada itinerario de la campaña (y de lo que queda fuera de ellos). */
export function resumenItinerarios(db: BaseDatos, campanaId: Id, filas: FilaOficina[]): ResumenItinerario[] {
  const out: ResumenItinerario[] = [];
  const itinerarios = itinerariosDe(db, campanaId);
  // Categorías y franquicias se revisan POR FILA de Excel, incluso sin local vinculado. El
  // seguimiento anterior de Oficina es POR LOCAL. Mostrar ambos, sin trasladar estados.
  const es2026 = db.campanas[campanaId]?.anio === 2026;
  const categoriasExcel = es2026 ? prepararRevisionCategoriaIT1(db, campanaId) : [];
  const franquiciasExcelTodas = es2026 ? prepararFranquiciasIT1(db, campanaId) : [];
  const contar = <T extends { confirmada: boolean; fila: { registro: { itinerarioId?: string } } }>(xs: T[], itId: string): Contador | undefined => {
    const propias = xs.filter((x) => x.fila.registro.itinerarioId === itId);
    return propias.length ? { hechos: propias.filter((x) => x.confirmada).length,
      pendientes: propias.filter((x) => !x.confirmada).length } : undefined;
  };
  const revision = es2026 ? auditarRevisionGeneral(db, campanaId) : null;
  const registrosDigitales = prepararDigitalRegistros(db, campanaId);
  for (const it of itinerarios) {
    const digitalPropias = registrosDigitales.filter(f => f.fila.registro.itinerarioId === it.id);
    const digitalExcel = { hechos: digitalPropias.filter(f => f.completa).length, pendientes: digitalPropias.filter(f => !f.completa).length };
    const categorizacionExcel = contar(categoriasExcel, it.id);
    const franquiciasExcel = contar(franquiciasExcelTodas, it.id);
    const revisadas = revision?.filas.filter((f) => f.registro.itinerarioId === it.id) ?? [];
    const conIncidencias = revisadas.filter((f) => f.incidencias.length).length;
    const propias = filas.filter((f) => f.itinerarioIds.includes(it.id));
    const p = progresoItinerario(db, it);
    const est = db.oficinaItinerarios[it.id];
    const cierre = [...(est?.historial ?? [])].reverse().find((h) => h.accion === 'cerrar-revision' || h.accion === 'validar' || h.accion === 'reabrir');
    out.push({
      itinerarioId: it.id, codigo: it.codigo, nombre: it.nombre, estado: estadoOficina(db, it.id), cierre,
      calles: {
        total: p.total, completadas: p.completadas, sinLocales: p.porEstado['completada-sin-locales'], enCurso: p.porEstado['en-curso'],
        pendientes: p.porEstado.pendiente, parciales: p.porEstado['parcial-incidencias'],
      },
      ...resumenDeFilas(propias),
      ...(revision && revisadas.length ? { revisionGeneral: { hechos: revisadas.length - conIncidencias, pendientes: conIncidencias },
        revisionBloquea: pendientesFase1(revision, it.codigo).bloquean } : {}),
      ...(digitalPropias.length ? { digitalExcel } : {}),
      ...(categorizacionExcel ? { categorizacionExcel } : {}),
      ...(franquiciasExcel ? { franquiciasExcel } : {}),
    });
  }
  const fuera = filas.filter((f) => !f.itinerarioIds.length);
  if (fuera.length) {
    out.push({
      itinerarioId: null, codigo: '—', nombre: 'Sin itinerario asignado', estado: 'en-revision',
      calles: { total: 0, completadas: 0, sinLocales: 0, enCurso: 0, pendientes: 0, parciales: 0 },
      ...resumenDeFilas(fuera),
    });
  }
  return out;
}

export type FaseOficina = 'campo' | 'revision' | 'categorizacion' | 'digital' | 'franquicias';
export interface PasoOficina { fase: FaseOficina; titulo: string; c: Contador; hechos: string }

/** Pasos del trabajo de un itinerario. Con Excel incorporado se cuenta por fila; sin él, por local físico. */
export function pasosItinerario(r: ResumenItinerario): PasoOficina[] {
  return [
    { fase: 'campo', titulo: 'Trabajo de campo', c: r.campo, hechos: 'registrados' },
    ...(r.revisionGeneral ? [{ fase: 'revision' as const, titulo: 'Revisión general', c: r.revisionGeneral, hechos: 'correctas' }] : []),
    { fase: 'categorizacion', titulo: 'Categorización', c: r.categorizacionExcel ?? r.categorizacion, hechos: 'revisados' },
    { fase: 'digital', titulo: 'Presencia digital', c: r.digitalExcel ?? r.digital, hechos: 'revisados' },
    { fase: 'franquicias', titulo: 'Franquicias', c: r.franquiciasExcel ?? r.franquicias, hechos: 'revisados' },
  ];
}

/** Avance de la campaña: la suma de los pasos de sus itinerarios, con las mismas cifras que enseña Oficina. */
export function avanceCampana(resumenes: ResumenItinerario[]): PasoOficina[] {
  const suma = new Map<FaseOficina, PasoOficina>();
  for (const p of resumenes.filter((r) => r.itinerarioId).flatMap(pasosItinerario)) {
    const s = suma.get(p.fase);
    suma.set(p.fase, { ...p, c: { hechos: (s?.c.hechos ?? 0) + p.c.hechos, pendientes: (s?.c.pendientes ?? 0) + p.c.pendientes } });
  }
  return [...suma.values()];
}

/** Calles (tramos) de un itinerario con su cobertura: una calle sin locales conserva su estado. */
export function callesDeItinerario(db: BaseDatos, it: Itinerario, filas: FilaOficina[]) {
  return it.tramos.map((t) => {
    const propias = filas.filter((f) => f.calleId === t.calleId && f.itinerarioIds.includes(it.id));
    return {
      tramo: t,
      calle: db.calles[t.calleId]?.nombre ?? '¿?',
      estado: estadoTramo(db, it.campanaId, t),
      registrados: propias.filter((f) => f.situacion === 'registrado').length,
      pendientesVisita: propias.filter((f) => f.situacion === 'pendiente-visita').length,
    };
  });
}

export function esDudosa(f: FilaOficina) {
  return f.cronologiaIncierta.length > 0 || !!f.rev.pendienteComprobacion || f.vinculo === 'dudosa' || f.vinculo === 'probable' || f.obs?.tipo === 'dudoso' || f.obs?.tipo === 'posible-desaparicion';
}

export function motivoNoAprobable(f: FilaOficina): string | null {
  if (f.situacion === 'pendiente-visita') return 'local pendiente de visitar';
  if (f.rev.campo !== 'terminado') return 'trabajo de campo pendiente';
  if (!f.vacio && f.rev.categorizacion !== 'revisado') return 'categorización pendiente';
  if (!f.vacio && revisionFranquicia(f.rev) !== 'revisado') return 'franquicia pendiente';
  if (!f.vacio && f.rev.digital !== 'revisado') return 'presencia digital pendiente';
  if (esDudosa(f)) return 'caso dudoso sin resolver';
  return null;
}

/** Cambios de revisión sobre registros de una campaña (respeta bloqueo y alcance). */
export function actualizarRevisiones(db: BaseDatos, campanaId: Id, localIds: Id[], cambios: Partial<Revision>, alcance?: Alcance): BaseDatos {
  comprobarAlcance(db, alcance, localIds);
  for (const id of localIds) comprobarEditable(db, campanaId, { localId: id });
  const revs = { ...db.revisiones };
  for (const id of localIds) revs[kRev(campanaId, id)] = { ...revisionDe(db, campanaId, id), ...cambios };
  return { ...db, revisiones: revs };
}

/** Clasificación de varios registros a la vez: cada negocio queda clasificado en ESTA campaña. */
export function asignarActividad(db: BaseDatos, campanaId: Id, filas: { localId: Id; negocioId: Id | null }[], actividadId: Id, porId: Id, alcance?: Alcance): BaseDatos {
  comprobarAlcance(db, alcance, filas.map((f) => f.localId));
  let d = db;
  for (const negocioId of new Set(filas.map((f) => f.negocioId).filter((x): x is Id => !!x))) d = clasificar(d, negocioId, campanaId, actividadId, porId, { alcance });
  return d;
}

/**
 * Corrección de datos del negocio (nombre comercial, cadena, descripción). El negocio es el
 * mismo en todas las campañas; el histórico conserva lo observado en cada observación.
 */
export function editarNegocio(db: BaseDatos, campanaId: Id, negocioId: Id, cambios: Partial<Pick<Negocio, 'nombre' | 'cadena' | 'descripcion'>>, alcance?: Alcance): BaseDatos {
  prepararOperacionNegocio(db, negocioId, campanaId, alcance);
  return { ...db, negocios: { ...db.negocios, [negocioId]: { ...db.negocios[negocioId], ...cambios } } };
}

export function aprobar(db: BaseDatos, campanaId: Id, filas: FilaOficina[], alcance?: Alcance): { db: BaseDatos; aprobados: number; omitidos: { f: FilaOficina; motivo: string }[] } {
  const ok = filas.filter((f) => !motivoNoAprobable(f));
  const omitidos = filas.filter((f) => motivoNoAprobable(f)).map((f) => ({ f, motivo: motivoNoAprobable(f)! }));
  const d = actualizarRevisiones(db, campanaId, ok.map((f) => f.localId), { validacion: 'aprobada', motivoDevolucion: undefined }, alcance);
  // Las observaciones de la campaña quedan verificadas al aprobar
  const obs = { ...d.observaciones };
  for (const f of ok) if (f.obs) obs[f.obs.id] = { ...f.obs, verificacion: 'verificada' };
  return { db: { ...d, observaciones: obs }, aprobados: ok.length, omitidos };
}

export function devolver(db: BaseDatos, campanaId: Id, localIds: Id[], motivo: string, alcance?: Alcance): BaseDatos {
  return actualizarRevisiones(db, campanaId, localIds, { validacion: 'devuelta', motivoDevolucion: motivo }, alcance);
}
