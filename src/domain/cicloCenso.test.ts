// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { webcrypto } from 'node:crypto';
import { osmVillaSintetica } from '../data/callejeroSintetico';
import { archivoItinerario, libroItinerario } from '../data/xlsxItinerarios';
import { crearBaseEspacio, verificarEspacio } from './espacios';
import { altaMunicipio, censoTerminado, crearCampana, TERRITORIO_INICIAL } from './municipios';
import { aplicarCarga } from './callejeros';
import { leerOsmMunicipio } from './fuentesCallejero';
import { crearItinerario, itinerariosDe } from './campanaOperativa';
import { prepararLoteItinerarios } from './loteItinerarios';
import { generarPrecenso } from './precenso';
import { abrirCensoSiguiente, motivoNoTerminable, resumenCierre, terminarCenso } from './cicloCenso';
import { crearSesion } from './aPieDeCalle';

/** Un censo 2026 que llega hecho en Excel se cierra y abre el 2027. Todo SINTÉTICO, con las reglas del espacio real. */
beforeAll(() => {
  if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
});
const AHORA = '2026-12-26T10:00:00.000Z';
const VILLA = { nombre: 'Villa Sintética de Arriba', ine: '99001' };

async function censo2026() {
  let db = crearBaseEspacio('real', { persona: { nombre: 'Persona de Prueba', roles: ['coordinador'] }, calles: [], detalleCallejero: '', espacioId: 'real-villa', ahora: AHORA, incluirMedina: false });
  const o = { prefijo: 'real', porId: db.meta.espacioCreadoPorId!, ahora: AHORA, anioActual: 2026 };
  const m = altaMunicipio(db, { ...VILLA, provincia: 'Provincia Sintética', territorio: TERRITORIO_INICIAL }, o); db = m.db;
  const json = osmVillaSintetica(1);
  const l = leerOsmMunicipio(json, VILLA); if (!l.ok) throw new Error(l.motivo);
  db = aplicarCarga(db, m.municipioId, l, { archivo: 'villa.json', contenido: JSON.stringify(json), fuente: 'OpenStreetMap' }, o).db;
  const c = crearCampana(db, { municipioId: m.municipioId, anio: 2026, nombre: 'Censo 2026', clase: 'operativa', tipoOperativa: 'nuevo' }, o); db = c.db;
  const archivos = [];
  for (const k of ['IT1', 'IT2', 'IT3'] as const) {
    const r = crearItinerario(db, c.campanaId, { codigo: k }, o); db = r.db;
    archivos.push({ nombre: archivoItinerario(k), bytes: await libroItinerario(k), itinerarioId: r.itinerarioId });
  }
  const vacio = db;
  const lote = await prepararLoteItinerarios(db, c.campanaId, archivos, o.porId, false);
  expect(lote.archivos.flatMap((a) => (a.aplicable ? [] : a.avisos))).toEqual([]);
  return { vacio, db: lote.dbResultado!, id: c.campanaId, o };
}

describe('Ciclo del censo', () => {
  it('no se cierra sin los Excel de todos los itinerarios, ni sirve de referencia sin cerrar', async () => {
    const { vacio, db, id, o } = await censo2026();
    expect(motivoNoTerminable(vacio, id)).toMatch(/Suba antes/);
    expect(motivoNoTerminable(db, id)).toBeNull();
    expect(() => abrirCensoSiguiente(db, id, {}, o)).toThrow(/censo terminado/);
    const cerrado = terminarCenso(db, id);
    expect(censoTerminado(cerrado.campanas[id])).toBe(true);
    expect(censoTerminado(db.campanas[id])).toBe(false);
    expect(motivoNoTerminable(cerrado, id)).toMatch(/ya está terminado/);
  });

  it('avisa de las filas que no saldrán en la lista de calle', async () => {
    const { db, id } = await censo2026();
    const r = resumenCierre(db, id);
    expect(r.itinerarios).toBe(3);
    expect(r.filas).toBe(15);
    expect(r.conLocal + r.sinLocal.length).toBe(15);
    expect(r.sinLocal).toContainEqual(expect.objectContaining({ itinerario: 'IT3', motivo: 'no se reconoce la calle o el número' })); // «Calle Inexistente»
  });

  it('2027 tiene los mismos itinerarios, sin copiar nada de 2026, y cada local sale en un solo itinerario', async () => {
    const { db, id, o } = await censo2026();
    const cerrado = terminarCenso(db, id);
    const r = abrirCensoSiguiente(cerrado, id, {}, o);
    const c = r.db.campanas[r.campanaId];
    expect(c).toMatchObject({ anio: 2027, tipo: 'actualizacion', campanaReferenciaId: id });
    expect(itinerariosDe(r.db, c.id).map((x) => x.codigo)).toEqual(['IT1', 'IT2', 'IT3']);
    for (const k of ['locales', 'negocios', 'observaciones', 'ocupaciones', 'registros', 'vinculos', 'importaciones'] as const) expect(r.db[k]).toBe(cerrado[k]);
    expect(r.db.campanas[id]).toBe(cerrado.campanas[id]);
    expect(verificarEspacio(r.db, 'real')).toEqual([]);

    const listas = itinerariosDe(r.db, c.id).map((x) => generarPrecenso(r.db, c.id, x.id, { lotes: [], ahora: AHORA } as never));
    const locales = listas.flatMap((p) => p.partidas.map((x) => x.previo!.localId));
    expect(new Set(locales).size).toBe(locales.length); // Calle Real y Olmo están en IT1 y en IT2
    expect(locales).toHaveLength(resumenCierre(db, id).conLocal);
    expect(listas[0].partidas.map((x) => x.nombre)).toContain('BAR SINTÉTICO EL OLMO');
    // Se puede empezar en el móvil.
    expect(crearSesion(listas[0], c.nombre, AHORA).calles.length).toBeGreaterThan(0);
  });

  it('no abre dos veces el mismo año', async () => {
    const { db, id, o } = await censo2026();
    const r = abrirCensoSiguiente(terminarCenso(db, id), id, {}, o);
    expect(() => abrirCensoSiguiente(r.db, id, {}, o)).toThrow(/Ya existe el censo de 2027/);
  });
});
