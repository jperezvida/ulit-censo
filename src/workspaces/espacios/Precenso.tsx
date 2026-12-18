import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { LngLatBounds, type GeoJSONSource, type Map as MLMap } from 'maplibre-gl';
import { AlertTriangle, ArrowLeft, CheckCircle2, ClipboardCopy, Download, FileJson, Info, MapPinned, Printer, Store, Upload } from 'lucide-react';
import { fmt } from '../../components/ui';
import { MapaBase } from '../../components/mapa/MapaBase';
import { useEspacios } from '../../store/espacios';
import { claseCampana } from '../../domain/municipios';
import { sha256Texto } from '../../domain/sha256';
import { aplicaOverture, capaDesdeJSON, CARGA_OVERTURE, RELEASE_OVERTURE } from '../../domain/radarOverture';
import {
  ambitoPrecenso, consultaOverpassNegocios, csvPrecenso, FUENTE_PRECENSO_TXT, generarPrecenso, leerOverpassNegocios,
  puntosOverture, rectanguloAmbito, resumenPrecenso, SITUACION_TXT, textoNumero,
  type LoteFuente, type PartidaPrecenso, type Precenso, type Situacion,
} from '../../domain/precenso';
import type { TipoEspacio } from '../../domain/espacios';
import type { BaseDatos } from '../../domain/db';
import type { Id, LngLat } from '../../domain/types';
import { descargar } from './Respaldo';
import { leerTexto } from './leerArchivo';
import '../../styles/precenso.css';

/**
 * Preparar la salida a calle de un itinerario (precenso). Todo ocurre en la memoria de esta pestaña:
 * no se guarda nada en el espacio (ni en el servidor ni en este navegador) y ULIT no se conecta a
 * ningún servicio externo. Funciona igual en el ensayo y en el espacio real, aunque esté bloqueado.
 */

const COLOR: Record<Situacion, string> = {
  'sigue-probable': '#1f7a4d', 'sin-rastro': '#b26a00', 'vacio-anterior': '#6b7280', 'posible-nuevo': '#1d4ed8', 'posible-vacio': '#7c3aed',
};
const ACERA_TXT = { ambas: 'ambas aceras', par: 'solo pares', impar: 'solo impares' } as const;
const LADO_TXT = { impar: 'Acera impar', par: 'Acera par', 'sin-numero': 'Sin número' } as const;

export function PrecensoPage({ tipo, ruta }: { tipo: TipoEspacio; ruta: string }) {
  const db = useEspacios((s) => s.db!);
  const [, campanaId, itinerarioId, extra] = ruta.split('/');
  const campana = db.campanas[campanaId];
  const it = db.itinerarios[itinerarioId];
  const mun = campana && db.municipios[campana.municipioId];
  const volver = `/espacios/${tipo}`;
  if (extra || !campana || !it || !mun || it.campanaId !== campana.id || claseCampana(campana) !== 'operativa') {
    return <div className="t-info error" role="alert">No se encuentra un itinerario de una campaña operativa de este espacio. <Link to={volver}>Volver</Link>.</div>;
  }
  return <PrepararSalida key={it.id} db={db} campanaId={campana.id} itinerarioId={it.id}
    volver={<Link to={volver} className="btn s"><ArrowLeft size={14} /> Volver a itinerarios</Link>}
    planificar={tipo === 'ensayo' ? `/espacios/ensayo/planificar/${campana.id}/${it.id}` : undefined} />;
}

/**
 * Pantalla completa de preparación de la salida. Recibe la base (espacio de ensayo o censo real en
 * consulta) y no escribe en ella.
 */
export function PrepararSalida({ db, campanaId, itinerarioId, volver, planificar, enCalle }: {
  db: BaseDatos; campanaId: Id; itinerarioId: Id; volver?: ReactNode; planificar?: string;
  /** Acceso a la toma de datos en la calle con esta lista (solo en la aplicación unificada). */
  enCalle?: (precenso: Precenso) => ReactNode;
}) {
  const campana = db.campanas[campanaId];
  const it = db.itinerarios[itinerarioId];
  const mun = db.municipios[campana.municipioId];
  const ref = campana.campanaReferenciaId ? db.campanas[campana.campanaReferenciaId] : undefined;
  const ambito = useMemo(() => ambitoPrecenso(db, itinerarioId), [db, itinerarioId]);
  const rect = useMemo(() => rectanguloAmbito(ambito), [ambito]);
  const consulta = rect ? consultaOverpassNegocios(rect) : '';
  const [lotes, setLotes] = useState<LoteFuente[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [cargandoOverture, setCargandoOverture] = useState(false);
  const overtureDisponible = aplicaOverture(mun.nombre);

  const poner = (l: LoteFuente) => setLotes((xs) => [...xs.filter((x) => x.fuente !== l.fuente), l]);
  const quitar = (f: LoteFuente['fuente']) => setLotes((xs) => xs.filter((x) => x.fuente !== f));

  const cargarOverture = useCallback(async () => {
    setCargandoOverture(true);
    try {
      const capa = await CARGA_OVERTURE.descargar();
      poner({ fuente: 'overture', descripcion: `Instantánea de Overture Maps del proyecto (release ${capa.release}) · ${fmt(capa.lugares.length)} lugares`, puntos: puntosOverture(capa) });
      setError(null);
    } catch (e) {
      setError(`No se ha podido cargar la instantánea de Overture: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setCargandoOverture(false); }
  }, []);
  // En Medina la instantánea de Overture va con la aplicación: se carga sola (no sale nada del navegador).
  useEffect(() => { if (overtureDisponible && ambito.calles.length) void cargarOverture(); }, [overtureDisponible, ambito.calles.length, cargarOverture]);

  const archivo = async (f: File | undefined, fuente: 'osm' | 'overture') => {
    if (!f) return;
    try {
      const texto = await leerTexto(f);
      if (fuente === 'osm') {
        const r = leerOverpassNegocios(texto);
        if (!r.ok) return setError(r.motivo);
        poner({ fuente: 'osm', descripcion: `Exportación de Overpass «${f.name}» · ${fmt(r.puntos.length)} establecimientos (${fmt(r.omitidos)} elementos descartados)`, archivo: f.name, sha256: sha256Texto(texto), puntos: r.puntos });
      } else {
        let json: unknown;
        try { json = JSON.parse(texto); } catch { return setError('El archivo de Overture no es JSON.'); }
        const capa = capaDesdeJSON(json);
        if (!capa) return setError('No es una instantánea de Overture de ULIT (scripts/overture/cruzar.py exportar).');
        poner({ fuente: 'overture', descripcion: `Instantánea de Overture «${f.name}» (release ${capa.release}) · ${fmt(capa.lugares.length)} lugares`, archivo: f.name, sha256: sha256Texto(texto), puntos: puntosOverture(capa) });
      }
      setError(null);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  const precenso = useMemo(() => (ambito.calles.length ? generarPrecenso(db, campanaId, itinerarioId, { ahora: new Date().toISOString(), lotes }) : null), [db, campanaId, itinerarioId, lotes, ambito.calles.length]);
  const titulo = `${mun.nombre} · ${campana.nombre} · ${it.codigo}`;

  return (
    <div className="col pre" style={{ gap: 14 }}>
      <div className="pre-pantalla col" style={{ gap: 14 }}>
        {volver && <div className="fila">{volver}</div>}
        <section className="tarjeta inc-bloque" aria-label="Preparar la salida a calle">
          <h2 style={{ margin: 0 }}><Store size={18} /> Preparar la salida · {titulo}</h2>
          <p className="muted" style={{ margin: 0 }}>Antes de salir, reúne lo que ya se sabe de cada calle: el <b>censo anterior</b> y los <b>negocios publicados en fuentes abiertas</b>. El resultado es una lista de trabajo para comprobar en la calle: <b>no se guarda nada en el censo</b>, y que un negocio no aparezca en las fuentes abiertas no significa que haya cerrado.</p>
          <Ambito ambito={ambito} planificar={planificar} />
        </section>

        {ambito.calles.length > 0 && (
          <section className="tarjeta inc-bloque" aria-label="Fuentes">
            <h3>Fuentes</h3>
            <ul className="pre-fuentes">
              <li>
                <b>{FUENTE_PRECENSO_TXT['censo-anterior']}</b>{' '}
                {ref ? <span className="chip ok">{ref.nombre} · incluido</span> : <span className="chip">No hay censo de referencia: censo nuevo</span>}
              </li>
              <li>
                <b>{FUENTE_PRECENSO_TXT.overture}</b>{' '}
                {lotes.some((l) => l.fuente === 'overture')
                  ? <><span className="chip ok">{lotes.find((l) => l.fuente === 'overture')!.descripcion}</span> <button className="btn s" onClick={() => quitar('overture')}>Quitar</button></>
                  : overtureDisponible
                    ? <button className="btn s" disabled={cargandoOverture} onClick={() => void cargarOverture()}>{cargandoOverture ? 'Cargando…' : `Cargar la instantánea (${RELEASE_OVERTURE})`}</button>
                    : <label className="btn s pre-archivo"><Upload size={13} /> Aportar una instantánea de Overture<input type="file" accept=".json,application/json" aria-label="Archivo de Overture" onChange={(e) => void archivo(e.target.files?.[0], 'overture')} /></label>}
              </li>
              <li>
                <b>{FUENTE_PRECENSO_TXT.osm}</b>{' '}
                {lotes.some((l) => l.fuente === 'osm')
                  ? <><span className="chip ok">{lotes.find((l) => l.fuente === 'osm')!.descripcion}</span> <button className="btn s" onClick={() => quitar('osm')}>Quitar</button></>
                  : <span className="chip">Sin cargar</span>}
              </li>
            </ul>
            {!lotes.some((l) => l.fuente === 'osm') && rect && (
              <details className="pre-osm" open={!overtureDisponible}>
                <summary>Añadir los negocios de OpenStreetMap (2 minutos)</summary>
                <ol className="inc-lista">
                  <li>Copie la consulta. Solo contiene el rectángulo de las calles del itinerario; ningún dato del censo.</li>
                  <li>Ábrala en <b>overpass-turbo.eu</b>, pulse «Ejecutar» y después «Exportar» → «datos sin procesar» (raw data).</li>
                  <li>Seleccione aquí el archivo descargado. ULIT no se conecta a ningún servicio: el archivo lo aporta usted.</li>
                </ol>
                <textarea className="input mono" readOnly rows={5} aria-label="Consulta de Overpass para los negocios" value={consulta} />
                <div className="fila">
                  <button className="btn s" onClick={() => void navigator.clipboard?.writeText(consulta)}><ClipboardCopy size={14} /> Copiar la consulta</button>
                  <label className="btn s primario pre-archivo"><Upload size={13} /> Seleccionar la exportación de Overpass<input type="file" accept=".json,application/json" aria-label="Exportación de Overpass" onChange={(e) => void archivo(e.target.files?.[0], 'osm')} /></label>
                </div>
              </details>
            )}
            {error && <div className="t-info error" role="alert"><AlertTriangle size={15} /> {error}</div>}
          </section>
        )}

        {precenso && enCalle?.(precenso)}
        {precenso && <Resultado db={db} precenso={precenso} titulo={titulo} />}
      </div>
      {precenso && <HojaSalida precenso={precenso} titulo={titulo} />}
    </div>
  );
}

function Ambito({ ambito, planificar }: { ambito: ReturnType<typeof ambitoPrecenso>; planificar?: string }) {
  if (ambito.origen === 'vacio') {
    return (
      <div className="t-info aviso" role="note"><AlertTriangle size={15} /> <div>
        <b>El itinerario todavía no tiene calles.</b> {planificar
          ? <>Asígnelas antes en el mapa: <Link to={planificar}><MapPinned size={13} /> Planificar en mapa</Link>.</>
          : <>Planifique sus calles o incorpore su Excel; la lista se prepara sobre esas calles.</>}
      </div></div>
    );
  }
  return (
    <div className="col" style={{ gap: 6 }}>
      {ambito.origen === 'observaciones' && <div className="t-info" role="note"><Info size={15} /> <span>El itinerario no está planificado en el mapa: se usan las <b>{ambito.calles.length} calles en las que su Excel tiene locales</b>, completas y con ambas aceras.</span></div>}
      <p className="muted" style={{ margin: 0 }} aria-label="Calles del itinerario">{ambito.calles.map((c) => `${c.nombre}${c.acera !== 'ambas' ? ` (${ACERA_TXT[c.acera]})` : ''}`).join(' · ')}</p>
      {ambito.calles.some((c) => !c.lineas.length && !c.areas.length) && <p className="muted" style={{ margin: 0 }}>Las calles sin dibujo en el callejero solo reciben negocios cuya dirección publicada coincide con su nombre.</p>}
    </div>
  );
}

function Resultado({ db, precenso, titulo }: { db: BaseDatos; precenso: Precenso; titulo: string }) {
  const r = useMemo(() => resumenPrecenso(precenso), [precenso]);
  const [situacion, setSituacion] = useState<Situacion | ''>('');
  const [calleId, setCalleId] = useState<Id | ''>('');
  const [baja, setBaja] = useState(false);
  const lista = precenso.partidas.filter((x) => (!situacion || x.situacion === situacion) && (!calleId || x.calleId === calleId) && (!baja || x.confianza === 'baja'));
  const base = `precenso-${precenso.codigo}-${precenso.generado.slice(0, 10)}`;
  const sinFuentes = precenso.fuentes.every((f) => f.fuente === 'censo-anterior');
  return (
    <section className="tarjeta inc-bloque" aria-label="Lista de trabajo">
      <div className="fila" style={{ gap: 8, flexWrap: 'wrap' }}>
        <h3 style={{ margin: 0 }}>Lista de trabajo</h3>
        <span className="esp" />
        <button className="btn s primario" onClick={() => window.print()}><Printer size={14} /> Imprimir la hoja de salida</button>
        <button className="btn s" onClick={() => descargar(`${base}.csv`, csvPrecenso(precenso), 'text/csv;charset=utf-8')}><Download size={14} /> CSV</button>
        <button className="btn s" onClick={() => descargar(`${base}.json`, JSON.stringify(precenso, null, 1), 'application/json')}><FileJson size={14} /> JSON</button>
      </div>
      {sinFuentes && <div className="t-info aviso" role="note"><Info size={15} /> <span>Solo con el censo anterior. Añada Overture u OpenStreetMap para buscar negocios nuevos.</span></div>}
      <div className="ux-cifras" aria-label="Resumen de la lista">
        <div><b>{fmt(r.partidas)}</b><span>locales y negocios</span></div>
        {(Object.keys(SITUACION_TXT) as Situacion[]).filter((k) => r.porSituacion[k] > 0).map((k) => (
          <button key={k} className={`pre-cifra ${situacion === k ? 'on' : ''}`} aria-pressed={situacion === k} onClick={() => setSituacion(situacion === k ? '' : k)}>
            <b style={{ color: COLOR[k] }}>{fmt(r.porSituacion[k])}</b><span>{SITUACION_TXT[k]}</span>
          </button>
        ))}
        {r.conMarca > 0 && <div><b>{fmt(r.conMarca)}</b><span>con marca o cadena</span></div>}
      </div>
      <Mapa db={db} precenso={precenso} partidas={lista} />
      <div className="col-ctrl" aria-label="Filtros de la lista">
        <label className="campo"><span>Calle</span>
          <select className="input" aria-label="Filtrar por calle" value={calleId} onChange={(e) => setCalleId(e.target.value)}>
            <option value="">Todas ({fmt(r.partidas)})</option>
            {r.porCalle.map((c) => <option key={c.calleId} value={c.calleId}>{c.nombre} ({c.partidas})</option>)}
          </select></label>
        <label className="campo"><span>Situación</span>
          <select className="input" aria-label="Filtrar por situación" value={situacion} onChange={(e) => setSituacion(e.target.value as Situacion | '')}>
            <option value="">Todas</option>
            {(Object.keys(SITUACION_TXT) as Situacion[]).map((k) => <option key={k} value={k}>{SITUACION_TXT[k]}</option>)}
          </select></label>
        <label className="fila" style={{ gap: 6 }}><input type="checkbox" checked={baja} onChange={(e) => setBaja(e.target.checked)} /> Solo confianza baja ({fmt(r.confianzaBaja)})</label>
      </div>
      <Tabla precenso={precenso} partidas={lista} />
      <Detalles precenso={precenso} />
      <p className="muted pre-pie">{titulo} · preparada el {new Date(precenso.generado).toLocaleString('es-ES')} · {precenso.fuentes.map((f) => `${FUENTE_PRECENSO_TXT[f.fuente]}: ${fmt(f.usados)}`).join(' · ')}. Datos de OpenStreetMap © colaboradores de OSM (ODbL); Overture Maps (CDLA-Permissive-2.0 / ODbL según la fuente).</p>
    </section>
  );
}

function Tabla({ precenso, partidas }: { precenso: Precenso; partidas: PartidaPrecenso[] }) {
  const calles = new Map(precenso.ambito.calles.map((c) => [c.calleId, c]));
  if (!partidas.length) return <p className="muted">No hay nada con estos filtros.</p>;
  const grupos: { clave: string; titulo: string; xs: PartidaPrecenso[] }[] = [];
  for (const x of partidas) {
    const clave = `${x.calleId}|${x.lado}`;
    const g = grupos[grupos.length - 1];
    if (g?.clave === clave) g.xs.push(x);
    else grupos.push({ clave, titulo: `${calles.get(x.calleId)?.nombre ?? x.calleId} · ${LADO_TXT[x.lado]}`, xs: [x] });
  }
  return (
    <div className="tabla-scroll">
      <table className="tabla pre-tabla">
        <thead><tr><th className="num">Nº</th><th>Nombre</th><th>Actividad</th><th>Situación</th><th>Fuentes</th><th>Notas</th></tr></thead>
        {grupos.map((g) => (
          <tbody key={g.clave}>
            <tr className="pre-grupo"><th colSpan={6}>{g.titulo} <span className="muted">({g.xs.length})</span></th></tr>
            {g.xs.map((x) => (
              <tr key={x.id} className={`pre-conf-${x.confianza}`}>
                <td className="num mono">{textoNumero(x)}</td>
                <td><b>{x.nombre}</b>{x.marca && <span className="chip pre-marca">{x.marca}</span>}{x.previo && !x.previo.vacio && x.previo.negocio && x.previo.negocio !== x.nombre && <div className="muted">antes: {x.previo.negocio}</div>}</td>
                <td>{x.categoria ?? '—'}{x.previo?.metrosFachada !== undefined && <div className="muted">fachada anterior {x.previo.metrosFachada} m</div>}</td>
                <td><span className="pre-punto" style={{ background: COLOR[x.situacion] }} /> {SITUACION_TXT[x.situacion]}{x.confianza === 'baja' && <div className="chip aviso">confianza baja</div>}</td>
                <td className="muted">{x.origenes.map((o) => FUENTE_PRECENSO_TXT[o.fuente]).join(' + ')}</td>
                <td className="muted pre-notas">{x.notas.join(' ')}{x.web && <div><a href={x.web} target="_blank" rel="noreferrer noopener">web</a></div>}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

function Detalles({ precenso }: { precenso: Precenso }) {
  const d = precenso.descartes;
  const total = d.otraCalle + d.otraAcera + d.sinUbicar + d.cerrados;
  return (
    <div className="col" style={{ gap: 6 }}>
      {precenso.viasDesconocidas.length > 0 && (
        <div className="t-info aviso" role="note"><AlertTriangle size={15} /> <div>
          <b>Vías citadas junto al itinerario que no están en el callejero:</b> {precenso.viasDesconocidas.slice(0, 8).map((v) => `${v.nombre} (${v.veces})`).join(', ')}{precenso.viasDesconocidas.length > 8 ? '…' : ''}. Sus negocios se sitúan por posición, sin número. Si existen, conviene darlas de alta en el callejero.
        </div></div>
      )}
      {total > 0 && <p className="muted" style={{ margin: 0 }}><CheckCircle2 size={13} /> Fuera de la lista: {fmt(d.otraCalle)} en otras calles, {fmt(d.otraAcera)} en la otra acera, {fmt(d.sinUbicar)} lejos de cualquier calle del itinerario y {fmt(d.cerrados)} cerrados según la fuente.</p>}
    </div>
  );
}

function Mapa({ db, precenso, partidas }: { db: BaseDatos; precenso: Precenso; partidas: PartidaPrecenso[] }) {
  const mapa = useRef<MLMap | null>(null);
  const [listo, setListo] = useState(false);
  const alListo = useCallback((m: MLMap) => {
    mapa.current = m;
    m.addSource('pre-calles', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    m.addSource('pre-puntos', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    m.addLayer({ id: 'pre-calles-l', type: 'line', source: 'pre-calles', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#0b3a8c', 'line-width': 5, 'line-opacity': 0.55 } });
    m.addLayer({ id: 'pre-puntos-c', type: 'circle', source: 'pre-puntos', paint: { 'circle-radius': 5, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 } });
    setListo(true);
  }, []);
  const lineas = useMemo(() => {
    const it = db.itinerarios[precenso.itinerarioId];
    const ids = new Set(precenso.ambito.calles.map((c) => c.calleId));
    return ambitoPrecenso(db, it.id).calles.filter((c) => ids.has(c.calleId)).flatMap((c) => c.lineas);
  }, [db, precenso]);
  useEffect(() => {
    const m = mapa.current;
    if (!m || !listo) return;
    (m.getSource('pre-calles') as GeoJSONSource).setData({ type: 'FeatureCollection', features: lineas.map((coords) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: {} })) });
    (m.getSource('pre-puntos') as GeoJSONSource).setData({ type: 'FeatureCollection', features: partidas.filter((x) => x.coord).map((x) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: x.coord! }, properties: { color: COLOR[x.situacion], nombre: x.nombre } })) });
    const pts = lineas.flat() as LngLat[];
    if (pts.length) m.fitBounds(pts.reduce((b, p) => b.extend(p), new LngLatBounds(pts[0], pts[0])), { padding: 30, duration: 0, maxZoom: 18 });
  }, [lineas, partidas, listo]);
  if (!lineas.length) return null;
  const centro = lineas[0][0];
  return (
    <div className="pre-mapa" aria-label="Mapa de la lista">
      <MapaBase centro={centro} zoom={16} onListo={alListo} />
      <ul className="pre-leyenda">{(Object.keys(COLOR) as Situacion[]).map((k) => <li key={k}><span className="pre-punto" style={{ background: COLOR[k] }} />{SITUACION_TXT[k]}</li>)}</ul>
      <p className="muted pre-mapa-nota">Los puntos son las posiciones publicadas por las fuentes abiertas; el censo anterior no tiene coordenadas.</p>
    </div>
  );
}

/** Hoja imprimible: una tabla por calle y acera, con casillas para anotar y filas en blanco para lo que no estaba. */
function HojaSalida({ precenso, titulo }: { precenso: Precenso; titulo: string }) {
  useEffect(() => {
    document.body.classList.add('pre-imprimible');
    return () => document.body.classList.remove('pre-imprimible');
  }, []);
  return (
    <section className="pre-hoja" aria-hidden="true">
      <h1>Hoja de salida · {titulo}</h1>
      <p className="pre-hoja-sub">Preparada el {new Date(precenso.generado).toLocaleDateString('es-ES')} · {precenso.censoAnterior ? `censo anterior: ${precenso.censoAnterior.nombre}` : 'censo nuevo'} · Investigador/a: ____________________ Fecha: ___/___/______</p>
      <p className="pre-hoja-sub">Estado: <b>S</b> sigue igual · <b>C</b> cambió de negocio · <b>V</b> vacío · <b>N</b> no existe / no es local. «◇» = posible negocio sin confirmar (fuentes abiertas).</p>
      {precenso.ambito.calles.map((c) => {
        const xs = precenso.partidas.filter((x) => x.calleId === c.calleId);
        return (
          <div key={c.calleId} className="pre-hoja-calle">
            <h2>{c.nombre} <small>({ACERA_TXT[c.acera]}{c.etiqueta ? ` · ${c.etiqueta}` : ''})</small></h2>
            <table>
              <thead><tr><th>Nº</th><th>Nombre previsto</th><th>Actividad</th><th>Estado</th><th>Nombre en calle</th><th>Fachada m</th></tr></thead>
              <tbody>
                {xs.map((x) => (
                  <tr key={x.id}>
                    <td>{textoNumero(x)}</td>
                    <td>{x.ubicacion === 'censo' ? '' : '◇ '}{x.nombre}{x.marca ? ` [${x.marca}]` : ''}</td>
                    <td>{x.categoria ?? ''}</td>
                    <td className="pre-casillas">S C V N</td>
                    <td />
                    <td>{x.previo?.metrosFachada !== undefined ? `(${x.previo.metrosFachada})` : ''}</td>
                  </tr>
                ))}
                {Array.from({ length: 4 }, (_, i) => <tr key={`b${i}`} className="pre-blanco"><td /><td /><td /><td className="pre-casillas">S C V N</td><td /><td /></tr>)}
              </tbody>
            </table>
          </div>
        );
      })}
    </section>
  );
}
