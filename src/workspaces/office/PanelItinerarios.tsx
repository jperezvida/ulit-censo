import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowRight, BadgeCheck, ClipboardCheck, Clock, Globe, Lock, Map, Store, Tags } from 'lucide-react';
import { useContexto } from '../../store/contexto';
import { useFuenteOficina } from '../../store/fuenteOficina';
import { ESTADO_OFICINA_TXT } from '../../domain/bloqueo';
import type { Contador, ResumenItinerario } from '../../domain/oficina';
import { Sim, fmt, fmtFecha } from '../../components/ui';
import { useResumenes } from './contextoOficina';
import '../../styles/oficina-b2.css';

/** Entrada de Oficina: los itinerarios de la campaña con su progreso independiente. */
export default function PanelItinerarios() {
  const { db, campana, municipio } = useContexto();
  const resumenes = useResumenes();
  const nav = useNavigate();
  const fuente = useFuenteOficina();
  const sinLocal = campana ? (() => {
    const ids = new Set(Object.values(db.importaciones).filter((i) => i.campanaId === campana.id && i.estado === 'confirmada').map((i) => i.id));
    const asociados = new Set(Object.values(db.vinculos).filter((v) => v.origen.tipo === 'registro' && v.localId).map((v) => v.origen.id));
    return Object.values(db.registros).filter((r) => ids.has(r.importacionId) && !asociados.has(r.id) && !r.exclusion).length;
  })() : 0;
  if (!campana) return null;
  const its = resumenes.filter((r) => r.itinerarioId);
  const fuera = resumenes.find((r) => !r.itinerarioId);
  return (
    <div className="ofi-inicio scroll-fino">
      <header className="ofi-inicio-cab">
        <div>
          <div className="rotulo">04 · Oficina · {campana.nombre}</div>
          <h1>Itinerarios</h1>
          <p className="muted">Cada itinerario tiene su propio progreso. Entra en uno para trabajar sus registros por tareas o por establecimientos.</p>
        </div>
        <span className="esp" />
        {campana.procedencia === 'simulado' && <Sim texto={`${municipio.nombre}: datos ficticios`} />}
        {fuente?.soloLectura && sinLocal > 0 && (
          <button className="btn primario" onClick={() => nav('/oficina/sin-local')}>
            <AlertTriangle size={15} /> Ver {fmt(sinLocal)} filas sin local
          </button>
        )}
        {campana.anio === 2026 && <button className="btn" onClick={() => nav('/oficina/radar-digital-it1')}
          title="Radar Digital: investigación de todos los negocios ocupados de la campaña 2026">
          <Globe size={15} /> Radar Digital · campaña completa
        </button>}
        <button className="btn" onClick={() => nav('/oficina/revision-general')} title="Comprobación automática de coherencia de los Excel incorporados">
          <ClipboardCheck size={15} /> Revisión general
        </button>
        <button className="btn" onClick={() => nav('/oficina/municipal')} title="Todos los registros de la campaña, sin separar por itinerario">
          <Map size={15} /> Vista general municipal
        </button>
      </header>

      {its.length === 0 && <div className="t-info">Esta campaña no tiene itinerarios. Puedes trabajar en la vista general municipal.</div>}

      <div className="ofi-tarjetas">
        {its.map((r) => (
          <TarjetaItinerario key={r.itinerarioId} r={r} quien={r.cierre ? db.personas[r.cierre.porId]?.nombre ?? r.cierre.porId : undefined} onAbrir={(q) => nav(`/oficina/it/${r.itinerarioId}${q}`)} onCategorizarIT1={() => nav(`/oficina/categoria-it1?it=${encodeURIComponent(r.codigo)}`)} onFranquiciaIT1={() => nav(`/oficina/franquicia-it1?it=${encodeURIComponent(r.codigo)}`)} onRadarDigitalIT1={() => nav(`/oficina/radar-digital-it1?it=${encodeURIComponent(r.codigo)}`)} />
        ))}
      </div>

      {fuera && (
        <div className="t-info aviso" style={{ marginTop: 16 }}>
          <AlertTriangle size={15} /> {fmt(fuera.total)} registro(s) no pertenecen a ningún itinerario de la campaña.
          <button className="btn s" style={{ marginLeft: 'auto' }} onClick={() => nav('/oficina/municipal?tarea=todos&filtro=todos&sinIt=1')}>Ver en la vista municipal</button>
        </div>
      )}
    </div>
  );
}

function Progreso({ titulo, c, icono, onClick, etiquetaHechos = 'revisados' }: { titulo: string; c: Contador; icono: React.ReactNode; onClick?: () => void; etiquetaHechos?: string }) {
  const total = c.hechos + c.pendientes;
  const pct = total ? c.hechos / total : 0;
  return (
    <button className="ofi-prog" onClick={onClick} disabled={!onClick} aria-label={`${titulo}: ${c.hechos} ${etiquetaHechos}, ${c.pendientes} pendientes`}>
      <span className="ofi-prog-t">{icono}{titulo}</span>
      <span className="ofi-prog-barra"><i style={{ width: `${pct * 100}%` }} /></span>
      <span className="ofi-prog-n">
        <b>{fmt(c.hechos)}</b> {etiquetaHechos} · <span className={c.pendientes ? 'ofi-pend' : 'muted'}>{fmt(c.pendientes)} pendientes</span>
      </span>
    </button>
  );
}

function TarjetaItinerario({ r, quien, onAbrir, onCategorizarIT1, onFranquiciaIT1, onRadarDigitalIT1 }: { r: ResumenItinerario; quien?: string; onAbrir: (query: string) => void; onCategorizarIT1: () => void; onFranquiciaIT1: () => void; onRadarDigitalIT1: () => void }) {
  const cerrada = r.estado === 'revision-cerrada';
  return (
    <article className={`ofi-tarjeta ${cerrada ? 'cerrada' : ''} ${r.estado === 'validado' ? 'validada' : ''}`} aria-label={`Itinerario ${r.codigo}`}>
      <header>
        <b className="mono">{r.codigo}</b>
        <span className="ofi-tarjeta-nombre">{r.nombre}</span>
        <span className="esp" />
        <EstadoRevision estado={r.estado} />
      </header>
      <div className="ofi-calles muted">
        {fmt(r.calles.total)} calles · {fmt(r.calles.completadas)} completadas{r.calles.sinLocales ? ` (${r.calles.sinLocales} sin locales)` : ''}
        {r.calles.enCurso ? ` · ${r.calles.enCurso} en curso` : ''}{r.calles.parciales ? ` · ${r.calles.parciales} parciales` : ''}
      </div>
      <Progreso titulo="Trabajo de campo" c={r.campo} etiquetaHechos="registrados" icono={<Store size={13} />} onClick={r.campo.pendientes ? () => onAbrir('?tarea=todos&filtro=sin-visitar') : undefined} />
      {r.categorizacionExcel ? <>
        <Progreso titulo="Categorización del Excel" c={r.categorizacionExcel} icono={<Tags size={13} />}
          onClick={onCategorizarIT1} />
        <div className="muted" style={{ fontSize: 12, padding: '3px 0 9px' }}
          title="La categorización revisada por fila del Excel no equivale a validar un local físico ni resuelve las filas sin vincular.">
          Revisión de locales físicos: <b>{fmt(r.categorizacion.hechos)} de {fmt(r.categorizacion.hechos + r.categorizacion.pendientes)}</b> con revisión de Oficina
          {' · '}<button type="button" className="btn s fantasma" style={{ padding: '0 3px', fontSize: 12 }}
            onClick={() => onAbrir('?tarea=categorizacion&filtro=pendientes')}>Ver seguimiento de locales</button>
        </div>
      </> : <Progreso titulo="Categorización" c={r.categorizacion} icono={<Tags size={13} />}
        onClick={() => onAbrir('?tarea=categorizacion&filtro=pendientes')} />}
      {r.digitalExcel ? <>
        <Progreso titulo="Revisión digital guardada (6 campos por registro)" c={r.digitalExcel} icono={<Globe size={13}/>} onClick={onRadarDigitalIT1}/>
        <div className="muted" style={{ fontSize: 12, padding: '3px 0 9px' }}>
          Presencia digital de locales físicos: <b>{fmt(r.digital.hechos)} de {fmt(r.digital.hechos + r.digital.pendientes)}</b>
          {' · '}<button type="button" className="btn s fantasma" style={{ padding: '0 3px', fontSize: 12 }}
            onClick={() => onAbrir('?tarea=digital&filtro=pendientes')}>Ver seguimiento de locales</button>
          <button type="button" className="btn s fantasma" onClick={onRadarDigitalIT1}>
            <Globe size={13}/> Abrir Radar Digital
          </button>
          <span style={{ display:'block', fontSize: 11 }}>Solo cuentan las seis decisiones guardadas en el servidor; no equivale a verificar el local físico.</span>
        </div>
      </> : <Progreso titulo="Presencia digital" c={r.digital} icono={<Globe size={13} />} onClick={() => onAbrir('?tarea=digital&filtro=pendientes')} />}
      {r.franquiciasExcel ? <>
        <Progreso titulo="Franquicias del Excel" c={r.franquiciasExcel} icono={<BadgeCheck size={13} />} onClick={onFranquiciaIT1} />
        <div className="muted" style={{ fontSize: 12, padding: '3px 0 9px' }}>
          Revisión de franquicias en locales físicos: <b>{fmt(r.franquicias.hechos)} de {fmt(r.franquicias.hechos+r.franquicias.pendientes)}</b>
          {' · '}<button type="button" className="btn s fantasma" style={{padding:'0 3px',fontSize:12}}
            onClick={()=>onAbrir('?tarea=franquicias&filtro=pendientes')}>Ver seguimiento de locales</button>
        </div>
      </> : <Progreso titulo="Franquicias" c={r.franquicias} icono={<BadgeCheck size={13} />}
        onClick={() => onAbrir('?tarea=franquicias&filtro=pendientes')} />}
      <button className="ofi-fila-dato ofi-incid" onClick={() => onAbrir('?tarea=incidencias&filtro=pendientes')} disabled={!r.incidencias && !r.errores}>
        <span><AlertTriangle size={13} /> Incidencias y contradicciones</span>
        <span>
          <b className={r.incidencias ? 'ofi-pend' : 'muted'}>{fmt(r.incidencias)}</b>
          {r.errores > 0 && <span className="muted"> · {fmt(r.errores)} con errores</span>}
          {r.cronologiaIncierta > 0 && <span className="chip dudoso" style={{ marginLeft: 6 }}><Clock size={11} /> {r.cronologiaIncierta} cronología</span>}
          {r.avisos > 0 && <span className="tag amarillo" style={{ marginLeft: 6 }} title="Clasificaciones sospechosas: avisos no bloqueantes para revisión humana">{fmt(r.avisos)} avisos de clasificación</span>}
        </span>
      </button>
      <div className="ofi-fila-dato">
        <span className="muted">Revisión final</span>
        <span style={{ fontSize: 12 }}>
          {r.cierre ? `${r.cierre.accion === 'reabrir' ? 'Reabierto' : r.cierre.accion === 'validar' ? 'Validado' : 'Cerrado'} por ${quien} · ${fmtFecha(r.cierre.fecha)}` : 'Sin cerrar'}
        </span>
      </div>
      <footer>
        <button className="btn s primario" onClick={() => onAbrir('?tarea=todos&filtro=pendientes')}>Abrir pendientes <ArrowRight size={13} /></button>
        <button className="btn s fantasma" onClick={() => onAbrir('?tarea=todos&filtro=todos')}>Todos los registros ({fmt(r.total)})</button>
      </footer>
    </article>
  );
}

export function EstadoRevision({ estado }: { estado: ResumenItinerario['estado'] }) {
  if (estado === 'revision-cerrada') {
    return (
      <span className="chip aviso ofi-estado" title={ESTADO_OFICINA_TXT[estado]}>
        <Lock size={11} /> Revisión cerrada · provisional · no apta para exportación municipal
      </span>
    );
  }
  if (estado === 'validado') return <span className="chip ok ofi-estado"><Lock size={11} /> Validado (definitivo)</span>;
  if (estado === 'reabierto') return <span className="chip ofi-estado">Reabierto</span>;
  return <span className="chip ofi-estado">En revisión</span>;
}
