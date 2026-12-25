import { leerEdificios, type Edificios } from '../domain/edificios3d';
import { leerPortales, type Portales } from '../domain/portales';
import type { Id } from '../domain/types';
import { MEDINA } from './callejero';

/**
 * Instantáneas para la vista 3D (`scripts/overture/edificios.py` y `portales.py`). Para otro municipio basta con
 * generar las suyas y añadirlas aquí: sin ellas, la vista 3D aparece deshabilitada.
 */
const INSTANTANEAS: Record<Id, { edificios: string; portales: string }> = {
  [MEDINA.id]: { edificios: './data/medina-edificios.json', portales: './data/medina-portales.json' },
};
export interface Entorno3D { edificios: Edificios; portales: Portales }

export const hayEdificios = (municipioId: Id) => municipioId in INSTANTANEAS;

const leer = async (url: string): Promise<unknown> => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
};
const cache = new Map<Id, Promise<Entorno3D>>();
/** Carga las instantáneas la primera vez que se abre la vista 3D (≈180 KB comprimidas). */
export function cargarEntorno3D(municipioId: Id): Promise<Entorno3D> {
  let p = cache.get(municipioId);
  if (!p) {
    const u = INSTANTANEAS[municipioId];
    p = Promise.all([leer(u.edificios), leer(u.portales)]).then(([e, n]) => ({ edificios: leerEdificios(e), portales: leerPortales(n) }));
    p.catch(() => cache.delete(municipioId)); // un fallo de red se puede reintentar
    cache.set(municipioId, p);
  }
  return p;
}
