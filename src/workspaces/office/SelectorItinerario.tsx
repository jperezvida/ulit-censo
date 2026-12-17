import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

/**
 * Itinerario activo de una revisión por fila del Excel (categorías, franquicias).
 * Viene de `?it=IT3` (los enlaces del panel de itinerarios ya lo traen) y, si no es válido,
 * cae en IT1 o en el primero disponible. Cambiarlo reescribe la URL sin añadir historial.
 */
export function useItinerarioRevision(codigos: readonly string[]) {
  const [parametros, setParametros] = useSearchParams();
  const lista = useMemo(() => [...new Set(codigos)]
    .sort((a, b) => a.localeCompare(b, 'es', { numeric: true })), [codigos]);
  const pedido = parametros.get('it')?.slice(0, 80) ?? '';
  const actual = lista.includes(pedido) ? pedido : lista.includes('IT1') ? 'IT1' : lista[0] ?? '';
  const elegir = (codigo: string) => {
    const p = new URLSearchParams(parametros);
    p.set('it', codigo);
    setParametros(p, { replace: true });
  };
  return { lista, actual, elegir };
}

export function SelectorItinerario({ lista, actual, elegir, deshabilitado }: {
  lista: readonly string[]; actual: string; elegir: (codigo: string) => void; deshabilitado?: boolean;
}) {
  if (lista.length < 2) return null;
  return <label className="selector-itinerario">
    Itinerario{' '}
    <select aria-label="Itinerario" value={actual} disabled={deshabilitado}
      onChange={(e) => elegir(e.target.value)}>
      {lista.map((it) => <option key={it} value={it}>{it}</option>)}
    </select>
  </label>;
}

/**
 * Aviso (no bloquea): la categorización y las franquicias parten de lo que decide la Revisión
 * general. Con incidencias de Fase 1 pendientes, una fila puede faltar (LV=1 con nombre) o
 * aparecer sin nombre. Se recomienda resolver antes la Fase 1 del itinerario.
 */
export function AvisoFase1Pendiente({ itinerario, pendientes }: { itinerario: string; pendientes: number }) {
  if (!itinerario || pendientes <= 0) return null;
  return <p className="aviso-fase1" role="note">
    <b>{itinerario} tiene {pendientes} {pendientes === 1 ? 'incidencia' : 'incidencias'} de la Revisión general (Fase 1) sin resolver.</b>{' '}
    Conviene corregirlas antes: una fila con LV=1 y nombre no aparece aquí hasta que se aclara.{' '}
    <Link to={`/oficina/revision-general?it=${encodeURIComponent(itinerario)}`}>Abrir la Revisión general de {itinerario}</Link>
  </p>;
}
