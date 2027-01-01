import { ErrorDominio, type BaseDatos } from './db';
import { callesConObservaciones, importacionesDeCampana, itinerariosDe } from './campanaOperativa';
import { censoTerminado, claseCampana, crearCampana, type OpcionesAlta } from './municipios';
import type { Id, Itinerario } from './types';

/**
 * CICLO DEL CENSO: un censo terminado es el punto de partida del año siguiente.
 *
 * 1. `terminarCenso` cierra una campaña con sus Excel ya incorporados (p. ej. un 2026 que llega hecho).
 * 2. `abrirCensoSiguiente` crea la campaña de otro año con los MISMOS itinerarios. No copia locales, negocios ni
 *    categorías: solo los toma de referencia para la lista de calle. Los años no se mezclan.
 *
 * Todo es puro: devuelve una base nueva y no cambia la recibida.
 */

export interface ResumenCierre {
  itinerarios: number;
  filas: number;
  /** Filas con local: son las que saldrán en la lista de calle del año siguiente. */
  conLocal: number;
  /** Filas que NO saldrán en esa lista porque no tienen local (calle no reconocida, sin número…). */
  sinLocal: { registroId: Id; fila: number; itinerario: string; motivo: string }[];
}

export function resumenCierre(db: BaseDatos, campanaId: Id): ResumenCierre {
  const imps = new Map(importacionesDeCampana(db, campanaId).map((i) => [i.id, i]));
  const vinculos = new Map(Object.values(db.vinculos).filter((v) => v.origen.tipo === 'registro').map((v) => [v.origen.id, v]));
  const registros = Object.values(db.registros).filter((r) => imps.has(r.importacionId) && !r.exclusion);
  const sinLocal = registros.filter((r) => !vinculos.get(r.id)?.localId)
    .map((r) => ({ registroId: r.id, fila: r.fila, itinerario: db.itinerarios[r.itinerarioId ?? '']?.codigo ?? '—', motivo: vinculos.get(r.id)?.confianza === 'dudosa' ? 'otro itinerario ya trae ese portal' : 'no se reconoce la calle o el número' }))
    .sort((a, b) => a.itinerario.localeCompare(b.itinerario, 'es', { numeric: true }) || a.fila - b.fila);
  return { itinerarios: itinerariosDe(db, campanaId).length, filas: registros.length, conLocal: registros.length - sinLocal.length, sinLocal };
}

/** ¿Es la continuación de un censo hecho aquí? Entonces sus datos llegan de la calle, no de Excel ya hechos. */
export function censoDeCalle(db: BaseDatos, campanaId: Id): boolean {
  const c = db.campanas[campanaId];
  const ref = db.campanas[c?.campanaReferenciaId ?? ''];
  return !!c && claseCampana(c) === 'operativa' && !!ref && claseCampana(ref) === 'operativa';
}

export function motivoNoTerminable(db: BaseDatos, campanaId: Id): string | null {
  const c = db.campanas[campanaId];
  if (!c) return 'Elija el censo.';
  if (claseCampana(c) !== 'operativa') return 'Un censo histórico importado ya está terminado.';
  if (censoTerminado(c)) return `«${c.nombre}» ya está terminado.`;
  const conExcel = new Set(importacionesDeCampana(db, campanaId).map((i) => i.c1!.itinerario!.id));
  const deCalle = censoDeCalle(db, campanaId);
  if (!conExcel.size) return deCalle ? 'Pasa antes a Oficina lo anotado en la calle.' : 'Suba antes los Excel de los itinerarios.';
  const vacios = itinerariosDe(db, campanaId).filter((i) => !conExcel.has(i.id)).map((i) => i.codigo);
  if (!vacios.length) return null;
  return deCalle ? `Falta pasar a Oficina ${vacios.join(', ')}.` : `Faltan los Excel de ${vacios.join(', ')}.`;
}

/** Cierra el censo: todas sus fases quedan terminadas y ya sirve de referencia. */
export function terminarCenso(db: BaseDatos, campanaId: Id): BaseDatos {
  const motivo = motivoNoTerminable(db, campanaId);
  if (motivo) throw new ErrorDominio('regla', motivo);
  const c = db.campanas[campanaId];
  return { ...db, campanas: { ...db.campanas, [campanaId]: {
    ...c, periodo: { ...c.periodo, fin: c.periodo.fin ?? `${c.anio}-12-31` },
    estados: { planificacion: 'terminado', campo: 'terminado', revision: 'terminado', validacion: 'terminado' },
  } } };
}

/** Vuelve a abrir un censo terminado, con su motivo. No borra nada ni cambia el censo del año siguiente. */
export function reabrirCenso(db: BaseDatos, campanaId: Id, motivo: string, o: { porId: Id; ahora?: string }): BaseDatos {
  const c = db.campanas[campanaId];
  const texto = motivo.replace(/\s+/g, ' ').trim();
  if (!c || claseCampana(c) !== 'operativa' || !censoTerminado(c)) throw new ErrorDominio('regla', 'Ese censo no está terminado.');
  if (texto.length < 5 || texto.length > 300) throw new ErrorDominio('regla', 'Escribe por qué se reabre (entre 5 y 300 letras).');
  return { ...db, campanas: { ...db.campanas, [campanaId]: {
    ...c, estados: { ...c.estados, revision: 'en-curso', validacion: 'pendiente' },
    reaperturas: [...(c.reaperturas ?? []), { porId: o.porId, fecha: o.ahora ?? new Date().toISOString(), motivo: texto }],
  } } };
}

/** Censo de otro año con los mismos itinerarios que `referenciaId` (terminado). */
export function abrirCensoSiguiente(
  db0: BaseDatos, referenciaId: Id, d: { anio?: number; nombre?: string }, o: OpcionesAlta & { anioActual?: number },
): { db: BaseDatos; campanaId: Id } {
  const ref = db0.campanas[referenciaId];
  if (!ref) throw new ErrorDominio('regla', 'Elija el censo anterior.');
  const anio = d.anio ?? ref.anio + 1;
  const posterior = Object.values(db0.campanas).find((c) => c.municipioId === ref.municipioId && c.anio === anio && claseCampana(c) === 'operativa');
  if (posterior) throw new ErrorDominio('regla', `Ya existe el censo de ${anio}: «${posterior.nombre}».`);
  const creada = crearCampana(db0, {
    municipioId: ref.municipioId, anio, nombre: d.nombre ?? `Censo ${db0.municipios[ref.municipioId]?.nombre ?? ''} ${anio}`.replace(/\s+/g, ' '),
    clase: 'operativa', tipoOperativa: 'actualizacion', campanaReferenciaId: referenciaId,
  }, o);
  const ahora = o.ahora ?? new Date().toISOString();
  const itinerarios: Record<Id, Itinerario> = { ...creada.db.itinerarios };
  const ambito = new Set<Id>(ref.ambitoCalleIds);
  for (const it of itinerariosDe(db0, referenciaId)) {
    const id = `${o.prefijo}-it-${creada.campanaId.slice(`${o.prefijo}-camp-`.length)}-${it.codigo.toLowerCase()}`;
    // Sin planificación guardada, las calles son las que tenían locales: completas y por las dos aceras.
    const tramos = it.tramos.length ? it.tramos.map(({ responsableId: _r, ...t }) => t)
      : callesConObservaciones(db0, it.id).map((c, i) => ({ calleId: c.calleId, acera: 'ambas' as const, orden: i + 1 }));
    for (const t of tramos) ambito.add(t.calleId);
    itinerarios[id] = {
      id, campanaId: creada.campanaId, codigo: it.codigo, nombre: it.nombre, color: it.color, origen: 'app',
      tramos, asignadosIds: [], itinerarioReferenciaId: it.id, creado: ahora,
    };
  }
  const c = creada.db.campanas[creada.campanaId];
  return { campanaId: creada.campanaId, db: { ...creada.db, itinerarios, campanas: { ...creada.db.campanas, [c.id]: { ...c, ambitoCalleIds: [...ambito] } } } };
}
