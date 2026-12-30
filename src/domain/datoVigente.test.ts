// @vitest-environment node
// Datos SINTÉTICOS («Villa Sintética»): ninguna fila procede de un censo real.
import { beforeAll, describe, expect, it } from 'vitest';
import { libroConFilas } from '../data/xlsxItinerarios';
import { escenario, importar } from './censo2026.fixture';
import { indiceObservaciones, indiceOcupaciones } from './consultas';
import { vistaVigente, dbVigente } from './datoVigente';
import { compararCampanas, resumenCampana } from './estadisticas';
import { COLUMNAS_CENSO_FINAL, exportarCensoFinal } from './exportacionCensoFinal';
import { filasOficina } from './oficina';
import { datosCampana, resumen, type UnidadPanel } from './panel';
import { propuestaVacioLimpio } from './revisionGeneral';
import { categoriasDelCatalogo, OPCIONES_CATEGORIAS_2026 } from './revisionCategoriaIT1';
import type { BaseDatos } from './db';

let base: BaseDatos;
let c26: string;
let c25: string;
/** Id de la fila de 2026 por el nombre que traía. */
const reg = (nombre: string) => Object.values(base.registros).find((r) => r.itinerarioId && Object.values(r.datos).includes(nombre))!.id;
const servicios = categoriasDelCatalogo(OPCIONES_CATEGORIAS_2026.find((o) => o.etiqueta.startsWith('Servicios') && !o.requiereDescripcion)!.id);
const col = (c: string) => COLUMNAS_CENSO_FINAL.indexOf(c);

beforeAll(async () => {
  const e = await escenario();
  const p = await importar(e.db, e, 'IT1', await libroConFilas('IT1', [
    { calle: 'Calle Real', num: 20, nombre: 'BAR INVENTADO', fecha: '2026-05-02' },
    { calle: 'Calle Real', num: 22, nombre: 'TIENDA INVENTADA', fecha: '2026-05-02' },
    { calle: 'Calle Real', num: 24, nombre: 'CIERRA INVENTADA', fecha: '2026-05-02' },
    { calle: 'Calle Real', num: 26, vacio: true, fachada: 5, fecha: '2026-05-02' },
    { calle: 'Calle Real', num: 28, nombre: 'SIN TOCAR INVENTADA', fecha: '2026-05-02' },
  ]), 'IT1_SINTETICO.xlsx');
  base = p.aplicar().db; c26 = e.campanaId; c25 = e.historica;
});

/** Una corrección de cada tipo, como las guarda el servidor: por fila. */
function revisada(): BaseDatos {
  const db = structuredClone(base);
  const firma = { campanaId: c26, porId: 'p', fecha: '2026-11-20' };
  const bar = reg('BAR INVENTADO'), tienda = reg('TIENDA INVENTADA'), cierra = reg('CIERRA INVENTADA');
  const vacio = Object.values(base.registros).find((r) => r.itinerarioId && base.observaciones[r.id.replace(/^reg-/, 'obs-')]?.datos.vacio)!.id;
  db.revisionesCategoriaRegistros = { [bar]: { id: bar, registroId: bar, ...firma, estado: 'corregida', valores: { ...servicios } } };
  db.revisionesFranquiciaRegistros = { [bar]: { id: bar, registroId: bar, ...firma, estado: 'corregida', respuesta: 'si' } };
  const direccion = Object.values(base.registros[bar].datos);
  const calle = direccion.find((x) => x.includes('Real'))!;
  const no = { valor: 'no' } as const, si = { valor: 'si' } as const;
  db.revisionesDigitalRegistros = { [bar]: { id: bar, registroId: bar, ...firma, identidad: { nombre: 'BAR INVENTADO', direccion: calle, numero: '20' },
    decisiones: { web: si, googleBusiness: si, instagram: si, facebook: no, twitter: no, ventaOnline: no } } };
  const corr = (id: string, valores: Record<string, string>) => ({ id, registroId: id, ...firma, motivo: 'prueba', valores }) as never;
  db.correccionesRegistros = {
    [tienda]: corr(tienda, { nombre: 'TIENDA RENOMBRADA' }),
    [cierra]: corr(cierra, propuestaVacioLimpio('7,5')),
    [vacio]: corr(vacio, { vacio: '0', fachada: '', nombre: 'ABRE INVENTADA', franquicia: '0', instagram: '1' }),
  };
  return db;
}
const unidad = (us: UnidadPanel[], n: number) => us.find((u) => u.numero === n)!;

describe('Un solo dato: gráficos, tablas y Excel final', () => {
  it('sin ninguna revisión, los gráficos dan lo mismo que el Excel', () => {
    const us = datosCampana(base, c26).unidades;
    const x = exportarCensoFinal(base, c26);
    expect(resumen(us)).toMatchObject({ ocupados: x.resumen.ocupados, vacios: x.resumen.vacios });
  });

  it('cada corrección llega a los gráficos con el mismo valor que al Excel final', () => {
    const db = revisada();
    const us = datosCampana(db, c26).unidades;
    const x = exportarCensoFinal(db, c26);
    expect(us).toHaveLength(x.filas.length);
    expect(resumen(us)).toMatchObject({ ocupados: 4, vacios: 1 });
    for (const f of x.filas) {
      const u = unidad(us, Number(f[col('Num')]));
      expect(u.vacio ? '1' : '0').toBe(f[col('Local Vacío')]);
      expect(u.nombre ?? '').toBe(f[col('Nombre del negocio')]);
      expect(u.sector ?? '').toBe(f[col('GrActividad')]);
      if (u.vacio) expect(String(u.metros).replace('.', ',')).toBe(f[col('Long fachada')]);
      else {
        expect(u.franquicia).toBe({ 1: 'si', 0: 'no' }[f[col('Franquicia')]] ?? 'pendiente');
        for (const [v, c] of [['web', 'web'], ['instagram', 'Instagram'], ['facebook', 'Facebook']] as const) {
          expect(u.digital[v]?.respuesta).toBe({ 1: 'si', 0: 'no' }[f[col(c)]]);
        }
      }
    }
    expect(unidad(us, 20)).toMatchObject({ sector: 'Servicios', fuenteClasificacion: 'confirmada', franquicia: 'si', franquiciaOrigen: 'manual', digitalEstado: 'verificada' });
    expect(unidad(us, 26).nombre).toBe('ABRE INVENTADA');
  });

  it('Análisis cuenta lo mismo, y el censo anterior no cambia', () => {
    const db = revisada();
    const v = dbVigente(db, Object.keys(db.campanas));
    const r = resumenCampana(v, c26);
    expect(r).toMatchObject({ locales: 5, ocupados: 4, vacios: 1 });
    expect(r.porGrupo.Servicios).toBe(1);
    expect(r.digital).toMatchObject({ verificados: 1, conWeb: 1, conInstagram: 1, conGoogle: 1 });
    expect(datosCampana(db, c25)).toEqual(datosCampana(base, c25));
    const antes = compararCampanas(base, c25, c26), ahora = compararCampanas(v, c25, c26);
    expect({ ...ahora.anterior, porGrupo: 0 }).toEqual({ ...antes.anterior, porGrupo: 0 });
  });

  it('«Ver registros» deja de dar por pendiente lo ya revisado', () => {
    const db = vistaVigente(revisada(), c26).db;
    const filas = filasOficina(db, c26, { obs: indiceObservaciones(db), ocu: indiceOcupaciones(db) });
    const bar = filas.find((f) => f.numero === 20 && f.situacion === 'registrado')!;
    expect(bar.rev).toMatchObject({ categorizacion: 'revisado', franquicia: 'revisado', digital: 'revisado', validacion: 'pendiente' });
    expect(bar).toMatchObject({ grupo: 'Servicios', franquicia: { respuesta: 'si' }, digital: 'verificada' });
    expect(filas.find((f) => f.numero === 24)).toMatchObject({ vacio: true, metros: 7.5 });
    expect(filas.find((f) => f.numero === 28)!.rev.categorizacion).toBe('pendiente');
  });

  it('una revisión de otra campaña no se aplica', () => {
    const db = revisada();
    for (const c of [db.revisionesCategoriaRegistros!, db.revisionesFranquiciaRegistros!, db.revisionesDigitalRegistros!, db.correccionesRegistros!]) {
      for (const r of Object.values(c)) r.campanaId = c25;
    }
    expect(datosCampana(db, c26)).toEqual(datosCampana(base, c26));
  });

  it('es solo una vista: no toca la base, y aplicarla dos veces no cambia nada ni el Excel', () => {
    const db = revisada();
    const copia = structuredClone(db);
    const v = vistaVigente(db, c26).db;
    expect(db).toEqual(copia);
    expect(vistaVigente(v, c26).db).toEqual(v);
    expect(exportarCensoFinal(v, c26)).toEqual(exportarCensoFinal(db, c26));
  });
});
