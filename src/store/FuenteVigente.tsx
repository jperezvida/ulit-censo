import { useMemo, type ReactNode } from 'react';
import type { BaseDatos } from '../domain/db';
import { dbVigente } from '../domain/datoVigente';
import { FuenteOficinaContext, useFuenteOficina } from './fuenteOficina';

/** La base de la aplicación no se modifica en el sitio (cada cambio crea otra): se puede recordar su vista. */
const vistas = new WeakMap<BaseDatos, BaseDatos>();
export function vigenteDe(db: BaseDatos): BaseDatos {
  let v = vistas.get(db);
  if (!v) vistas.set(db, (v = dbVigente(db, Object.keys(db.campanas))));
  return v;
}

/**
 * Pantallas de CONSULTA del censo real: muestran los valores vigentes (los del Excel final). Solo actúa
 * con una fuente de solo lectura; donde se puede escribir se sigue viendo la base guardada.
 */
export function FuenteVigente({ children }: { children: ReactNode }) {
  const fuente = useFuenteOficina();
  const vista = useMemo(() => (fuente?.soloLectura ? { ...fuente, db: vigenteDe(fuente.db) } : fuente), [fuente]);
  return <FuenteOficinaContext.Provider value={vista}>{children}</FuenteOficinaContext.Provider>;
}
