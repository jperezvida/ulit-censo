// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import ExcelJS from 'exceljs';
import type { BaseDatos } from '../domain/db';
import { PERFIL_ITINERARIO_28 } from '../domain/xlsx/perfilesImportacion';
import { crearCampana } from '../domain/municipios';
import { itinerariosDe } from '../domain/campanaOperativa';
import { abrirCensoSiguiente, motivoNoTerminable, reabrirCenso, terminarCenso } from '../domain/cicloCenso';
import { generarPrecenso } from '../domain/precenso';
import { anadirNuevo, anotar, corregir, crearSesion, csvSesion, desmarcar, leerSesion, marcar, notaDe, type SesionCalle } from '../domain/aPieDeCalle';
import { anotacionesDeCalle, excelDeCalle, motivoNoEntregable } from '../domain/calleAOficina';
import { compararCampanas } from '../domain/estadisticas';
import { filasOficina } from '../domain/oficina';
import { indiceObservaciones, indiceOcupaciones } from '../domain/consultas';
import { verificarEspacio } from '../domain/espacios';
import { baseMunicipio, MUNICIPIOS_DISPONIBLES, prepararCalle, prepararExceles } from './censosReal';
import { diferencia } from './almacenSupabase';

/** De la calle a Oficina con callejero público y negocios INVENTADOS. */
beforeAll(() => {
  if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
});
const P = 'real-p-prueba';
const T = '2026-12-29T10:00:00.000Z'; // se empieza la calle de 2027 en los últimos días de 2026
const callejero = readFileSync('public/data/valladolid-callejero.json', 'utf8');

async function excel(filas: { num: number | string; nombre?: string; fachada?: number }[]) {
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Datos'); const cols = PERFIL_ITINERARIO_28.columnas;
  ws.addRow(cols.map((c) => c.cabecera));
  for (const f of filas) {
    const v: Record<string, unknown> = { fecha: new Date('2026-05-04T00:00:00Z'), municipio: 'VALLADOLID', cp: '47001', direccion: 'Calle de Santiago', numero: f.num,
      vacio: f.nombre ? 0 : 1, nombre: f.nombre, fachada: f.fachada };
    ws.addRow(cols.map((c) => v[c.clave] ?? null));
  }
  return new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}

let db27: BaseDatos;
let c26 = '';
let c27 = '';
let sesion: SesionCalle;
beforeAll(async () => {
  const b = baseMunicipio(MUNICIPIOS_DISPONIBLES[0], { json: JSON.parse(callejero), texto: callejero }, 'real-municipio-47186', { id: P, nombre: 'Persona de Prueba' });
  const c = crearCampana(b.db, { municipioId: b.municipioId, anio: 2026, nombre: 'Censo 2026', clase: 'operativa', tipoOperativa: 'nuevo' }, { prefijo: 'real', porId: P });
  c26 = c.campanaId;
  const [p] = await prepararExceles(c.db, c26, P, [{ nombre: 'IT1.xlsx', codigo: 'IT1', bytes: await excel([
    { num: 1, nombre: 'Bar Inventado' }, { num: '3B', nombre: 'Moda Inventada' }, { num: 5, nombre: 'Kiosco Inventado' }, { num: 7, fachada: 6 }, { num: 9, nombre: 'Libros Inventados' },
  ]) }]);
  const s = abrirCensoSiguiente(terminarCenso(p.analisis!.lote.dbResultado!, c26), c26, {}, { prefijo: 'real', porId: P });
  db27 = s.db; c27 = s.campanaId;
  const it = itinerariosDe(db27, c27)[0];
  sesion = crearSesion(generarPrecenso(db27, c27, it.id, { lotes: [], ahora: T }), 'Censo 2027', T);
});
const de = (nombre: string) => sesion.items.find((x) => x.nombre === nombre)!.id;
const vacio = () => sesion.items.find((x) => x.previoVacio)!.id;

/** Todo revisado: uno sigue, uno cambia, uno cierra, uno no existe, el vacío sigue vacío y hay dos nuevos. */
function recorrida() {
  let s = marcar(sesion, de('Bar Inventado'), { tipo: 'esta' }, T);
  s = anotar(s, de('Bar Inventado'), '  Cierra por   obras en enero ', T);
  s = marcar(s, de('Moda Inventada'), { tipo: 'otro', nombre: 'Zapatos Inventados', telefono: '600000000' }, T);
  s = marcar(s, de('Kiosco Inventado'), { tipo: 'no-existe' }, T);
  s = marcar(s, vacio(), { tipo: 'esta' }, T);
  s = marcar(s, de('Libros Inventados'), { tipo: 'vacio', fachadaM: 4.5, superficieM2: 60, refCatastral: '1234567AB1234N' }, T);
  const calleId = s.calles[0].calleId;
  s = anadirNuevo(s, { calleId, numero: 11, tipo: 'negocio', nombre: 'Flores Inventadas', nota: 'Abre solo por la mañana' }, T).sesion;
  return anadirNuevo(s, { calleId, numero: null, tipo: 'vacio', fachadaM: 3 }, T).sesion;
}

describe('De la calle a Oficina', () => {
  it('no se pasa a medias, ni a otro censo, ni a uno terminado', () => {
    expect(sesion.items).toHaveLength(5);
    expect(motivoNoEntregable(db27, sesion)).toBe('Quedan 5 por revisar en la calle.');
    expect(motivoNoEntregable(db27, recorrida())).toBeNull();
    expect(motivoNoEntregable(db27, { ...recorrida(), campanaId: 'otra' })).toMatch(/otro censo/);
    expect(motivoNoEntregable(db27, { ...recorrida(), campanaId: c26, itinerarioId: itinerariosDe(db27, c26)[0].id })).toMatch(/está terminado/);
  });

  it('entra con las mismas reglas que un Excel, conserva las notas y no toca el año anterior', async () => {
    const s = recorrida();
    const paso = await prepararCalle(db27, P, s);
    const db = paso.analisis!.lote.dbResultado!;
    expect(verificarEspacio(db, 'real')).toEqual([]);
    const imp = Object.values(db.importaciones).find((i) => i.campanaId === c27)!;
    const filas = Object.values(db.registros).filter((r) => r.importacionId === imp.id).sort((a, b) => a.fila - b.fila);
    const dato = (r: (typeof filas)[number], clave: string) => r.datos[PERFIL_ITINERARIO_28.columnas.find((c) => c.clave === clave)!.cabecera];
    expect(filas.map((r) => [dato(r, 'numero'), dato(r, 'nombre') || 'vacío', !!r.exclusion])).toEqual([
      ['1', 'Bar Inventado', false], ['3B', 'Zapatos Inventados', false], ['5', 'Kiosco Inventado', true], ['7', 'vacío', false],
      ['9', 'vacío', false], ['11', 'Flores Inventadas', false], ['S/N', 'vacío', false],
    ]);
    expect(filas[2].exclusion).toMatchObject({ motivo: 'Comprobado en la calle: no existe', porId: P });
    expect(filas.slice(0, 6).every((r) => dato(r, 'cp') === '47001')).toBe(true);
    expect(anotacionesDeCalle(filas[0])).toEqual([{ titulo: 'Nota de la calle', valor: 'Cierra por obras en enero' }]);
    expect(anotacionesDeCalle(filas[1]).map((a) => a.valor)).toEqual(['600000000', 'Moda Inventada']);
    expect(anotacionesDeCalle(filas[4]).map((a) => a.valor)).toEqual(['60', '1234567AB1234N', 'Libros Inventados']);
    // Solo se añade: ningún dato guardado cambia (salvo el contador interno de la raíz).
    const antes = new Set(diferencia(null, db27).map((x) => `${x.c}/${x.id}`));
    expect(diferencia(db27, db).filter((x) => x.c !== '_raiz' && antes.has(`${x.c}/${x.id}`))).toEqual([]);
    // Oficina: antes, los de 2026 «sin visitar» con su nombre; después, solo lo que ha llegado de la calle.
    const oficina = (x: BaseDatos) => filasOficina(x, c27, { obs: indiceObservaciones(x), ocu: indiceOcupaciones(x) });
    expect(oficina(db27).map((f) => [f.nombre, f.situacion])).toContainEqual(['Moda Inventada', 'pendiente-visita']);
    expect(oficina(db27)).toHaveLength(5);
    expect(oficina(db).map((f) => f.situacion)).toEqual(Array(6).fill('registrado'));
    // Análisis: la calle es la misma aunque 2026 llegara por Excel sin recorrido declarado; no es una ampliación.
    const cmp = compararCampanas(db, c26, c27);
    expect([cmp.comparables.length, cmp.ampliacion.length, cmp.anterior.locales, cmp.posteriorComparable.locales]).toEqual([1, 0, 5, 6]);
    expect([cmp.aperturas, cmp.cierres]).toEqual([0, 0]); // sin correspondencia confirmada no se interpreta
    expect(motivoNoEntregable(db, s)).toBe('IT1 ya está en Oficina.');
    expect(motivoNoTerminable(db27, c27)).toMatch(/Pasa antes a Oficina/);
    expect(motivoNoTerminable(db, c27)).toBeNull();
  });

  it('la categoría solo consta si se eligió en la calle; la del año anterior queda como referencia', () => {
    const s = corregir(marcar(recorrida(), de('Bar Inventado'), { tipo: 'esta' }, T), de('Bar Inventado'), { numero: 13 }, T);
    const con = { ...s, items: s.items.map((x) => (x.nombre === 'Bar Inventado' ? { ...x, categoria: 'Bares' } : x)) };
    const { hoja } = excelDeCalle(db27, con, P);
    const col = (t: string) => hoja.columnas.findIndex((c) => c.cabecera === t);
    const fila = hoja.filas.find((f) => f.includes('Bar Inventado'))!;
    expect(fila[col('Categoría en la lista')]).toBe('Bares');
    expect(fila[col(PERFIL_ITINERARIO_28.columnas.find((c) => c.clave === 'actividad')!.cabecera)]).toBeUndefined();
    expect(fila[col(PERFIL_ITINERARIO_28.columnas.find((c) => c.clave === 'numero')!.cabecera)]).toBe('13');
  });

  it('las notas sobreviven a cambiar la marca, salen en el CSV y un archivo con notas dañadas no se abre', () => {
    const id = de('Bar Inventado');
    let s = anotar(sesion, id, 'Preguntar al lado', T);
    s = desmarcar(marcar(s, id, { tipo: 'vacio' }, T), id, T);
    expect(notaDe(s, id)).toBe('Preguntar al lado');
    expect(csvSesion(s)).toContain('Preguntar al lado');
    expect(csvSesion(s)).toContain('3B');
    expect(anotar(s, id, 'Preguntar al lado', T)).toBe(s);
    expect(notaDe(anotar(s, id, '', T), id)).toBe('');
    expect(leerSesion(JSON.stringify(s)).ok).toBe(true);
    expect(leerSesion(JSON.stringify({ ...s, notas: { [id]: { a: 1 } } })).ok).toBe(false);
  });
});

describe('Reabrir un censo terminado', () => {
  it('exige motivo, lo deja escrito y no cambia nada más', () => {
    expect(() => reabrirCenso(db27, c26, '  ya ', { porId: P })).toThrow(/por qué/);
    expect(() => reabrirCenso(db27, c27, 'Corregir un número', { porId: P })).toThrow(/no está terminado/);
    const db = reabrirCenso(db27, c26, 'Corregir  un número', { porId: P, ahora: T });
    expect(diferencia(db27, db).map((x) => `${x.c}/${x.id}`)).toEqual([`campanas/${c26}`]);
    expect(db.campanas[c26].estados.validacion).toBe('pendiente');
    expect(db.campanas[c26].reaperturas).toEqual([{ porId: P, fecha: T, motivo: 'Corregir un número' }]);
    const otra = reabrirCenso(terminarCenso(db, c26), c26, 'Otra corrección', { porId: P, ahora: T });
    expect(otra.campanas[c26].reaperturas).toHaveLength(2);
  });
});
