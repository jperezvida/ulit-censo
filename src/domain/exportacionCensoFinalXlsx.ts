import ExcelJS from 'exceljs';
import { COLUMNAS_CENSO_FINAL, TIPOS_CENSO_FINAL, type ExportacionCensoFinal } from './exportacionCensoFinal';
import type { TipoEsperado } from './xlsx/perfilesImportacion';

/** Hoja con los datos: el mismo nombre que en el censo municipal original. */
export const HOJA_DATOS_FINAL = 'Datos';

/**
 * Celda con el MISMO tipo que el censo original: números (CP, Num, 0/1, metros, seguidores) como
 * número y la fecha como fecha. Lo que no encaja se escribe como texto literal, nunca como fórmula.
 */
export function celdaFinal(valor: string, tipo: TipoEsperado): string | number | Date | null {
  const v = valor.trim();
  if (!v) return null;
  if (tipo === 'fecha') {
    const iso = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(v);
    const es = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
    const [a, m, d] = iso ? [+iso[1], +iso[2], +iso[3]] : es ? [+es[3], +es[2], +es[1]] : [0, 0, 0];
    const fecha = new Date(Date.UTC(a, m - 1, d));
    return a && fecha.getUTCMonth() === m - 1 && fecha.getUTCDate() === d ? fecha : v;
  }
  if (tipo === 'decimal') return /^\d+(?:[.,]\d+)?$/.test(v) ? Number(v.replace(',', '.')) : v;
  if (tipo === 'texto' || tipo === 'lista') return v;
  // Enteros y códigos: sin perder ceros a la izquierda (un CP «08001» sigue siendo texto).
  if (/^(?:0|[1-9]\d*)$/.test(v)) return Number(v);
  if (tipo === 'entero' && /^[1-9]\d{0,2}(?:\.\d{3})+$/.test(v)) return Number(v.replace(/\./g, ''));
  return v;
}

/** Cabecera azul con letra blanca (solo aspecto: Power BI lee los valores, no el formato). */
function cabecera(hoja: ExcelJS.Worksheet): void {
  const fila = hoja.getRow(1);
  fila.height = 24;
  fila.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  fila.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF021E4A' } };
  fila.alignment = { vertical: 'middle' };
}

export async function generarXlsxCensoFinal(datos: ExportacionCensoFinal): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'ULIT Censo · Cátedra de Innovación para el Comercio';
  wb.title = `${datos.municipio} ${datos.anio} · Censo final`;
  wb.created = new Date();

  const hoja = wb.addWorksheet(HOJA_DATOS_FINAL);
  hoja.columns = COLUMNAS_CENSO_FINAL.map((cabecera, i) => ({
    header: cabecera, key: 'c' + i,
    width: i === 4 || i === 8 ? 34 : TIPOS_CENSO_FINAL[i] === 'lista' || i === 12 ? 26 : 13,
  }));
  cabecera(hoja);
  hoja.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  hoja.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: COLUMNAS_CENSO_FINAL.length } };
  const iFecha = TIPOS_CENSO_FINAL.indexOf('fecha');
  for (const fila of datos.filas) {
    const r = hoja.addRow(fila.map((valor, i) => celdaFinal(valor, TIPOS_CENSO_FINAL[i])));
    if (iFecha >= 0) r.getCell(iFecha + 1).numFmt = 'dd/mm/yyyy';
  }

  const pend = wb.addWorksheet('Pendientes');
  pend.columns = [
    { header: 'Fila en Datos', width: 12 }, { header: 'Itinerario', width: 12 },
    { header: 'Dirección', width: 34 }, { header: 'Num', width: 8 },
    { header: 'Nombre del negocio', width: 32 }, { header: 'Qué falta', width: 70 },
  ];
  cabecera(pend);
  pend.views = [{ state: 'frozen', xSplit: 0, ySplit: 1 }];
  for (const p of datos.pendientes) {
    // «Fila en Datos» cuenta la cabecera, igual que el número de fila que se ve en Excel.
    pend.addRow([p.filaDatos + 1, p.itinerario, p.direccion, p.numero, p.nombre, p.motivos.join(' · ')]);
  }

  const res = wb.addWorksheet('Resumen');
  res.columns = [{ width: 48 }, { width: 22 }];
  const r = datos.resumen;
  const lineas: [string, string | number][] = [
    [`Censo ${datos.municipio} · ${datos.campana}`, ''],
    ['Estado del archivo', r.conPendientes ? 'Provisional: hay pendientes' : 'Completo: sin pendientes'],
    ['Generado', new Date().toLocaleString('es-ES')],
    ['Filas en la hoja «Datos»', r.filas],
    ['Locales vacíos (Local Vacío = 1)', r.vacios],
    ['Locales ocupados (Local Vacío = 0)', r.ocupados],
    ['Filas sin indicar vacío u ocupado', r.sinEstado],
    ['Filas con algo pendiente (ver hoja «Pendientes»)', r.conPendientes],
    ['Filas sin local situado (no se dibujan en el mapa)', r.sinLocal],
  ];
  for (const l of lineas) res.addRow(l);
  res.getRow(1).font = { bold: true, size: 14, color: { argb: 'FF021E4A' } };
  res.getRow(1).height = 26;
  res.getCell('B2').font = { bold: true, color: { argb: r.conPendientes ? 'FF8A5300' : 'FF1D5E35' } };
  res.addRow([]);
  res.addRow(['La hoja «Datos» tiene las 27 columnas del censo municipal, en el mismo orden. Las demás hojas son solo informativas.']);

  return new Uint8Array(await wb.xlsx.writeBuffer());
}

export function descargarXlsxCensoFinal(nombre: string, bytes: Uint8Array): void {
  const blob = new Blob([bytes.slice().buffer as ArrayBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = nombre;
  document.body.appendChild(enlace);
  enlace.click();
  enlace.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
