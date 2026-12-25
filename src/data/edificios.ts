import { leerEdificios, type Edificios } from '../domain/edificios3d';
import { leerPortales, type Portales } from '../domain/portales';
import { municipioDeEspacio } from '../domain/espacios';
import type { Id } from '../domain/types';
import { MEDINA } from './callejero';

/**
 * Instantáneas para la vista 3D (`scripts/overture/edificios.py` y `portales.py`). Para otro municipio basta con
 * generar las suyas y añadirlas aquí: sin ellas, la vista 3D aparece deshabilitada.
 */
const DE_MEDINA = { edificios: './data/medina-edificios.json', portales: './data/medina-portales.json' };
/** Medina tiene un identificador en la demostración y otro en cada espacio (ensayo y real). */
const INSTANTANEAS: Record<Id, { edificios: string; portales: string }> = {
  [MEDINA.id]: DE_MEDINA,
  [municipioDeEspacio('ensayo')]: DE_MEDINA,
  [municipioDeEspacio('real')]: DE_MEDINA,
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
