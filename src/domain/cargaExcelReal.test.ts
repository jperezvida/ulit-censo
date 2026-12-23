// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { webcrypto } from 'node:crypto';
import { CAMP, MUN, baseReal, excel } from './cargaExcelReal.fixture';
import { prepararExcelReal } from './flujoExcelReal';
import { prepararCambiosExcel } from '../store/importacionExcelReal';
import type { BaseDatos } from './db';

/**
 * Carga de un Excel de itinerario NUEVO (IT6) en el espacio real, con el callejero público de Medina
 * (instantánea OSM del repositorio) y negocios INVENTADOS. Comprueba que lo que se enviaría a Supabase
 * cumple las mismas reglas que la función `ulit_censo_importar_excel_2026` (solo altas, un itinerario,
 * vínculos coherentes y ninguna alta de local en un portal ya conocido). No se conecta a ningún servidor.
 */
beforeAll(() => {
  if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
});

/** Reglas de la función de Supabase, trasladadas a la prueba. */
function aceptaria(antes: BaseDatos, cambios: { c: string; id: string; v: unknown }[], codigo: string) {
  const errores: string[] = [];
  const por = (c: string) => cambios.filter((x) => x.c === c).map((x) => x.v as Record<string, any>);
  const permitidas = ['_raiz', 'itinerarios', 'importaciones', 'registros', 'vinculos', 'locales', 'negocios', 'observaciones', 'ocupaciones', 'digital', 'franquicias', 'clasificaciones'];
  for (const x of cambios) {
    if (!permitidas.includes(x.c)) errores.push(`colección ${x.c}`);
    if (x.c !== '_raiz' && (antes as any)[x.c]?.[x.id]) errores.push(`preexistente ${x.c}/${x.id}`);
  }
  const its = por('itinerarios');
  if (its.length !== 1 || !its[0].id.startsWith('real-it-') || its[0].codigo !== codigo || its[0].origen !== 'excel' || its[0].campanaId !== CAMP) errores.push('itinerario nuevo');
  const [imp] = por('importaciones');
  const regs = por('registros');
  const vins = por('vinculos');
  if (!imp || imp.tipo !== 'C-excel-itinerario' || imp.municipioId !== MUN || imp.estado !== 'confirmada' || imp.campanaId !== CAMP
    || String(imp.c1?.anio) !== '2026' || imp.c1?.itinerario?.codigo !== codigo || imp.filas !== regs.length) errores.push('importación');
  if (vins.length !== regs.length) errores.push('vínculos ≠ registros');
  if (regs.some((r) => r.itinerarioId !== its[0]?.id || r.importacionId !== imp?.id || r.exclusion)) errores.push('registro');
  const nuevosLocales = new Set(por('locales').map((l) => l.id));
  for (const v of vins) {
    const extra = Object.keys(v).filter((k) => !['id', 'origen', 'localId', 'confianza', 'criterio', 'candidatos'].includes(k));
    if (extra.length) errores.push(`vínculo con ${extra.join(',')}`);
    if (!['probable', 'dudosa', 'sin-vinculo'].includes(v.confianza)) errores.push(`confianza ${v.confianza}`);
    if ((v.localId != null) !== (v.confianza === 'probable')) errores.push('confianza/local');
    if (v.localId != null && !nuevosLocales.has(v.localId)) errores.push('vínculo a local no creado aquí');
  }
  for (const o of por('observaciones')) {
    if (o.verificacion !== 'pendiente' || o.fuente !== 'importacion' || !['confirmado', 'vacio'].includes(o.tipo)) errores.push('observación');
  }
  const portal = (d: any) => `${d.calleId}|${d.numero}|${String(d.sufijo ?? '').trim().toUpperCase()}`;
  const conocidos = new Set(Object.values(antes.locales).flatMap((l) => l.direcciones.map(portal)));
  const nuevos = por('locales').flatMap((l) => l.direcciones.map(portal));
  if (nuevos.some((p) => conocidos.has(p))) errores.push('alta en portal conocido');
  if (new Set(nuevos).size !== nuevos.length) errores.push('dos altas en el mismo portal');
  return errores;
}

describe('Carga real de un Excel de itinerario nuevo (IT6, datos inventados)', () => {
  it('prepara IT6 como itinerario nuevo y solo envía altas que Supabase aceptaría', async () => {
    const { db, personaId, calles } = baseReal();
    const [a, b, c] = calles;
    const bytes = await excel([
      { calle: a, num: 1, nombre: 'PANADERÍA INVENTADA' },   // portal ya conocido → pendiente, sin alta
      { calle: b, num: 3, nombre: 'BAR INVENTADO' },          // portal compartido en el archivo → pendientes
      { calle: b, num: 3, nombre: 'PELUQUERÍA INVENTADA' },
      { calle: c, num: 7, nombre: 'LIBRERÍA INVENTADA' },     // portal único → local nuevo
      { calle: c, num: 9, vacio: true },                      // vacío con fachada → local nuevo
    ]);
    const antes = JSON.stringify(db);
    const r = await prepararExcelReal(db, CAMP, personaId, 'IT6 Medina.xlsx', bytes, 'IT6', false);
    expect(JSON.stringify(db)).toBe(antes); // el análisis no toca la base
    expect(r.creaItinerario).toBe(true);
    expect(r.lote.aplicable, r.lote.archivos[0]?.avisos.join(' · ')).toBe(true);
    expect(r.filasNuevas).toHaveLength(5);
    const cambios = prepararCambiosExcel(db, r.lote.dbResultado!, 'IT6', r.huella, false);
    expect(aceptaria(db, cambios, 'IT6')).toEqual([]);
    const locales = cambios.filter((x) => x.c === 'locales');
    expect(locales).toHaveLength(2);
    const vins = cambios.filter((x) => x.c === 'vinculos').map((x) => x.v as { localId: string | null; confianza: string });
    expect(vins.filter((v) => v.localId === null)).toHaveLength(3);
  });

  it('no deja incorporar el mismo archivo dos veces ni un código ya usado sin «parte adicional»', async () => {
    const { db, personaId, calles } = baseReal();
    const bytes = await excel([{ calle: calles[2], num: 11, nombre: 'KIOSCO INVENTADO' }]);
    const r = await prepararExcelReal(db, CAMP, personaId, 'IT6.xlsx', bytes, 'IT6', false);
    const despues = r.lote.dbResultado!;
    await expect(prepararExcelReal(despues, CAMP, personaId, 'IT6.xlsx', bytes, 'IT6', false)).rejects.toThrow(/ya tiene Excel incorporado/);
    await expect(prepararExcelReal(despues, CAMP, personaId, 'IT6.xlsx', bytes, 'IT6', true)).rejects.toThrow(/misma huella/);
  });
});
