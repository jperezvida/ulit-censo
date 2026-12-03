import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft, Ban, CheckCircle2, ChevronLeft, ChevronRight, ClipboardPaste, Download, ExternalLink,
  LoaderCircle, RefreshCw, ScanSearch, ShieldCheck, Undo2, Upload, XCircle,
} from 'lucide-react';
import { useContexto } from '../../store/contexto';
import { useFuenteOficina } from '../../store/fuenteOficina';
import { clienteServidor } from '../../store/clienteSupabase';
import { enlacePlaceIdGoogle } from '../../domain/radarGooglePlaces';
import { capacidadDigitalReal, guardarDigitalReal } from '../../store/revisionDigitalReal';
import { CAMPOS_DIGITAL_REGISTRO, decisionesDigitalValidas, digitalRegistroCompleta, identidadDigital, prepararDigitalRegistros } from '../../domain/revisionDigitalRegistros';
import { enlacesBusquedaRadar, negociosCampanaRadar, negociosMuestraRealRadar, negociosPilotoRadar, type NegocioPiloto } from '../../domain/radarDigitalIT1';
import {
  CAMPOS_RADAR, TEXTO_BANDEJA, TEXTO_CRITERIO, TEXTO_ESTADO, TEXTO_FUENTE,
  bandejaDe, campoDeEnlace, camposExcelSinEnlace, medirPiloto, confirmarRelacionadas, csvRadar, discrepaExcel, emparejarOSM,
  fusionarTrabajos, guardarResultadosAuto, guardarTrabajos, huellaNegocio,
  investigarNegocio, leerResultadosAuto, causaFallo, completarConOSM, continuarSinOSM, esFalloOSM, leerTrabajos, nivelEvidencia, resultadoVigente,
  sanearResultado, trabajosDesdeTexto, turnosEspaciados, trabajoVacio, unirEvidencias, vistaCampo,
  nivelCoincidencia, TEXTO_COINCIDENCIA, type AporteExterno,
  type BandejaRadar, type CampoRadar, type EvidenciaRadar, type LugarOSM, type MarcaWikidata,
  type PaginaRadar, type ResultadoAuto, type ResultadosAuto, type ServiciosRadar, type TrabajoRadar, type TrabajosRadar,
} from '../../domain/radarInvestigacion';
import { aplicaOverture, aporteOverture, CARGA_OVERTURE, RELEASE_OVERTURE, type CapaOverture } from '../../domain/radarOverture';
import '../../styles/radar-digital.css';

type Filtro = 'todos' | BandejaRadar;
const FILTROS: Filtro[] = ['todos', 'intervencion', 'listo', 'sin-evidencias', 'incompleta', 'sin-investigar', 'revisado'];
const ORDEN_BANDEJA: BandejaRadar[] = ['intervencion', 'listo', 'sin-evidencias', 'incompleta', 'sin-investigar', 'revisado'];
const BUSQUEDA: Record<CampoRadar, 'web' | 'google' | 'instagram' | 'facebook' | 'twitter'> = {
  web: 'web', googleBusiness: 'google', instagram: 'instagram', facebook: 'facebook', twitter: 'twitter', ventaOnline: 'web',
};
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

export default function RadarDigitalIT1({ modoInicial = 'campana' }: { modoInicial?: 'piloto' | 'muestra' | 'campana' } = {}) {
  const { db, campana } = useContexto();
  const fuente = useFuenteOficina();
  const [modo, setModo] = useState<'piloto' | 'muestra' | 'campana'>(modoInicial);
  const [itinerario, setItinerario] = useState('');
  const todos = useMemo(() => campana ? negociosCampanaRadar(db, campana.id) : [], [db, campana?.id]);
  const itinerarios = useMemo(() => [...new Set(todos.map((n) => n.itinerario ?? 'Sin itinerario'))]
    .sort((a,b) => a.localeCompare(b, 'es', { numeric: true })), [todos]);
  const negocios = useMemo(() => !campana ? [] : modo === 'piloto' ? negociosPilotoRadar(db, campana.id)
    : modo === 'muestra' ? negociosMuestraRealRadar(db, campana.id, 50)
    : todos.filter((n) => !itinerario || n.itinerario === itinerario),
  [db, campana?.id, modo, todos, itinerario]);
  const municipio = (campana && db.municipios[campana.municipioId]?.nombre) || 'Medina del Campo';
  const provincia = (campana && db.municipios[campana.municipioId]?.provincia) || undefined;
  const [trabajos, setTrabajos] = useState<TrabajosRadar>(() => campana ? leerTrabajos(campana.id) : {});
  const [resultados, setResultados] = useState<ResultadosAuto>(() => campana ? leerResultadosAuto(campana.id) : {});
  const [seleccionId, setSeleccionId] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<Filtro>('todos');
  const [progreso, setProgreso] = useState<{ hechos: number; total: number } | null>(null);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [mensaje, setMensaje] = useState('');
  const [errorGuardado, setErrorGuardado] = useState(false);
  const [deshacer, setDeshacer] = useState<{ id: string; previo: TrabajoRadar; texto: string } | null>(null);
  const [pegado, setPegado] = useState('');
  // Los candidatos son temporales; solo el enlace que confirma la persona se conserva.
  const [google, setGoogle] = useState<{clave:string; cargando:boolean; urls:string[]; error?:string} | null>(null);
  const buscandoGoogle = useRef(false);
  const [permisoDigital, setPermisoDigital] = useState(false);
  const [guardandoDigital, setGuardandoDigital] = useState(false);
  const guardadoEnCurso = useRef(false);
  const oficiales = useMemo(() => new Map((campana ? prepararDigitalRegistros(db, campana.id) : []).map(x => [x.fila.id, x])), [db, campana?.id]);
  useEffect(() => {
    let vigente = true;
    setPermisoDigital(false);
    if (fuente?.aplicarRevisionDigitalReal) void capacidadDigitalReal().then(ok => { if (vigente) setPermisoDigital(ok); }).catch(() => {});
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
    const borrador = trabajos[n.id] ?? trabajoVacio();
    const oficial = oficiales.get(n.id)?.revision;
    const decisiones = { ...borrador.decisiones };
    if (oficial) for (const campo of CAMPOS_DIGITAL_REGISTRO) {
      const d = oficial.decisiones[campo];
      if (d) decisiones[campo] = { ...d, fecha: oficial.fecha };
    }
    const t = { ...borrador, decisiones };
    return { n, i, t, oficial, r: resultadoDe(n), bandeja: digitalRegistroCompleta(oficial) ? 'revisado' as const : bandejaDe(n, resultadoDe(n), t) };
  }), [negocios, trabajos, resultadoDe, oficiales]);
  const cuenta = (b: BandejaRadar) => filas.filter((f) => f.bandeja === b).length;
  const visibles = useMemo(() => (filtro === 'todos'
    ? [...filas].sort((a, b) => ORDEN_BANDEJA.indexOf(a.bandeja) - ORDEN_BANDEJA.indexOf(b.bandeja) || a.i - b.i)
    : filas.filter((f) => f.bandeja === filtro)), [filas, filtro]);
  const actual = visibles.find((f) => f.n.id === seleccionId) ?? visibles[0];
  const oficialesActual = actual?.oficial?.decisiones ?? {};
  const confirmaciones = decisionesDigitalValidas(actual?.t.decisiones);
  const pendientesGuardar = Object.fromEntries(Object.entries(confirmaciones).filter(([k]) => !oficialesActual[k as CampoRadar])) as typeof confirmaciones;
  const guardarOficial = async (nuevas = pendientesGuardar) => {
    if (!actual || !campana || !permisoDigital || !fuente?.aplicarRevisionDigitalReal || !fuente.versionReal || guardadoEnCurso.current || !Object.keys(nuevas).length) return;
    if (fuente.estadoColaCategoriaIT1?.pendientes.length || fuente.estadoColaFranquiciaIT1?.pendientes.length) {
      setMensaje('Termina primero los guardados pendientes de otras revisiones.'); return;
    }
    const f = oficiales.get(actual.n.id)?.fila;
    if (!f) return;
    guardadoEnCurso.current = true; setGuardandoDigital(true);
    try {
      const cambio = await guardarDigitalReal(actual.n.id, fuente.versionReal, identidadDigital(f), nuevas);
      fuente.aplicarRevisionDigitalReal(cambio);
      setMensaje(`${actual.n.nombre}: ${Object.keys(cambio.revision.decisiones).length}/6 campos confirmados por el servidor.`);
    } catch (e) { setMensaje(e instanceof Error ? e.message : 'No se pudo confirmar el guardado.'); }
    finally { guardadoEnCurso.current = false; setGuardandoDigital(false); }
  };
  const claveGoogle = actual && campana ? JSON.stringify([campana.id, actual.n.id, huellaNegocio(actual.n)]) : '';
  const candidatosGoogle = google?.clave === claveGoogle ? google : null;
  const localizarGoogle = async () => {
    if (!actual || !claveGoogle || buscandoGoogle.current || oficialesActual.googleBusiness || guardandoDigital) return;
    const n = actual.n, clave = claveGoogle;
    buscandoGoogle.current = true;
    setGoogle({clave, cargando:true, urls:[]});
    try {
      const dato = await llamarRadar<{ids:string[]}>({accion:'google-place-id',nombre:n.nombre,direccion:n.direccion,numero:n.numero});
      const consulta = [n.nombre, n.direccion, n.numero, municipio].filter(Boolean).join(' ');
      const urls = (dato.ids ?? []).slice(0,5).flatMap(id => {
        const url = enlacePlaceIdGoogle(id,consulta);
        return url ? [url] : [];
      });
      setGoogle({clave,cargando:false,urls});
    } catch (e) {
      setGoogle({clave,cargando:false,urls:[],error:e instanceof Error?e.message:'No se pudo localizar la ficha.'});
    } finally { buscandoGoogle.current = false; }
  };
  const confirmarGoogle = (url:string) => {
    if (!actual || oficialesActual.googleBusiness || guardandoDigital || guardadoEnCurso.current || !candidatosGoogle?.urls.includes(url)) return;
    // Confirmación humana expresa; ninguna consulta o descarte se convierte en «No tiene».
    actualizar(actual.n.id, t => ({...t,estado:'pendiente',decisiones:{...t.decisiones,googleBusiness:{valor:'si',url,fecha:new Date().toISOString()}}}));
    if (permisoDigital && fuente?.aplicarRevisionDigitalReal && fuente.versionReal) {
      void guardarOficial({googleBusiness:{valor:'si',url}});
    } else {
      setMensaje('Ficha de Google confirmada en borrador. El guardado oficial no está disponible.');
    }
  };
  // Resultados vigentes sin Overture se COMPLETAN (sin repetir OSM ni webs ya analizadas).
  const faltaOverture = (n: NegocioPiloto) => conOverture && !!resultados[n.id] && resultadoVigente(resultados[n.id], n) && !resultados[n.id].overture;
  const porInvestigar = negocios.filter((n) => modo === 'campana'
    ? conOverture && resultadoDe(n)?.overture !== `Overture ${RELEASE_OVERTURE}`
    : !resultadoVigente(resultados[n.id], n) || faltaOverture(n));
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
      const siguiente = { ...prev, [id]: { ...cambio(prev[id] ?? trabajoVacio()), actualizado: new Date().toISOString() } };
      if (campana) setErrorGuardado(!guardarTrabajos(campana.id, siguiente));
      return siguiente;
    });
  }, [campana]);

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
          const web = webs[n.id] ?? trabajos[n.id]?.decisiones.web?.url ?? trabajos[n.id]?.manuales.web;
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
    if (!actual || !visibles.length) return;
    const i = visibles.findIndex((f) => f.n.id === actual.n.id);
    const j = Math.min(visibles.length - 1, Math.max(0, (i < 0 ? 0 : i) + paso));
    setSeleccionId(visibles[j].n.id);
  };

  /**
   * Enter: confirma SOLO lo «probablemente relacionado». Si quedan coincidencias por comprobar,
   * se queda en el negocio (nunca se dan por revisadas sin decidir); si no, lo marca revisado y avanza.
   */
  const confirmarYAvanzar = () => {
    if (!actual || guardandoDigital) return;
    const { n, t, r } = actual;
    const decisiones = confirmarRelacionadas(r, t, new Date().toISOString());
    const categoria = !t.categoria && r?.categoria?.id && r.categoria.nivel !== 'dudosa'
      ? { valor: 'si' as const, id: r.categoria.id, etiqueta: r.categoria.etiqueta, fecha: new Date().toISOString() } : t.categoria;
    const nuevas = Object.keys(decisiones).length - Object.keys(t.decisiones).length + (categoria !== t.categoria ? 1 : 0);
    const porComprobar = CAMPOS_RADAR.filter((c) => vistaCampo(c.clave, r?.evidencias ?? [], { ...t, decisiones }).estado === 'encontrado').length;
    if (porComprobar) {
      if (nuevas) {
        actualizar(n.id, (x) => ({ ...x, decisiones, ...(categoria ? { categoria } : {}), estado: 'pendiente' }));
        setDeshacer({ id: n.id, previo: t, texto: `${n.nombre}: ${nuevas} propuestas confirmadas.` });
      }
      setMensaje(`Quedan ${porComprobar} coincidencias por comprobar: pulsa su número para aceptarlas o «No es» para descartarlas.`);
      return;
    }
    actualizar(n.id, (x) => ({ ...x, decisiones, ...(categoria ? { categoria } : {}), estado: 'revisado' }));
    setDeshacer({ id: n.id, previo: t, texto: `${n.nombre}: ${nuevas} propuestas confirmadas y marcado como revisado.` });
    setMensaje('');
    const sig = siguientePendiente(n.id);
    if (sig) setSeleccionId(sig);
  };
  const deshacerUltimo = () => {
    if (!deshacer) return;
    actualizar(deshacer.id, () => deshacer.previo);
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
      if (enCampoDeTexto(ev.target) || ev.repeat || !actual) return;
      const k = ev.key.toLowerCase();
      if (ev.key === 'Enter') {
        if (ev.isComposing || (ev.target instanceof HTMLElement && ev.target.closest('button,a,summary'))) return;
        ev.preventDefault(); confirmarYAvanzar();
      } else if (/^[1-6]$/.test(ev.key)) { ev.preventDefault(); resolverCampo(CAMPOS_RADAR[Number(ev.key) - 1].clave); }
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
      if (texto.trim()) { ev.preventDefault(); usarEnlace(texto); }
    };
    document.addEventListener('keydown', teclado);
    document.addEventListener('paste', pegar);
    return () => { document.removeEventListener('keydown', teclado); document.removeEventListener('paste', pegar); };
  });

  if (!campana || campana.anio !== 2026 || !fuente?.soloLectura)
    return <main className="pagina"><p>El Radar Digital solo está disponible en la Oficina real de 2026.</p></main>;

  const exportarCSV = () => descargar('ulit-radar-digital.csv', csvRadar(negocios, trabajos), 'text/csv;charset=utf-8');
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
  // Medida del piloto: cuántos campos llegan con propuesta automática y cuántos ya están decididos.
  const medida = medirPiloto(filas);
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
        <h1><ScanSearch size={24} aria-hidden="true"/> Radar Digital <small>{modo === 'campana' ? 'Campaña 2026' : modo === 'piloto' ? 'IT1 · piloto' : 'Muestra del censo real de 2026'} · {negocios.length} negocios</small></h1>
        <p className="radar-nota"><ShieldCheck size={14} aria-hidden="true"/>Las propuestas son borradores. Solo «Guardar en censo» incorpora decisiones explícitas al servidor; el Excel original no se modifica.</p>
      </div>
      <div className="radar-modos" role="group" aria-label="Alcance de la investigación">
        <button type="button" className={`btn s${modo === 'campana' ? ' primario' : ''}`}
          aria-pressed={modo === 'campana'} disabled={!!progreso}
          onClick={() => { setModo('campana'); setItinerario(''); setSeleccionId(null); setFiltro('todos'); setMensaje(''); }}>
          Toda la campaña</button>
        <button type="button" className={`btn s${modo === 'piloto' ? ' primario' : ''}`}
          aria-pressed={modo === 'piloto'} disabled={!!progreso}
          onClick={() => { setModo('piloto'); setSeleccionId(null); setFiltro('todos'); setMensaje(''); }}>
          Piloto 10</button>
        <button type="button" className={`btn s${modo === 'muestra' ? ' primario' : ''}`}
          aria-pressed={modo === 'muestra'} disabled={!!progreso}
          onClick={() => { setModo('muestra'); setSeleccionId(null); setFiltro('todos'); setMensaje(''); }}>
          Muestra real 50</button>
      </div>
      {modo === 'campana' && <label className="radar-selector-it">
        Itinerario <select aria-label="Filtrar por itinerario" value={itinerario} disabled={!!progreso}
          onChange={(e) => { setItinerario(e.target.value); setSeleccionId(null); setFiltro('todos'); }}>
          <option value="">Todos los itinerarios</option>
          {itinerarios.map((it) => <option key={it} value={it}>{it}</option>)}
        </select>
      </label>}
      <div className="radar-acciones-cab">
        <button type="button" className="btn primario" disabled={!!progreso || !porInvestigar.length}
          onClick={() => modo === 'campana' ? void barrerOverture(porInvestigar) : void investigar(porInvestigar)}>
          {progreso ? <LoaderCircle size={16} className="radar-giro"/> : <ScanSearch size={16}/>}
          {progreso ? `Investigando ${progreso.hechos}/${progreso.total}…`
            : porInvestigar.length ? (modo === 'campana' ? `Investigar ${porInvestigar.length} con Overture` : `Investigar ${porInvestigar.length} automáticamente`) : (modo === 'campana' ? 'Barrido local completado' : 'Todo investigado')}
        </button>
        {progreso && ejecutandoBarrido.current && <button type="button" className="btn s" onClick={() => { pararBarrido.current = true; }}>Pausar barrido</button>}
        <button type="button" className="btn s" onClick={exportarCSV}><Download size={14}/> CSV</button>
        <button type="button" className="btn s" onClick={exportarCopia} title="Copia para continuar en otro navegador"><Download size={14}/> Guardar copia</button>
        <button type="button" className="btn s" onClick={() => importar.current?.click()}><Upload size={14}/> Importar</button>
        <input ref={importar} type="file" accept="application/json,.json" hidden aria-label="Importar copia del Radar"
          onChange={(e) => { void importarCopia(e.target.files?.[0]); e.target.value = ''; }}/>
      </div>
    </header>

    {progreso && <div className="radar-barra" role="progressbar" aria-label="Investigación automática"
      aria-valuemin={0} aria-valuemax={progreso.total} aria-valuenow={progreso.hechos}>
      <span style={{ width: `${(progreso.hechos / Math.max(1, progreso.total)) * 100}%` }}/></div>}
    {modo === 'campana' && <p className="radar-nota">Barrido local por bloques de 25, con guardado de avances. Incluye todos los registros ocupados identificados, sin deduplicar locales. No consulta masivamente Nominatim ni webs. Completa otras fuentes desde cada ficha; <a href="https://operations.osmfoundation.org/policies/nominatim/" target="_blank" rel="noopener noreferrer">política de Nominatim</a>.</p>}
    {modo === 'muestra' && <p className="radar-nota" role="note">Muestra diversa y reproducible de establecimientos ocupados de la campaña 2026, repartida entre itinerarios y actividades, excluyendo los diez iniciales del IT1. No es una muestra estadística. La información se obtiene del censo cargado en esta sesión; las decisiones previas se conservan.</p>}
    <p className="radar-fuentes">
      Fuentes automáticas: {conOverture && <>Overture Maps (versión 2026-11-18.0; <a href="https://overturemaps.org/" target="_blank" rel="noopener noreferrer">© Overture Maps Foundation</a>, CDLA-Permissive-2.0 / ODbL según la fuente), </>}OpenStreetMap (Nominatim; datos <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© colaboradores de OpenStreetMap</a>, ODbL), Wikidata (marcas)
      {' '}y las webs encontradas. Sin APIs de pago; resultados guardados 30 días.
      {!progreso && Object.keys(resultados).length > 0 && <button type="button" className="btn-enlace" onClick={() => modo === 'campana' ? void barrerOverture(negocios) : void investigar(negocios)}>
        <RefreshCw size={12} aria-hidden="true"/> Reinvestigar todo</button>}
    </p>
    {avisos.length > 0 && <details className="radar-avisos"><summary>{avisos.length} avisos de la última investigación</summary>
      <ul>{avisos.map((a) => <li key={a}>{a}</li>)}</ul></details>}

    {modo !== 'piloto' && <p className="radar-fuentes" role="status" aria-label={modo === 'campana' ? 'Cobertura de la campaña' : 'Cobertura de la muestra'}>
      De {negocios.length} establecimientos: {conOvertureDatos} consultados en Overture · {categoriasOverture} con categoría propuesta ·
      {' '}{conWeb} con web propuesta · {conRedes} con alguna red social propuesta. Son candidatos pendientes de comprobación, no datos confirmados.
    </p>}
    <p className="radar-fuentes" role="status" aria-label="Revisión digital oficial">
      {filas.filter(f => digitalRegistroCompleta(f.oficial)).length} de {negocios.length} filas con los 6 campos digitales guardados en el censo ·
      {' '}{permisoDigital ? 'Guardado oficial habilitado' : 'Guardado oficial no habilitado; tus decisiones siguen en el borrador local'}.
    </p>
    <div className="radar-bandeja" role="group" aria-label="Bandejas de trabajo">
      {FILTROS.map((f) => {
        const n = f === 'todos' ? filas.length : cuenta(f);
        return <button key={f} type="button" aria-pressed={filtro === f} {...SIN_FOCO}
          className={`radar-filtro f-${f}${filtro === f ? ' activo' : ''}`} onClick={() => setFiltro(f)}>
          <b>{n}</b> {f === 'todos' ? 'Todos' : TEXTO_BANDEJA[f]}</button>;
      })}
      <span className="radar-avance" role="status" aria-label={modo === 'campana' ? 'Progreso de la campaña' : modo === 'piloto' ? 'Progreso del piloto' : 'Progreso de la muestra'}>{revisados} de {negocios.length} revisados ·
        {' '}{medida.conPropuesta} de {medida.campos} campos con propuesta automática ({medida.relacionadas} relacionadas) ·
        {' '}correctas {medida.correctas} · incorrectas {medida.incorrectas} · sin revisar {medida.sinRevisar}
        {medida.negociosIncompletos ? ` · ${medida.negociosIncompletos} incompletos` : ''}</span>
    </div>

    <div className="radar-disposicion">
      <nav className="radar-lista" aria-label={modo === 'campana' ? 'Negocios de la campaña' : modo === 'piloto' ? 'Negocios del piloto' : 'Negocios de la muestra'}>
        {visibles.map((f) => <button type="button" key={f.n.id} data-id={f.n.id} {...SIN_FOCO}
          className={`radar-fila b-${f.bandeja}${actual?.n.id === f.n.id ? ' activo' : ''}`}
          aria-current={actual?.n.id === f.n.id ? 'true' : undefined} onClick={() => elegir(f.n.id)}>
          <span className="radar-fila-nombre">{f.n.nombre}<small>{f.n.direccion}, {f.n.numero}</small></span>
          <span className="radar-puntos" aria-label={TEXTO_BANDEJA[f.bandeja]}>
            {CAMPOS_RADAR.map((c) => {
              const e = vistaCampo(c.clave, f.r?.evidencias ?? [], f.t).estado;
              return <i key={c.clave} className={`p-${e}`} title={`${c.etiqueta}: ${TEXTO_ESTADO[e]}`}/>;
            })}
          </span>
        </button>)}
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
        {modo === 'campana' && <div className="radar-acciones-fuente">
          <button type="button" className="btn s" disabled={!!progreso} onClick={() => void investigar([actual.n])}>
            <ScanSearch size={14}/> Completar otras fuentes de este negocio</button>
        </div>}
        {!actual.r && <p className="radar-sin-investigar">Aún sin investigar. Pulsa «Investigar» arriba, o busca a mano con los enlaces de cada fila y pega aquí lo que encuentres.</p>}
        {actual.r?.incompleto?.length ? <div className="radar-sin-investigar" role="status" aria-label="Estado de las fuentes">
          <b>Investigación incompleta.</b> No se pudo consultar: {actual.r.incompleto.join(' · ')}. Último intento: {horaCorta(Date.parse(actual.r.fecha))}.
          {' '}Puedes revisar y decidir igualmente; «sin evidencia» no significa «no tiene».
          <span className="radar-acciones-fuente">
            {actual.r.incompleto.some(esFalloOSM) ? <>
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

        {actual.r && !actual.r.incompleto?.length && camposExcelPendientes.length > 0 && <div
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
        {actual.r?.categoria && <Categoria c={actual.r.categoria} d={actual.t.categoria} decidir={decidirCategoria}/>}
        <div className="radar-campos" role="table" aria-label="Presencia digital">
          <div className="radar-campo cab" role="row">
            <span role="columnheader">Campo</span><span role="columnheader" title="Dato recogido en el Excel original; no está verificado por el Radar">Excel original</span>
            <span role="columnheader">Propuesta y procedencia</span><span role="columnheader">Decisión</span>
          </div>
          {vistas.map((v, i) => {
            const meta = CAMPOS_RADAR[i];
            const excel = actual.n.datosExcel[v.campo];
            const discrepa = discrepaExcel(v, excel);
            return <div key={v.campo} role="row" className={`radar-campo e-${v.estado}${discrepa ? ' discrepa' : ''}`}>
              <span role="cell" className="radar-campo-nombre"><kbd>{i + 1}</kbd>{meta.etiqueta}</span>
              <span role="cell" className="radar-excel" title="Valor original del Excel (no se modifica)">{excelTexto(excel)}</span>
              <span role="cell" className="radar-propuesta">
                <span className={`radar-estado s-${v.estado}`}>{v.estado === 'confirmado'
                  ? (oficialesActual[v.campo] ? (v.decision!.valor === 'si' ? 'Guardado en censo: Sí' : 'Guardado en censo: No') : (v.decision!.valor === 'si' ? 'Confirmado por ti: Sí' : 'Confirmado por ti: No tiene')) : TEXTO_ESTADO[v.estado]}</span>
                {v.decision?.url && <Enlace url={v.decision.url}>{corta(v.decision.url)}</Enlace>}
                {v.decision?.manual && <span className="radar-chip">Pegado por ti</span>}
                {!v.decision && v.propuesta && <Evidencia e={v.propuesta}/>}
                {!v.decision && v.alternativas.slice(0, 2).map((a) => <span key={a.url} className="radar-alternativa">
                  Otra coincidencia: <Enlace url={a.url}>{corta(a.url)}</Enlace>
                  <button type="button" {...SIN_FOCO} className="btn-enlace" onClick={() => aceptar(a)}>Usar esta</button></span>)}
                {!v.decision && busqueda && <span className="radar-manual">
                  {!v.propuesta && 'Sin coincidencias automáticas. '}
                  <Enlace url={busqueda[BUSQUEDA[v.campo]]} titulo="Búsqueda amplia: nombre y plataforma">{v.campo === 'googleBusiness' ? 'Buscar en Maps' : `Buscar ${v.campo === 'twitter' ? 'X' : meta.etiqueta.split(' ')[0]}`}</Enlace>
                  {v.campo !== 'googleBusiness' && v.campo !== 'ventaOnline' && <>{' · '}
                    <Enlace url={busqueda.especifica[v.campo]} titulo="Solo en la plataforma, con el municipio">específica</Enlace></>}
                  {!v.propuesta && excel.trim() === '1' && <em> · El Excel indica Sí</em>}</span>}
                {v.campo === 'googleBusiness' && !v.decision && <>
                  <span className="radar-manual">
                    <button type="button" className="btn s" disabled={guardandoDigital || !!google?.cargando}
                      onClick={() => void localizarGoogle()}><ScanSearch size={14}/>{candidatosGoogle?.cargando ? 'Localizando…' : 'Localizar ficha en Google'}</button>
                  </span>
                  {candidatosGoogle && !candidatosGoogle.cargando && <>
                    {candidatosGoogle.error ? <span className="radar-falta" role="status">{candidatosGoogle.error}</span> :
                      candidatosGoogle.urls.length === 0 ? <span className="radar-falta">Sin candidatos disponibles. Comprueba en Maps; no se ha marcado una ausencia.</span> :
                      <span className="radar-detalle">Google Maps · abre cada ficha y comprueba el nombre y la dirección.</span>}
                    {candidatosGoogle.urls.map((url,j) => <span className="radar-alternativa" key={url}>
                      <Enlace url={url}>Abrir ficha candidata {j+1} en Google Maps</Enlace>
                      <button type="button" className="btn s ok" disabled={guardandoDigital} onClick={() => confirmarGoogle(url)}><CheckCircle2 size={14}/>{permisoDigital?'Es este y guardar':'Es este'}</button>
                      <button type="button" className="btn s" disabled={guardandoDigital} onClick={() => setGoogle(prev => prev?.clave===claveGoogle?{...prev,urls:prev.urls.filter(u=>u!==url)}:prev)}>No es este</button>
                    </span>)}
                  </>}
                </>}
                {discrepa && <span className="radar-discrepa">Discrepa del Excel</span>}
              </span>
              <span role="cell" className="radar-decision">
                {oficialesActual[v.campo] ? <span className="radar-chip"><ShieldCheck size={13}/> Guardado</span> : v.decision ? <button type="button" {...SIN_FOCO} className="btn s" onClick={() => anular(v.campo)}><Undo2 size={14}/> Deshacer</button> : <>
                  {v.propuesta && <button type="button" {...SIN_FOCO} className="btn s ok" onClick={() => aceptar(v.propuesta!)}
                    aria-label={`${meta.etiqueta}: confirmar propuesta`}><CheckCircle2 size={14}/> Sí</button>}
                  {v.propuesta && <button type="button" {...SIN_FOCO} className="btn s" onClick={() => descartar(v.propuesta!)}
                    aria-label={`${meta.etiqueta}: la coincidencia no corresponde`}><XCircle size={14}/> No es</button>}
                  <button type="button" {...SIN_FOCO} className="btn s" onClick={() => decidirNo(v.campo)}
                    aria-label={`${meta.etiqueta}: comprobado que no tiene`}><Ban size={14}/> No tiene</button>
                </>}
              </span>
            </div>;
          })}
        </div>

        <label className="radar-pegar">
          <ClipboardPaste size={16} aria-hidden="true"/>
          <span className="visualmente-oculto">Pegar enlace encontrado</span>
          <input type="url" value={pegado} placeholder="Pega aquí (o Ctrl+V en cualquier parte) un enlace de web, Instagram, Facebook, X/Twitter o Google Maps: queda como candidato para confirmar"
            onChange={(e) => setPegado(e.target.value)}
            onPaste={(e) => { const t = e.clipboardData.getData('text'); if (usarEnlace(t)) { e.preventDefault(); setPegado(''); } }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); if (usarEnlace(pegado)) setPegado(''); } }}/>
        </label>

        {fuente?.aplicarRevisionDigitalReal && <div className="radar-categoria" role="group" aria-label="Guardar revisión digital oficial">
          <span>{Object.keys(oficialesActual).length}/6 guardados · {Object.keys(pendientesGuardar).length} decisiones nuevas listas para guardar. Las no comprobadas quedan pendientes.</span>
          <button type="button" className="btn primario" disabled={!permisoDigital || guardandoDigital || !Object.keys(pendientesGuardar).length}
            onClick={() => void guardarOficial()}><ShieldCheck size={15}/>{guardandoDigital ? 'Guardando…' : 'Guardar en censo'}</button>
          {!permisoDigital && <small>El servidor todavía no autoriza esta escritura.</small>}
        </div>}
        <div className="radar-pie">
          <button type="button" {...SIN_FOCO} className="btn primario" onClick={confirmarYAvanzar}>
            <CheckCircle2 size={16}/>{porComprobar
              ? (relacionadasSinDecidir ? `Confirmar ${relacionadasSinDecidir} relacionadas · quedan ${porComprobar} por comprobar` : `Quedan ${porComprobar} por comprobar`)
              : relacionadasSinDecidir ? `Confirmar ${relacionadasSinDecidir} relacionadas y siguiente` : 'Marcar revisado y siguiente'} <kbd>Enter</kbd>
          </button>
          {actual.t.estado === 'revisado' && <button type="button" className="btn s" onClick={() => actualizar(actual.n.id, (t) => ({ ...t, estado: 'pendiente' }))}>Reabrir</button>}
          {deshacer && <button type="button" className="btn s" onClick={deshacerUltimo}><Undo2 size={14}/> Deshacer <kbd>Z</kbd></button>}
          <span className="radar-atajos"><kbd>1</kbd>–<kbd>6</kbd> confirmar o buscar · <kbd>↑</kbd><kbd>↓</kbd> negocio · <kbd>G</kbd> Maps · <kbd>W</kbd> web · <kbd>I</kbd> Instagram · <kbd>F</kbd> Facebook · <kbd>Ctrl</kbd>+<kbd>V</kbd> pegar</span>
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
