// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { webcrypto } from 'node:crypto';
import { osmVillaSintetica } from '../data/callejeroSintetico';
import { archivoIT3G5, archivoItinerario, libroIT3G5, libroItinerario } from '../data/xlsxItinerarios';
import { crearBaseEspacio, PREFIJO } from './espacios';
import { altaMunicipio, crearCampana, TERRITORIO_INICIAL } from './municipios';
import { aplicarCarga } from './callejeros';
import { leerOsmMunicipio } from './fuentesCallejero';
import { prepararIncorporacion } from './incorporacionXlsx';
import { aplicarIncorporacion } from './incorporacion';
import { crearItinerario } from './campanaOperativa';
import { deshacerConciliacion, pendientesCampana } from './conciliacionPosterior';
import { datosCampana } from './panel';
import { conciliarCalles2026, localesPropios2026 } from './locales2026';
import type { BaseDatos } from './db';

/** Locales propios de 2026 sin mezclar años: datos SINTÉTICOS (Villa Sintética de Arriba). */
beforeAll(() => {
  if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
});

const P = PREFIJO.ensayo;
const AHORA = '2026-12-17T10:00:00.000Z';
const VILLA = { nombre: 'Villa Sintética de Arriba', ine: '99001' };
const FUENTE = 'Censo 2026 independiente de 2025 (decisión del responsable)';
type It = 'IT1' | 'IT2' | 'IT3';

/**
 * Campaña histórica 2025 con dos locales en portales que IT1 también recoge, y campaña operativa 2026 con
 * IT1, IT2 e IT3 (IT3 trae una calle que el callejero no reconoce).
 */
async function escenario() {
  const base = () => {
    let db = crearBaseEspacio('ensayo', { persona: { nombre: 'Persona de Prueba', roles: ['coordinador'] }, calles: [], detalleCallejero: '', espacioId: 'l26', ahora: AHORA, incluirMedina: false });
    const o = { prefijo: P, porId: db.meta.espacioCreadoPorId!, ahora: AHORA, anioActual: 2026 };
    const m = altaMunicipio(db, { ...VILLA, provincia: 'Provincia Sintética', territorio: TERRITORIO_INICIAL }, o);
    db = m.db;
    const json = osmVillaSintetica(1);
    const l = leerOsmMunicipio(json, VILLA);
    if (!l.ok) throw new Error(l.motivo);
    db = aplicarCarga(db, m.municipioId, l, { archivo: 'villa.json', contenido: JSON.stringify(json), fuente: 'OpenStreetMap (Overpass API)' }, o).db;
    const h = crearCampana(db, { municipioId: m.municipioId, anio: 2025, nombre: 'Censo 2025', clase: 'historica' }, o);
    db = h.db;
    const c = crearCampana(db, { municipioId: m.municipioId, anio: 2026, nombre: 'Censo 2026', clase: 'operativa', tipoOperativa: 'nuevo' }, o);
    db = c.db;
    const its = {} as Record<It, string>;
    for (const k of ['IT1', 'IT2', 'IT3'] as It[]) {
      const r = crearItinerario(db, c.campanaId, { codigo: k }, o);
      db = r.db;
      its[k] = r.itinerarioId;
    }
    return { db, o, munId: m.municipioId, campanaId: c.campanaId, c2025: h.campanaId, its };
  };
  const incorporar = async (s: ReturnType<typeof base>, k: It) => {
    const [bytes, archivo] = k === 'IT3' ? [await libroIT3G5(), archivoIT3G5] : [await libroItinerario(k), archivoItinerario(k)];
    const destino = { municipioId: s.munId, anio: 2026, campanaId: s.campanaId, itinerarioId: s.its[k] };
    const { resultado, plan } = await prepararIncorporacion(s.db, bytes, archivo, destino, {});
    expect(plan.aplicable, plan.bloqueos.map((b) => b.mensaje).join(' ')).toBe(true);
    s.db = aplicarIncorporacion(s.db, resultado, destino, {}, plan, { porId: s.o.porId, ahora: AHORA }).db;
  };
  // Direcciones de IT1 (en un ensayo previo) donde se sitúan los locales de 2025.
  const previo = base();
  await incorporar(previo, 'IT1');
  const dirs = Object.values(previo.db.observaciones).filter((x) => x.localId && x.datos.numero !== null).slice(0, 2).map((x) => ({ calleId: x.calleId, numero: x.datos.numero! }));
  const s = base();
  dirs.forEach((d, i) => {
    const id = `loc-2025-${i}`;
    s.db.locales[id] = { id, municipioId: s.munId, estado: 'activo', procedencia: 'importado', direcciones: [{ ...d, desdeCampanaId: s.c2025 }] };
  });
  for (const k of ['IT1', 'IT2', 'IT3'] as It[]) await incorporar(s, k);
  return { ...s, porId: s.o.porId, dirs };
}
type E = Awaited<ReturnType<typeof escenario>>;
const firma = (e: E) => ({ porId: e.porId, ahora: AHORA, fuente: FUENTE });
const motivos = (db: BaseDatos, e: E) => pendientesCampana(db, e.campanaId).map((p) => `${p.itinerario}:${p.motivo}`).sort();
const sinCampana = (db: BaseDatos, campanaId: string, col: 'locales' | 'ocupaciones' | 'observaciones') =>
  JSON.stringify(Object.values(db[col]).filter((x) => JSON.stringify(x).indexOf(campanaId) < 0));

describe('Locales propios de 2026 (sin mezclar años)', () => {
  it('una fila de 2026 bloqueada por un local de 2025 crea su propio local de 2026; 2025 no se toca', async () => {
    const e = await escenario();
    const antes = pendientesCampana(e.db, e.campanaId).filter((p) => p.itinerario === 'IT1');
    expect(antes.length).toBeGreaterThanOrEqual(2);
    expect(antes.every((p) => p.motivo === 'local-existente-en-direccion')).toBe(true);
    // Solo candidatos de 2025: la incorporación los bloqueó por ellos.
    expect(new Set(antes.flatMap((p) => e.db.vinculos[`vin-${p.registroId}`].candidatos!.map((c) => c.localId)))).toEqual(new Set(['loc-2025-0', 'loc-2025-1']));

    const r = localesPropios2026(e.db, e.campanaId, firma(e));
    const it1 = r.creados.filter((c) => c.itinerarioId === e.its.IT1);
    expect(it1).toHaveLength(antes.length);
    for (const c of it1) {
      const l = r.db.locales[c.localId];
      expect(l.direcciones).toEqual([expect.objectContaining({ desdeCampanaId: e.campanaId })]);
      const v = r.db.vinculos[`vin-${c.registroId}`];
      expect(v).toMatchObject({ localId: c.localId, confianza: 'confirmada', revisadoPorId: e.porId });
      expect(v.conciliaciones!.at(-1)).toMatchObject({ accion: 'local-nuevo', motivo: FUENTE, fecha: AHORA, porId: e.porId });
      expect(Object.values(r.db.observaciones).find((o) => o.registroId === c.registroId)!.localId).toBe(c.localId);
    }
    // Los locales de 2025 siguen exactamente igual y nada de 2026 los referencia.
    expect(r.db.locales['loc-2025-0']).toEqual(e.db.locales['loc-2025-0']);
    expect(Object.values(r.db.vinculos).some((v) => v.localId?.startsWith('loc-2025-'))).toBe(false);
    expect(Object.values(r.db.ocupaciones).some((o) => o.localId.startsWith('loc-2025-'))).toBe(false);
    // Tampoco cambia nada que no sea de 2026.
    expect(sinCampana(r.db, e.campanaId, 'ocupaciones')).toBe(sinCampana(e.db, e.campanaId, 'ocupaciones'));
  });

  it('un portal que ya tiene un local de 2026 (otro itinerario) se deja pendiente: posible duplicado', async () => {
    const e = await escenario();
    const r = localesPropios2026(e.db, e.campanaId, firma(e));
    // Las filas de IT2/IT3 cuyo candidato es un local de 2026 no se resuelven solas.
    expect(r.creados.every((c) => c.itinerarioId === e.its.IT1)).toBe(true);
    expect(r.omitidas.map((o) => o.motivo).sort()).toEqual(['candidato-de-2026', 'candidato-de-2026', 'candidato-de-2026', 'candidato-de-2026']);
    expect(motivos(r.db, e)).toEqual(motivos(e.db, e).filter((m) => !m.startsWith('IT1:')));
  });

  it('la decisión se puede deshacer con el mismo deshacer de la conciliación', async () => {
    const e = await escenario();
    const r = localesPropios2026(e.db, e.campanaId, firma(e));
    let db = r.db;
    for (const c of r.creados) db = deshacerConciliacion(db, e.campanaId, c.registroId, { porId: e.porId, ahora: AHORA });
    for (const c of r.creados) {
      expect(db.locales[c.localId]).toBeUndefined();
      expect(db.vinculos[`vin-${c.registroId}`].localId).toBeNull();
    }
    expect(motivos(db, e)).toEqual(motivos(e.db, e));
  });

  it('un itinerario con la revisión cerrada no se toca', async () => {
    const e = await escenario();
    const n = localesPropios2026(e.db, e.campanaId, firma(e)).creados.length;
    const db: BaseDatos = { ...e.db, oficinaItinerarios: { ...e.db.oficinaItinerarios, [e.its.IT1]: { itinerarioId: e.its.IT1, campanaId: e.campanaId, estado: 'revision-cerrada', historial: [] } } };
    const r = localesPropios2026(db, e.campanaId, firma(e));
    expect(r.creados).toHaveLength(0);
    expect(r.omitidas.filter((o) => o.motivo === 'itinerario-cerrado')).toHaveLength(n);
  });

  it('calle confirmada por una persona: alias con fuente, observación de 2026 y local propio', async () => {
    const e = await escenario();
    const reg = Object.values(e.db.registros).find((x) => x.itinerarioId === e.its.IT3 && /Inexistente/i.test(String((x.original as Record<string, { v?: unknown }>).direccion?.v ?? '')))!;
    const literal = String((reg.original as Record<string, { v?: unknown }>).direccion!.v);
    const olmo = Object.values(e.db.calles).find((c) => c.nombre === 'Calle del Olmo')!;
    const c = conciliarCalles2026(e.db, e.campanaId, [{ denominacion: ` ${literal.toLowerCase()} `, calleId: olmo.id }], firma(e));
    expect(c.aliasCreados).toEqual([{ calleId: olmo.id, denominacion: literal.trim().toLowerCase() }]);
    expect(c.db.calles[olmo.id].alias!.at(-1)).toMatchObject({ tipo: 'alternativo', fuente: FUENTE, porId: e.porId, fecha: AHORA });
    expect(c.observaciones).toEqual([`obs-${reg.id.replace(/^reg-/, '')}`]);
    const obs = c.db.observaciones[c.observaciones[0]];
    expect(obs).toMatchObject({ campanaId: e.campanaId, calleId: olmo.id, localId: null, registroId: reg.id, itinerarioId: e.its.IT3, verificacion: 'pendiente' });
    // Misma forma que las observaciones de la incorporación (fecha del día, sin hora).
    const hermana = Object.values(e.db.observaciones).find((o) => o.itinerarioId === e.its.IT3 && o.fecha)!;
    expect(obs.fecha).toBe(hermana.fecha);
    expect(obs.fecha).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // Repetir no duplica nada.
    const otra = conciliarCalles2026(c.db, e.campanaId, [{ denominacion: literal, calleId: olmo.id }], firma(e));
    expect(otra.aliasCreados).toEqual([]);
    expect(otra.observaciones).toEqual([]);
    // Una calle de otro municipio, o la misma denominación con dos calles, se rechaza.
    expect(() => conciliarCalles2026(e.db, e.campanaId, [{ denominacion: literal, calleId: 'no-existe' }], firma(e))).toThrow(/municipio/);
    const pino = Object.values(e.db.calles).find((x) => x.municipioId === e.munId && x.id !== olmo.id)!;
    expect(() => conciliarCalles2026(e.db, e.campanaId, [{ denominacion: literal, calleId: olmo.id }, { denominacion: literal.toUpperCase(), calleId: pino.id }], firma(e))).toThrow(/dos calles/);
    // Con la calle conciliada, la fila entra en el paso de locales propios (o se explica por qué no).
    const r = localesPropios2026(c.db, e.campanaId, firma(e));
    const decidida = [...r.creados.map((x) => x.registroId), ...r.omitidas.map((x) => x.registroId)];
    expect(decidida).toContain(reg.id);
  });

  it('el mapa de la campaña dibuja los locales nuevos de 2026', async () => {
    const e = await escenario();
    const antes = datosCampana(e.db, e.campanaId).unidades.filter((u) => u.localId).length;
    const r = localesPropios2026(e.db, e.campanaId, firma(e));
    const despues = datosCampana(r.db, e.campanaId).unidades.filter((u) => u.localId);
    expect(despues.length).toBe(antes + r.creados.length);
    for (const c of r.creados) expect(despues.some((u) => u.localId === c.localId)).toBe(true);
  });
});
