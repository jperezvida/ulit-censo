// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { osmVillaSintetica } from '../data/callejeroSintetico';
import { crearBaseEspacio, PREFIJO } from './espacios';
import { altaMunicipio, crearCampana, TERRITORIO_INICIAL } from './municipios';
import { aplicarCarga } from './callejeros';
import { leerOsmMunicipio } from './fuentesCallejero';
import { crearItinerario } from './campanaOperativa';
import { actualizarTramo, alternarCalle } from './itinerarios';
import { capaDesdeJSON } from './radarOverture';
import {
  ambitoPrecenso, consultaOverpassNegocios, csvPrecenso, generarPrecenso, leerOverpassNegocios, partirDireccion,
  puntosOverture, rectanguloAmbito, resumenPrecenso, type LoteFuente,
} from './precenso';
import type { BaseDatos } from './db';
import type { Id } from './types';

/**
 * Precenso con datos SINTÉTICOS (Villa Sintética, en mitad del Atlántico): censo anterior + OSM + Overture
 * cruzados con las calles planificadas de un itinerario. Nunca escribe en el censo.
 */
const P = PREFIJO.ensayo;
const AHORA = '2026-12-18T00:00:00.000Z';
const VILLA = { nombre: 'Villa Sintética de Arriba', ine: '99001' };
const V = 10.0;
const L = -30.0;

/** Construye un local del censo anterior (observación + ocupación) directamente, como lo deja el importador. */
function localPrevio(db: BaseDatos, campanaId: Id, calleId: Id, n: number, numero: number, negocio: string | null, fachada?: number): BaseDatos {
  const localId = `${P}-loc-pre-${n}`;
  const negocioId = negocio ? `${P}-neg-pre-${n}` : null;
  return {
    ...db,
    locales: { ...db.locales, [localId]: { id: localId, municipioId: db.campanas[campanaId].municipioId, direcciones: [{ calleId, numero, desdeCampanaId: campanaId }], estado: 'activo', procedencia: 'importado' } as BaseDatos['locales'][string] },
    ...(negocioId ? { negocios: { ...db.negocios, [negocioId]: { id: negocioId, nombre: negocio!, procedencia: 'importado' } as BaseDatos['negocios'][string] } } : {}),
    ocupaciones: { ...db.ocupaciones, [`${P}-ocu-pre-${n}`]: { id: `${P}-ocu-pre-${n}`, localId, negocioId, desdeCampanaId: campanaId, hastaCampanaId: campanaId, orden: n, ...(fachada ? { metrosFachada: fachada } : {}) } },
    observaciones: { ...db.observaciones, [`${P}-obs-pre-${n}`]: { id: `${P}-obs-pre-${n}`, campanaId, localId, calleId, fuente: 'importacion', tipo: negocio ? 'confirmado' : 'vacio', datos: { numero, vacio: !negocio, negocioId } } as BaseDatos['observaciones'][string] },
  };
}

function escenario({ conAnterior = true } = {}) {
  let db = crearBaseEspacio('ensayo', { persona: { nombre: 'Persona de Prueba', roles: ['coordinador'] }, calles: [], detalleCallejero: '', espacioId: 'precenso', ahora: AHORA, incluirMedina: false });
  const o = { prefijo: P, porId: db.meta.espacioCreadoPorId!, ahora: AHORA, anioActual: 2026 };
  const m = altaMunicipio(db, { ...VILLA, provincia: 'Provincia Sintética', territorio: TERRITORIO_INICIAL }, o);
  db = m.db;
  const json = osmVillaSintetica(1);
  const l = leerOsmMunicipio(json, VILLA);
  if (!l.ok) throw new Error(l.motivo);
  db = aplicarCarga(db, m.municipioId, l, { archivo: 'villa.json', contenido: JSON.stringify(json), fuente: 'OpenStreetMap (Overpass API)' }, o).db;
  const calle = (nombre: string) => Object.values(db.calles).find((c) => c.nombre === nombre)!.id;
  const olmo = calle('Calle del Olmo');
  const real = calle('Calle Real');
  const peatonal = calle('Calle Peatonal Mayor');
  let refId: Id | undefined;
  if (conAnterior) {
    const h = crearCampana(db, { municipioId: m.municipioId, anio: 2025, nombre: 'Censo 2025', clase: 'historica' }, o);
    db = h.db;
    refId = h.campanaId;
    db = localPrevio(db, refId, olmo, 1, 1, 'Bar El Olmo', 6);
    db = localPrevio(db, refId, olmo, 2, 3, null, 4);
    db = localPrevio(db, refId, olmo, 3, 4, 'Farmacia Sintética');
    db = localPrevio(db, refId, real, 4, 7, 'Mercería Impar'); // acera impar: fuera del tramo (solo pares)
    db = localPrevio(db, refId, peatonal, 5, 2, 'Tienda Peatonal'); // calle fuera del itinerario
  }
  const c = crearCampana(db, { municipioId: m.municipioId, anio: 2026, nombre: 'Censo 2026', clase: 'operativa', tipoOperativa: conAnterior ? 'actualizacion' : 'nuevo', ...(refId ? { campanaReferenciaId: refId } : {}) }, o);
  db = c.db;
  const it = crearItinerario(db, c.campanaId, { codigo: 'IT1' }, o);
  db = it.db;
  db = alternarCalle(db, it.itinerarioId, olmo).db;
  db = alternarCalle(db, it.itinerarioId, real).db;
  db = actualizarTramo(db, it.itinerarioId, real, { acera: 'par' });
  return { db, campanaId: c.campanaId, itId: it.itinerarioId, olmo, real, peatonal, munId: m.municipioId };
}

const nodo = (id: number, lat: number, lon: number, tags: Record<string, string>) => ({ type: 'node', id, lat, lon, tags });
/** Exportación de Overpass SINTÉTICA alrededor de las calles de Villa Sintética. */
const OVERPASS = {
  version: 0.6, generator: 'Overpass API (SINTÉTICO)',
  elements: [
    nodo(1, V + 0.0021, L + 0.0025, { amenity: 'bar', name: 'Bar el Olmo', 'addr:street': 'Calle del Olmo', 'addr:housenumber': '1' }),
    nodo(2, V + 0.00205, L + 0.004, { shop: 'mobile_phone', name: 'Movistar', brand: 'Movistar' }), // sin dirección: por posición
    nodo(3, V + 0.0021, L + 0.0035, { shop: 'vacant', 'addr:street': 'Calle del Olmo', 'addr:housenumber': '3' }),
    nodo(4, V + 0.006, L + 0.00205, { shop: 'bakery', name: 'Panadería Impar', 'addr:street': 'Calle Real', 'addr:housenumber': '5' }), // otra acera
    nodo(5, V + 0.008, L + 0.00195, { shop: 'shoes', name: 'Zapatería Par', 'addr:street': 'C/ Real', 'addr:housenumber': '6' }),
    nodo(6, V + 0.007, L + 0.005, { shop: 'clothes', name: 'Moda Peatonal', 'addr:street': 'Calle Peatonal Mayor', 'addr:housenumber': '9' }), // otra calle
    nodo(7, V + 0.018, L + 0.018, { shop: 'florist', name: 'Flores Lejanas' }), // lejos de todo
    nodo(8, V + 0.0019, L + 0.0045, { amenity: 'cafe', name: 'Café Nuevo', 'addr:street': 'Calle del Olmo', 'addr:housenumber': '3' }),
    nodo(9, V + 0.002, L + 0.003, { highway: 'bus_stop', name: 'Parada' }), // no es un establecimiento
    { type: 'way', id: 10, center: { lat: V + 0.0055, lon: L + 0.0055 }, tags: { amenity: 'restaurant', name: 'Mesón de la Plaza' } }, // en una plaza fuera del itinerario
    nodo(11, V + 0.0021, L + 0.0075, { 'disused:shop': 'butcher', 'addr:street': 'Calle del Olmo', 'addr:housenumber': '12' }),
  ],
};
const OVERTURE = {
  __fuente: { release: '2026-11-18.0' },
  lugares: [
    { id: '0123456789abcdef0001', n: 'BAR EL OLMO', d: 'Calle del Olmo, 1', c: 0.9, e: 'open', k: 'bar', h: [], w: [], s: [], f: [['meta', '2026-10-01']], p: [V + 0.00208, L + 0.00252] },
    { id: '0123456789abcdef0002', n: 'Óptica Cerrada', d: 'Calle del Olmo 8', c: 0.8, e: 'permanently_closed', k: 'optician', h: [], w: [], s: [], f: [], p: [V + 0.0021, L + 0.006] },
    { id: '0123456789abcdef0003', n: 'Movistar Villa', d: '', c: 0.7, e: 'open', k: 'mobile_phone_store', h: [], w: ['https://tienda.example'], s: [], f: [], p: [V + 0.00203, L + 0.00402], m: 'Movistar' },
  ],
};

function lotes(): LoteFuente[] {
  const osm = leerOverpassNegocios(JSON.stringify(OVERPASS));
  if (!osm.ok) throw new Error(osm.motivo);
  const capa = capaDesdeJSON(OVERTURE)!;
  return [
    { fuente: 'osm', descripcion: 'Exportación sintética', archivo: 'osm.json', puntos: osm.puntos },
    { fuente: 'overture', descripcion: 'Overture sintético', puntos: puntosOverture(capa) },
  ];
}

describe('Precenso · preparación de la salida a calle', () => {
  it('ámbito: calles planificadas con su acera, en orden, y rectángulo con margen', () => {
    const e = escenario();
    const a = ambitoPrecenso(e.db, e.itId);
    expect(a.origen).toBe('tramos');
    expect(a.calles.map((c) => [c.nombre, c.acera])).toEqual([['Calle del Olmo', 'ambas'], ['Calle Real', 'par']]);
    expect(a.calles[0].lineas).toHaveLength(2);
    const r = rectanguloAmbito(a)!;
    expect(r[0]).toBeLessThan(L + 0.002);
    expect(r[3]).toBeGreaterThan(V + 0.012);
    const q = consultaOverpassNegocios(r);
    expect(q).toContain(`(${r[1]},${r[0]},${r[3]},${r[2]})`);
    expect(q).toContain('nwr["shop"]');
    expect(q).toContain('disused:shop');
    expect(q).toMatch(/out center tags;$/);
  });

  it('lee la exportación de Overpass y descarta lo que no es un establecimiento', () => {
    const r = leerOverpassNegocios(JSON.stringify(OVERPASS));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.leidos).toBe(11);
    expect(r.omitidos).toBe(1); // la parada de autobús
    const vacio = r.puntos.find((p) => p.ref === 'node/3')!;
    expect(vacio).toMatchObject({ nombre: 'Local vacío', vacio: true, categoria: 'Local vacío', numero: '3' });
    expect(r.puntos.find((p) => p.ref === 'node/11')).toMatchObject({ vacio: true, categoria: 'Local vacío (antes butcher)' });
    expect(r.puntos.find((p) => p.ref === 'way/10')!.coord).toEqual([L + 0.0055, V + 0.0055]);
    expect(r.puntos.find((p) => p.ref === 'node/2')).toMatchObject({ marca: 'Movistar', categoria: 'Telefonía' });
    expect(leerOverpassNegocios('no es json')).toMatchObject({ ok: false });
    expect(leerOverpassNegocios('{"a":1}')).toMatchObject({ ok: false });
  });

  it('cruza censo anterior + OSM + Overture sin mezclar calles ni aceras', () => {
    const e = escenario();
    const antes = JSON.stringify(e.db);
    const p = generarPrecenso(e.db, e.campanaId, e.itId, { ahora: AHORA, lotes: lotes() });
    expect(JSON.stringify(e.db)).toBe(antes); // nunca escribe
    const por = (nombre: string) => p.partidas.find((x) => x.nombre === nombre);

    // Bar del censo anterior, publicado por OSM y por Overture: una sola partida con tres orígenes.
    const bar = por('Bar El Olmo')!;
    expect(bar).toMatchObject({ numero: 1, lado: 'impar', situacion: 'sigue-probable', ubicacion: 'censo', previo: { vacio: false, metrosFachada: 6 } });
    expect(bar.origenes.map((o) => o.fuente).sort()).toEqual(['censo-anterior', 'osm', 'overture']);

    // Vacío anterior en el 3 + «shop=vacant» en el 3: misma partida. El café nuevo en el 3 queda aparte, con aviso.
    const vacio = p.partidas.find((x) => x.situacion === 'vacio-anterior')!;
    expect(vacio).toMatchObject({ numero: 3, previo: { vacio: true, metrosFachada: 4 } });
    expect(vacio.origenes.map((o) => o.fuente)).toEqual(['censo-anterior', 'osm']);
    const cafe = por('Café Nuevo')!;
    expect(cafe).toMatchObject({ situacion: 'posible-nuevo', numero: 3, confianza: 'alta' });
    expect(cafe.notas.join(' ')).toMatch(/estaba vacío/);

    // La farmacia no aparece en fuentes abiertas: «sin rastro», que NO es «cerrada».
    expect(por('Farmacia Sintética')).toMatchObject({ situacion: 'sin-rastro', numero: 4 });

    // Movistar sin dirección: situado por su posición; OSM y Overture se fusionan por la marca.
    const movistar = por('Movistar')!;
    expect(movistar).toMatchObject({ ubicacion: 'posicion', situacion: 'posible-nuevo', numero: null, lado: 'sin-numero', marca: 'Movistar', web: 'https://tienda.example' });
    expect(movistar.origenes.map((o) => o.fuente)).toEqual(['osm', 'overture']);

    // Calle Real solo pares: la zapatería del 6 entra; la panadería del 5 y la mercería del 7, no.
    expect(por('Zapatería Par')).toMatchObject({ calleId: e.real, numero: 6, lado: 'par' });
    expect(por('Panadería Impar')).toBeUndefined();
    expect(por('Mercería Impar')).toBeUndefined();
    // Otra calle, plaza fuera del itinerario, lejos, cerrado: fuera, contados.
    expect(por('Moda Peatonal')).toBeUndefined();
    expect(por('Tienda Peatonal')).toBeUndefined();
    expect(por('Mesón de la Plaza')).toBeUndefined();
    expect(por('Flores Lejanas')).toBeUndefined();
    expect(por('Óptica Cerrada')).toBeUndefined();
    expect(p.descartes).toEqual({ otraCalle: 2, otraAcera: 1, sinUbicar: 1, cerrados: 1 });

    // Local en desuso publicado por OSM en el 12: posible vacío.
    expect(p.partidas.find((x) => x.numero === 12)).toMatchObject({ situacion: 'posible-vacio' });

    // Orden de recorrido: Olmo (impares, pares, sin número) y después Real.
    expect(p.partidas.map((x) => `${x.calleId === e.olmo ? 'O' : 'R'}${x.numero ?? 'sn'}`)).toEqual(['O1', 'O3', 'O3', 'O4', 'O12', 'Osn', 'R6']);
    const r = resumenPrecenso(p);
    expect(r.porSituacion).toEqual({ 'sigue-probable': 1, 'sin-rastro': 1, 'vacio-anterior': 1, 'posible-nuevo': 3, 'posible-vacio': 1 });
    expect(r.porCalle.map((c) => c.partidas)).toEqual([6, 1]);
    expect(p.fuentes.map((f) => [f.fuente, f.usados])).toEqual([['censo-anterior', 3], ['osm', 6], ['overture', 2]]);
  });

  it('censo nuevo (sin campaña de referencia): todo lo publicado es «posible negocio»', () => {
    const e = escenario({ conAnterior: false });
    const p = generarPrecenso(e.db, e.campanaId, e.itId, { ahora: AHORA, lotes: lotes() });
    expect(p.censoAnterior).toBeNull();
    expect(p.partidas.every((x) => x.ubicacion !== 'censo')).toBe(true);
    expect(p.partidas.filter((x) => x.situacion === 'posible-nuevo').map((x) => x.nombre).sort()).toEqual(['Bar el Olmo', 'Café Nuevo', 'Movistar', 'Zapatería Par']);
    expect(p.partidas.filter((x) => x.situacion === 'posible-vacio')).toHaveLength(2);
  });

  it('sin tramos usa las calles con locales del Excel del itinerario; sin nada, ámbito vacío', () => {
    const e = escenario();
    let db = { ...e.db, itinerarios: { ...e.db.itinerarios, [e.itId]: { ...e.db.itinerarios[e.itId], tramos: [] } } };
    expect(ambitoPrecenso(db, e.itId).origen).toBe('vacio');
    db = { ...db, observaciones: { ...db.observaciones, 'obs-x': { id: 'obs-x', campanaId: e.campanaId, localId: null, calleId: e.real, fuente: 'importacion', tipo: 'confirmado', itinerarioId: e.itId, datos: { numero: 6, vacio: false } } as BaseDatos['observaciones'][string] } };
    const a = ambitoPrecenso(db, e.itId);
    expect(a.origen).toBe('observaciones');
    expect(a.calles.map((c) => [c.nombre, c.acera])).toEqual([['Calle Real', 'ambas']]);
    const p = generarPrecenso(db, e.campanaId, e.itId, { ahora: AHORA, lotes: lotes() });
    expect(p.partidas.map((x) => x.nombre).sort()).toEqual(['Mercería Impar', 'Panadería Impar', 'Zapatería Par']);
  });

  it('CSV con columnas para anotar en calle y sin fórmulas', () => {
    const e = escenario();
    const ls = lotes();
    ls[0].puntos.push({ fuente: 'osm', ref: 'node/99', nombre: '=HYPERLINK("x")', categoria: 'Bar', calle: 'Calle del Olmo', numero: '21', coord: [L + 0.008, V + 0.0021] });
    const csv = csvPrecenso(generarPrecenso(e.db, e.campanaId, e.itId, { ahora: AHORA, lotes: ls }));
    expect(csv.startsWith('\uFEFFItinerario;Calle;Acera;Número;Nombre')).toBe(true);
    expect(csv).toContain('En calle: estado;En calle: nombre;En calle: fachada (m)');
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain('IT1;Calle del Olmo;Impar;1;Bar El Olmo;Bar;;En el censo anterior y en fuentes abiertas;alta;Censo anterior + OpenStreetMap + Overture Maps;Bar El Olmo;6;');
  });

  it('vía publicada que no está en el callejero: se sitúa por posición pero sin trasladar su número', () => {
    const e = escenario({ conAnterior: false });
    const lote: LoteFuente = { fuente: 'osm', descripcion: 'x', puntos: [
      { fuente: 'osm', ref: 'node/1', nombre: 'Banco de la Plaza', categoria: 'Banco', calle: 'Plaza de los Fueros', numero: '23', coord: [L + 0.004, V + 0.00215] },
      { fuente: 'osm', ref: 'node/2', nombre: 'Kiosko Olmo', categoria: 'Quiosco', calle: 'C. del Olmoo', numero: '15', coord: [L + 0.007, V + 0.00215] },
    ] };
    const p = generarPrecenso(e.db, e.campanaId, e.itId, { ahora: AHORA, lotes: [lote] });
    const banco = p.partidas.find((x) => x.nombre === 'Banco de la Plaza')!;
    expect(banco).toMatchObject({ calleId: e.olmo, numero: null, confianza: 'baja', ubicacion: 'posicion' });
    expect(banco.notas[0]).toMatch(/Plaza de los Fueros», nº 23, vía que no está en el callejero/);
    // «C. del Olmoo» es la misma calle mal escrita: conserva el número.
    expect(p.partidas.find((x) => x.nombre === 'Kiosko Olmo')).toMatchObject({ calleId: e.olmo, numero: 15, confianza: 'media' });
    expect(p.viasDesconocidas).toEqual([{ nombre: 'C. del Olmoo', veces: 1 }, { nombre: 'Plaza de los Fueros', veces: 1 }]);
  });

  it('dirección de Overture: calle y número', () => {
    expect(partirDireccion('Calle Labradores, 3')).toEqual({ calle: 'Calle Labradores', numero: '3' });
    expect(partirDireccion('C. Labradores 12B')).toEqual({ calle: 'C. Labradores', numero: '12B' });
    expect(partirDireccion('Plaza Mayor de la Hispanidad, nº 4')).toEqual({ calle: 'Plaza Mayor de la Hispanidad', numero: '4' });
    expect(partirDireccion('Calle Padilla s/n')).toEqual({ calle: 'Calle Padilla', numero: 's/n' });
    expect(partirDireccion('Calle sin número')).toEqual({ calle: 'Calle sin número' });
    expect(partirDireccion('')).toEqual({});
    expect(partirDireccion('C. Padilla, 16, 2ºIzq')).toEqual({ calle: 'C. Padilla', numero: '16' });
    expect(partirDireccion('Calle Simón Ruiz, 17, 1')).toEqual({ calle: 'Calle Simón Ruiz', numero: '17' });
    expect(partirDireccion('Calle Gamazo, 18 Bajo')).toEqual({ calle: 'Calle Gamazo', numero: '18' });
    expect(partirDireccion('Cl. Padilla, Nº')).toEqual({ calle: 'Cl. Padilla' });
  });
});
