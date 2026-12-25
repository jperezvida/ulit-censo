import { claveCalle } from './text';
import type { Calle, LngLat } from './types';

/**
 * Posición de los portales según el conjunto estatal de direcciones (`scripts/overture/portales.py`): permite
 * situar un local real por su calle y su número sin inventar coordenadas. Es una posición de DIBUJO: se calcula
 * al vuelo, no se guarda en el local y no equivale a una posición verificada en campo.
 *
 * - **exacta**: existe ese número en esa calle;
 * - si no, el número más próximo de la misma acera, a `MAX_SALTO` como mucho: posición **aproximada**;
 * - sin número o sin nada cerca, no hay posición.
 */
export interface FuentePortales { release: string; escala: number; portales: number; licencia: string; /** Nombre en el callejero → vía del conjunto estatal (documentadas, no deducidas). */ equivalencias?: Record<string, string> }
export interface Portales { fuente: FuentePortales; porCalle: Map<string, Map<string, LngLat>> }

export const MAX_SALTO = 6;

const CONECTORES = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'y']);
/** Clave de vía sin conectores: el conjunto estatal escribe «CALLE RESPALDO MOTA» y OSM «Calle del Respaldo de la Mota». */
export const claveVia = (nombre: string) => claveCalle(nombre).split(' ').filter((w) => !CONECTORES.has(w)).join(' ');

export function leerPortales(json: unknown): Portales {
  const j = json as { __fuente?: FuentePortales; calles?: Record<string, (string | number)[]> };
  const f = j?.__fuente;
  if (!f?.licencia || !(f.escala > 0) || !j.calles) throw new Error('Archivo de portales sin procedencia o con otro formato.');
  const porCalle: Portales['porCalle'] = new Map();
  let n = 0;
  for (const [calle, ps] of Object.entries(j.calles)) {
    const k = claveVia(calle);
    const m = porCalle.get(k) ?? new Map<string, LngLat>();
    for (let i = 0; i + 2 < ps.length; i += 3) {
      n++;
      if (!m.has(String(ps[i]))) m.set(String(ps[i]), [Number(ps[i + 1]) / f.escala, Number(ps[i + 2]) / f.escala]);
    }
    porCalle.set(k, m);
  }
  if (n !== f.portales) throw new Error('El número de portales no coincide con su procedencia.');
  for (const [nombre, calle] of Object.entries(f.equivalencias ?? {})) {
    const m = porCalle.get(claveVia(calle));
    if (m && !porCalle.has(claveVia(nombre))) porCalle.set(claveVia(nombre), m);
  }
  return { fuente: f, porCalle };
}

export function buscarPortal(portales: Portales, calle: Pick<Calle, 'nombre' | 'alias'>, numero: number | null, sufijo?: string): { coord: LngLat; exacta: boolean } | undefined {
  if (numero === null) return undefined;
  const nombres = [calle.nombre, ...(calle.alias ?? []).map((a) => a.nombre)];
  const m = nombres.map((x) => portales.porCalle.get(claveVia(x))).find(Boolean);
  if (!m) return undefined;
  const suf = (sufijo ?? '').trim().toUpperCase();
  const exacta = m.get(`${numero}${suf}`) ?? m.get(String(numero));
  if (exacta) return { coord: exacta, exacta: true };
  let mejor: { salto: number; coord: LngLat } | undefined;
  for (const [n, coord] of m) {
    const salto = Math.abs(parseInt(n, 10) - numero);
    if (salto % 2 === 0 && salto <= MAX_SALTO && (!mejor || salto < mejor.salto)) mejor = { salto, coord };
  }
  return mejor && { coord: mejor.coord, exacta: false };
}
