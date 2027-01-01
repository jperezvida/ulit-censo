import { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import '../../styles/precenso.css';
import { ArrowLeft, Footprints, Info, Route as IconoRuta } from 'lucide-react';
import { useContexto } from '../../store/contexto';
import { vigenteDe } from '../../store/FuenteVigente';
import { useFuenteOficina } from '../../store/fuenteOficina';
import { itinerariosDe } from '../../domain/consultas';
import { ambitoPrecenso } from '../../domain/precenso';
import { claseCampana } from '../../domain/municipios';
import { fmt } from '../../components/ui';
import { PrepararSalida } from '../espacios/Precenso';
import { EmpezarEnCalle } from './EmpezarEnCalle';

/**
 * «Salida a calle»: preparación del trabajo de campo de los itinerarios de la campaña activa (precenso).
 * Funciona en consulta: no escribe en el censo, ni en el servidor ni en este navegador.
 */
export default function SalidaPage() {
  const { itId } = useParams();
  const { db, municipio, campana, referencia } = useContexto();
  const soloLectura = useFuenteOficina()?.soloLectura === true;
  const its = useMemo(() => (campana ? itinerariosDe(db, campana.id) : []), [db, campana]);
  const it = itId ? db.itinerarios[itId] : undefined;

  if (!campana || claseCampana(campana) !== 'operativa') {
    return (
      <div className="pagina salida-app">
        <Cabecera />
        <div className="t-info aviso" role="note"><Info size={15} /> <span>La campaña activa ({campana?.nombre ?? 'ninguna'}) es un censo anterior. Elija una campaña en curso en el selector de la barra superior.</span></div>
      </div>
    );
  }
  if (it && it.campanaId === campana.id) {
    return (
      <div className="pagina salida-app">
        <PrepararSalida key={it.id} db={soloLectura ? vigenteDe(db) : db} campanaId={campana.id} itinerarioId={it.id}
          enCalle={(p) => <EmpezarEnCalle precenso={p} campana={campana.nombre} ruta={`/salida/${it.id}/calle`} />}
          volver={<Link to="/salida" className="btn s"><ArrowLeft size={14} /> Todos los itinerarios</Link>} />
      </div>
    );
  }
  return (
    <div className="pagina salida-app">
      <Cabecera />
      <p className="muted" style={{ marginTop: 0 }}>
        {municipio.nombre} · {campana.nombre}{referencia ? <> · censo anterior: <b>{referencia.nombre}</b></> : ' · censo nuevo (sin censo anterior)'}.
        {soloLectura && ' Consulta: no se guarda nada.'}
      </p>
      {its.length === 0 ? <p className="muted">La campaña todavía no tiene itinerarios.</p> : (
        <ul className="ux-lista" aria-label="Itinerarios para preparar">
          {its.map((x) => {
            const a = ambitoPrecenso(db, x.id);
            return (
              <li key={x.id} className="ux-item">
                <div className="ux-item-cab">
                  <span className="it-color" style={{ background: x.color }} />
                  <b>{x.codigo}</b>
                  {x.nombre && x.nombre !== `Itinerario ${x.codigo}` && <span className="muted">{x.nombre}</span>}
                  <span className={`chip ${a.origen === 'vacio' ? 'aviso' : 'ok'}`}>
                    {a.origen === 'tramos' ? `${fmt(a.calles.length)} calles planificadas` : a.origen === 'observaciones' ? `${fmt(a.calles.length)} calles con locales del Excel` : 'Sin calles'}
                  </span>
                  <span className="esp" />
                  {a.origen !== 'vacio'
                    ? <Link className="btn s primario" to={`/salida/${x.id}`}><Footprints size={13} /> Preparar salida</Link>
                    : soloLectura ? <span className="muted">Tendrá calles cuando se suba su Excel.</span>
                      : <Link className="btn s" to="/territorio"><IconoRuta size={13} /> Asignar calles en Territorio</Link>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Cabecera() {
  return (
    <div className="pagina-cab">
      <div className="esp">
        <div className="rotulo sin-linea">Preparar el trabajo de campo</div>
        <h1>Salida a calle</h1>
        <p>Para cada itinerario, una lista calle a calle con el censo anterior y los negocios publicados en fuentes abiertas (OpenStreetMap, Overture Maps), para comprobarla a pie de calle e imprimirla.</p>
      </div>
    </div>
  );
}
