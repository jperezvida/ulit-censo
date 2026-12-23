// @vitest-environment node
// Datos SINTÉTICOS («Villa Sintética»): ninguna fila procede de un censo real.
import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { baseVacia, type BaseDatos } from './db';
import { COLUMNAS_CENSO_FINAL, exportarCensoFinal } from './exportacionCensoFinal';
import { celdaFinal, generarXlsxCensoFinal, HOJA_DATOS_FINAL } from './exportacionCensoFinalXlsx';
import { compararCabecera, PERFIL_CENSO_27, PERFIL_ITINERARIO_28 } from './xlsx/perfilesImportacion';

function escenario(): BaseDatos {
  const db = baseVacia();
  db.municipios.villa = { id: 'villa', nombre: 'Villa Sintética' } as never;
  db.campanas.c25 = { id: 'c25', municipioId: 'villa', anio: 2025, nombre: 'Histórico 2025',
    tipo: 'historico-importado', periodo: { inicio: '2025-01-01' }, ambitoCalleIds: [], ampliacionCalleIds: [],
    estados: { planificacion: 'pendiente', campo: 'pendiente', revision: 'pendiente', validacion: 'pendiente' },
    procedencia: 'importado' };
  db.campanas.c26 = { ...db.campanas.c25, id: 'c26', anio: 2026, nombre: 'Censo 2026', tipo: 'actualizacion' };
  db.itinerarios.it1 = { id: 'it1', campanaId: 'c26', codigo: 'IT1', nombre: 'Itinerario 1',
    color: '#123', origen: 'excel', tramos: [], asignadosIds: [], creado: '2026-11-10' };
  db.importaciones.i1 = { id: 'i1', campanaId: 'c26', municipioId: 'villa', archivo: 'IT1.xlsx',
    tipo: 'C-excel-itinerario', fecha: '2026-11-10', filas: 3, huella: 'abc', estado: 'confirmada', resumen: {}, procedencia: 'importado' };
  db.importaciones.h = { ...db.importaciones.i1, id: 'h', campanaId: 'c25', tipo: 'A-censo-historico', archivo: '2025.xlsx' };
  db.registros.vac = { id: 'vac', fila: 2, importacionId: 'i1', itinerarioId: 'it1',
    datos: { 'Fecha censo': '2026-05-12', Municipio: 'Villa Sintética', itinerario: '1', CP: '47999', 'Dirección': 'Calle Ficticia',
      Num: '9', 'Orden Par': '3', 'Local Vacío': '1', 'Nombre del negocio': 'LV', 'Long fachada': '3,5' } };
  db.registros.ocu = { id: 'ocu', fila: 3, importacionId: 'i1', itinerarioId: 'it1',
    datos: { 'Fecha censo': '2026-05-12', CP: '47999', 'Dirección': 'Calle Ficticia', Num: '11 B', 'Local Vacío': '0',
      'Nombre del negocio': 'Panadería Inventada', GrActividad: 'Comercio', 'Subgrupo de actividad': 'Pan',
      Franquicia: '0', Instagram: '1', Facebook: '1', Twitter: '0', 'Nº redes': '7', 'segu Insta': '1.250' } };
  db.registros.sin = { id: 'sin', fila: 4, importacionId: 'i1', itinerarioId: 'it1',
    datos: { 'Dirección': 'Calle Ficticia', Num: '13', 'Nombre del negocio': 'Sin estado' } };
  db.registros.h1 = { id: 'h1', fila: 2, importacionId: 'h', datos: { 'Dirección': 'Calle Ficticia', Num: '9', 'Local Vacío': '0',
    'Nombre del negocio': 'Negocio de 2025', Distrito: '2', Zona: '5' } };
  db.revisionesCategoriaRegistros = { ocu: { id: 'ocu', registroId: 'ocu', campanaId: 'c26', estado: 'corregida',
    valores: { grupoActividad: 'Comercio', subgrupo: 'Panaderías' }, fecha: '2026-11-20', porId: 'p' } };
  db.revisionesFranquiciaRegistros = { ocu: { id: 'ocu', registroId: 'ocu', campanaId: 'c26', estado: 'corregida', respuesta: 'si', porId: 'p', fecha: '2026-11-20' } };
  db.vinculos.v1 = { id: 'v1', origen: { tipo: 'registro', id: 'vac' }, localId: 'L1', confianza: 'confirmada', criterio: 'prueba' };
  db.vinculos.v2 = { id: 'v2', origen: { tipo: 'registro', id: 'ocu' }, localId: 'L2', confianza: 'confirmada', criterio: 'prueba' };
  return db;
}

const col = (cabecera: string) => COLUMNAS_CENSO_FINAL.indexOf(cabecera);

describe('Excel final · formato del censo municipal (27 columnas)', () => {
  it('las cabeceras son exactamente las 27 del censo, sin Municipio, itinerario ni Orden Par', () => {
    expect(COLUMNAS_CENSO_FINAL).toHaveLength(27);
    expect(COLUMNAS_CENSO_FINAL).toEqual(PERFIL_CENSO_27.columnas.map((c) => c.cabecera));
    for (const fuera of ['Municipio', 'itinerario', 'Orden Par']) expect(COLUMNAS_CENSO_FINAL).not.toContain(fuera);
    expect(COLUMNAS_CENSO_FINAL[8]).toBe('Nombre del negocio');
    expect(COLUMNAS_CENSO_FINAL[10]).toBe('Gr Comercio' + ' '.repeat(56));
    expect(PERFIL_ITINERARIO_28.columnas).toHaveLength(28);
  });

  it('aplica las revisiones de Oficina de la campaña y no mezcla años', () => {
    const db = escenario();
    const antes = structuredClone(db.registros);
    const x = exportarCensoFinal(db, 'c26');
    expect(x.resumen).toEqual({ filas: 3, vacios: 1, ocupados: 1, sinEstado: 1, conPendientes: 3, sinLocal: 1 });
    const [vac, ocu, sin] = x.filas;
    expect(vac[col('Local Vacío')]).toBe('1');
    expect(vac[col('Long fachada')]).toBe('3,5');
    expect(vac[col('Nombre del negocio')]).toBe('');
    expect(ocu[col('Subgrupo de actividad')]).toBe('Panaderías');
    expect(ocu[col('Franquicia')]).toBe('1');
    expect(ocu[col('Nº redes')]).toBe('2');
    expect(sin[col('Local Vacío')]).toBe('');
    expect(JSON.stringify(x.filas)).not.toContain('Negocio de 2025');
    expect(x.filas.every((f) => f[col('Distrito')] === '' && f[col('Zona')] === '')).toBe(true);
    expect(db.registros).toEqual(antes);
  });

  it('lista lo pendiente aparte, sin tocar la hoja de datos', () => {
    const x = exportarCensoFinal(escenario(), 'c26');
    const motivos = Object.fromEntries(x.pendientes.map((p) => [p.filaDatos, p.motivos]));
    expect(motivos[1]).toContain('Nombre usado como indicador de vacío');
    expect(motivos[2]).toContain('Redes y Google sin revisar (0 de 6)');
    expect(motivos[2]).not.toContain('Categoría sin revisar');
    expect(motivos[2]).not.toContain('Franquicia sin revisar');
    expect(motivos[3]).toContain('Falta indicar si el local está vacío');
  });

  it('avisa si el mismo local aparece en dos filas', () => {
    const db = escenario();
    db.vinculos.v3 = { id: 'v3', origen: { tipo: 'registro', id: 'sin' }, localId: 'L2', confianza: 'probable', criterio: 'prueba' };
    const x = exportarCensoFinal(db, 'c26');
    expect(x.pendientes.filter((p) => p.motivos.includes('El mismo local aparece en varias filas')).map((p) => p.filaDatos)).toEqual([2, 3]);
  });

  it('la campaña histórica se exporta tal cual, con su Distrito y Zona y sin pedir revisiones', () => {
    const x = exportarCensoFinal(escenario(), 'c25');
    expect(x.filas).toHaveLength(1);
    expect(x.filas[0][col('Nombre del negocio')]).toBe('Negocio de 2025');
    expect(x.filas[0][col('Distrito')]).toBe('2');
    expect(x.pendientes).toEqual([]);
    expect(exportarCensoFinal(escenario(), 'no-existe').filas).toEqual([]);
  });

  it('el Excel tiene la hoja «Datos» con las mismas cabeceras y tipos que el censo, y se reconoce al importarlo', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await generarXlsxCensoFinal(exportarCensoFinal(escenario(), 'c26'))) as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual([HOJA_DATOS_FINAL, 'Pendientes', 'Resumen']);
    const hoja = wb.getWorksheet(HOJA_DATOS_FINAL)!;
    const cab = (hoja.getRow(1).values as ExcelJS.CellValue[]).slice(1) as string[];
    expect(cab).toEqual([...COLUMNAS_CENSO_FINAL]);
    PERFIL_CENSO_27.columnas.forEach((c, i) => expect(compararCabecera(cab[i], c)).toBe('exacta'));
    expect(hoja.rowCount).toBe(4);
    const vac = hoja.getRow(2);
    expect(vac.getCell(col('Fecha censo') + 1).value).toEqual(new Date(Date.UTC(2026, 4, 12)));
    expect(vac.getCell(col('CP') + 1).value).toBe(47999);
    expect(vac.getCell(col('Num') + 1).value).toBe(9);
    expect(vac.getCell(col('Local Vacío') + 1).value).toBe(1);
    expect(vac.getCell(col('Long fachada') + 1).value).toBe(3.5);
    const ocu = hoja.getRow(3);
    expect(ocu.getCell(col('Num') + 1).value).toBe('11 B');
    expect(ocu.getCell(col('segu Insta') + 1).value).toBe(1250);
    expect(ocu.getCell(col('Nombre del negocio') + 1).value).toBe('Panadería Inventada');
    expect(wb.getWorksheet('Pendientes')!.rowCount).toBe(4);
    expect(wb.getWorksheet('Resumen')!.getCell('B2').value).toBe('Provisional: hay pendientes');
  });

  it('nunca convierte texto en fórmula ni pierde ceros a la izquierda', () => {
    expect(celdaFinal('=1+2', 'texto')).toBe('=1+2');
    expect(celdaFinal('08001', 'codigo-postal')).toBe('08001');
    expect(celdaFinal('S/N', 'portal')).toBe('S/N');
    expect(celdaFinal('31/02/2026', 'fecha')).toBe('31/02/2026');
    expect(celdaFinal('', 'entero')).toBeNull();
  });
});
