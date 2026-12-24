// SOLO PRUEBAS: censo real SIMULADO de Medina (callejero público OSM del repositorio) y Excel de
// itinerario con negocios INVENTADOS. No contiene datos del censo.
import { readFileSync } from 'node:fs';
import ExcelJS from 'exceljs';
import { expect } from 'vitest';
import { validarInstantanea } from '../data/instantaneaOsm';
import { crearBaseEspacio, municipioDeEspacio } from './espacios';
import { crearCampana } from './municipios';
import { PERFIL_ITINERARIO_28 } from './xlsx/perfilesImportacion';
import type { BaseDatos } from './db';

export const CAMP = 'real-camp-medina-2026-censo-medina-del-campo-2026';
export const MUN = municipioDeEspacio('real');

export function baseReal(): { db: BaseDatos; personaId: string; calles: string[] } {
  const osm = validarInstantanea(JSON.parse(readFileSync('public/data/medina-callejero.json', 'utf8')));
  if (!osm.ok) throw new Error(osm.motivo);
  let db = crearBaseEspacio('real', {
    persona: { nombre: 'Persona de Prueba', roles: ['coordinador'] }, espacioId: 'real-medina-del-campo-2026',
    calles: osm.calles, detalleCallejero: 'Instantánea OSM del repositorio', ahora: '2026-11-01T10:00:00.000Z',
  });
  const personaId = Object.keys(db.personas)[0];
  const c = crearCampana(db, { municipioId: MUN, anio: 2026, nombre: 'Censo Medina del Campo 2026', clase: 'operativa', tipoOperativa: 'actualizacion' },
    { prefijo: 'real', porId: personaId, ahora: '2026-11-01T10:00:00.000Z', anioActual: 2026 });
  db = c.db;
  expect(c.campanaId).toBe(CAMP);
  // Un local ya conocido (de un itinerario anterior) en el portal 1 de la primera calle.
  const calles = Object.values(db.calles).filter((x) => x.municipioId === MUN).map((x) => x.nombre).sort();
  const primera = Object.values(db.calles).find((x) => x.nombre === calles[0])!;
  db.locales['real-loc-previo'] = { id: 'real-loc-previo', municipioId: MUN, direcciones: [{ calleId: primera.id, numero: 1, desdeCampanaId: CAMP }], estado: 'activo', procedencia: 'importado' };
  return { db, personaId, calles };
}

export async function excel(filas: { calle: string; num: number | string | null; nombre?: string; vacio?: boolean }[]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Datos');
  const cols = PERFIL_ITINERARIO_28.columnas;
  ws.addRow(cols.map((c) => c.cabecera));
  for (const f of filas) {
    const v: Record<string, unknown> = {
      fecha: new Date('2026-11-20T00:00:00Z'), municipio: 'MEDINA DEL CAMPO', itinerario: 6, direccion: f.calle, numero: f.num,
      vacio: f.vacio ? 1 : 0, fachada: f.vacio ? 5 : null, nombre: f.vacio ? null : f.nombre ?? null,
    };
    ws.addRow(cols.map((c) => v[c.clave] ?? null));
  }
  return new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}
