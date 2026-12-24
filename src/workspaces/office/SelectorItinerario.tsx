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
 * Fase 1 antes de categorizar (decisión del responsable, 24-12-2026): un itinerario cuya
 * categorización (o revisión de franquicias) no ha empezado no se puede empezar mientras su
 * Revisión general tenga errores corregibles. Si ya empezó, solo se avisa, para no cortar el trabajo.
 * Los errores que la aplicación aún no sabe corregir (número de portal, negocio repetido) se avisan.
 */
export function BloqueoFase1({ itinerario, pendientes, que }: { itinerario: string; pendientes: { bloquean: number; avisan: number }; que: string }) {
  const total = pendientes.bloquean + pendientes.avisan;
  return <section className="tarjeta aviso-fase1 bloqueo-fase1" role="alert" aria-label="Revisión general pendiente">
    <h3 style={{ marginTop: 0 }}>Antes de empezar {que} de {itinerario}, termina su Revisión general</h3>
    <p><b>{itinerario} tiene {pendientes.bloquean} {pendientes.bloquean === 1 ? 'fila' : 'filas'} con errores</b> (vacíos sin metros, negocios con metros como si fueran vacíos, LV con nombre, estado que falta…).
      Se corrigen en la Revisión general; cuando no quede ninguno, podrás empezar.</p>
    {total > pendientes.bloquean && <p className="muted">Además hay {pendientes.avisan} {pendientes.avisan === 1 ? 'fila' : 'filas'} con número de portal o negocio repetido por revisar; esas no impiden empezar.</p>}
    <Link className="btn primario" to={`/oficina/revision-general?it=${encodeURIComponent(itinerario)}`}>Abrir la Revisión general de {itinerario}</Link>
  </section>;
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
