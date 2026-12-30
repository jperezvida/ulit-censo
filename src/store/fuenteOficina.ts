import { createContext, useContext } from 'react';
import { useStore } from './store';
import type { BaseDatos } from '../domain/db';
import type { Id, Rol } from '../domain/types';
import type { CambioDigitalReal } from './revisionDigitalReal';
import type { CambioRevisionGeneralReal } from './revisionGeneralReal';
import type { CambioCategoriaIT1 } from './categoriaIT1Real';
import type { DecisionCategoriaIT1, EstadoColaCategoriaIT1 } from './colaCategoriaIT1';
import type { DecisionFranquiciaIT1 } from '../domain/revisionFranquiciaIT1';
import type { EstadoColaFranquiciaIT1 } from './colaFranquiciaIT1';
import type { CapacidadCensos } from './censosReal';

export type Aplicar = (fn: (db: BaseDatos) => BaseDatos, etiqueta: string, opciones?: { silencioso?: boolean; sinAvisoError?: boolean }) => boolean;

/**
 * Fuente compartida de la interfaz completa. Sin proveedor, la aplicación trabaja con la demostración (`useStore`), como
 * siempre. Con proveedor (espacio de ensayo), lee la base del espacio, fija la campaña y la persona, y
 * guarda por la vía del espacio (`useEspacios.modificar`): nada se copia ni se escribe en la demostración.
 */
export interface FuenteOficina {
  db: BaseDatos;
  campanaId: Id;
  personaId: Id;
  roles: Rol[];
  aplicar: Aplicar;
  /** En la interfaz completa, una fuente real es de consulta hasta autorizar escrituras específicas. */
  soloLectura?: boolean;
  elegirCampana?: (campanaId: Id) => void;
  /** Recarga verificada desde Supabase después de una operación real restringida. */
  recargarReal?: () => Promise<void>;
  /** Aplica en memoria solo la corrección ya confirmada por Supabase, sin recargar el censo. */
  aplicarCorreccionReal?: (cambio: CambioRevisionGeneralReal) => void;
  /** Actualiza en memoria una categoría ya confirmada por la RPC de IT1. */
  aplicarRevisionCategoriaReal?: (cambio: CambioCategoriaIT1) => void;
  /** Decisiones pendientes de persistir; NUNCA equivale a confirmación del servidor. */
  estadoColaCategoriaIT1?: EstadoColaCategoriaIT1;
  encolarCategoriaIT1?: (decision: DecisionCategoriaIT1) => boolean;
  reintentarColaCategoriaIT1?: () => void;
  /** Cola específica por fila del Excel IT1: no se confunde con la revisión de locales. */
  estadoColaFranquiciaIT1?: EstadoColaFranquiciaIT1;
  encolarFranquiciaIT1?: (decision: DecisionFranquiciaIT1) => boolean;
  reintentarColaFranquiciaIT1?: () => void;
  aplicarRevisionDigitalReal?: (cambio: CambioDigitalReal) => void;
  versionReal?: number;
  /** Espacio de un municipio nuevo (0023): sus censos se gestionan con `store/censosReal`; Oficina aún no. */
  gestionCensos?: boolean;
  /** Municipios a los que accede la cuenta. `null`: el servidor no tiene la migración 0023. */
  censos?: CapacidadCensos | null;
  elegirEspacio?: (espacioId: string) => Promise<void>;
  /** Cierra la sesión. Falla si quedan decisiones por guardar. */
  salir?: () => Promise<void>;
}

export const FuenteOficinaContext = createContext<FuenteOficina | null>(null);
export const useFuenteOficina = () => useContext(FuenteOficinaContext);

/** Operación de escritura de Oficina sobre la fuente activa. */
export function useAplicar(): Aplicar {
  const f = useFuenteOficina();
  const demo = useStore((s) => s.aplicar);
  return f?.aplicar ?? demo;
}

/** Base de datos de la fuente activa. */
export function useDbOficina(): BaseDatos {
  const f = useFuenteOficina();
  const demo = useStore((s) => s.db);
  return f?.db ?? demo!;
}
