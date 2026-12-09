import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, Ban, CheckCircle2, ChevronLeft, ChevronRight, ClipboardPaste, Download, ExternalLink, History,
  LoaderCircle, PenLine, RefreshCw, ScanSearch, Search, ShieldCheck, Undo2, Upload, XCircle,
} from 'lucide-react';
import { useContexto } from '../../store/contexto';
import { useFuenteOficina } from '../../store/fuenteOficina';
import { clienteServidor } from '../../store/clienteSupabase';
import { capacidadDigitalReal, guardarDigitalReal, rectificarDigitalReal, SIN_CAPACIDAD, type CapacidadDigital } from '../../store/revisionDigitalReal';
import { CAMPOS_DIGITAL_REGISTRO, decisionesDigitalValidas, esBusquedaMaps, identidadDigital, prepararDigitalRegistros, progresoDigitalRegistro, requiereV2, type DecisionesDigitalRegistro } from '../../domain/revisionDigitalRegistros';
import type { CampoMetricaDigital, DecisionDigitalRegistro, DecisionMetricaDigital, DecisionesMetricasDigitales, DecisionesOficialesDigitales } from '../../domain/types';
import { DEF_VARIABLE } from '../../domain/digital';
import { estadoMetrica, interpretarMetrica, METRICAS_DIGITALES, padreMetrica, redesOficiales, textoMetrica } from '../../domain/metricasDigitalesRegistro';
import { datoRevisionGeneral } from '../../domain/revisionGeneral';
import { MetricaRadar } from './MetricaRadar';
import { enlacesBusquedaRadar, negociosCampanaRadar, type NegocioPiloto } from '../../domain/radarDigitalIT1';
import {
  CAMPOS_RADAR, TEXTO_BANDEJA, TEXTO_CRITERIO, TEXTO_ESTADO, TEXTO_FUENTE,
  bandejaDe, campoDeEnlace, camposExcelSinEnlace, medirPiloto, confirmarRelacionadas, discrepaExcel, emparejarOSM,
  guardarResultadosAuto, huellaNegocio,
  investigarNegocio, leerResultadosAuto, causaFallo, completarConOSM, continuarSinOSM, esFalloOSM, nivelEvidencia, resultadoVigente,
  sanearResultado, turnosEspaciados, trabajoVacio, unirEvidencias, vistaCampo,
  nivelCoincidencia, TEXTO_COINCIDENCIA, type AporteExterno,
  type BandejaRadar, type CampoRadar, type EvidenciaRadar, type LugarOSM, type MarcaWikidata,
  type PaginaRadar, type ResultadoAuto, type ResultadosAuto, type ServiciosRadar, type TrabajoRadar, type TrabajosRadar,
} from '../../domain/radarInvestigacion';
import {
  borradorAplicable, csvRadar, fusionarTrabajos, guardarTrabajos, leerTrabajos, reconfirmarBorrador, trabajoDe,
  trabajosDesdeTexto, type OficialesRadar, type RectificacionRadar,
} from '../../domain/radarTrabajo';
import { aplicaOverture, aporteOverture, CARGA_OVERTURE, RELEASE_OVERTURE, type CapaOverture } from '../../domain/radarOverture';
import '../../styles/radar-digital.css';

type Filtro = 'todos' | BandejaRadar;
const FILTROS: Filtro[] = ['todos', 'intervencion', 'listo', 'sin-evidencias', 'incompleta', 'sin-investigar', 'revisado'];
const ORDEN_BANDEJA: BandejaRadar[] = ['intervencion', 'listo', 'sin-evidencias', 'incompleta', 'sin-investigar', 'revisado'];
const BUSQUEDA: Record<CampoRadar, 'web' | 'google' | 'instagram' | 'facebook' | 'twitter'> = {
  web: 'web', googleBusiness: 'google', instagram: 'instagram', facebook: 'facebook', twitter: 'twitter', ventaOnline: 'web',
};
// El recorrido guiado conserva la numeración histórica de los atajos.
const PASOS_RAPIDOS: readonly CampoRadar[] = ['web', 'googleBusiness', 'ventaOnline', 'instagram', 'facebook', 'twitter'];
const TECLA_BUSQUEDA: Record<string, 'web' | 'google' | 'instagram' | 'facebook'> = { w: 'web', g: 'google', i: 'instagram', f: 'facebook' };

/** Solo enlaces HTTPS; el resto se muestra como texto. */
function Enlace({ url, children, titulo }: { url: string; children: ReactNode; titulo?: string }) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password) throw Error('inseguro');
    return <a href={u.toString()} target="_blank" rel="noopener noreferrer" title={titulo ?? u.toString()}>
      {children}<ExternalLink size={12} aria-hidden="true"/></a>;
  } catch { return <span className="radar-falta">{children} (enlace descartado por seguridad)</span>; }
}
const corta = (url: string) => {
  try { const u = new URL(url); return (u.hostname.replace(/^www\./, '') + u.pathname + u.search).replace(/\/$/, ''); }
  catch { return url; }
};
const excelTexto = (v: string) => v.trim() === '1' ? 'Sí' : v.trim() === '0' ? 'No' : '—';
function descargar(nombre: string, contenido: string, tipo: string) {
  const url = URL.createObjectURL(new Blob([contenido], { type: tipo }));
  const a = document.createElement('a');
  a.href = url; a.download = nombre;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}
/**
 * Enfriamiento de OpenStreetMap: tras un error no se insiste (política de uso del proveedor).
 * Se guarda en el navegador para que una recarga no reinicie los reintentos.
 */
const CLAVE_PAUSA_OSM = 'ulit-censo-radar-osm-pausa';
const PAUSA_OSM_MS = 10 * 60_000;
const pausaOSMHasta = () => { try { return Number(localStorage.getItem(CLAVE_PAUSA_OSM)) || 0; } catch { return 0; } };
const pausarOSM = () => { try { localStorage.setItem(CLAVE_PAUSA_OSM, String(Date.now() + PAUSA_OSM_MS)); } catch { /* solo afecta al enfriamiento */ } };
/** Un fallo de nuestro servidor no es un 429 de Nominatim: no debe bloquear reintentos diez minutos. */
const esFalloInternoRadar = (e: unknown): boolean => typeof e === 'object' && e !== null
  && 'status' in e && e.status === 500;
const CLAVE_REPARACION_500 = 'ulit-censo-radar-servidor-500-recuperado-v1';
/** Una única vez, recuperar la pausa antigua provocada por el 500 de la función en Vercel.
 * Se preservan pausas por 429 u otros fallos reales de OSM, así como todas las decisiones.
 */
const recuperarPausaDel500 = (datos: Record<string, ResultadoAuto>) => {
  try {
    if (localStorage.getItem(CLAVE_REPARACION_500)) return;
    const fallos = Object.values(datos).flatMap((r) => r.incompleto ?? []);
    if (!fallos.some((x) => x.startsWith('OpenStreetMap') && x.includes('servidor del Radar (500)'))) return;
    if (fallos.some((x) => x.startsWith('OpenStreetMap') && /429|límite de uso del proveedor/i.test(x))) return;
    localStorage.removeItem(CLAVE_PAUSA_OSM);
    localStorage.setItem(CLAVE_REPARACION_500, '1');
  } catch { /* solo desbloqueo local de un fallo interno conocido */ }
};
const horaCorta = (ms: number) => new Date(ms).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });

/** El ratón no deja el foco en botones: Enter sigue sirviendo para confirmar y avanzar. */
const SIN_FOCO = { onMouseDown: (e: { preventDefault(): void }) => e.preventDefault() };
const enCampoDeTexto = (t: EventTarget | null) =>
  t instanceof HTMLElement && !!t.closest('input,textarea,select,[contenteditable="true"]');

async function llamarRadar<T>(cuerpo: unknown): Promise<T> {
  const sesion = await clienteServidor()?.auth.getSession();
  const jwt = sesion?.data.session?.access_token;
  if (!jwt) throw Error('La sesión no está disponible; vuelve a iniciar sesión.');
  const r = await fetch('/api/radar-web', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + jwt },
    body: JSON.stringify(cuerpo),
  });
  const datos = await r.json().catch(() => ({})) as T & { error?: string };
  if (!r.ok) throw Object.assign(Error(datos.error || 'El servicio del Radar no respondió.'), { status: r.status });
  return datos;
}
const SERVICIOS = (municipio: string, provincia?: string): ServiciosRadar => ({
  lugares: async (nombre) => (await llamarRadar<{ lugares: LugarOSM[] }>({ accion: 'osm', nombre, municipio, provincia })).lugares ?? [],
  marcas: async (ids) => (await llamarRadar<{ marcas: MarcaWikidata[] }>({ accion: 'marcas', ids })).marcas ?? [],
  paginas: async (urls, contexto) => {
    const r = await llamarRadar<{ resultados: { url: string; pagina?: PaginaRadar; error?: string }[] }>({ accion: 'paginas', urls, contexto });
    const lista = r.resultados ?? [];
    return {
      paginas: lista.flatMap((x) => x.pagina ? [x.pagina] : []),
      fallos: lista.flatMap((x) => x.error ? [{ url: x.url, error: x.error }] : []),
    };
  },
});

/** Investigación a fondo (OpenStreetMap + webs): lotes pequeños para respetar la política de Nominatim. */
export const LOTE_A_FONDO = 25;

export default function RadarDigitalIT1() {
  const { db, campana } = useContexto();
  const fuente = useFuenteOficina();
  // Desde el panel de itinerarios se llega ya filtrado (?it=IT3).
  const [parametros] = useSearchParams();
  const [itinerario, setItinerario] = useState(() => parametros.get('it')?.slice(0, 80) ?? '');
  const todos = useMemo(() => campana ? negociosCampanaRadar(db, campana.id) : [], [db, campana?.id]);
  const itinerarios = useMemo(() => [...new Set(todos.map((n) => n.itinerario ?? 'Sin itinerario'))]
    .sort((a,b) => a.localeCompare(b, 'es', { numeric: true })), [todos]);
  const filtroIt = itinerarios.includes(itinerario) ? itinerario : '';
  const negocios = useMemo(() => todos.filter((n) => !filtroIt || n.itinerario === filtroIt), [todos, filtroIt]);
  /** Identidad vigente de cada registro: los borradores se atan a ella. */
  const huellas = useMemo(() => new Map(todos.map((n) => [n.id, huellaNegocio(n)])), [todos]);
  const municipio = (campana && db.municipios[campana.municipioId]?.nombre) || 'Medina del Campo';
  const provincia = (campana && db.municipios[campana.municipioId]?.provincia) || undefined;
  const [trabajos, setTrabajos] = useState<TrabajosRadar>(() => campana ? leerTrabajos(campana.id) : {});
  const [resultados, setResultados] = useState<ResultadosAuto>(() => campana ? leerResultadosAuto(campana.id) : {});
  const [seleccionId, setSeleccionId] = useState<string | null>(null);
  const [modoRapido, setModoRapido] = useState(false);
  const [recorridoRapido, setRecorridoRapido] = useState<{ id: string; paso: number } | null>(null);
  const [filtro, setFiltro] = useState<Filtro>('todos');
  const [progreso, setProgreso] = useState<{ hechos: number; total: number } | null>(null);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [mensaje, setMensaje] = useState('');
  const [errorGuardado, setErrorGuardado] = useState(false);
  const [deshacer, setDeshacer] = useState<{ id: string; previo: TrabajoRadar; texto: string } | null>(null);
  const [pegado, setPegado] = useState('');
  const [capacidad, setCapacidad] = useState<CapacidadDigital>(SIN_CAPACIDAD);
  const permisoDigital = capacidad.habilitada;
  const [guardandoDigital, setGuardandoDigital] = useState(false);
  const [rectificando, setRectificando] = useState<CampoRadar | null>(null);
  const guardadoEnCurso = useRef(false);
  const oficiales = useMemo(() => new Map((campana ? prepararDigitalRegistros(db, campana.id) : []).map(x => [x.fila.id, x])), [db, campana?.id]);
  useEffect(() => {
    let vigente = true;
    setCapacidad(SIN_CAPACIDAD);
    if (fuente?.aplicarRevisionDigitalReal) void capacidadDigitalReal().then(c => { if (vigente) setCapacidad(c); }).catch(() => {});
    return () => { vigente = false; };
  }, [fuente?.aplicarRevisionDigitalReal, campana?.id]);
  // Caché de la capa de Overture: se descarga una vez por visita (y la cachea el navegador).
  const capaOverture = useRef<Promise<CapaOverture> | null>(null);
  const pararBarrido = useRef(false);
  const ejecutandoBarrido = useRef(false);
  const conOverture = aplicaOverture(municipio);
  const importar = useRef<HTMLInputElement>(null);
  const zonaFoco = useRef<HTMLElement>(null);
  /** En pantallas estrechas la lista está encima: al elegir un negocio se lleva la vista a su ficha. */
  const elegir = (id: string) => {
    if (guardadoEnCurso.current) return;
    setSeleccionId(id);
    if (window.matchMedia?.('(max-width: 980px)').matches) requestAnimationFrame(() => zonaFoco.current?.scrollIntoView?.({ block: 'start' }));
  };

  useEffect(() => {
    if (!campana) return;
    setTrabajos(leerTrabajos(campana.id));
    setResultados(leerResultadosAuto(campana.id));
  }, [campana?.id]);

  // Solo se usan resultados del MISMO negocio (nombre y dirección); los antiguos se muestran como tales.
  const resultadoDe = useCallback((n: NegocioPiloto): ResultadoAuto | undefined => {
    const r = resultados[n.id];
    return r && r.huella === huellaNegocio(n) ? r : undefined;
  }, [resultados]);
  const filas = useMemo(() => negocios.map((n, i) => {
    // El borrador de otro ocupante (corrección de nombre o dirección) no se aplica.
    const oficial = oficiales.get(n.id)?.revision;
    // Sin huella o anterior a una rectificación oficial: se conserva aparte y no cuenta como decisión.
    const borrador = trabajoDe(trabajos, n, oficial?.rectificaciones) ?? trabajoVacio();
    const decisiones = { ...borrador.decisiones };
    if (oficial) for (const campo of CAMPOS_DIGITAL_REGISTRO) {
      const d = oficial.decisiones[campo];
      if (d) decisiones[campo] = { valor: d.valor, ...(d.url ? { url: d.url } : {}), ...(esBusquedaMaps(d) ? { tipo: 'busqueda' as const } : {}), fecha: oficial.fecha };
    }
    const t = { ...borrador, decisiones };
    const r = resultadoDe(n);
    const bandejaLocal = bandejaDe(n, r, t);
    const progreso = oficiales.get(n.id) ?? progresoDigitalRegistro();
    const bandeja = progreso.completa ? 'revisado'
      : fuente?.aplicarRevisionDigitalReal && (progreso.presenciasCompletas || bandejaLocal === 'revisado') ? 'incompleta' : bandejaLocal;
    return { n, i, t, oficial, r, bandeja, progreso };
  }), [negocios, trabajos, resultadoDe, oficiales, fuente?.aplicarRevisionDigitalReal]);
  const cuenta = (b: BandejaRadar) => filas.filter((f) => f.bandeja === b).length;
  const visibles = useMemo(() => (filtro === 'todos'
    ? [...filas].sort((a, b) => ORDEN_BANDEJA.indexOf(a.bandeja) - ORDEN_BANDEJA.indexOf(b.bandeja) || a.i - b.i)
    : filas.filter((f) => f.bandeja === filtro)), [filas, filtro]);
  const actual = (modoRapido ? filas : visibles).find((f) => f.n.id === seleccionId) ?? visibles[0];
  const oficialesActual = actual?.oficial?.decisiones ?? {};
  const huellaActual = actual ? huellaNegocio(actual.n) : undefined;
  const pasoRapido = recorridoRapido && recorridoRapido.id === actual?.n.id ? recorridoRapido.paso : 0;
  const campoRapido = PASOS_RAPIDOS[pasoRapido];
  const resumenRapido = pasoRapido === PASOS_RAPIDOS.length;
  useEffect(() => { setRecorridoRapido(null); setRectificando(null); }, [actual?.n.id, huellaActual]);
  const irPasoRapido = (paso: number) => {
    if (!actual || guardadoEnCurso.current) return;
    setRecorridoRapido({ id: actual.n.id, paso: Math.max(0, Math.min(PASOS_RAPIDOS.length, paso)) });
    setRectificando(null);
  };
  const avanzarPasoRapido = () => irPasoRapido(pasoRapido + 1);
  const avanzarTrasSi = (campo: CampoRadar) => {
    if (modoRapido && campo === campoRapido && !METRICAS_DIGITALES.some(c => padreMetrica(c) === campo)) avanzarPasoRapido();
  };
  const filaActual = actual && oficiales.get(actual.n.id)?.fila;
  const entradasMetricas = actual?.t.metricas ?? {};
  const editarMetrica = (campo: CampoMetricaDigital, entrada: string) => {
    if (!actual || guardadoEnCurso.current) return;
    actualizar(actual.n.id, t => {
      const metricas = { ...t.metricas };
      const metricasPorReconfirmar = { ...t.metricasPorReconfirmar };
      delete metricasPorReconfirmar[campo];
      if (entrada) metricas[campo] = { entrada, fecha: new Date().toISOString() };
      else delete metricas[campo];
      return { ...t, metricas, metricasPorReconfirmar, estado: 'pendiente' };
    });
  };

  function prepararMetricas(presencias: DecisionesDigitalRegistro) {
    const cambios: DecisionesMetricasDigitales = {};
    let invalida = false;
    if (!capacidad.metricas) return { cambios, invalida };
    const combinadas: DecisionesOficialesDigitales = { ...oficialesActual, ...presencias };
    for (const campo of METRICAS_DIGITALES) {
      const padre = padreMetrica(campo);
      const entrada = entradasMetricas[campo]?.entrada;
      if (!entrada || oficialesActual[campo] || combinadas[padre]?.valor !== 'si'
        || estadoMetrica(combinadas, campo) === 'no-aplica') continue;
      const d = interpretarMetrica(campo, entrada);
      if (d) { cambios[campo] = d; combinadas[campo] = d; }
      else invalida = true;
    }
    return { cambios, invalida };
  }
  /**
   * Decisiones del borrador que aún no están en el censo y que el servidor admite. Con la 0018,
   * un «sí» sin enlace se queda en el borrador y una búsqueda de Maps se envía como enlace normal.
   */
  const pendientesDe = useCallback((decisiones: TrabajoRadar['decisiones'], oficialesYa: object): DecisionesDigitalRegistro => {
    const out: DecisionesDigitalRegistro = {};
    for (const [k, d] of Object.entries(decisionesDigitalValidas(decisiones)) as [CampoRadar, DecisionDigitalRegistro][]) {
      if (k in oficialesYa) continue;
      if (!d.url && d.valor === 'si' && !capacidad.sinEnlace) continue;
      out[k] = d.tipo && !capacidad.busquedaMaps ? { valor: d.valor, url: d.url } : d;
    }
    return out;
  }, [capacidad]);
  const pendientesGuardar = pendientesDe(actual?.t.decisiones ?? {}, oficialesActual);
  const metricasGuardar = prepararMetricas(pendientesGuardar);
  const retenidasV1 = Object.values(decisionesDigitalValidas(actual?.t.decisiones)).filter((d) => requiereV2(d) && !capacidad.sinEnlace && !d.url).length;
  /** Guarda en el censo; devuelve si el servidor lo confirmó. */
  const guardarOficial = async (presencias = pendientesGuardar, soloMaps = false): Promise<boolean> => {
    const metricas = soloMaps ? { cambios: {}, invalida: false } : prepararMetricas(presencias);
    if (metricas.invalida) { setMensaje('Revisa los recuentos antes de guardar.'); return false; }
    const nuevas = { ...presencias, ...metricas.cambios };
    if (!actual || !campana || !permisoDigital || !fuente?.aplicarRevisionDigitalReal || !fuente.versionReal || guardadoEnCurso.current || !Object.keys(nuevas).length) return false;
    if (fuente.estadoColaCategoriaIT1?.pendientes.length || fuente.estadoColaFranquiciaIT1?.pendientes.length) {
      setMensaje('Termina primero los guardados pendientes de otras revisiones.'); return false;
    }
    const f = oficiales.get(actual.n.id)?.fila;
    if (!f) return false;
    guardadoEnCurso.current = true; setGuardandoDigital(true);
    try {
      const cambio = await guardarDigitalReal(actual.n.id, fuente.versionReal, identidadDigital(f), nuevas);
      fuente.aplicarRevisionDigitalReal(cambio);
      if (Object.keys(metricas.cambios).length) {
        actualizar(actual.n.id, t => {
          const restantes = { ...t.metricas };
          for (const campo of METRICAS_DIGITALES) {
            if (metricas.cambios[campo] && restantes[campo]?.fecha === entradasMetricas[campo]?.fecha
              && restantes[campo]?.entrada === entradasMetricas[campo]?.entrada) delete restantes[campo];
          }
          return { ...t, metricas: restantes };
        });
      }
      setMensaje(`${actual.n.nombre}: ${Object.keys(cambio.revision.decisiones).length} campos guardados en el censo.`);
      return true;
    } catch (e) { setMensaje(e instanceof Error ? e.message : 'No se pudo confirmar el guardado.'); return false; }
    finally { guardadoEnCurso.current = false; setGuardandoDigital(false); }
  };
  /** Rectificación supervisada de un campo oficial (servidor ≥ 0019), con motivo. */
  const rectificar = async (campo: CampoRadar | CampoMetricaDigital, decision: DecisionDigitalRegistro | DecisionMetricaDigital | null, motivo: string): Promise<boolean> => {
    if (!actual || !capacidad.rectificar || !fuente?.aplicarRevisionDigitalReal || !fuente.versionReal || guardadoEnCurso.current) return false;
    const f = oficiales.get(actual.n.id)?.fila;
    if (!f) return false;
    guardadoEnCurso.current = true; setGuardandoDigital(true);
    try {
      const cambio = await rectificarDigitalReal(actual.n.id, fuente.versionReal, identidadDigital(f), campo, decision, motivo);
      fuente.aplicarRevisionDigitalReal(cambio);
      // El borrador local de ese campo ya no aplica: manda lo oficial.
      actualizar(actual.n.id, (t) => { const decisiones = { ...t.decisiones }; delete decisiones[campo as CampoRadar]; return { ...t, decisiones, estado: 'pendiente' }; });
      setMensaje(`${CAMPOS_RADAR.find((c) => c.clave === campo)?.etiqueta ?? DEF_VARIABLE[campo].etiqueta}: rectificación guardada con su motivo; el valor anterior queda en el historial.`);
      return true;
    } catch (e) { setMensaje(e instanceof Error ? e.message : 'No se pudo rectificar.'); return false; }
    finally { guardadoEnCurso.current = false; setGuardandoDigital(false); }
  };
  // Resultados vigentes sin Overture se COMPLETAN (sin repetir OSM ni webs ya analizadas).
  const faltaOverture = (n: NegocioPiloto) => conOverture && !!resultados[n.id] && resultadoVigente(resultados[n.id], n) && !resultados[n.id].overture;
  // Barrido local (Overture) de toda la selección: sin red externa, se puede repetir sin coste.
  const porInvestigar = conOverture ? negocios.filter((n) => resultadoDe(n)?.overture !== `Overture ${RELEASE_OVERTURE}`) : [];
  // A fondo (OSM + webs): solo lo no vigente y no revisado, en el orden de la bandeja y por lotes pequeños.
  const aFondo = visibles.filter((f) => f.bandeja !== 'revisado' && (!resultadoVigente(f.r, f.n) || faltaOverture(f.n)))
    .slice(0, LOTE_A_FONDO).map((f) => f.n);
  const sinFuentesExternas = 'Fuentes externas no consultadas — barrido local de Overture';
  // El barrido municipal no envía búsquedas masivas a Nominatim ni a webs.
  // Se conserva cualquier resultado previo del mismo negocio; cada lote persiste inmediatamente.
  const barrerOverture = async (lista: NegocioPiloto[]) => {
    if (!campana || progreso || ejecutandoBarrido.current || !lista.length || !conOverture) return;
    ejecutandoBarrido.current = true;
    pararBarrido.current = false;
    setMensaje(''); setAvisos([]); setProgreso({ hechos: 0, total: lista.length });
    let hechos = 0;
    try {
      capaOverture.current ??= CARGA_OVERTURE.descargar();
      const capa = await capaOverture.current;
      for (let inicio = 0; inicio < lista.length && !pararBarrido.current; inicio += 25) {
        const lote = lista.slice(inicio, inicio + 25);
        const nuevos: ResultadosAuto = {};
        for (const n of lote) {
          const a = aporteOverture(n, capa);
          const anterior = resultadoDe(n);
          const r = sanearResultado({
            huella: huellaNegocio(n), fecha: anterior?.fecha ?? new Date().toISOString(),
            overture: a.fuente,
            evidencias: unirEvidencias([...(anterior?.evidencias ?? []), ...a.evidencias]),
            avisos: [...new Set([...(anterior?.avisos ?? []), ...a.avisos])].slice(0,8),
            ...(a.categoria || anterior?.categoria ? { categoria: a.categoria ?? anterior?.categoria } : {}),
            ...(anterior ? { incompleto: anterior.incompleto, analizadas: anterior.analizadas }
              : { incompleto: [sinFuentesExternas] }),
          });
          if (r) nuevos[n.id] = r;
        }
        setResultados((prev) => {
          const sig = { ...prev, ...nuevos };
          if (!guardarResultadosAuto(campana.id, sig)) setErrorGuardado(true);
          return sig;
        });
        hechos += lote.length;
        setProgreso({ hechos, total: lista.length });
        await new Promise<void>((resolver) => setTimeout(resolver, 0));
      }
      setMensaje(`${pararBarrido.current ? 'Barrido pausado' : 'Barrido de Overture terminado'}: ${hechos} de ${lista.length} registros. Las demás fuentes se pueden completar por establecimiento.`);
    } catch (e) {
      capaOverture.current = null;
      setAvisos([`Overture Maps — ${e instanceof Error ? e.message : 'no disponible'}`]);
      setMensaje('No se pudo completar el barrido. Los resultados guardados se conservan.');
    } finally { ejecutandoBarrido.current = false; setProgreso(null); }
  };

  const actualizar = useCallback((id: string, cambio: (t: TrabajoRadar) => TrabajoRadar) => {
    setTrabajos((prev) => {
      // Un borrador de otra identidad (ocupante anterior) nunca se usa como base del nuevo.
      const huella = huellas.get(id);
      // Lo antiguo (sin huella o superado por una rectificación) se guarda en «porReconfirmar», nunca se adopta solo.
      const base = borradorAplicable(prev[id], huella, oficiales.get(id)?.revision?.rectificaciones) ?? trabajoVacio();
      const siguiente = { ...prev, [id]: { ...cambio(base), actualizado: new Date().toISOString(), ...(huella ? { huella } : {}) } };
      if (campana) setErrorGuardado(!guardarTrabajos(campana.id, siguiente));
      return siguiente;
    });
  }, [campana, huellas, oficiales]);

  /** `webs`: web conocida por negocio (p. ej. recién pegada) para analizarla aunque el estado aún no la refleje. */
  const investigar = async (lista: NegocioPiloto[], webs: Record<string, string> = {}) => {
    if (!campana || progreso || !lista.length) return;
    recuperarPausaDel500(resultados);
    const servicios = SERVICIOS(municipio, provincia);
    const nuevosAvisos: string[] = [];
    setMensaje('');
    setProgreso({ hechos: 0, total: lista.length });
    // Política de Nominatim: como máximo una consulta por segundo.
    const esperarTurno = turnosEspaciados();
    // Consultas a OSM en serie: si una falla, las siguientes ven la pausa y no se lanzan.
    let colaOSM: Promise<unknown> = Promise.resolve();
    let falloServidorEnLote = false;
    const consultarOSM = (nombre: string) => {
      const p = colaOSM.then(async () => {
        if (falloServidorEnLote) throw Object.assign(Error('servidor'), { servidor: true });
        await esperarTurno();
        if (Date.now() < pausaOSMHasta()) throw Object.assign(Error('pausa'), { pausa: true });
        return servicios.lugares(nombre);
      });
      colaOSM = p.catch(() => undefined);
      return p;
    };
    const marcas = new Map<string, MarcaWikidata>();
    const avisar = (a: string) => { if (!nuevosAvisos.includes(a)) nuevosAvisos.push(a); };
    let capa: CapaOverture | null = null;
    let falloOverture = '';
    if (conOverture) {
      capaOverture.current ??= CARGA_OVERTURE.descargar();
      try { capa = await capaOverture.current; }
      catch (e) {
        capaOverture.current = null; // se reintentará en la próxima investigación
        falloOverture = `Overture Maps — ${e instanceof Error ? e.message : 'no disponible'}`;
        avisar(falloOverture);
      }
    }
    // Cuatro negocios a la vez: Overture es local; OSM sigue en serie (1/s) y las webs se reparten.
    const cola = [...lista];
    let hechos = 0;
    const trabajar = async () => {
      for (let n = cola.shift(); n; n = cola.shift()) {
        // Sin la capa de Overture no se repite lo ya vigente: queda para el próximo intento.
        if (!capa && faltaOverture(n) && !webs[n.id]) { setProgreso({ hechos: ++hechos, total: lista.length }); continue; }
        try {
          // Al pegar una web, analizar SOLO esa web: no repetir OSM/Wikidata ni bloquearse por ellas.
          // Resultado vigente sin Overture: solo se añade Overture (y sus webs nuevas).
          const soloOverture = !webs[n.id] && faltaOverture(n) && !!capa;
          const soloWeb = !!webs[n.id] || soloOverture;
          const fallidas: string[] = falloOverture && !webs[n.id] ? [falloOverture] : [];
          const aporte: AporteExterno | undefined = capa && !webs[n.id] ? aporteOverture(n, capa) : undefined;
          let lugares: LugarOSM[] = [];
          if (!soloWeb) {
            try { lugares = await consultarOSM(n.nombre); }
            catch (e) {
              if ((e as { pausa?: boolean }).pausa) fallidas.push(`OpenStreetMap — en pausa hasta las ${horaCorta(pausaOSMHasta())} tras un error`);
              else if ((e as { servidor?: boolean }).servidor) {
                fallidas.push('OpenStreetMap — fallo interno del servidor del Radar (500), no de OpenStreetMap');
              } else if (esFalloInternoRadar(e)) {
                falloServidorEnLote = true;
                fallidas.push(`OpenStreetMap — ${causaFallo(e)}`);
                avisar('Servidor del Radar: error interno (500). OSM se omite para el resto del lote; no se activa la pausa de Nominatim.');
              } else {
                fallidas.push(`OpenStreetMap — ${causaFallo(e)}`);
                avisar(`OpenStreetMap: ${causaFallo(e)}. No se insiste hasta las ${horaCorta(Date.now() + PAUSA_OSM_MS)}.`);
                pausarOSM();
              }
            }
          }
          const ids = [...new Set([...emparejarOSM(n, lugares).flatMap((c) => c.lugar.marcaWd ? [c.lugar.marcaWd] : []),
            ...(aporte?.marcasWd ?? [])])].filter((id) => !marcas.has(id));
          if (ids.length) {
            try { for (const m of await servicios.marcas(ids)) marcas.set(m.id, m); }
            catch (e) { fallidas.push(`Wikidata — ${causaFallo(e)}`); avisar(`Wikidata: ${causaFallo(e)}`); }
          }
          const borrador = trabajoDe(trabajos, n);
          const web = webs[n.id] ?? borrador?.decisiones.web?.url ?? borrador?.manuales.web;
          const r = sanearResultado(await investigarNegocio(n, municipio, lugares, marcas, servicios, web, fallidas,
            soloOverture ? resultados[n.id]?.analizadas ?? [] : [], aporte));
          if (r) setResultados((prev) => {
            const anterior = prev[n!.id];
            // Al aportar una web nueva, acumular sus evidencias sin perder las obtenidas antes;
            // reanalizar la URL incluso si ya constaba en la caché.
            const conservar = anterior?.huella === r.huella;
            const incompleto = conservar && soloWeb
              ? [...new Set([...(anterior.incompleto ?? []).filter((x) =>
                  esFalloOSM(x) || x.startsWith('Wikidata') || x === sinFuentesExternas), ...(r.incompleto ?? [])])]
              : r.incompleto ?? [];
            const resultado = conservar ? {
              ...r,
              // Al completar, se conserva la fecha original (vigencia de OSM y webs).
              ...(soloOverture ? { fecha: anterior.fecha } : {}),
              ...(!r.overture && anterior.overture ? { overture: anterior.overture } : {}),
              ...(!r.categoria && anterior.categoria ? { categoria: anterior.categoria } : {}),
              evidencias: unirEvidencias([...anterior.evidencias, ...r.evidencias]),
              avisos: [...new Set([...anterior.avisos, ...r.avisos])].slice(0, 8),
              analizadas: [...new Set([...(anterior.analizadas ?? []), ...(r.analizadas ?? [])])].slice(0, 12),
              ...(incompleto.length ? { incompleto } : {}),
            } : r;
            const sig = { ...prev, [n!.id]: resultado };
            if (!guardarResultadosAuto(campana.id, sig)) setErrorGuardado(true);
            return sig;
          });
        } catch (e) {
          nuevosAvisos.push(`${n.nombre}: ${e instanceof Error ? e.message : 'no se pudo investigar'}`);
        }
        setProgreso({ hechos: ++hechos, total: lista.length });
      }
    };
    await Promise.all([trabajar(), trabajar(), trabajar(), trabajar()]);
    setAvisos(nuevosAvisos);
    setProgreso(null);
    setMensaje(`Investigación terminada: ${hechos} negocios. Revisa primero los que requieren intervención.`);
  };

  const guardarResultado = (id: string, r: ResultadoAuto | null) => {
    if (!campana || !r) return;
    setResultados((prev) => { const sig = { ...prev, [id]: r }; if (!guardarResultadosAuto(campana.id, sig)) setErrorGuardado(true); return sig; });
  };
  /** Solo OpenStreetMap: no repite webs ni Wikidata ya obtenidos ni toca las decisiones. */
  const reintentarOSM = async (n: NegocioPiloto, r: ResultadoAuto) => {
    if (progreso) return;
    recuperarPausaDel500(resultados);
    if (Date.now() < pausaOSMHasta()) return setMensaje(`OpenStreetMap en pausa hasta las ${horaCorta(pausaOSMHasta())} para no saturar el servicio. Puedes continuar sin OSM.`);
    const servicios = SERVICIOS(municipio, provincia);
    setProgreso({ hechos: 0, total: 1 });
    try {
      const lugares = await servicios.lugares(n.nombre);
      const marcas = new Map<string, MarcaWikidata>();
      const ids = [...new Set(emparejarOSM(n, lugares).flatMap((c) => c.lugar.marcaWd ? [c.lugar.marcaWd] : []))];
      if (ids.length) { try { for (const m of await servicios.marcas(ids)) marcas.set(m.id, m); } catch { /* se conserva lo previo */ } }
      guardarResultado(n.id, sanearResultado(await completarConOSM(r, n, municipio, lugares, marcas, servicios)));
      setMensaje('OpenStreetMap consultado de nuevo; se conserva todo lo anterior.');
    } catch (e) {
      if (!esFalloInternoRadar(e)) pausarOSM();
      guardarResultado(n.id, sanearResultado({ ...r, fecha: new Date().toISOString(),
        incompleto: [...(r.incompleto ?? []).filter((x) => !esFalloOSM(x)), `OpenStreetMap — ${causaFallo(e)}`] }));
      setMensaje(`OpenStreetMap sigue sin responder (${causaFallo(e)}). Puedes continuar sin OSM y buscar a mano.`);
    } finally { setProgreso(null); }
  };

  const siguientePendiente = useCallback((desdeId: string) => {
    const orden = visibles.map((f) => f.n.id);
    const i = orden.indexOf(desdeId);
    const resto = [...orden.slice(i + 1), ...orden.slice(0, Math.max(0, i))];
    return resto.find((id) => filas.find((f) => f.n.id === id)?.bandeja !== 'revisado') ?? null;
  }, [visibles, filas]);
  const mover = (paso: number) => {
    if (!actual || !visibles.length || guardadoEnCurso.current) return;
    const i = visibles.findIndex((f) => f.n.id === actual.n.id);
    const j = Math.min(visibles.length - 1, Math.max(0, (i < 0 ? 0 : i) + paso));
    setSeleccionId(visibles[j].n.id);
  };

  /** Por qué quedan decisiones sin guardar oficialmente después de guardar `guardadas` (vacío si no queda nada). */
  const motivoSinGuardar = (decisiones: TrabajoRadar['decisiones'], guardadas: object = {}): string => {
    const sinGuardar = Object.keys(decisionesDigitalValidas(decisiones)).filter((k) => !(k in oficialesActual) && !(k in guardadas)).length;
    const reconfirmar = Object.keys(actual?.t.porReconfirmar ?? {}).filter((k) => !(k in oficialesActual) && !(k in decisiones)).length;
    if (sinGuardar) return !permisoDigital
      ? `${sinGuardar} decisiones sin guardar en el censo: el servidor no autoriza el guardado oficial.`
      : `${sinGuardar} decisiones no se pueden guardar todavía en el censo (p. ej. «sí sin enlace» antes de la migración 0019).`;
    if (reconfirmar) return `${reconfirmar} decisiones anteriores están por reconfirmar para este negocio.`;
    if (capacidad.metricas && METRICAS_DIGITALES.some(campo => actual?.t.metricasPorReconfirmar?.[campo]
      && !oficialesActual[campo] && estadoMetrica({ ...decisiones, ...oficialesActual }, campo) !== 'no-aplica'))
      return 'Hay métricas anteriores por reconfirmar para este negocio.';
    return '';
  };
  /** Revisión LOCAL explícita: queda solo en este navegador, nunca en el censo. */
  const revisarEnLocal = () => {
    if (!actual || guardandoDigital || guardadoEnCurso.current) return;
    const { n, t } = actual;
    actualizar(n.id, (x) => ({ ...x, estado: 'revisado' }));
    setDeshacer({ id: n.id, previo: t, texto: `${n.nombre}: revisado solo en este navegador (no guardado en el censo).` });
    setMensaje('');
    const sig = siguientePendiente(n.id);
    if (sig) setSeleccionId(sig);
  };
  /** Omitir: pasa al siguiente sin cambiar nada; el negocio sigue pendiente. */
  const omitir = () => {
    if (!actual || guardandoDigital) return;
    setMensaje(`${actual.n.nombre}: omitido, sigue pendiente.`);
    const sig = siguientePendiente(actual.n.id);
    if (sig) setSeleccionId(sig);
  };
  /** Pasa lo conservado sin verificar a decisiones de ESTE negocio (acción humana explícita). */
  const reconfirmar = () => {
    if (!actual || guardandoDigital) return;
    actualizar(actual.n.id, (t) => reconfirmarBorrador(t, new Date().toISOString(), actual.oficial?.rectificaciones));
    setMensaje(`${actual.n.nombre}: decisiones anteriores reconfirmadas para este negocio. Revísalas y guarda en el censo.`);
  };
  /**
   * Enter: confirma SOLO lo «probablemente relacionado». Si quedan coincidencias por comprobar, se queda
   * en el negocio (nunca se dan por revisadas sin decidir). Si no, con el servidor real GUARDA en el censo
   * lo decidido y, solo si el servidor lo confirma, marca revisado y avanza: un paso por establecimiento.
   */
  const confirmarYAvanzar = async (soloExplicitas = false) => {
    if (!actual || guardandoDigital || guardadoEnCurso.current) return;
    const { n, t, r } = actual;
    const decisiones = soloExplicitas ? { ...t.decisiones } : confirmarRelacionadas(r, t, new Date().toISOString());
    const categoria = !soloExplicitas && !t.categoria && r?.categoria?.id && r.categoria.nivel !== 'dudosa'
      ? { valor: 'si' as const, id: r.categoria.id, etiqueta: r.categoria.etiqueta, fecha: new Date().toISOString() } : t.categoria;
    const nuevas = Object.keys(decisiones).length - Object.keys(t.decisiones).length + (categoria !== t.categoria ? 1 : 0);
    const porComprobar = CAMPOS_RADAR.filter((c) => vistaCampo(c.clave, r?.evidencias ?? [], { ...t, decisiones }).estado === 'encontrado').length;
    if (!soloExplicitas && porComprobar) {
      if (nuevas) {
        actualizar(n.id, (x) => ({ ...x, decisiones, ...(categoria ? { categoria } : {}), estado: 'pendiente' }));
        setDeshacer({ id: n.id, previo: t, texto: `${n.nombre}: ${nuevas} propuestas confirmadas.` });
      }
      setMensaje(`Quedan ${porComprobar} coincidencias por comprobar: pulsa su número para aceptarlas o «No es» para descartarlas.`);
      return;
    }
    const real = !!fuente?.aplicarRevisionDigitalReal;
    const aGuardar = permisoDigital && real ? pendientesDe(decisiones, oficialesActual) : {};
    const metricas = prepararMetricas(aGuardar);
    if (real && metricas.invalida) { setMensaje('Revisa los recuentos antes de guardar.'); return; }
    const hayGuardado = Object.keys(aGuardar).length + Object.keys(metricas.cambios).length > 0;
    if (hayGuardado) {
      // Primero el borrador (nada se pierde si el servidor falla); después el censo.
      actualizar(n.id, (x) => ({ ...x, decisiones, ...(categoria ? { categoria } : {}), estado: 'pendiente' }));
      if (!await guardarOficial(aGuardar)) return;
    }
    // Con el censo real, nunca se da por revisado ni se avanza dejando decisiones sin guardar oficialmente
    // (sin permiso, o «sí sin enlace» antes de la 0019) ni decisiones antiguas por reconfirmar.
    const bloqueo = real ? motivoSinGuardar(decisiones, aGuardar) : '';
    if (bloqueo) {
      if (!hayGuardado && nuevas) actualizar(n.id, (x) => ({ ...x, decisiones, ...(categoria ? { categoria } : {}), estado: 'pendiente' }));
      setMensaje(`${bloqueo} No se avanza. Usa «Revisar en local y siguiente» para dejarlo solo en este navegador, u «Omitir».`);
      return;
    }
    const revision = { ...actual.oficial, decisiones: { ...oficialesActual, ...aGuardar, ...metricas.cambios } };
    const completa = real ? progresoDigitalRegistro(revision).completa : !soloExplicitas || CAMPOS_RADAR.every(c => !!decisiones[c.clave]);
    actualizar(n.id, (x) => ({ ...x, decisiones, ...(categoria ? { categoria } : {}), estado: completa ? 'revisado' : 'pendiente' }));
    // Lo ya guardado en el censo no se puede deshacer localmente (se rectifica).
    setDeshacer(hayGuardado ? null : { id: n.id, previo: t, texto: `${n.nombre}: ${nuevas} propuestas confirmadas${completa ? ' y marcado como revisado' : '; sigue pendiente'}.` });
    if (!completa) setMensaje(`${n.nombre}: la revisión digital sigue incompleta.`);
    else if (!hayGuardado) setMensaje('');
    const sig = siguientePendiente(n.id);
    if (sig) setSeleccionId(sig);
  };
  const deshacerUltimo = () => {
    if (!deshacer) return;
    actualizar(deshacer.id, t => ({ ...deshacer.previo, metricas: t.metricas, metricasPorReconfirmar: t.metricasPorReconfirmar }));
    setSeleccionId(deshacer.id);
    setMensaje('Acción deshecha.');
    setDeshacer(null);
  };
  /** Tecla 1–6: confirma una propuesta o abre la búsqueda; «No tiene» requiere pulsación expresa. */
  const resolverCampo = (campo: CampoRadar) => {
    if (!actual || oficialesActual[campo] || guardandoDigital) return;
    const v = vistaCampo(campo, actual.r?.evidencias ?? [], actual.t);
    if (!v.propuesta && !v.decision) {
      window.open(enlacesBusquedaRadar(actual.n)[BUSQUEDA[campo]], '_blank', 'noopener,noreferrer');
      setMensaje(`${CAMPOS_RADAR.find((c) => c.clave === campo)?.etiqueta}: sin propuesta que confirmar. Comprueba los resultados; «No tiene» solo se marca expresamente.`);
      return;
    }
    actualizar(actual.n.id, (t) => {
      const decisiones = { ...t.decisiones };
      if (decisiones[campo]) delete decisiones[campo];
      else decisiones[campo] = v.propuesta
        ? { valor: 'si', url: v.propuesta.url, fecha: new Date().toISOString(), ...(deTi(v.propuesta) ? { manual: true } : {}) }
        : { valor: 'no', fecha: new Date().toISOString() };
      return { ...t, decisiones, estado: 'pendiente' };
    });
  };
  /** Confirmación humana de la búsqueda, no del Place ID ni de una URL leída de otra pestaña. */
  const confirmarBusquedaMaps = () => {
    if (!actual || oficialesActual.googleBusiness || actual.t.decisiones.googleBusiness || guardandoDigital || guardadoEnCurso.current) return;
    const url = enlacesBusquedaRadar(actual.n).google;
    // Con la 0019 se marca como búsqueda (distinta de un enlace directo a la ficha).
    const decision = decisionesDigitalValidas({ googleBusiness: { valor: 'si', url, ...(capacidad.busquedaMaps || !fuente?.aplicarRevisionDigitalReal ? { tipo: 'busqueda' } : {}) } });
    if (!decision.googleBusiness) { setMensaje('El enlace de búsqueda no es válido. Pega el enlace de la ficha.'); return; }
    if (modoRapido) {
      // La búsqueda confirmada se guarda con las métricas al finalizar el recorrido.
      if (url.length > 500) { setMensaje('El enlace de búsqueda es demasiado largo para el borrador. Pega el enlace de la ficha.'); return; }
      actualizar(actual.n.id, t => ({ ...t, estado: 'pendiente', decisiones: { ...t.decisiones,
        googleBusiness: { ...decision.googleBusiness!, fecha: new Date().toISOString() } } }));
      setMensaje('Búsqueda en Maps confirmada en borrador; pendiente de guardar.');
      return;
    }
    if (fuente?.aplicarRevisionDigitalReal) {
      if (!permisoDigital || !fuente.versionReal) { setMensaje('El servidor no autoriza el guardado. Vuelve a iniciar sesión o recarga.'); return; }
      // Solo este campo, sin arrastrar otras confirmaciones pendientes del borrador.
      void guardarOficial(decision, true);
    } else {
      if (url.length > 500) { setMensaje('El enlace de búsqueda es demasiado largo para el borrador. Pega el enlace de la ficha.'); return; }
      actualizar(actual.n.id, t => ({ ...t, estado: 'pendiente', decisiones: { ...t.decisiones,
        googleBusiness: { valor: 'si', url, tipo: 'busqueda', fecha: new Date().toISOString() } } }));
      setMensaje('Búsqueda en Maps confirmada en borrador; no guardada en el censo oficial.');
    }
  };
  /** Presencia comprobada a mano sin copiar el enlace (p. ej. el Excel dice Sí y se ha visto la cuenta). */
  const puedeSinEnlace = !fuente?.aplicarRevisionDigitalReal || capacidad.sinEnlace;
  const decidirSiSinEnlace = (campo: CampoRadar) => actual && puedeSinEnlace && !oficialesActual[campo] && !guardandoDigital && actualizar(actual.n.id, (t) => ({
    ...t, estado: 'pendiente', decisiones: { ...t.decisiones, [campo]: { valor: 'si', fecha: new Date().toISOString() } },
  }));
  const decidirNo = (campo: CampoRadar) => actual && !oficialesActual[campo] && !guardandoDigital && actualizar(actual.n.id, (t) => ({
    ...t, estado: 'pendiente', decisiones: { ...t.decisiones, [campo]: { valor: 'no', fecha: new Date().toISOString() } },
  }));
  const deTi = (e: EvidenciaRadar) => e.procedencias.some((p) => p.fuente === 'manual');
  const aceptar = (e: EvidenciaRadar) => actual && !oficialesActual[e.campo] && !guardandoDigital && actualizar(actual.n.id, (t) => ({
    ...t, estado: 'pendiente', decisiones: { ...t.decisiones, [e.campo]: { valor: 'si', url: e.url, fecha: new Date().toISOString(), ...(deTi(e) ? { manual: true } : {}) } },
  }));
  const descartar = (e: EvidenciaRadar) => actual && actualizar(actual.n.id, (t) => ({
    ...t, estado: 'pendiente', descartadas: [...t.descartadas, `${e.campo}|${e.url}`],
  }));
  const decidirCategoria = (valor: 'si' | 'no' | null) => actual?.r?.categoria && actualizar(actual.n.id, (t) => {
    const { categoria: _, ...resto } = t;
    const c = actual.r!.categoria!;
    return valor ? { ...resto, estado: 'pendiente', categoria: { valor, id: c.id, etiqueta: c.etiqueta || c.overture, fecha: new Date().toISOString() } }
      : { ...resto, estado: 'pendiente' };
  });
  const anular = (campo: CampoRadar) => actual && !oficialesActual[campo] && !guardandoDigital && actualizar(actual.n.id, (t) => {
    const decisiones = { ...t.decisiones };
    delete decisiones[campo];
    return { ...t, decisiones, estado: 'pendiente' };
  });
  /**
   * Un enlace pegado (perfil, ficha o web) se asigna a su campo como CANDIDATO PENDIENTE: hay que
   * comprobar que la cuenta es la del local y confirmarlo con su número o «Sí».
   */
  const usarEnlace = (texto: string): boolean => {
    if (!actual) return false;
    const destino = campoDeEnlace(texto);
    if (!destino) { setMensaje('Ese texto no es un enlace HTTPS de web, Instagram, Facebook, X/Twitter o Google Maps.'); return false; }
    if (oficialesActual[destino.campo] || guardandoDigital) { setMensaje('Ese campo ya está guardado oficialmente o hay un guardado en curso.'); return false; }
    const i = CAMPOS_RADAR.findIndex((c) => c.clave === destino.campo);
    actualizar(actual.n.id, (t) => {
      const decisiones = { ...t.decisiones };
      delete decisiones[destino.campo];
      return { ...t, estado: 'pendiente', decisiones, manuales: { ...t.manuales, [destino.campo]: destino.url },
        descartadas: t.descartadas.filter((k) => k !== `${destino.campo}|${destino.url}`) };
    });
    // Una web pegada se analiza al momento: sus redes y su ficha aparecen sin más pasos.
    if (destino.campo === 'web' && !progreso) void investigar([actual.n], { [actual.n.id]: destino.url });
    setMensaje(`${CAMPOS_RADAR[i].etiqueta}: enlace añadido como candidato sin validar. Comprueba la cuenta y pulsa ${i + 1} o «Sí» para confirmarlo${destino.campo === 'web' ? '; analizando sus enlaces…' : '.'}`);
    return true;
  };

  // Atajos globales (nunca mientras se escribe en un campo).
  useEffect(() => {
    const teclado = (ev: KeyboardEvent) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) {
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z' && deshacer && !enCampoDeTexto(ev.target)) { ev.preventDefault(); deshacerUltimo(); }
        return;
      }
      if (enCampoDeTexto(ev.target) || ev.repeat || !actual || guardadoEnCurso.current) return;
      const k = ev.key.toLowerCase();
      if (ev.key === 'Enter') {
        if (ev.isComposing || (ev.target instanceof HTMLElement && ev.target.closest('button,a,summary'))) return;
        ev.preventDefault(); if (modoRapido && !resumenRapido) avanzarPasoRapido(); else void confirmarYAvanzar(modoRapido);
      } else if (ev.shiftKey && /^Digit[1-6]$/.test(ev.code)) { ev.preventDefault(); const c = CAMPOS_RADAR[Number(ev.code.slice(5)) - 1].clave; if (modoRapido) irPasoRapido(PASOS_RAPIDOS.indexOf(c)); decidirSiSinEnlace(c); }
      else if (/^[1-6]$/.test(ev.key)) { ev.preventDefault(); const c = CAMPOS_RADAR[Number(ev.key) - 1].clave; if (modoRapido) irPasoRapido(PASOS_RAPIDOS.indexOf(c)); resolverCampo(c); }
      else if (ev.key === 'ArrowDown' || k === 'j') { ev.preventDefault(); mover(1); }
      else if (ev.key === 'ArrowUp' || k === 'k') { ev.preventDefault(); mover(-1); }
      else if (k === 'z' && deshacer) { ev.preventDefault(); deshacerUltimo(); }
      else if (TECLA_BUSQUEDA[k]) {
        ev.preventDefault();
        window.open(enlacesBusquedaRadar(actual.n)[TECLA_BUSQUEDA[k]], '_blank', 'noopener,noreferrer');
      }
    };
    const pegar = (ev: ClipboardEvent) => {
      if (enCampoDeTexto(ev.target)) return;
      const texto = ev.clipboardData?.getData('text') ?? '';
      if (texto.trim()) { ev.preventDefault(); if (usarEnlace(texto) && modoRapido) { const destino = campoDeEnlace(texto); if (destino) irPasoRapido(PASOS_RAPIDOS.indexOf(destino.campo)); } }
    };
    document.addEventListener('keydown', teclado);
    document.addEventListener('paste', pegar);
    return () => { document.removeEventListener('keydown', teclado); document.removeEventListener('paste', pegar); };
  });

  if (!campana || campana.anio !== 2026 || !fuente?.soloLectura)
    return <main className="pagina"><p>El Radar Digital solo está disponible en la Oficina real de 2026.</p></main>;

  const exportarCSV = () => {
    const oficialesCsv: OficialesRadar = {};
    const rectificaciones: Record<string, readonly RectificacionRadar[]> = {};
    for (const { n, oficial } of filas) {
      if (!oficial) continue;
      oficialesCsv[n.id] = oficial.decisiones;
      if (oficial.rectificaciones) rectificaciones[n.id] = oficial.rectificaciones;
    }
    descargar('ulit-radar-digital.csv', csvRadar(negocios, trabajos, oficialesCsv, rectificaciones), 'text/csv;charset=utf-8');
  };
  const exportarCopia = () => descargar('ulit-radar-digital-copia.json', JSON.stringify({
    formato: 'ulit-radar-trabajo-v2', campanaId: campana.id, exportado: new Date().toISOString(), medicion: medida, trabajos, resultados,
  }, null, 2), 'application/json;charset=utf-8');
  const importarCopia = async (archivo: File | undefined) => {
    if (!archivo || archivo.size > 6_000_000) return setMensaje('Elige una copia JSON del Radar (máximo 6 MB).');
    try {
      const datos = JSON.parse(await archivo.text()) as { formato?: string; campanaId?: string; trabajos?: unknown; resultados?: unknown };
      if (datos.formato !== 'ulit-radar-trabajo-v2' || datos.campanaId !== campana.id) throw Error('formato');
      const importados = trabajosDesdeTexto(JSON.stringify(datos.trabajos ?? {}));
      setTrabajos((prev) => {
        const sig = fusionarTrabajos(prev, importados);
        setErrorGuardado(!guardarTrabajos(campana.id, sig));
        return sig;
      });
      if (datos.resultados && typeof datos.resultados === 'object' && !Array.isArray(datos.resultados)) {
        const validos: ResultadosAuto = {};
        for (const [id, r] of Object.entries(datos.resultados).slice(0, 2000)) {
          if (id.length >= 200) continue;
          const limpio = sanearResultado(r as ResultadoAuto);
          if (limpio) validos[id] = limpio;
        }
        setResultados((prev) => {
          const sig = { ...prev };
          for (const [id, r] of Object.entries(validos)) {
            if (!sig[id] || Date.parse(r.fecha) > Date.parse(sig[id].fecha)) sig[id] = r;
          }
          if (!guardarResultadosAuto(campana.id, sig)) setErrorGuardado(true);
          return sig;
        });
      }
      setMensaje(`Copia importada: ${Object.keys(importados).length} negocios (prevalece lo más reciente).`);
    } catch { setMensaje('La copia no es válida o pertenece a otra campaña.'); }
  };

  const camposExcelPendientes = actual ? camposExcelSinEnlace(actual.n, actual.r, actual.t) : [];
  const primerCampoExcel = CAMPOS_RADAR.find((c) => c.clave === camposExcelPendientes[0]);
  const vistas = actual ? CAMPOS_RADAR.map((c) => vistaCampo(c.clave, actual.r?.evidencias ?? [], actual.t)) : [];
  const relacionadasSinDecidir = vistas.filter((v) => v.estado === 'relacionado').length;
  const porComprobar = vistas.filter((v) => v.estado === 'encontrado').length;
  const busqueda = actual ? enlacesBusquedaRadar(actual.n) : null;
  const revisados = cuenta('revisado');
  // Medida de acierto de las propuestas (se exporta con la copia; no se muestra para no recargar la pantalla).
  const medida = medirPiloto(filas);
  // Estado oficial: lo que está en el censo, distinto del borrador local.
  const completos = filas.filter((f) => f.progreso.completa).length;
  const parciales = filas.filter((f) => !f.progreso.completa && f.progreso.guardados > 0).length;
  const servidorReal = !!fuente?.aplicarRevisionDigitalReal;
  const decisionesAlAvanzar = actual ? (modoRapido ? actual.t.decisiones : confirmarRelacionadas(actual.r, actual.t, '')) : {};
  const guardablesAlAvanzar = actual && permisoDigital && servidorReal ? pendientesDe(decisionesAlAvanzar, oficialesActual) : {};
  const metricasAlAvanzar = prepararMetricas(guardablesAlAvanzar);
  const guardaAlAvanzar = Object.keys(guardablesAlAvanzar).length + Object.keys(metricasAlAvanzar.cambios).length > 0;
  const bloqueoAvance = metricasAlAvanzar.invalida ? 'Revisa los recuentos antes de guardar.'
    : actual && servidorReal ? motivoSinGuardar(decisionesAlAvanzar, guardablesAlAvanzar) : '';
  const porReconfirmarActual = (Object.entries(actual?.t.porReconfirmar ?? {}) as [CampoRadar, { valor: 'si' | 'no'; url?: string }][])
    .filter(([k]) => !oficialesActual[k] && !actual?.t.decisiones[k]);
  const metricasPorReconfirmar = capacidad.metricas ? METRICAS_DIGITALES.filter(campo =>
    actual?.t.metricasPorReconfirmar?.[campo] && !oficialesActual[campo] && !entradasMetricas[campo]) : [];
  const conOvertureDatos = filas.filter((f) => !!f.r?.overture).length;
  const categoriasOverture = filas.filter((f) => !!f.r?.categoria?.id).length;
  const conWeb = filas.filter((f) => f.r?.evidencias.some((e) => e.campo === 'web')).length;
  const conRedes = filas.filter((f) => f.r?.evidencias.some((e) =>
    e.campo === 'instagram' || e.campo === 'facebook' || e.campo === 'twitter')).length;
  const antiguo = actual?.r && !resultadoVigente(actual.r, actual.n);

  return <main className="pagina radar">
    <header className="radar-cab">
      <Link className="btn s fantasma" to="/oficina"><ArrowLeft size={15}/> Oficina</Link>
      <div className="radar-titulo">
        <h1><ScanSearch size={22} aria-hidden="true"/> Radar Digital <small>Campaña {campana.anio} · {negocios.length} negocios</small></h1>
      </div>
      <label className="radar-selector-it">
        Itinerario <select aria-label="Filtrar por itinerario" value={filtroIt} disabled={!!progreso || guardandoDigital}
          onChange={(e) => { setItinerario(e.target.value); setSeleccionId(null); setFiltro('todos'); }}>
          <option value="">Todos los itinerarios</option>
          {itinerarios.map((it) => <option key={it} value={it}>{it}</option>)}
        </select>
      </label>
      <div className="radar-acciones-cab">
        {conOverture && <button type="button" className="btn primario" disabled={!!progreso || !porInvestigar.length}
          title="Cruce local con la instantánea de Overture Maps: sin consultas externas"
          onClick={() => void barrerOverture(porInvestigar)}>
          {progreso && ejecutandoBarrido.current ? <LoaderCircle size={16} className="radar-giro"/> : <ScanSearch size={16}/>}
          {progreso && ejecutandoBarrido.current ? `Investigando ${progreso.hechos}/${progreso.total}…`
            : porInvestigar.length ? `Investigar ${porInvestigar.length} con Overture` : 'Barrido local completado'}
        </button>}
        <button type="button" className={`btn${conOverture ? ' s' : ' primario'}`} disabled={!!progreso || !aFondo.length}
          title={`OpenStreetMap (1 consulta/s), Wikidata y webs de los ${LOTE_A_FONDO} primeros pendientes de la lista visible`}
          onClick={() => void investigar(aFondo)}>
          {progreso && !ejecutandoBarrido.current ? <><LoaderCircle size={14} className="radar-giro"/> {`Investigando ${progreso.hechos}/${progreso.total}…`}</>
            : <><Search size={14}/> {aFondo.length ? `A fondo: ${aFondo.length} siguientes` : 'Nada pendiente a fondo'}</>}
        </button>
        {progreso && ejecutandoBarrido.current && <button type="button" className="btn s" onClick={() => { pararBarrido.current = true; }}>Pausar</button>}
        <button type="button" className="btn s" onClick={exportarCSV} title="CSV con lo guardado en el censo y el borrador"><Download size={14}/> CSV</button>
        <button type="button" className="btn s" onClick={exportarCopia} title="Copia del borrador para continuar en otro navegador"><Download size={14}/> Copia</button>
        <button type="button" className="btn s" onClick={() => importar.current?.click()}><Upload size={14}/> Importar</button>
        <input ref={importar} type="file" accept="application/json,.json" hidden aria-label="Importar copia del Radar"
          onChange={(e) => { void importarCopia(e.target.files?.[0]); e.target.value = ''; }}/>
      </div>
    </header>

    {progreso && <div className="radar-barra" role="progressbar" aria-label="Investigación automática"
      aria-valuemin={0} aria-valuemax={progreso.total} aria-valuenow={progreso.hechos}>
      <span style={{ width: `${(progreso.hechos / Math.max(1, progreso.total)) * 100}%` }}/></div>}
    {avisos.length > 0 && <details className="radar-avisos"><summary>{avisos.length} avisos de la última investigación</summary>
      <ul>{avisos.map((a) => <li key={a}>{a}</li>)}</ul></details>}

    <div className="radar-oficial" role="status" aria-label="Revisión digital oficial">
      <span className="radar-oficial-barra" aria-hidden="true">
        <i className="o-completo" style={{ width: `${completos / Math.max(1, negocios.length) * 100}%` }}/>
        <i className="o-parcial" style={{ width: `${parciales / Math.max(1, negocios.length) * 100}%` }}/>
      </span>
      <span><b>{completos}</b> de {negocios.length} con revisión digital completa en el censo · <b>{parciales}</b> parciales
        {' '}· <b>{negocios.length - completos - parciales}</b> sin guardar · {servidorReal ? (permisoDigital
          ? `guardado oficial habilitado${capacidad.sinEnlace ? '' : ' (sin «Sí sin enlace» ni rectificación hasta aplicar la 0019)'}${capacidad.metricas ? '' : ' · métricas disponibles con la 0020'}`
          : 'guardado oficial no habilitado; tus decisiones siguen en el borrador local') : 'modo borrador'}.</span>
    </div>
    <details className="radar-fuentes">
      <summary role="status" aria-label="Cobertura de la campaña">Propuestas automáticas: {conOvertureDatos} consultados en Overture · {categoriasOverture} con categoría ·
        {' '}{conWeb} con web · {conRedes} con alguna red social. Son candidatos por comprobar, no datos confirmados.</summary>
      Fuentes: {conOverture && <>Overture Maps ({RELEASE_OVERTURE}; <a href="https://overturemaps.org/" target="_blank" rel="noopener noreferrer">© Overture Maps Foundation</a>, CDLA-Permissive-2.0 / ODbL según la fuente), </>}OpenStreetMap
      (Nominatim, <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© colaboradores de OpenStreetMap</a>, ODbL;
      {' '}<a href="https://operations.osmfoundation.org/policies/nominatim/" target="_blank" rel="noopener noreferrer">máx. 1 consulta/s</a>), Wikidata (marcas) y las webs encontradas.
      Sin APIs de pago ni de Google. Resultados guardados 30 días en este navegador. Precisión de las propuestas revisadas: {medida.correctas} correctas · {medida.incorrectas} incorrectas.
      {!progreso && conOverture && Object.keys(resultados).length > 0 && <button type="button" className="btn-enlace" onClick={() => void barrerOverture(negocios)}>
        <RefreshCw size={12} aria-hidden="true"/> Repetir barrido local</button>}
    </details>
    <div className="radar-bandeja" role="group" aria-label="Bandejas de trabajo">
      {FILTROS.map((f) => {
        const n = f === 'todos' ? filas.length : cuenta(f);
        return <button key={f} type="button" aria-pressed={filtro === f} {...SIN_FOCO}
          className={`radar-filtro f-${f}${filtro === f ? ' activo' : ''}`} disabled={guardandoDigital} onClick={() => { setFiltro(f); if (modoRapido) { setSeleccionId(null); setRecorridoRapido(null); } }}>
          <b>{n}</b> {f === 'todos' ? 'Todos' : TEXTO_BANDEJA[f]}</button>;
      })}
      <span className="radar-avance" role="status" aria-label="Progreso de la campaña">{revisados} de {negocios.length} revisados</span>
    </div>

    <div className="radar-disposicion">
      <nav className="radar-lista" aria-label="Negocios de la campaña">
        {visibles.map((f) => {
          const { guardados, exigibles, completa } = f.progreso;
          return <button type="button" key={f.n.id} data-id={f.n.id} {...SIN_FOCO}
          className={`radar-fila b-${f.bandeja}${actual?.n.id === f.n.id ? ' activo' : ''}`}
          aria-current={actual?.n.id === f.n.id ? 'true' : undefined} disabled={guardandoDigital} onClick={() => elegir(f.n.id)}>
          <span className="radar-fila-nombre">{f.n.nombre}<small>{f.n.direccion}, {f.n.numero}</small></span>
          {guardados > 0 && <span className={`radar-guardados${completa ? ' completo' : ''}`} title={`Revisión ${completa ? 'completa' : 'incompleta'} · ${guardados} de ${exigibles} campos resueltos`}>{guardados}/{exigibles}</span>}
          <span className="radar-puntos" aria-label={TEXTO_BANDEJA[f.bandeja]}>
            {CAMPOS_RADAR.map((c) => {
              const e = vistaCampo(c.clave, f.r?.evidencias ?? [], f.t).estado;
              return <i key={c.clave} className={`p-${e}`} title={`${c.etiqueta}: ${TEXTO_ESTADO[e]}`}/>;
            })}
          </span>
        </button>;})}
        {!visibles.length && <p className="radar-vacio">No hay negocios en esta bandeja.</p>}
      </nav>

      {actual ? <section ref={zonaFoco} className="radar-foco" aria-label="Investigación del establecimiento">
        <div className="radar-negocio">
          <div>
            <span className="rotulo">{actual.n.itinerario ? `${actual.n.itinerario} · ` : ''}Fila {actual.n.fila} · {TEXTO_BANDEJA[actual.bandeja]}</span>
            <h2>{actual.n.nombre}</h2>
            <p>{actual.n.direccion}, {actual.n.numero} · {municipio}</p>
          </div>
          <div className="radar-nav">
            <button type="button" {...SIN_FOCO} className="btn s icono" aria-label="Negocio anterior" onClick={() => mover(-1)}><ChevronLeft size={16}/></button>
            <button type="button" {...SIN_FOCO} className="btn s icono" aria-label="Negocio siguiente" onClick={() => mover(1)}><ChevronRight size={16}/></button>
          </div>
        </div>
        <div className="radar-modos" role="group" aria-label="Modo de revisión">
          <button type="button" className={`btn s${!modoRapido ? ' primario' : ''}`} aria-pressed={!modoRapido} disabled={guardandoDigital}
            onClick={() => { setModoRapido(false); setRectificando(null); }}>Revisión completa</button>
          <button type="button" className={`btn s${modoRapido ? ' primario' : ''}`} aria-pressed={modoRapido} disabled={guardandoDigital}
            onClick={() => { setSeleccionId(actual.n.id); setModoRapido(true); irPasoRapido(0); }}>Revisión rápida</button>
        </div>
        {(!actual.r || actual.r.incompleto?.includes(sinFuentesExternas) || faltaOverture(actual.n)) && !progreso &&
          <div className="radar-acciones-fuente">
            <button type="button" className="btn s" onClick={() => void investigar([actual.n])}>
              <ScanSearch size={14}/> {actual.r ? 'Completar otras fuentes de este negocio' : 'Investigar este negocio'}</button>
          </div>}
        {!actual.r && <p className="radar-sin-investigar">Sin investigar: busca a mano con los enlaces de cada campo y pega lo que encuentres.</p>}
        {actual.r?.incompleto?.some((x) => x !== sinFuentesExternas) ? <div className="radar-sin-investigar" role="status" aria-label="Estado de las fuentes">
          <b>Investigación incompleta.</b> No se pudo consultar: {actual.r.incompleto!.filter((x) => x !== sinFuentesExternas).join(' · ')}. Último intento: {horaCorta(Date.parse(actual.r.fecha))}.
          {' '}Puedes revisar y decidir igualmente; «sin evidencia» no significa «no tiene».
          <span className="radar-acciones-fuente">
            {actual.r.incompleto!.some(esFalloOSM) ? <>
              <button type="button" {...SIN_FOCO} className="btn s" disabled={!!progreso || Date.now() < pausaOSMHasta()}
                onClick={() => void reintentarOSM(actual.n, actual.r!)}><RefreshCw size={13} aria-hidden="true"/>
                {Date.now() < pausaOSMHasta() ? `Reintentar OpenStreetMap (desde las ${horaCorta(pausaOSMHasta())})` : 'Reintentar OpenStreetMap'}</button>
              <button type="button" {...SIN_FOCO} className="btn s" onClick={() => guardarResultado(actual.n.id, continuarSinOSM(actual.r!))}>
                Continuar sin OSM y buscar a mano</button>
            </> : <button type="button" {...SIN_FOCO} className="btn s" disabled={!!progreso} onClick={() => void investigar([actual.n])}>
              <RefreshCw size={13} aria-hidden="true"/>Reintentar</button>}
          </span></div>
        : antiguo && <p className="radar-sin-investigar">Resultados del {new Date(actual.r!.fecha).toLocaleDateString('es-ES')}: pueden estar desactualizados.
          {' '}<button type="button" className="btn-enlace" disabled={!!progreso} onClick={() => void investigar([actual.n])}><RefreshCw size={12} aria-hidden="true"/> Reinvestigar</button></p>}

        {!modoRapido && actual.r && !actual.r.incompleto?.length && camposExcelPendientes.length > 0 && <div
          className="radar-prioridad-excel" role="note">
          <div>
            <b>{camposExcelPendientes.length} {camposExcelPendientes.length === 1 ? 'dato pendiente' : 'datos pendientes'} del Excel</b>
            <p>El Excel indica «Sí» en {camposExcelPendientes.map((campo) =>
              CAMPOS_RADAR.find((c) => c.clave === campo)?.etiqueta).join(', ')},
              pero el Radar no ha localizado sus enlaces. Son prioritarios para comprobar, no ausencias confirmadas.</p>
          </div>
          {primerCampoExcel && busqueda && <button type="button" className="btn s"
            onClick={() => window.open(busqueda[BUSQUEDA[primerCampoExcel.clave]], '_blank', 'noopener,noreferrer')}>
            <ExternalLink size={14} aria-hidden="true"/>
            Buscar siguiente: {primerCampoExcel.etiqueta}
          </button>}
        </div>}

        {!modoRapido && actual.r?.categoria && <Categoria c={actual.r.categoria} d={actual.t.categoria} decidir={decidirCategoria}/>}
        {modoRapido && <div className="radar-rapido-progreso" role="group" aria-label="Pasos de la revisión rápida">
          <b>{resumenRapido ? 'Resumen de decisiones' : `Paso ${pasoRapido + 1} de ${PASOS_RAPIDOS.length}`}</b>
          <span>{PASOS_RAPIDOS.filter(c => !!actual.t.decisiones[c]).length}/6 presencias decididas · {actual.progreso.guardados}/{actual.progreso.exigibles} guardados</span>
          <div className="radar-rapido-pasos">
            {PASOS_RAPIDOS.map((c, i) => <button key={c} type="button" className="btn s" aria-current={pasoRapido === i ? 'step' : undefined}
              disabled={guardandoDigital} onClick={() => irPasoRapido(i)}>
              {CAMPOS_RADAR.find(x => x.clave === c)!.etiqueta} · {actual.t.decisiones[c]?.valor === 'si' ? 'Sí' : actual.t.decisiones[c]?.valor === 'no' ? 'No' : 'Pendiente'}
            </button>)}
          </div>
          {resumenRapido && <>
            <p>Guarda las decisiones explícitas de este negocio. Los campos omitidos seguirán pendientes; puedes volver a cualquier paso antes de guardar.</p>
            {capacidad.metricas && <div className="radar-rapido-pasos">
              {METRICAS_DIGITALES.filter(c => actual.t.decisiones[padreMetrica(c)]?.valor === 'si'
                && estadoMetrica({ ...actual.t.decisiones, ...oficialesActual, ...metricasGuardar.cambios }, c) !== 'no-aplica').map(c => {
                const d = oficialesActual[c] ?? metricasGuardar.cambios[c];
                return <button key={c} type="button" className="btn s" disabled={guardandoDigital}
                  onClick={() => irPasoRapido(PASOS_RAPIDOS.indexOf(padreMetrica(c)))}>
                  {DEF_VARIABLE[c].etiqueta}: {d ? textoMetrica(d) + (oficialesActual[c] ? ' · Guardado' : ' · Por guardar') : 'Pendiente'}
                </button>;
              })}
            </div>}
          </>}
        </div>}
        <div className={`radar-campos${modoRapido && !resumenRapido ? ' radar-campos-rapido' : ''}`} role="table" aria-label="Presencia digital">
          {!modoRapido && <div className="radar-campo cab" role="row">
            <span role="columnheader">Campo</span><span role="columnheader" title="Dato recogido en el Excel original; no está verificado por el Radar">Excel original</span>
            <span role="columnheader">Propuesta y procedencia</span><span role="columnheader">Decisión</span>
          </div>}
          {vistas.map((v, i) => {
            if (modoRapido && v.campo !== campoRapido) return null;
            const meta = CAMPOS_RADAR[i];
            const excel = actual.n.datosExcel[v.campo];
            const discrepa = discrepaExcel(v, excel);
            const metricasFila = capacidad.metricas ? METRICAS_DIGITALES.filter(c => DEF_VARIABLE[c].depende === v.campo) : [];
            const estadoFila = { ...actual.t.decisiones, ...oficialesActual, ...metricasGuardar.cambios };
            return <div key={v.campo} role="row" className={`radar-campo e-${v.estado}${discrepa ? ' discrepa' : ''}`}>
              <span role="cell" className="radar-campo-nombre"><kbd>{i + 1}</kbd>{meta.etiqueta}</span>
              <span role="cell" className="radar-excel" title="Valor original del Excel (no se modifica)">{excelTexto(excel)}</span>
              <span role="cell" className="radar-propuesta">
                <span className={`radar-estado s-${v.estado}`}>{v.estado === 'confirmado'
                  ? (oficialesActual[v.campo] ? (v.decision!.valor === 'si' ? 'Guardado en censo: Sí' : 'Guardado en censo: No') : (v.decision!.valor === 'si' ? 'Confirmado por ti: Sí' : 'Confirmado por ti: No tiene')) : TEXTO_ESTADO[v.estado]}</span>
                {v.decision?.url && <Enlace url={v.decision.url}>{v.campo === 'googleBusiness' && esBusquedaMaps(v.decision)
                  ? 'Búsqueda en Maps confirmada' : corta(v.decision.url)}</Enlace>}
                {v.decision?.valor === 'si' && !v.decision.url && <span className="radar-chip">Sin enlace</span>}
                {v.decision?.manual && <span className="radar-chip">Pegado por ti</span>}
                {!v.decision && v.propuesta && <Evidencia e={v.propuesta}/>}
                {!v.decision && v.alternativas.slice(0, 2).map((a) => <span key={a.url} className="radar-alternativa">
                  Otra coincidencia: <Enlace url={a.url}>{corta(a.url)}</Enlace>
                  <button type="button" {...SIN_FOCO} className="btn-enlace" onClick={() => { aceptar(a); avanzarTrasSi(v.campo); }}>Usar esta</button></span>)}
                {!v.decision && busqueda && <span className="radar-manual">
                  {!v.propuesta && 'Sin coincidencias automáticas. '}
                  <Enlace url={busqueda[BUSQUEDA[v.campo]]} titulo="Búsqueda amplia: nombre y plataforma">{v.campo === 'googleBusiness' ? 'Buscar en Maps' : `Buscar ${v.campo === 'twitter' ? 'X' : meta.etiqueta.split(' ')[0]}`}</Enlace>
                  {v.campo !== 'googleBusiness' && v.campo !== 'ventaOnline' && <>{' · '}
                    <Enlace url={busqueda.especifica[v.campo]} titulo="Solo en la plataforma, con el municipio">específica</Enlace></>}
                  {!v.propuesta && excel.trim() === '1' && <em> · El Excel indica Sí</em>}</span>}
                {discrepa && <span className="radar-discrepa">Discrepa del Excel</span>}
              </span>
              <span role="cell" className="radar-decision">
                {oficialesActual[v.campo] ? <>
                  <span className="radar-chip"><ShieldCheck size={13}/> Guardado</span>
                  {capacidad.rectificar && <button type="button" {...SIN_FOCO} className="btn s" disabled={guardandoDigital}
                    aria-label={`${meta.etiqueta}: rectificar la decisión oficial`}
                    onClick={() => setRectificando(rectificando === v.campo ? null : v.campo)}><PenLine size={14}/> Rectificar</button>}
                </> : v.decision ? <button type="button" {...SIN_FOCO} className="btn s" onClick={() => anular(v.campo)}><Undo2 size={14}/> Deshacer</button> : <>
                  {v.propuesta && <button type="button" {...SIN_FOCO} className="btn s ok" onClick={() => { aceptar(v.propuesta!); avanzarTrasSi(v.campo); }}
                    aria-label={`${meta.etiqueta}: confirmar propuesta`}><CheckCircle2 size={14}/> Sí</button>}
                  {v.propuesta && <button type="button" {...SIN_FOCO} className="btn s" onClick={() => descartar(v.propuesta!)}
                    aria-label={`${meta.etiqueta}: la coincidencia no corresponde`}><XCircle size={14}/> No es</button>}
                  {v.campo === 'googleBusiness' && <button type="button" {...SIN_FOCO} className="btn s ok"
                    disabled={guardandoDigital || (!!fuente?.aplicarRevisionDigitalReal && !permisoDigital)}
                    title="He comprobado en Maps que la búsqueda corresponde a este negocio. Se conserva el enlace de búsqueda, no el identificador de ficha."
                    onClick={confirmarBusquedaMaps}><CheckCircle2 size={14}/>{modoRapido ? 'Sí, búsqueda correcta' : fuente?.aplicarRevisionDigitalReal ? 'Es correcto y guardar' : 'Es correcto'}</button>}
                  {(!v.propuesta || modoRapido) && (v.campo !== 'googleBusiness' || modoRapido) && puedeSinEnlace && <button type="button" {...SIN_FOCO} className="btn s ok"
                    title="Lo he comprobado aunque no copie el enlace (Mayús + número)" aria-label={`${meta.etiqueta}: tiene, sin copiar el enlace`}
                    onClick={() => { decidirSiSinEnlace(v.campo); avanzarTrasSi(v.campo); }}><CheckCircle2 size={14}/> Sí, sin enlace</button>}
                  <button type="button" {...SIN_FOCO} className="btn s" onClick={() => { decidirNo(v.campo); if (modoRapido) avanzarPasoRapido(); }}
                    aria-label={`${meta.etiqueta}: comprobado que no tiene`}><Ban size={14}/> No tiene</button>
                </>}
              </span>
              {!!metricasFila.length && filaActual && v.decision && <div role="cell" className="radar-metricas">
                {v.decision.valor === 'no' ? <small>{v.campo === 'googleBusiness' ? 'Reseñas' : 'Seguidores'} · No aplica</small>
                  : metricasFila.map(campo => estadoMetrica(estadoFila, campo) === 'no-aplica'
                    ? <small key={campo}>{DEF_VARIABLE[campo].etiqueta} · No aplica</small>
                    : <MetricaRadar key={actual.n.id + huellaNegocio(actual.n) + campo} campo={campo}
                    excel={datoRevisionGeneral(filaActual.registro, campo)}
                    entrada={entradasMetricas[campo]?.entrada ?? ''} guardado={oficialesActual[campo]}
                    ocupado={guardandoDigital} editar={valor => editarMetrica(campo, valor)}
                    rectificar={(d, motivo) => rectificar(campo, d, motivo)}/>)}
              </div>}
            </div>;
          })}
          {(!modoRapido || resumenRapido) && capacidad.metricas && filaActual && <div role="row" className="radar-campo">
            <strong role="cell">Nº redes</strong>
            <span role="cell" title="Excel original">{datoRevisionGeneral(filaActual.registro, 'numRedes') || '—'}</span>
            <span role="cell">{redesOficiales(oficialesActual) ?? 'Pendiente de confirmar las tres redes'}</span>
          </div>}
        </div>
        {modoRapido && !resumenRapido && <div className="radar-rapido-nav" role="group" aria-label="Navegar por campos">
           <button type="button" {...SIN_FOCO} className="btn" disabled={pasoRapido === 0 || guardandoDigital} onClick={() => irPasoRapido(pasoRapido - 1)}><ChevronLeft size={16}/> Anterior campo</button>
           <button type="button" {...SIN_FOCO} className="btn" disabled={guardandoDigital} onClick={avanzarPasoRapido}>Omitir campo</button>
           <button type="button" {...SIN_FOCO} className="btn primario" disabled={guardandoDigital} onClick={avanzarPasoRapido}>{pasoRapido === PASOS_RAPIDOS.length - 1 ? 'Ver resumen' : 'Siguiente campo'} <ChevronRight size={16}/></button>
           {campoRapido && METRICAS_DIGITALES.some(c => padreMetrica(c) === campoRapido) && !capacidad.metricas && actual.t.decisiones[campoRapido]?.valor === 'si'
             && <small>Las métricas se habilitan con la migración 0020.</small>}
         </div>}
         {modoRapido && resumenRapido && <button type="button" className="btn s" disabled={guardandoDigital} onClick={() => irPasoRapido(PASOS_RAPIDOS.length - 1)}>Anterior campo</button>}
         {rectificando && (!modoRapido || campoRapido === rectificando) && oficialesActual[rectificando] && <FormRectificar key={actual.n.id + rectificando} campo={rectificando}
          etiqueta={CAMPOS_RADAR.find((c) => c.clave === rectificando)!.etiqueta}
          actual={oficialesActual[rectificando]!} enlace={actual.t.manuales[rectificando]} ocupado={guardandoDigital}
          cancelar={() => setRectificando(null)}
          enviar={async (d, motivo) => { if (await rectificar(rectificando, d, motivo)) setRectificando(null); }}/>}
        {actual.oficial && (actual.oficial.rectificaciones?.length || actual.oficial.anteriores?.length) ? <details className="radar-historial">
          <summary><History size={13} aria-hidden="true"/> Historial oficial: {actual.oficial.rectificaciones?.length ?? 0} rectificaciones
            {actual.oficial.anteriores?.length ? ` · ${actual.oficial.anteriores.length} revisiones de ocupantes anteriores (no se reutilizan)` : ''}</summary>
          <ul>
            {(actual.oficial.rectificaciones ?? []).map((x, k) => <li key={'r' + k}>{new Date(x.fecha).toLocaleString('es-ES')} ·
              {' '}{CAMPOS_RADAR.find((c) => c.clave === x.campo)?.etiqueta ?? DEF_VARIABLE[x.campo].etiqueta}: {resumenHistorico(x.campo, x.anterior)} → {x.nueva ? resumenHistorico(x.campo, x.nueva) : 'retirada'} · «{x.motivo}»</li>)}
            {(actual.oficial.anteriores ?? []).map((x, k) => <li key={'a' + k}>Ocupante anterior: {x.identidad?.nombre} ({x.identidad?.direccion}, {x.identidad?.numero}) ·
              {' '}{Object.keys(x.decisiones ?? {}).length} campos · {x.fecha ? new Date(x.fecha).toLocaleDateString('es-ES') : ''}</li>)}
          </ul>
        </details> : null}

        <label className="radar-pegar">
          <ClipboardPaste size={16} aria-hidden="true"/>
          <span className="visualmente-oculto">Pegar enlace encontrado</span>
          <input type="url" value={pegado} placeholder="Pega aquí (o Ctrl+V en cualquier parte) un enlace de web, Instagram, Facebook, X/Twitter o Google Maps: queda como candidato para confirmar"
            onChange={(e) => setPegado(e.target.value)}
            onPaste={(e) => { const t = e.clipboardData.getData('text'); if (usarEnlace(t)) { e.preventDefault(); setPegado(''); } }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); if (usarEnlace(pegado)) setPegado(''); } }}/>
        </label>

        {fuente?.aplicarRevisionDigitalReal && <div className="radar-categoria" role="group" aria-label="Guardar revisión digital oficial">
          <span>{actual.progreso.guardados}/{actual.progreso.exigibles} resueltos · {actual.progreso.completa ? 'Completa' : 'Incompleta'} · {Object.keys(pendientesGuardar).length + Object.keys(metricasGuardar.cambios).length} decisiones nuevas listas para guardar. Las no comprobadas quedan pendientes.
            {retenidasV1 > 0 && ` ${retenidasV1} «sí sin enlace» se quedan en el borrador hasta aplicar la migración 0019.`}</span>
          <button type="button" className="btn s" disabled={!permisoDigital || guardandoDigital || metricasGuardar.invalida || !(Object.keys(pendientesGuardar).length + Object.keys(metricasGuardar.cambios).length)}
            onClick={() => void guardarOficial()}><ShieldCheck size={15}/>{guardandoDigital ? 'Guardando…' : 'Guardar en censo'}</button>
          {!permisoDigital && <small>El servidor todavía no autoriza esta escritura.</small>}
        </div>}
        {(porReconfirmarActual.length > 0 || metricasPorReconfirmar.length > 0) && <div className="radar-categoria" role="group" aria-label="Decisiones por reconfirmar">
          <span>{porReconfirmarActual.length + metricasPorReconfirmar.length} decisiones anteriores conservadas sin confirmar para este negocio (borrador antiguo sin
            comprobación de identidad o anterior a una rectificación oficial): {[
              ...porReconfirmarActual.map(([k, d]) => `${CAMPOS_RADAR.find((c) => c.clave === k)?.etiqueta} ${d.valor === 'si' ? 'Sí' : 'No'}${d.url ? ` (${d.url})` : ''}`),
              ...metricasPorReconfirmar.map(c => `${DEF_VARIABLE[c].etiqueta}: ${actual.t.metricasPorReconfirmar?.[c]?.entrada}`),
            ].join(' · ')}.
            No se guardan en el censo hasta que las reconfirmes.</span>
          <button type="button" className="btn s" disabled={guardandoDigital} onClick={reconfirmar}>Reconfirmar para este negocio</button>
        </div>}
        {bloqueoAvance && <p className="radar-falta" role="note">{bloqueoAvance}</p>}
        <div className="radar-pie">
          {modoRapido ? (resumenRapido && <button type="button" {...SIN_FOCO} className="btn primario" disabled={guardandoDigital} onClick={() => void confirmarYAvanzar(true)}>
              <CheckCircle2 size={16}/>{bloqueoAvance ? (guardaAlAvanzar ? 'Guardar lo posible (no avanza)' : 'Sin guardar: no avanza')
                : servidorReal ? (guardaAlAvanzar ? 'Guardar en censo y siguiente establecimiento' : 'Siguiente establecimiento (sin datos nuevos)') : 'Guardar borrador y siguiente establecimiento'} <kbd>Enter</kbd>
            </button>) : <button type="button" {...SIN_FOCO} className="btn primario" disabled={guardandoDigital} onClick={() => void confirmarYAvanzar()}>
            <CheckCircle2 size={16}/>{porComprobar
              ? (relacionadasSinDecidir ? `Confirmar ${relacionadasSinDecidir} relacionadas · quedan ${porComprobar} por comprobar` : `Quedan ${porComprobar} por comprobar`)
              : guardaAlAvanzar && bloqueoAvance ? 'Guardar en censo lo posible (no avanza)'
              : guardaAlAvanzar ? (relacionadasSinDecidir ? `Confirmar ${relacionadasSinDecidir}, guardar en censo y siguiente` : 'Guardar en censo y siguiente')
              : bloqueoAvance ? 'Sin guardar en el censo: no avanza'
              : relacionadasSinDecidir ? `Confirmar ${relacionadasSinDecidir} relacionadas y siguiente`
              : servidorReal ? 'Siguiente (nada nuevo que guardar)' : 'Marcar revisado y siguiente'} <kbd>Enter</kbd>
          </button>}
          {(!modoRapido || resumenRapido) && servidorReal && (guardaAlAvanzar || !!bloqueoAvance) && <button type="button" {...SIN_FOCO} className="btn s" disabled={guardandoDigital} onClick={revisarEnLocal}
            title="Marca el negocio como revisado solo en este navegador; no guarda nada en el censo">Revisar en local y siguiente</button>}
          <button type="button" {...SIN_FOCO} className="btn s" disabled={guardandoDigital} onClick={omitir}
            title="Pasa al siguiente sin cambiar nada; este negocio sigue pendiente">{modoRapido ? 'Omitir establecimiento' : 'Omitir'}</button>
          {actual.t.estado === 'revisado' && <button type="button" className="btn s" onClick={() => actualizar(actual.n.id, (t) => ({ ...t, estado: 'pendiente' }))}>Reabrir</button>}
          {deshacer && <button type="button" className="btn s" onClick={deshacerUltimo}><Undo2 size={14}/> Deshacer <kbd>Z</kbd></button>}
          <span className="radar-atajos"><kbd>1</kbd>–<kbd>6</kbd> confirmar o buscar · {puedeSinEnlace && <><kbd>Mayús</kbd>+<kbd>1</kbd>–<kbd>6</kbd> sí sin enlace · </>}<kbd>↑</kbd><kbd>↓</kbd> negocio · <kbd>G</kbd> Maps · <kbd>W</kbd> web · <kbd>I</kbd> Instagram · <kbd>F</kbd> Facebook · <kbd>Ctrl</kbd>+<kbd>V</kbd> pegar</span>
        </div>
        <p className="radar-mensaje" role="status" aria-live="polite">{deshacer?.texto ?? ''} {mensaje}</p>
        {actual.r?.avisos.length ? <p className="radar-falta">Avisos: {actual.r.avisos.join(' · ')}</p> : null}
      </section> : <p>No hay negocios ocupados disponibles para esta selección.</p>}
    </div>
    {errorGuardado && <p role="alert" className="radar-error">El navegador impidió guardar el borrador o la investigación. Exporta una copia antes de cerrar.</p>}
  </main>;
}

function Evidencia({ e }: { e: EvidenciaRadar }) {
  return <span className="radar-evidencia">
    <Enlace url={e.url}>{corta(e.url)}</Enlace>
    {e.detalle && <span className="radar-detalle">{e.detalle}</span>}
    <span className="radar-criterios">
      {/* «Declarado en OpenStreetMap» ya se ve en el enlace de procedencia. */}
      <span className={`radar-chip n-${nivelCoincidencia(e.criterios)}`}>{TEXTO_COINCIDENCIA[nivelCoincidencia(e.criterios)]}</span>
      {e.criterios.filter((c) => c !== 'osm').map((c) => <span key={c} className={`radar-chip c-${c}`}>{TEXTO_CRITERIO[c]}</span>)}
      {e.procedencias.map((p) => <span key={p.fuente + p.origen} className="radar-procedencia">
        <Enlace url={p.origen} titulo={`Comprobar en la fuente: ${p.origen}`}>{TEXTO_FUENTE[p.fuente]}</Enlace></span>)}
    </span>
    {nivelEvidencia(e) === 'encontrado' && e.campo !== 'ventaOnline' && !e.criterios.includes('marca') &&
      <span className="radar-por-que">Falta {e.criterios.includes('nombre') ? 'la calle o el municipio' : 'el nombre'} para considerarlo relacionado.</span>}
  </span>;
}

/** Categoría propuesta (Overture → catálogo 2026). Aceptarla solo la anota en el borrador del Radar. */
function Categoria({ c, d, decidir }: {
  c: NonNullable<ResultadoAuto['categoria']>; d: TrabajoRadar['categoria']; decidir: (v: 'si' | 'no' | null) => void;
}) {
  return <div className={`radar-categoria n-${c.nivel}`} role="group" aria-label="Categoría propuesta">
    <span className="radar-categoria-texto">
      <b>Categoría propuesta:</b> {c.etiqueta || <em>sin equivalente en el catálogo 2026</em>}
      {' '}<span className="radar-detalle">Overture: {c.overture}</span>
      {' '}<span className={`radar-chip n-${c.nivel}`}>{TEXTO_COINCIDENCIA[c.nivel]}</span>
      {' '}<span className="radar-procedencia"><Enlace url={c.origen} titulo={c.detalle}>Overture Maps</Enlace></span>
    </span>
    <span className="radar-decision">
      {d ? <>
        <span className="radar-estado s-confirmado">{d.valor === 'si' ? 'Aceptada' : 'Descartada'}</span>
        <button type="button" {...SIN_FOCO} className="btn s" onClick={() => decidir(null)}><Undo2 size={14}/> Deshacer</button>
      </> : <>
        {c.etiqueta && <button type="button" {...SIN_FOCO} className="btn s ok" onClick={() => decidir('si')}
          aria-label="Categoría: aceptar propuesta"><CheckCircle2 size={14}/> Aceptar</button>}
        <button type="button" {...SIN_FOCO} className="btn s" onClick={() => decidir('no')}
          aria-label="Categoría: descartar propuesta"><XCircle size={14}/> Descartar</button>
      </>}
    </span>
  </div>;
}

const resumenDecision = (d: DecisionDigitalRegistro) => d.valor === 'no' ? 'No tiene'
  : !d.url ? 'Sí (sin enlace)' : esBusquedaMaps(d) ? 'Sí (búsqueda en Maps)' : `Sí (${corta(d.url)})`;

const resumenHistorico = (campo: CampoRadar | CampoMetricaDigital, d: DecisionDigitalRegistro | DecisionMetricaDigital) =>
  (METRICAS_DIGITALES as readonly string[]).includes(campo) ? textoMetrica(d as DecisionMetricaDigital) : resumenDecision(d as DecisionDigitalRegistro);

/** Rectificación supervisada: nuevo valor (o retirada) y motivo obligatorio. El valor anterior queda en el historial. */
function FormRectificar({ campo, etiqueta, actual, enlace, ocupado, cancelar, enviar }: {
  campo: CampoRadar; etiqueta: string; actual: DecisionDigitalRegistro; enlace?: string; ocupado: boolean;
  cancelar: () => void; enviar: (d: DecisionDigitalRegistro | null, motivo: string) => void;
}) {
  type Opcion = { id: string; texto: string; d: DecisionDigitalRegistro | null };
  const base: Opcion[] = [
    { id: 'no', texto: 'No tiene', d: { valor: 'no' } },
    { id: 'si', texto: 'Sí, sin enlace', d: { valor: 'si' } },
    ...(enlace ? [{ id: 'enlace', texto: `Sí, con el enlace pegado (${corta(enlace)})`, d: { valor: 'si', url: enlace } } as Opcion] : []),
    { id: 'retirar', texto: 'Retirar: vuelve a pendiente', d: null },
  ];
  const opciones = base.filter((o) => !o.d || o.d.valor !== actual.valor || o.d.url !== actual.url);
  const [opcion, setOpcion] = useState(opciones[0]?.id ?? 'retirar');
  const [motivo, setMotivo] = useState('');
  const elegida = opciones.find((o) => o.id === opcion);
  const valido = !!elegida && motivo.trim().length >= 5 && motivo.trim().length <= 500;
  return <form className="radar-rectificar" aria-label={`Rectificar ${etiqueta}`}
    onSubmit={(e) => { e.preventDefault(); if (valido && !ocupado) enviar(elegida!.d, motivo); }}>
    <span><b>Rectificar {etiqueta}</b> · ahora: {resumenDecision(actual)}</span>
    <label>Nuevo valor <select value={opcion} onChange={(e) => setOpcion(e.target.value)} data-campo={campo}>
      {opciones.map((o) => <option key={o.id} value={o.id}>{o.texto}</option>)}
    </select></label>
    <label className="radar-rectificar-motivo">Motivo <input value={motivo} maxLength={500} required minLength={5}
      placeholder="Por qué se corrige (queda en el historial)" onChange={(e) => setMotivo(e.target.value)}/></label>
    <button type="submit" className="btn s primario" disabled={!valido || ocupado}>Guardar rectificación</button>
    <button type="button" className="btn s" onClick={cancelar}>Cancelar</button>
  </form>;
}
