/**
 * Guardado en ESTE móvil de las sesiones «A pie de calle» (localStorage, una clave por campaña e itinerario).
 * Nada sale del dispositivo hasta que la persona envía o descarga el archivo para la oficina.
 * Cada acceso va protegido: en modo privado o con el almacenamiento bloqueado, se informa y no se rompe nada.
 */
import type { Id } from '../domain/types';
import { leerSesion, type SesionCalle } from '../domain/aPieDeCalle';

const PREFIJO = 'ulit:a-pie-de-calle:v1:';
export const claveSesion = (campanaId: Id, itinerarioId: Id) => `${PREFIJO}${campanaId}:${itinerarioId}`;

export function cargarSesion(campanaId: Id, itinerarioId: Id): SesionCalle | null {
  try {
    const t = window.localStorage.getItem(claveSesion(campanaId, itinerarioId));
    if (!t) return null;
    const r = leerSesion(t, { campanaId, itinerarioId });
    return r.ok ? r.sesion : null;
  } catch {
    return null;
  }
}

/** Lo guardado en este móvil que no se puede abrir (dañado o de otra versión), tal cual, para no pisarlo sin copia. */
export function sesionIlegible(campanaId: Id, itinerarioId: Id): string | null {
  try {
    const t = window.localStorage.getItem(claveSesion(campanaId, itinerarioId));
    return t && !cargarSesion(campanaId, itinerarioId) ? t : null;
  } catch {
    return null;
  }
}

/** Guarda y comprueba leyendo de vuelta. Devuelve false si el móvil no lo ha guardado. */
export function guardarSesion(s: SesionCalle): boolean {
  try {
    const clave = claveSesion(s.campanaId, s.itinerarioId);
    const t = JSON.stringify(s);
    window.localStorage.setItem(clave, t);
    return window.localStorage.getItem(clave) === t;
  } catch {
    return false;
  }
}

export function borrarSesion(campanaId: Id, itinerarioId: Id): void {
  try { window.localStorage.removeItem(claveSesion(campanaId, itinerarioId)); } catch { /* sin almacenamiento */ }
}

/** Pide al navegador que no borre estos datos por falta de espacio (si lo admite). */
export function pedirGuardadoPersistente(): void {
  try { void navigator.storage?.persist?.(); } catch { /* no disponible */ }
}
