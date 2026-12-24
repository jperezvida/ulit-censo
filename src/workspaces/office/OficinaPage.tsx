import { Link, Navigate, Route, Routes, useSearchParams } from 'react-router-dom';
import { useFuenteOficina } from '../../store/fuenteOficina';
import PanelItinerarios from './PanelItinerarios';
import EspacioOficina from './EspacioOficina';
import PendientesSinLocal from './PendientesSinLocal';
import RevisionGeneral from './RevisionGeneral';
import CategoriaIT1 from './CategoriaIT1';
import FranquiciaIT1 from './FranquiciaIT1';
import RadarDigitalIT1 from './RadarDigitalIT1';

/** Enlaces antiguos de la bandeja (?vista=…) → vista general municipal con la tarea equivalente. */
const VISTA_A_TAREA: Record<string, string> = { categorizar: 'categorizacion', digital: 'digital', dudosos: 'incidencias', errores: 'incidencias', duplicados: 'incidencias' };

function Entrada() {
  const [params] = useSearchParams();
  if (params.get('vista') || params.get('calle') || params.get('sel')) {
    const p = new URLSearchParams();
    p.set('tarea', VISTA_A_TAREA[params.get('vista') ?? ''] ?? 'todos');
    p.set('filtro', params.get('vista') ? 'pendientes' : 'todos');
    for (const k of ['calle', 'sel']) if (params.get(k)) p.set(k, params.get(k)!);
    return <Navigate to={`/oficina/municipal?${p}`} replace />;
  }
  return <PanelItinerarios />;
}

/** Oficina: primero los itinerarios; la vista general municipal queda como opción secundaria. */
export default function OficinaPage() {
  // Las revisiones de Oficina se guardan con operaciones propias de Medina 2026.
  if (useFuenteOficina()?.gestionCensos) return <div className="pagina"><h1>Oficina</h1><p>La Oficina todavía no está disponible para este municipio. <Link to="/campanas">Volver a Campañas</Link></p></div>;
  return (
    <Routes>
      <Route index element={<Entrada />} />
      <Route path="it/:itId" element={<EspacioOficina />} />
      <Route path="municipal" element={<EspacioOficina municipal />} />
      <Route path="sin-local" element={<PendientesSinLocal />} />
      <Route path="revision-general" element={<RevisionGeneral />} />
      <Route path="categoria-it1" element={<CategoriaIT1 />} />
      <Route path="franquicia-it1" element={<FranquiciaIT1 />} />
      <Route path="radar-digital-it1" element={<RadarDigitalIT1 />} />
      <Route path="*" element={<Navigate to="/oficina" replace />} />
    </Routes>
  );
}
