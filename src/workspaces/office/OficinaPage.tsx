import { Link, Navigate, Route, Routes, useSearchParams } from 'react-router-dom';
import { useFuenteOficina } from '../../store/fuenteOficina';
import { useContexto } from '../../store/contexto';
import { importacionesDeCampana } from '../../domain/campanaOperativa';
import { censoTerminado, claseCampana } from '../../domain/municipios';
import { fmt } from '../../components/ui';
import PanelItinerarios from './PanelItinerarios';
import EspacioOficina from './EspacioOficina';
import PendientesSinLocal from './PendientesSinLocal';
import RevisionGeneral from './RevisionGeneral';
import CategoriaIT1 from './CategoriaIT1';
import FranquiciaIT1 from './FranquiciaIT1';
import RadarDigitalIT1 from './RadarDigitalIT1';
import '../../styles/territorio.css';
import '../../styles/espacios.css';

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

/** Censos que se consultan pero no se revisan aquí: los terminados y, de momento, los que no son Medina 2026. */
function OficinaConsulta() {
  const { db, campana } = useContexto();
  const entregados = importacionesDeCampana(db, campana!.id).sort((a, b) => a.c1!.itinerario!.codigo.localeCompare(b.c1!.itinerario!.codigo, 'es', { numeric: true }));
  const ver = '?tarea=todos&filtro=todos';
  return (
    <div className="pagina">
      <div className="rotulo">04 · Oficina · {campana!.nombre}</div>
      <h1>Oficina</h1>
      <div className="t-info" role="note" style={{ margin: '12px 0' }}><span>{censoTerminado(campana!)
        ? <>{campana!.nombre} está terminado: se consulta, pero no se cambia. Si hay que corregir algo, administración puede reabrirlo en <Link to="/campanas">Campañas</Link>.</>
        : 'Aquí se consulta lo que ya ha llegado. Revisar categorías, franquicias y presencia digital todavía no se puede en este censo.'}</span></div>
      {entregados.length === 0 ? <p>Todavía no ha llegado ningún itinerario. <Link to="/campanas">Ir a Campañas</Link></p> : <>
        <p><Link className="btn" to={`/oficina/municipal${ver}`}>Ver todos los registros</Link></p>
        <ul className="ux-lista" aria-label="Itinerarios en Oficina">{entregados.map((i) => <li key={i.id} className="ux-item"><div className="ux-item-cab">
          <b>{i.c1!.itinerario!.codigo}</b><span className="muted">{fmt(i.filas)} filas</span><span className="esp" />
          <Link className="btn s" to={`/oficina/it/${i.c1!.itinerario!.id}${ver}`}>Ver registros</Link></div></li>)}</ul></>}
    </div>
  );
}

/** Oficina: primero los itinerarios; la vista general municipal queda como opción secundaria. */
export default function OficinaPage() {
  const fuente = useFuenteOficina();
  const { campana } = useContexto();
  // Las revisiones de Oficina se guardan con operaciones propias de Medina 2026, y un censo terminado no se revisa.
  if (fuente?.soloLectura && campana && claseCampana(campana) === 'operativa' && (fuente.gestionCensos || campana.anio !== 2026 || censoTerminado(campana))) {
    return (
      <Routes>
        <Route path="it/:itId" element={<EspacioOficina />} />
        <Route path="municipal" element={<EspacioOficina municipal />} />
        <Route path="*" element={<OficinaConsulta />} />
      </Routes>
    );
  }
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
