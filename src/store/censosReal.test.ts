// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import ExcelJS from 'exceljs';
import { PERFIL_ITINERARIO_28 } from '../domain/xlsx/perfilesImportacion';
import { crearCampana } from '../domain/municipios';
import { verificarEspacio } from '../domain/espacios';
import { validarDestinoExcel } from '../domain/flujoExcelReal';
import { terminarCenso } from '../domain/cicloCenso';
import { baseMunicipio, consultarCensos, guardarCensos, MUNICIPIOS_DISPONIBLES, prepararExceles } from './censosReal';
import { esEspacioMunicipio, leerEspacioPaginado } from './lecturaPaginada';
import { ConflictoRemoto, type Cambio } from './almacenSupabase';

/** Municipios nuevos (0023): callejero público de Valladolid y Excel con negocios INVENTADOS. */
beforeAll(() => {
  if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
});
const ESP = 'real-municipio-47186';
const P = 'real-p-prueba';
const texto = readFileSync('public/data/valladolid-callejero.json', 'utf8');
const base = () => {
  const b = baseMunicipio(MUNICIPIOS_DISPONIBLES[0], { json: JSON.parse(texto), texto }, ESP, { id: P, nombre: 'Persona de Prueba' });
  const c = crearCampana(b.db, { municipioId: b.municipioId, anio: 2026, nombre: 'Censo 2026', clase: 'operativa', tipoOperativa: 'nuevo' }, { prefijo: 'real', porId: P });
  return { ...c, municipioId: b.municipioId };
};
async function excel(filas: { calle: string; num: number; nombre: string }[]) {
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Datos'); const cols = PERFIL_ITINERARIO_28.columnas;
  ws.addRow(cols.map((c) => c.cabecera));
  for (const f of filas) {
    const v: Record<string, unknown> = { fecha: new Date('2026-05-04T00:00:00Z'), municipio: 'VALLADOLID', direccion: f.calle, numero: f.num, vacio: 0, nombre: f.nombre };
    ws.addRow(cols.map((c) => v[c.clave] ?? null));
  }
  return new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}
type Llamada = { nombre: string; args: Record<string, unknown> };
function servidor(responder: (l: Llamada) => { data?: unknown; error?: { code?: string; message: string } }) {
  const llamadas: Llamada[] = [];
  const rpc = async (nombre: string, args: Record<string, unknown> = {}) => { llamadas.push({ nombre, args }); return { data: null, error: null, ...responder({ nombre, args }) }; };
  return { cliente: { rpc } as unknown as SupabaseClient, llamadas };
}

describe('Municipios nuevos', () => {
  it('Valladolid se crea con su callejero comprobado y sin nada de Medina', () => {
    const { db, municipioId } = base();
    expect(verificarEspacio(db, 'real')).toEqual([]);
    expect(Object.keys(db.municipios)).toEqual([municipioId]);
    expect(db.municipios[municipioId]).toMatchObject({ nombre: 'Valladolid', ine: '47186', callejero: { estado: 'disponible' } });
    expect(Object.keys(db.calles).length).toBeGreaterThan(1500);
    const nombres = Object.values(db.calles).map((c) => c.nombre);
    for (const n of ['Plaza Mayor', 'Calle de Santiago', 'Paseo de Zorrilla', 'Calle de la Mantería']) expect(nombres).toContain(n);
  });

  it('comprueba varios Excel seguidos; uno con error no se cuela en el siguiente', async () => {
    const { db, campanaId } = base();
    const pasos = await prepararExceles(db, campanaId, P, [
      { nombre: 'IT1.xlsx', codigo: 'IT1', bytes: await excel([{ calle: 'Calle de Santiago', num: 1, nombre: 'Negocio Inventado A' }]) },
      { nombre: 'roto.xlsx', codigo: 'IT2', bytes: new Uint8Array([1, 2, 3]) },
      { nombre: 'IT3.xlsx', codigo: 'IT3', bytes: await excel([{ calle: 'Plaza Mayor', num: 2, nombre: 'Negocio Inventado B' }]) },
    ]);
    expect(pasos.map((p) => !!p.error)).toEqual([false, true, false]);
    expect(pasos[0].analisis!.lote.archivos[0]).toMatchObject({ filas: 1, vinculados: 1 });
    expect(pasos[2].antes).toBe(pasos[1].antes);
    const final = pasos[2].analisis!.lote.dbResultado!;
    expect(Object.values(final.itinerarios).map((i) => i.codigo).sort()).toEqual(['IT1', 'IT3']);
    expect(validarDestinoExcel(terminarCenso(final, campanaId), campanaId, 'IT4', false).error).toMatch(/está terminado/);
  });

  it('envía solo lo nuevo, a su propio municipio, y distingue un conflicto de versión', async () => {
    const { db, campanaId } = base();
    const [p] = await prepararExceles(db, campanaId, P, [{ nombre: 'IT1.xlsx', codigo: 'IT1', bytes: await excel([{ calle: 'Plaza Mayor', num: 2, nombre: 'Negocio Inventado' }]) }]);
    const s = servidor(({ nombre }) => ({ data: nombre === 'ulit_censo_guardar_censos' ? 3 : null }));
    expect(await guardarCensos(s.cliente, ESP, 'excel', p.antes, p.analisis!.lote.dbResultado!, 2)).toBe(3);
    expect(s.llamadas.every((l) => l.args.p_espacio === ESP)).toBe(true);
    const cambios = s.llamadas.filter((l) => l.nombre === 'ulit_censo_lote_subir').flatMap((l) => l.args.p_cambios as Cambio[]);
    expect(cambios.some((c) => ['calles', 'municipios', 'campanas', 'personas'].includes(c.c))).toBe(false);
    expect(cambios.every((c) => c.v !== null)).toBe(true);
    const otro = servidor(({ nombre }) => (nombre === 'ulit_censo_guardar_censos' ? { error: { code: 'PT409', message: 'x' } } : {}));
    await expect(guardarCensos(otro.cliente, ESP, 'excel', p.antes, p.analisis!.lote.dbResultado!, 2)).rejects.toBeInstanceOf(ConflictoRemoto);
  });

  it('sin la migración 0023 no ofrece municipios nuevos', async () => {
    expect(await consultarCensos(servidor(() => ({ error: { code: 'PGRST202', message: 'no existe' } })).cliente)).toBeNull();
    expect(await consultarCensos(servidor(() => ({ data: { reglas: 22, espacios: [] } })).cliente)).toBeNull();
  });

  it('solo se leen Medina y los municipios con código INE', async () => {
    expect(esEspacioMunicipio(ESP)).toBe(true);
    const s = servidor(() => ({}));
    await expect(leerEspacioPaginado(s.cliente, 'real-otra-cosa')).rejects.toThrow(/fuera del alcance/);
    expect(s.llamadas).toEqual([]);
  });
});
