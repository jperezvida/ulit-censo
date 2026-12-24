import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowRight, BadgeCheck, Check, ClipboardCheck, Clock, Globe, Lock, Map, Store, Tags } from 'lucide-react';
import { useContexto } from '../../store/contexto';
import { ESTADO_OFICINA_TXT } from '../../domain/bloqueo';
import type { Contador, ResumenItinerario } from '../../domain/oficina';
import { auditarRevisionGeneral } from '../../domain/revisionGeneral';
import { Sim, fmt, fmtFecha } from '../../components/ui';
import { useResumenes } from './contextoOficina';
import '../../styles/oficina-b2.css';

/** Entrada de Oficina: los itinerarios de la campaña con su progreso independiente. */
export default function PanelItinerarios() {
  const { db, campana, municipio } = useContexto();
  const resumenes = useResumenes();
  const nav = useNavigate();
  const porRevisar = useMemo(() => campana ? auditarRevisionGeneral(db, campana.id).conIncidencias : 0, [db, campana]);
  if (!campana) return null;
  const its = resumenes.filter((r) => r.itinerarioId);
  const fuera = resumenes.find((r) => !r.itinerarioId);
  return (
    <div className="ofi-inicio scroll-fino">
      <header className="ofi-inicio-cab">
        <div>
          <div className="rotulo">04 · Oficina · {campana.nombre}</div>
          <h1>Itinerarios</h1>
          <p className="muted">Cada color es un paso del trabajo. Pulsa un paso para abrirlo o «Continuar» para seguir donde toca.</p>
        </div>
        <span className="esp" />
        {campana.procedencia === 'simulado' && <Sim texto={`${municipio.nombre}: datos ficticios`} />}
        <div className="ofi-inicio-acciones">
          <button className={`btn${porRevisar ? ' primario' : ''}`} onClick={() => nav('/oficina/revision-general')} title="Errores de los Excel incorporados: número de portal, vacíos, metros, filas sin local…">
            <ClipboardCheck size={15} /> Revisión general{porRevisar > 0 && ` · ${fmt(porRevisar)} por revisar`}
          </button>
          {campana.anio === 2026 && <button className="btn" onClick={() => nav('/oficina/radar-digital-it1')}
            title="Radar Digital: investigación de todos los negocios ocupados de la campaña 2026">
            <Globe size={15} /> Radar Digital
          </button>}
          <button className="btn" onClick={() => nav('/oficina/municipal')} title="Todos los registros de la campaña, sin separar por itinerario">
            <Map size={15} /> Vista general municipal
          </button>
        </div>
      </header>

      {its.length === 0 && <div className="t-info">Esta campaña no tiene itinerarios. Puedes trabajar en la vista general municipal.</div>}

      <div className="ofi-tarjetas">
        {its.map((r) => (
          <TarjetaItinerario key={r.itinerarioId} r={r} quien={r.cierre ? db.personas[r.cierre.porId]?.nombre ?? r.cierre.porId : undefined} onAbrir={(q) => nav(`/oficina/it/${r.itinerarioId}${q}`)} onRevisar={() => nav(`/oficina/revision-general?it=${encodeURIComponent(r.codigo)}`)} onCategorizarIT1={() => nav(`/oficina/categoria-it1?it=${encodeURIComponent(r.codigo)}`)} onFranquiciaIT1={() => nav(`/oficina/franquicia-it1?it=${encodeURIComponent(r.codigo)}`)} onRadarDigitalIT1={() => nav(`/oficina/radar-digital-it1?it=${encodeURIComponent(r.codigo)}`)} />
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

type Fase = 'campo' | 'revision' | 'categorizacion' | 'digital' | 'franquicias';
interface PasoItinerario {
  fase: Fase;
  titulo: string;
  icono: React.ReactNode;
  c: Contador;
  hechos: string;
  abrir?: () => void;
  /** No se puede empezar hasta terminar la Revisión general. */
  espera?: boolean;
}

/** Un paso del itinerario: color propio, lo que falta y un único destino. */
function Paso({ p, siguiente }: { p: PasoItinerario; siguiente: boolean }) {
  const total = p.c.hechos + p.c.pendientes;
  const hecho = total > 0 && !p.c.pendientes;
  return (
    <li>
      <button className={`itp fase-${p.fase}${siguiente ? ' siguiente' : ''}`} onClick={p.abrir} disabled={!p.abrir}
        aria-label={`${p.titulo}: ${p.c.hechos} ${p.hechos}, ${p.c.pendientes} pendientes${p.espera ? '; antes hay que terminar la Revisión general' : ''}`}
        title={p.espera ? 'Antes hay que terminar la Revisión general' : `${fmt(p.c.hechos)} de ${fmt(total)} ${p.hechos}`}>
        <span className="itp-icono" aria-hidden="true">{p.icono}</span>
        <span className="itp-titulo">{p.titulo}</span>
        <span className="itp-estado">
          {total === 0 ? <span className="muted">Sin datos</span>
            : hecho ? <><Check size={14} /> Hecho</>
              : <>{p.espera && <Lock size={12} />}<b>{fmt(p.c.pendientes)}</b> pendientes</>}
        </span>
        <span className="itp-barra" aria-hidden="true"><i style={{ width: `${total ? (p.c.hechos / total) * 100 : 0}%` }} /></span>
      </button>
    </li>
  );
}

function TarjetaItinerario({ r, quien, onAbrir, onRevisar, onCategorizarIT1, onFranquiciaIT1, onRadarDigitalIT1 }: { r: ResumenItinerario; quien?: string; onAbrir: (query: string) => void; onRevisar: () => void; onCategorizarIT1: () => void; onFranquiciaIT1: () => void; onRadarDigitalIT1: () => void }) {
  const cerrada = r.estado === 'revision-cerrada';
  const espera = (c: Contador) => !!r.revisionBloquea && c.hechos === 0 && c.pendientes > 0;
  const tarea = (t: string) => () => onAbrir(`?tarea=${t}&filtro=pendientes`);
  // Con Excel incorporado se trabaja por fila; el seguimiento por local queda en «Más detalles».
  const pasos: PasoItinerario[] = [
    { fase: 'campo', titulo: 'Trabajo de campo', icono: <Store size={16} />, c: r.campo, hechos: 'registrados', abrir: r.campo.pendientes ? () => onAbrir('?tarea=todos&filtro=sin-visitar') : undefined },
    ...(r.revisionGeneral ? [{ fase: 'revision' as const, titulo: 'Revisión general', icono: <ClipboardCheck size={16} />, c: r.revisionGeneral, hechos: 'correctas', abrir: onRevisar }] : []),
    { fase: 'categorizacion', titulo: 'Categorización', icono: <Tags size={16} />, c: r.categorizacionExcel ?? r.categorizacion, hechos: 'revisados', abrir: r.categorizacionExcel ? onCategorizarIT1 : tarea('categorizacion'), espera: !!r.categorizacionExcel && espera(r.categorizacionExcel) },
    { fase: 'digital', titulo: 'Presencia digital', icono: <Globe size={16} />, c: r.digitalExcel ?? r.digital, hechos: 'revisados', abrir: r.digitalExcel ? onRadarDigitalIT1 : tarea('digital') },
    { fase: 'franquicias', titulo: 'Franquicias', icono: <BadgeCheck size={16} />, c: r.franquiciasExcel ?? r.franquicias, hechos: 'revisados', abrir: r.franquiciasExcel ? onFranquiciaIT1 : tarea('franquicias'), espera: !!r.franquiciasExcel && espera(r.franquiciasExcel) },
  ];
  const siguiente = pasos.find((p) => p.c.pendientes > 0 && p.abrir);
  const porLocal = [
    r.categorizacionExcel && { t: 'Categoría', c: r.categorizacion, tarea: 'categorizacion' },
    r.digitalExcel && { t: 'Presencia digital', c: r.digital, tarea: 'digital' },
    r.franquiciasExcel && { t: 'Franquicia', c: r.franquicias, tarea: 'franquicias' },
  ].filter((x) => !!x);
  return (
    <article className={`ofi-tarjeta ${cerrada ? 'cerrada' : ''} ${r.estado === 'validado' ? 'validada' : ''}`} aria-label={`Itinerario ${r.codigo}`}>
      <header>
        <h2>{r.codigo}</h2>
        {r.nombre !== `Itinerario ${r.codigo}` && <span className="ofi-tarjeta-nombre">{r.nombre}</span>}
        <span className="muted ofi-tarjeta-total">{fmt(r.revisionGeneral ? r.revisionGeneral.hechos + r.revisionGeneral.pendientes : r.total)} registros</span>
        <span className="esp" />
        {r.estado !== 'en-revision' && <EstadoRevision estado={r.estado} />}
      </header>
      <ol className="itp-lista">
        {pasos.map((p) => <Paso key={p.fase} p={p} siguiente={p === siguiente} />)}
      </ol>
      <footer>
        {siguiente
          ? <button className="btn primario" onClick={siguiente.abrir}>Continuar: {siguiente.titulo} <ArrowRight size={14} /></button>
          : <span className="itp-completo"><Check size={15} /> Todos los pasos hechos</span>}
        <button className="btn fantasma" onClick={() => onAbrir('?tarea=todos&filtro=todos')}>Ver registros</button>
      </footer>
      <details className="itp-mas">
        <summary>Más detalles</summary>
        {r.calles.total > 0 && <div className="ofi-calles muted">
          {fmt(r.calles.total)} calles · {fmt(r.calles.completadas)} completadas{r.calles.sinLocales ? ` (${r.calles.sinLocales} sin locales)` : ''}
          {r.calles.enCurso ? ` · ${r.calles.enCurso} en curso` : ''}{r.calles.parciales ? ` · ${r.calles.parciales} parciales` : ''}
        </div>}
        {porLocal.length > 0 && <>
          <h3 title="La revisión por fila del Excel no equivale a validar el local físico.">Seguimiento por local físico</h3>
          {porLocal.map((x) => <button key={x.t} className="ofi-fila-dato" onClick={tarea(x.tarea)}
            aria-label={`Seguimiento de locales, ${x.t}: ${x.c.hechos} de ${x.c.hechos + x.c.pendientes}`}>
            <span>{x.t}</span><span className="muted">{fmt(x.c.hechos)} de {fmt(x.c.hechos + x.c.pendientes)}</span>
          </button>)}
        </>}
        <button className="ofi-fila-dato" onClick={tarea('incidencias')} disabled={!r.incidencias && !r.errores}>
          <span>Incidencias por local</span>
          <span className="muted">
            {fmt(r.incidencias)}{r.errores > 0 && ` · ${fmt(r.errores)} con errores`}
            {r.cronologiaIncierta > 0 && <span className="chip dudoso" style={{ marginLeft: 6 }}><Clock size={11} /> {r.cronologiaIncierta} cronología</span>}
            {r.avisos > 0 && <span className="tag amarillo" style={{ marginLeft: 6 }} title="Clasificaciones sospechosas: avisos no bloqueantes para revisión humana">{fmt(r.avisos)} avisos de clasificación</span>}
          </span>
        </button>
        <div className="ofi-fila-dato">
          <span>Revisión final</span>
          <span className="muted">
            {r.cierre ? `${r.cierre.accion === 'reabrir' ? 'Reabierto' : r.cierre.accion === 'validar' ? 'Validado' : 'Cerrado'} por ${quien} · ${fmtFecha(r.cierre.fecha)}` : 'Sin cerrar'}
          </span>
        </div>
      </details>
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
