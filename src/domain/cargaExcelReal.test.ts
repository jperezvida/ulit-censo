// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { webcrypto } from 'node:crypto';
import { CAMP, MUN, baseReal, excel } from './cargaExcelReal.fixture';
import { prepararExcelReal } from './flujoExcelReal';
import { exclusionesDeCopias } from './incorporacion';
import { prepararCambiosExcel } from '../store/importacionExcelReal';
import type { BaseDatos } from './db';

/**
 * Carga de un Excel de itinerario NUEVO (IT6) en el espacio real, con el callejero público de Medina
 * (instantánea OSM del repositorio) y negocios INVENTADOS. Comprueba que lo que se enviaría a Supabase
 * cumple las mismas reglas que la función `ulit_censo_importar_excel_2026` (solo altas, un itinerario,
 * vínculos coherentes y ninguna alta de local en un portal que ya tiene un local de 2026; migración 0021).
 * No se conecta a ningún servidor.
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
  // 0021: una fila excluida al subir conserva su registro, firmado, sin vínculo, observación ni local.
  const excluidos = regs.filter((r) => r.exclusion);
  if (vins.length !== regs.length - excluidos.length) errores.push('vínculos ≠ registros no excluidos');
  if (regs.some((r) => r.itinerarioId !== its[0]?.id || r.importacionId !== imp?.id)) errores.push('registro');
  for (const r of excluidos) {
    if (!r.exclusion.motivo?.trim() || !r.exclusion.porId) errores.push('exclusión sin firma');
    if (vins.some((v) => v.origen?.id === r.id) || por('observaciones').some((o) => o.registroId === r.id)) errores.push('exclusión con vínculo u observación');
  }
  const decExc = (imp?.c1?.decisiones?.exclusiones ?? []) as { fila: number }[];
  if (Object.keys(imp?.c1?.decisiones ?? {}).some((k) => k !== 'exclusiones') || decExc.length !== excluidos.length
    || excluidos.some((r) => !decExc.some((d) => d.fila === r.fila))) errores.push('decisiones distintas de las exclusiones');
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
  // 0021: solo bloquea un portal con número que ya tiene un local de 2026. Varias altas del mismo
  // archivo en un portal (un local por fila) y los locales «s/n» son válidos; cada local, un vínculo.
  const conocidos = new Set(Object.values(antes.locales).flatMap((l) => l.direcciones.filter((d) => d.desdeCampanaId === CAMP && d.numero !== null).map(portal)));
  const nuevos = por('locales').flatMap((l) => l.direcciones);
  if (nuevos.some((d) => conocidos.has(portal(d)))) errores.push('alta en portal con local de 2026');
  if (nuevos.some((d) => d.desdeCampanaId !== CAMP)) errores.push('local de otra campaña');
  for (const l of por('locales')) if (vins.filter((v) => v.localId === l.id).length !== 1) errores.push('local sin vínculo único');
  return errores;
}

describe('Carga real de un Excel de itinerario nuevo (IT6, datos inventados)', () => {
  it('prepara IT6 como itinerario nuevo y solo envía altas que Supabase aceptaría', async () => {
    const { db, personaId, calles } = baseReal();
    const [a, b, c] = calles;
    const bytes = await excel([
      { calle: a, num: 1, nombre: 'PANADERÍA INVENTADA' },   // portal con local de 2026 → pendiente, sin alta
      { calle: b, num: 3, nombre: 'BAR INVENTADO' },          // varios negocios en un portal → un local cada uno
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
    expect(locales).toHaveLength(4);
    const vins = cambios.filter((x) => x.c === 'vinculos').map((x) => x.v as { localId: string | null; confianza: string });
    expect(vins.filter((v) => v.localId === null)).toHaveLength(1);
  });

  it('s/n crea su local sin número; un portal con locales solo de 2025 no bloquea; dos filas idénticas quedan pendientes', async () => {
    const { db, personaId, calles } = baseReal();
    const segunda = Object.values(db.calles).find((x) => x.nombre === calles[1])!;
    // Local del censo anterior (otra campaña) en el portal 5 de la segunda calle: no se mezclan años.
    db.locales['real-loc-2025'] = { id: 'real-loc-2025', municipioId: MUN, direcciones: [{ calleId: segunda.id, numero: 5, desdeCampanaId: 'real-camp-2025' }], estado: 'activo', procedencia: 'importado' };
    const bytes = await excel([
      { calle: calles[1], num: 5, nombre: 'FERRETERÍA INVENTADA' },   // solo había un local de 2025 → local de 2026
      { calle: calles[2], num: 's/n', nombre: 'POLIDEPORTIVO INVENTADO' }, // s/n → local sin número
      { calle: calles[2], num: 'S/N', vacio: true },
      { calle: calles[3], num: 4, nombre: 'BAZAR INVENTADO' },        // dos filas idénticas → pendientes
      { calle: calles[3], num: 4, nombre: 'BAZAR INVENTADO' },
    ]);
    const r = await prepararExcelReal(db, CAMP, personaId, 'IT7.xlsx', bytes, 'IT7', false);
    expect(r.lote.aplicable, r.lote.archivos[0]?.avisos.join(' · ')).toBe(true);
    const cambios = prepararCambiosExcel(db, r.lote.dbResultado!, 'IT7', r.huella, false);
    expect(aceptaria(db, cambios, 'IT7')).toEqual([]);
    const locales = cambios.filter((x) => x.c === 'locales').map((x) => x.v as { direcciones: { calleId: string; numero: number | null }[] });
    expect(locales).toHaveLength(3);
    expect(locales.filter((l) => l.direcciones[0].numero === null)).toHaveLength(2);
    expect(locales.some((l) => l.direcciones[0].calleId === segunda.id && l.direcciones[0].numero === 5)).toBe(true);
    const pendientes = cambios.filter((x) => x.c === 'vinculos').map((x) => x.v as { localId: string | null; criterio: string }).filter((v) => !v.localId);
    expect(pendientes).toHaveLength(2);
    expect(pendientes.every((v) => v.criterio.includes('direccion-repetida-en-archivo'))).toBe(true);
    expect(db.locales['real-loc-2025'].direcciones).toHaveLength(1); // el local de 2025 no se toca
  });

  it('propone excluir la copia de otro itinerario o del censo anterior y la excluye solo al confirmarla', async () => {
    const { db: db0, personaId, calles } = baseReal();
    const it6 = await excel([
      { calle: calles[4], num: 2, nombre: 'ZAPATERÍA INVENTADA' },
      { calle: calles[4], num: 6, nombre: 'CAFETERÍA NUEVA INVENTADA' },
      { calle: calles[4], num: 8, nombre: 'ESTANCO INVENTADO' },
    ]);
    const r6 = await prepararExcelReal(db0, CAMP, personaId, 'IT6.xlsx', it6, 'IT6', false);
    const db = r6.lote.dbResultado!;
    // Censo anterior: en el portal 6 había otro negocio (IT6 trae el portal actualizado).
    const calle5 = Object.values(db.calles).find((x) => x.nombre === calles[4])!;
    db.campanas['real-camp-2025'] = { ...db.campanas[CAMP], id: 'real-camp-2025', anio: 2025, nombre: 'Censo 2025' };
    db.observaciones['obs-2025-6'] = { id: 'obs-2025-6', campanaId: 'real-camp-2025', localId: null, calleId: calle5.id, registrado: '2025-04-01', fuente: 'importacion', tipo: 'confirmado',
      datos: { numero: 6, nombre: 'Bar Antiguo Inventado', negocioId: null, vacio: false }, orden: 1, verificacion: 'pendiente' };
    const it7 = await excel([
      { calle: calles[4], num: 2, nombre: 'Zapatería  inventada' },  // igual que IT6 → copia
      { calle: calles[4], num: 6, nombre: 'BAR ANTIGUO INVENTADO' }, // igual que el censo anterior → copia sin actualizar
      { calle: calles[4], num: 8, nombre: 'QUIOSCO INVENTADO' },     // distinto → lo decide una persona
    ]);
    const r7 = await prepararExcelReal(db, CAMP, personaId, 'IT7.xlsx', it7, 'IT7', false);
    const informe = r7.lote.archivos[0];
    expect(informe.copias?.map((c) => [c.fila, c.itinerario])).toEqual([[2, 'IT6'], [3, 'IT6']]);
    expect(informe.copias?.[1].detalle).toContain('censo anterior');
    // Sin confirmar no se excluye nada: quedan pendientes, sin local.
    expect(Object.values(r7.lote.dbResultado!.registros).some((x) => x.exclusion)).toBe(false);
    const confirmadas = exclusionesDeCopias(informe.copias!, personaId, '2026-12-24');
    const r7b = await prepararExcelReal(db, CAMP, personaId, 'IT7.xlsx', it7, 'IT7', false, { exclusiones: confirmadas });
    expect(r7b.lote.archivos[0].copias).toBeUndefined();
    expect(r7b.lote.archivos[0].excluidas).toBe(2);
    const cambios = prepararCambiosExcel(db, r7b.lote.dbResultado!, 'IT7', r7b.huella, false);
    expect(aceptaria(db, cambios, 'IT7')).toEqual([]);
    const regs = cambios.filter((x) => x.c === 'registros').map((x) => x.v as { fila: number; exclusion?: { motivo: string } });
    expect(regs.filter((x) => x.exclusion).map((x) => x.fila)).toEqual([2, 3]);
    expect(regs.find((x) => x.fila === 3)!.exclusion!.motivo).toContain('censo anterior');
    // La fila distinta sigue pendiente para Oficina; no se crea ningún local en esos portales.
    expect(cambios.filter((x) => x.c === 'locales')).toHaveLength(0);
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
