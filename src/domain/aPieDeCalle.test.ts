import { describe, expect, it } from 'vitest';
import type { PartidaPrecenso, Precenso } from './precenso';
import {
  GRUPOS_CATEGORIA, anadirNuevo, borrarNuevo, buscarCategorias, buscarEnSesion, corregir, crearSesion, csvSesion, desmarcar, editarNuevo, filasCalle, filasDe, ladosDe,
  leerSesion, marcar, numeroSugerido, progreso, telefonoValido, terminarCalle,
} from './aPieDeCalle';

// Datos sintéticos: «Villa Sintética», calles y negocios inventados.
const partida = (id: string, calleId: string, numero: number | null, nombre: string, extra: Partial<PartidaPrecenso> = {}): PartidaPrecenso => ({
  id, calleId, numero, lado: numero === null ? 'sin-numero' : numero % 2 ? 'impar' : 'par', nombre, situacion: 'posible-nuevo',
  ubicacion: 'direccion', confianza: 'alta', origenes: [], notas: [], ...extra,
});
const PRE: Precenso = {
  formato: 'ulit-censo/precenso', version: 1, campanaId: 'c-2026', itinerarioId: 'it-1', codigo: 'IT1', municipio: 'Villa Sintética',
  generado: '2026-12-18T08:00:00.000Z',
  ambito: { origen: 'tramos', calles: [
    { calleId: 'olmo', nombre: 'Calle del Olmo', acera: 'ambas', longitudM: 200 },
    { calleId: 'roble', nombre: 'Calle del Roble', acera: 'impar', longitudM: 100 },
  ] },
  censoAnterior: null, fuentes: [],
  partidas: [
    partida('p1', 'olmo', 3, 'Tienda Telefonía Uno', { marca: 'Telefonía Uno', categoria: 'Electrónica y telefonía' }),
    partida('p2', 'olmo', 5, 'Bar Sintético'),
    partida('p3', 'olmo', 4, 'Papelería Ficticia', { confianza: 'baja' }),
    partida('p4', 'roble', 7, 'Panadería Inventada', { situacion: 'vacio-anterior', previo: { localId: 'l9', vacio: true, metrosFachada: 5 } }),
  ],
  descartes: { otraCalle: 0, otraAcera: 0, sinUbicar: 0, cerrados: 0 }, viasDesconocidas: [],
};
const T0 = '2026-12-18T09:00:00.000Z';
const T1 = '2026-12-18T09:05:00.000Z';
const T2 = '2026-12-18T09:10:00.000Z';
const sub = GRUPOS_CATEGORIA.find((g) => g.subgrupos.length)!.subgrupos[0];

describe('A pie de calle', () => {
  it('crea la sesión desde la profase, con calles en orden y aceras planificadas', () => {
    const s = crearSesion(PRE, 'Censo 2026', T0);
    expect(s.formato).toBe('ulit-censo/a-pie-de-calle');
    expect(s.calles.map((c) => [c.calleId, c.orden])).toEqual([['olmo', 1], ['roble', 2]]);
    expect(s.items.find((x) => x.id === 'p3')?.dudoso).toBe(true);
    expect(s.items.find((x) => x.id === 'p4')).toMatchObject({ previoVacio: true, metrosPrevios: 5 });
    expect(ladosDe(s, 'olmo')).toEqual(['impar', 'par']);
    expect(ladosDe(s, 'roble')).toEqual(['impar']);
    expect(filasDe(s, 'olmo', 'impar').map((f) => f.numero)).toEqual([3, 5]);
    expect(progreso(s)).toMatchObject({ total: 4, revisados: 0, nuevos: 0 });
  });

  it('marca «está», «otro negocio», «vacío» y «no existe», y se puede volver a pendiente', () => {
    let s = crearSesion(PRE, 'Censo 2026', T0);
    s = marcar(s, 'p1', { tipo: 'esta' }, T1);
    s = marcar(s, 'p2', { tipo: 'otro', nombre: '  Cafetería   Nueva ', categoria: sub, telefono: 'tel 600 11 22 33' }, T1);
    s = marcar(s, 'p3', { tipo: 'no-existe' }, T1);
    s = marcar(s, 'p4', { tipo: 'vacio', fachadaM: 6.54, superficieM2: 80, refCatastral: '1234567ab1234n0001xy' }, T1);
    expect(s.marcas.p2.resultado).toEqual({ tipo: 'otro', nombre: 'Cafetería Nueva', categoria: sub, telefono: '600 11 22 33' });
    expect(s.marcas.p4.resultado).toEqual({ tipo: 'vacio', fachadaM: 6.5, superficieM2: 80, refCatastral: '1234567AB1234N0001XY' });
    expect(progreso(s)).toMatchObject({ revisados: 4, esta: 1, otro: 1, vacio: 1, 'no-existe': 1 });
    expect(s.actualizado).toBe(T1);
    // «Otro negocio» sin nombre no se guarda.
    expect(marcar(s, 'p1', { tipo: 'otro', nombre: '   ' }, T2)).toBe(s);
    // Un id que no está en la lista no hace nada.
    expect(marcar(s, 'zzz', { tipo: 'esta' }, T2)).toBe(s);
    s = desmarcar(s, 'p3', T2);
    expect(s.marcas.p3).toBeUndefined();
    expect(progreso(s).revisados).toBe(3);
  });

  it('corrige nombre, número (cambia de acera) y categoría de un negocio que sí está', () => {
    let s = crearSesion(PRE, 'Censo 2026', T0);
    s = corregir(s, 'p1', { nombre: 'Telefonía Uno Centro', numero: 6, categoria: sub }, T1);
    expect(s.marcas.p1).toMatchObject({ resultado: { tipo: 'esta' }, correccion: { nombre: 'Telefonía Uno Centro', numero: 6, categoria: sub } });
    expect(filasDe(s, 'olmo', 'impar').map((f) => f.numero)).toEqual([5]);
    expect(filasDe(s, 'olmo', 'par').map((f) => f.numero)).toEqual([4, 6]);
    // Una categoría que no es de la clasificación se ignora.
    const s2 = corregir(s, 'p2', { categoria: { id: 'inventada', nombre: 'X' } }, T1);
    expect(s2.marcas.p2).toEqual({ resultado: { tipo: 'esta' }, fecha: T1 });
    // Volver a marcar «está» conserva la corrección.
    expect(marcar(s, 'p1', { tipo: 'esta' }, T2).marcas.p1.correccion?.numero).toBe(6);
  });

  it('anota negocios y locales vacíos nuevos, con número sugerido, y los edita o borra', () => {
    let s = crearSesion(PRE, 'Censo 2026', T0);
    expect(numeroSugerido(s, 'olmo', 'impar')).toBe(1);
    s = marcar(s, 'p2', { tipo: 'esta' }, T1);
    expect(numeroSugerido(s, 'olmo', 'impar')).toBe(7);
    const r = anadirNuevo(s, { calleId: 'olmo', numero: 7, tipo: 'negocio', nombre: 'Floristería Imaginaria', categoria: sub, telefono: '+34 699 000 111' }, T2);
    expect(r.id).toBeTruthy();
    s = r.sesion;
    expect(numeroSugerido(s, 'olmo', 'impar')).toBe(9);
    expect(filasDe(s, 'olmo', 'impar').map((f) => (f.clase === 'nuevo' ? `N${f.numero}` : f.numero))).toEqual([3, 5, 'N7']);
    const v = anadirNuevo(s, { calleId: 'olmo', numero: 10, tipo: 'vacio', fachadaM: 4.25, superficieM2: -3, nombre: '' }, T2);
    s = v.sesion;
    expect(s.nuevos[1]).toMatchObject({ tipo: 'vacio', lado: 'par', fachadaM: 4.3 });
    expect(s.nuevos[1].superficieM2).toBeUndefined();
    // Un negocio nuevo necesita nombre, y una calle del itinerario.
    expect(anadirNuevo(s, { calleId: 'olmo', numero: 9, tipo: 'negocio', nombre: ' ' }, T2).id).toBeUndefined();
    expect(anadirNuevo(s, { calleId: 'otra', numero: 9, tipo: 'negocio', nombre: 'X' }, T2).id).toBeUndefined();
    s = editarNuevo(s, r.id!, { calleId: 'olmo', numero: 8, tipo: 'negocio', nombre: 'Floristería Imaginaria' }, T2);
    expect(s.nuevos[0]).toMatchObject({ numero: 8, lado: 'par' });
    expect(s.nuevos[0].telefono).toBeUndefined();
    s = borrarNuevo(s, v.id!, T2);
    expect(s.nuevos).toHaveLength(1);
    expect(progreso(s, 'olmo').nuevos).toBe(1);
  });

  it('termina y reabre calles', () => {
    let s = crearSesion(PRE, 'Censo 2026', T0);
    s = terminarCalle(s, 'olmo', true, T1);
    expect(s.callesTerminadas).toEqual(['olmo']);
    expect(terminarCalle(s, 'olmo', true, T2)).toBe(s);
    expect(terminarCalle(s, 'olmo', false, T2).callesTerminadas).toEqual([]);
  });

  it('valida teléfonos y busca categorías sin tildes', () => {
    expect(telefonoValido('600-11-22-33')).toBe('600-11-22-33');
    expect(telefonoValido('123')).toBeUndefined();
    expect(telefonoValido('=HYPERLINK(1)')).toBeUndefined();
    const algo = GRUPOS_CATEGORIA.flatMap((g) => g.subgrupos)[0].nombre;
    const q = algo.slice(0, 4).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    expect(buscarCategorias(q).length).toBeGreaterThan(0);
    expect(buscarCategorias('a')).toEqual([]);
  });

  it('exporta CSV para la oficina y restaura la copia solo si es de esa campaña e itinerario', () => {
    let s = crearSesion(PRE, 'Censo 2026', T0);
    s = marcar(s, 'p2', { tipo: 'otro', nombre: '=SUMA(A1)', telefono: '600112233' }, T1);
    s = anadirNuevo(s, { calleId: 'roble', numero: 9, tipo: 'vacio', fachadaM: 3 }, T1).sesion;
    const csv = csvSesion(s);
    expect(csv.startsWith('\uFEFFCalle;Acera;Nº;Origen')).toBe(true);
    expect(csv).toContain("'=SUMA(A1)");
    expect(csv).toContain('Calle del Roble;Impar;9;Nuevo en calle;;Local vacío;;;;3');
    expect(csv.split('\r\n').filter(Boolean)).toHaveLength(1 + 4 + 1);

    const ok = leerSesion(JSON.stringify(s), { campanaId: 'c-2026', itinerarioId: 'it-1' });
    expect(ok.ok && ok.sesion.nuevos).toHaveLength(1);
    expect(leerSesion(JSON.stringify(s), { campanaId: 'c-2025', itinerarioId: 'it-1' })).toEqual({ ok: false, error: 'El archivo es de otra campaña o de otro itinerario.' });
    expect(leerSesion('{"formato":"otro"}').ok).toBe(false);
    expect(leerSesion('no es json').ok).toBe(false);
  });
  it('muestra la acera de lo anotado aunque la calle se planificara solo por un lado', () => {
    let s = crearSesion(PRE, 'Censo 2026', T0);
    expect(ladosDe(s, 'roble')).toEqual(['impar']);
    s = anadirNuevo(s, { calleId: 'roble', numero: 8, tipo: 'negocio', nombre: 'Nuevo Par' }, T1).sesion;
    expect(ladosDe(s, 'roble')).toEqual(['impar', 'par']);
    expect(filasDe(s, 'roble', 'par')).toHaveLength(1);
    let t = crearSesion(PRE, 'Censo 2026', T0);
    t = corregir(t, 'p4', { numero: 10 }, T1);
    expect(ladosDe(t, 'roble')).toEqual(['impar', 'par']);
    expect(filasDe(t, 'roble', 'par').map((f) => f.numero)).toEqual([10]);
  });
  it('listado completo de la calle, ordenado por número, y número sugerido en «todos»', () => {
    let s = crearSesion(PRE, 'Censo 2026', T0);
    expect(filasCalle(s, 'olmo').map((f) => f.numero)).toEqual([3, 4, 5]);
    expect(numeroSugerido(s, 'olmo', 'todos')).toBe(1);
    s = marcar(s, 'p3', { tipo: 'esta' }, T1);
    expect(numeroSugerido(s, 'olmo', 'todos')).toBe(6);
    s = anadirNuevo(s, { calleId: 'olmo', numero: 7, tipo: 'negocio', nombre: 'Kiosco' }, T2).sesion;
    expect(filasCalle(s, 'olmo').map((f) => f.numero)).toEqual([3, 4, 5, 7]);
    expect(numeroSugerido(s, 'olmo', 'todos')).toBe(9);
  });

  it('busca en todo el itinerario por nombre (sin tildes), marca, lo que hay ahora o número', () => {
    let s = crearSesion(PRE, 'Censo 2026', T0);
    s = marcar(s, 'p2', { tipo: 'otro', nombre: 'Cafetería Nueva' }, T1);
    s = anadirNuevo(s, { calleId: 'roble', numero: 9, tipo: 'vacio', fachadaM: 4 }, T2).sesion;
    expect(buscarEnSesion(s, 'telefonia').map((e) => e.clave)).toEqual(['p1']);
    expect(buscarEnSesion(s, 'cafeteria')).toMatchObject([{ clave: 'p2', estado: 'otro', calle: 'Calle del Olmo' }]);
    expect(buscarEnSesion(s, 'bar sint').map((e) => e.clave)).toEqual(['p2']);
    expect(buscarEnSesion(s, '9')).toMatchObject([{ calleId: 'roble', estado: 'nuevo-vacio', nombre: 'Local vacío' }]);
    expect(buscarEnSesion(s, '7').map((e) => e.clave)).toEqual(['p4']);
    expect(buscarEnSesion(s, '   ')).toEqual([]);
    expect(buscarEnSesion(s, 'inexistente')).toEqual([]);
  });
});
