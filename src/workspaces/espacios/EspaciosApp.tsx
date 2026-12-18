import { useEffect, useState } from 'react';
import { Link, NavLink, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { MapPinned, AlertTriangle, ArrowLeft, CheckCircle2, Download, Eye, FlaskConical, HardDrive, Lock, RotateCcw, ShieldCheck, XCircle } from 'lucide-react';
import { fmt } from '../../components/ui';
import { useEspacios } from '../../store/espacios';
import { BASE_INDEXEDDB, ESPACIO_TXT, personaEspacio, type TipoEspacio } from '../../domain/espacios';
import { ARCHIVO_SINTETICO_C1E, libroSinteticoC1e } from '../../data/xlsxSinteticoC1e';
import { AsistenteEspacio } from './AsistenteEspacio';
import { useAsistenteEspacio, useSeleccionEspacio } from './estadoAsistenteEspacio';
import { MunicipiosCampanas } from './MunicipiosCampanas';
import { descargar, RespaldoTarjeta } from './Respaldo';
import { Inicio } from './Inicio';
import { MapaCensoTemporal } from './MapaCensoTemporal';
import { PlanificadorEnsayo } from './PlanificadorEnsayo';
import { PrecensoPage } from './Precenso';
import { CampoEnsayoRutas } from './CampoEnsayo';
import { OficinaEnsayoRutas } from './OficinaEnsayo';
import { AccesoServidor } from './AccesoServidor';
import { borrarSeleccionRemota, leerSeleccionRemota, seleccionRealRemota } from '../../store/seleccionRemota';
import { comprobarGarantias, VERSION_EMBEBIDA, type ResultadoGarantias } from './garantiasNavegador';
import { entornoDe } from '../../domain/garantias';
import '../../styles/datos.css';
import '../../styles/incorporacion.css';
import '../../styles/espacios.css';

const MiB = 1024 * 1024;




/**
 * C1e · Espacios AISLADOS (ensayo y datos reales), fuera de la demostración: otra pantalla, otro
 * almacenamiento y otra cabecera, para que nunca se confundan los datos reales con los ficticios.
 */
export default function EspaciosApp() {
  return (
    <div className="esp-app">
      <header className="esp-cab">
        <Link to="/espacios" className="marca-ulit"><b>ULIT</b><span>Censo</span></Link>
        <span className="esp-cab-tit">Censo municipal</span>
        <span className="esp" />
        <span className="mono esp-version" title={`Commit ${VERSION_EMBEBIDA.commit} · rama ${VERSION_EMBEBIDA.rama}`}>versión {VERSION_EMBEBIDA.commit.slice(0, 7)}</span>
        <NavLink to="/campanas" className="btn s oscuro-borde"><ArrowLeft size={14} /> Volver a la demostración</NavLink>
      </header>
      <main className="esp-cuerpo">
        <Routes>
          <Route index element={<Selector />} />
          <Route path="analisis" element={<AnalisisSinGuardar />} />
          <Route path=":tipo/*" element={<EspacioPage />} />
        </Routes>
      </main>
    </div>
  );
}

/** En la vista previa web no se guardan datos reales: el espacio real persistente solo funciona en el equipo propio. */
const REAL_PERSISTENTE_PERMITIDO = () => entornoDe(location.hostname) === 'local';

function Selector() {
  const realPersistente = REAL_PERSISTENTE_PERMITIDO();
  return (
    <div className="col" style={{ gap: 16 }}>
      <div>
        <h1>Espacios de trabajo independientes</h1>
        <p className="muted">La <b>demostración</b> (datos ficticios) se conserva aparte. El <b>ensayo local</b> utiliza IndexedDB, mientras que los espacios del apartado <b>«En el servidor»</b> se guardan en Supabase y requieren una sesión autorizada. No se mezclan sus datos.</p>
      </div>
      <div className="esp-tarjetas">
        <Link to="/espacios/analisis" className="tarjeta esp-tarjeta esp-real">
          <Eye size={22} />
          <b>Analizar el Excel real SIN GUARDAR (C1e-B)</b>
          <span className="muted">Seleccione el XLSX auténtico, analícelo en este navegador y consulte la vista previa. No se sube, no se incorpora y no se guarda ningún registro.</span>
          <span className="mono muted">solo en memoria</span>
        </Link>
        <Link to="/espacios/ensayo" className="tarjeta esp-tarjeta esp-ensayo" onClick={borrarSeleccionRemota}>
          <FlaskConical size={22} />
          <b>{ESPACIO_TXT.ensayo.nombre}</b>
          <span className="muted">{ESPACIO_TXT.ensayo.descripcion}</span>
          <span className="mono muted">IndexedDB «{BASE_INDEXEDDB.ensayo}»</span>
        </Link>
        {realPersistente ? (
          <Link to="/espacios/real" className="tarjeta esp-tarjeta esp-real" onClick={borrarSeleccionRemota}>
            <ShieldCheck size={22} />
            <b>{ESPACIO_TXT.real.nombre}</b>
            <span className="muted">{ESPACIO_TXT.real.descripcion}</span>
            <span className="mono muted">IndexedDB «{BASE_INDEXEDDB.real}»</span>
          </Link>
        ) : (
          <div className="tarjeta esp-tarjeta esp-desactivada" aria-disabled="true">
            <Lock size={22} />
            <b>{ESPACIO_TXT.real.nombre} (guardado)</b>
            <span className="muted">La base local de datos reales está desactivada en esta web. Los espacios reales del servidor solo aparecerán abajo cuando se autoricen; su escritura seguirá bloqueada hasta la activación expresa en Supabase.</span>
          </div>
        )}
      </div>
      <AccesoServidor />
    </div>
  );
}

/**
 * C1e-B · Análisis del Excel REAL sin guardar: primero se verifican en el navegador las garantías del
 * sitio (protección, sin transmisión a terceros, versión revisada); solo si se cumplen todas se permite
 * elegir el archivo. La base es temporal y vive solo en memoria; al salir se descarta.
 */
function AnalisisSinGuardar() {
  const esp = useEspacios();
  const reiniciarAsistente = useAsistenteEspacio((s) => s.reiniciar);
  const [g, setG] = useState<ResultadoGarantias | null>(null);
  const [nombre, setNombre] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    esp.cerrar();
    reiniciarAsistente();
    useSeleccionEspacio.getState().reiniciar();
    void comprobarGarantias().then(setG);
    return () => {
      // Al salir no queda nada: ni el archivo, ni la interpretación, ni la base temporal.
      useEspacios.getState().cerrar();
      useAsistenteEspacio.getState().reiniciar();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const abierta = esp.soloMemoria && esp.fase === 'listo' && !!esp.db;
  const preparado = useAsistenteEspacio((s) => s.preparado);
  const [enMapa, setEnMapa] = useState(false);
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="esp-banda esp-real" role="banner" aria-label="Espacio activo">
        <Eye size={18} />
        <b>ANÁLISIS DEL EXCEL REAL SIN GUARDAR</b>
        <span>Se procesa en este navegador · no se sube a ningún servidor · no se guarda ningún registro · la incorporación está bloqueada (C1e-B)</span>
      </div>
      <section className="tarjeta inc-bloque" aria-label="Garantías del sitio">
        <h3><ShieldCheck size={16} /> Garantías comprobadas en este navegador</h3>
        {!g ? <p className="muted" role="status">Comprobando protección, política de seguridad y versión…</p> : (
          <>
            <ul className="inc-lista req-lista">
              {g.garantias.map((x) => <li key={x.id} className={x.ok ? 'ok' : 'no'}>{x.ok ? <CheckCircle2 size={14} aria-label="cumplida" /> : <XCircle size={14} aria-label="no cumplida" />} {x.texto}</li>)}
            </ul>
            {g.ok
              ? <div className="t-info ok"><CheckCircle2 size={15} /> Garantías verificadas: puede analizar el Excel real en esta pestaña.</div>
              : <div className="t-info error" role="alert"><AlertTriangle size={15} /> No se habilita el análisis del Excel real: alguna garantía no se ha podido verificar (detalle arriba). No seleccione el archivo auténtico aquí.</div>}
            <p className="muted mono">Versión en ejecución: {VERSION_EMBEBIDA.commit} · rama {VERSION_EMBEBIDA.rama}</p>
          </>
        )}
      </section>
      {g?.ok && !abierta && (
        <section className="tarjeta inc-bloque" aria-label="Persona que analiza" style={{ maxWidth: 720 }}>
          <h3>Persona que analiza</h3>
          <p className="muted">Solo para identificar la vista previa en pantalla; no se guarda.</p>
          <label className="campo"><span>Nombre y apellidos</span><input className="input" aria-label="Nombre de quien analiza" value={nombre} onChange={(e) => setNombre(e.target.value)} /></label>
          {error && <div className="t-info error" role="alert">{error}</div>}
          <button className="btn primario" disabled={nombre.trim().length < 3 || esp.fase === 'cargando'} onClick={async () => {
            const r = await esp.abrirEnMemoria('real', { nombre, roles: ['coordinador'] });
            setError(r.ok ? null : r.error ?? 'No se ha podido preparar el análisis.');
          }}>Empezar el análisis</button>
        </section>
      )}
      {g?.ok && abierta && preparado && enMapa && <MapaCensoTemporal onVolver={() => { setEnMapa(false); useAsistenteEspacio.getState().set({ etapa: 3 }); }} />}
      {g?.ok && abierta && preparado && !enMapa && (
        <div className="fila"><button className="btn primario" onClick={() => setEnMapa(true)}><MapPinned size={15} /> Ver censo en mapa</button><span className="muted">Con los datos analizados en esta pestaña; no se guarda nada.</span></div>
      )}
      {g?.ok && abierta && !enMapa && (
        <section className="tarjeta inc-bloque" aria-label="Analizar el censo histórico 2025">
          <h2 style={{ margin: 0 }}>Vista previa del censo histórico 2025</h2>
          <p className="muted">Mismo procedimiento que la incorporación (C1a, C1b, C1c y decisiones de C1d), detenido en la vista previa.</p>
          <AsistenteEspacio tipo="real" />
        </section>
      )}
    </div>
  );
}

function EspacioPage() {
  const { tipo: param, '*': resto } = useParams();
  const avanzado = resto === 'avanzado';
  const tipo = (param === 'real' || param === 'ensayo' ? param : null) as TipoEspacio | null;
  const esp = useEspacios();
  const reiniciarAsistente = useAsistenteEspacio((s) => s.reiniciar);
  const nav = useNavigate();
  // La web pública nunca usa IndexedDB real. Puede abrir un espacio remoto real
  // exclusivamente tras la comprobación de sesión y membresía en la RPC del servidor.
  const bloqueado = tipo === 'real' && !REAL_PERSISTENTE_PERMITIDO() &&
    !seleccionRealRemota(tipo, leerSeleccionRemota());
  useEffect(() => {
    if (!tipo) return void nav('/espacios', { replace: true });
    if (bloqueado) return;
    // Espacio del servidor elegido en esta pestaña: se restaura desde el servidor (nunca desde IndexedDB).
    const remota = leerSeleccionRemota();
    if (remota && remota.tipo === tipo) {
      if (esp.remoto?.espacioId !== remota.espacioId) {
        reiniciarAsistente();
        useSeleccionEspacio.getState().reiniciar();
        void esp.restaurarRemoto(remota);
      }
      return;
    }
    if (esp.tipo !== tipo || esp.soloMemoria || esp.remoto) {
      reiniciarAsistente();
      useSeleccionEspacio.getState().reiniciar();
      void esp.abrir(tipo);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tipo]);
  if (!tipo) return null;
  if (bloqueado) {
    return (
      <div className="t-info aviso" role="alert"><Lock size={15} /> <div><b>El espacio de datos reales (guardado) no está disponible en la vista previa web.</b> Aquí no se guardan datos reales. Para revisar el Excel auténtico use <Link to="/espacios/analisis">«Analizar el Excel real SIN GUARDAR»</Link>.</div></div>
    );
  }
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className={`esp-banda esp-${tipo}`} role="banner" aria-label="Espacio activo">
        {tipo === 'real' ? <ShieldCheck size={18} /> : <FlaskConical size={18} />}
        <b>{ESPACIO_TXT[tipo].nombre.toUpperCase()}</b>
        <span>{tipo === 'real' ? 'Datos auténticos' : 'Solo archivos SINTÉTICOS'}</span>
        <span className="chip" aria-label="Dónde se guarda">{esp.remoto ? `Servidor · ${esp.remoto.espacioId}` : 'Este navegador (IndexedDB)'}</span>
        {tipo === 'real' && esp.remoto && (esp.remoto.info?.preparacionHabilitada
          ? <span className="chip aviso">Preparación de Medina · solo municipio y callejero</span>
          : !esp.remoto.info?.escrituraHabilitada && <span className="chip aviso">Solo lectura · servidor bloqueado</span>)}
      </div>
      {esp.fase === 'cargando' && <div className="t-info" role="status">Abriendo el espacio…</div>}
      {esp.fase === 'error' && <div className="t-info error" role="alert"><AlertTriangle size={15} /> {esp.error}</div>}
      {esp.fase === 'sin-crear' && (tipo === 'real' && esp.remoto && !esp.remoto.info?.escrituraHabilitada
        ? <div className="t-info aviso" role="status"><Lock size={15} /> Este espacio real todavía no se puede inicializar: la escritura está bloqueada en Supabase. No se ha guardado nada.</div>
        : <Crear tipo={tipo} />)}
      {esp.fase === 'listo' && esp.db && esp.tipo === tipo && (resto?.startsWith('precenso/') ? <PrecensoPage tipo={tipo} ruta={resto} /> : resto?.startsWith('campo/') && tipo === 'ensayo' ? <CampoEnsayoRutas /> : resto?.startsWith('oficina/') && tipo === 'ensayo' ? <OficinaEnsayoRutas /> : resto?.startsWith('planificar/') && tipo === 'ensayo' ? (
        <PlanificadorEnsayo ruta={resto} />
      ) : avanzado ? (
        <>
          <div className="fila ux-volver"><Link to={`/espacios/${tipo}`} className="btn s"><ArrowLeft size={14} /> Volver al inicio</Link><span className="muted">Vista completa: todas las opciones y comprobaciones.</span></div>
          <Espacio tipo={tipo} />
        </>
      ) : <Inicio tipo={tipo} />)}
    </div>
  );
}

function Crear({ tipo }: { tipo: TipoEspacio }) {
  const crear = useEspacios((s) => s.crear);
  const ocupado = useEspacios((s) => s.ocupado);
  const [nombre, setNombre] = useState('');
  const [conMedina, setConMedina] = useState(true);
  const preparacionRemota = useEspacios((st) => !!st.remoto?.info?.preparacionHabilitada);
  const preparando = tipo === 'real' && preparacionRemota;
  const [error, setError] = useState<string | null>(null);
  return (
    <section className="tarjeta inc-bloque" aria-label="Crear el espacio" style={{ maxWidth: 720 }}>
      <h3>Crear el {ESPACIO_TXT[tipo].nombre.toLowerCase()}</h3>
      <p className="muted">{preparando
        ? 'Inicialización de un solo uso: guardará Medina del Campo, el callejero OSM y la persona responsable. Supabase cerrará automáticamente la escritura; no se permiten campañas ni Excel.'
        : 'Se crea vacío, con la persona responsable. Después podrá dar de alta municipios, sus callejeros y sus campañas. No se copia nada de la demostración. Si ya existiera, no se sobrescribe.'}</p>
      <label className="campo">
        <span>Persona responsable (coordinación)</span>
        <input className="input" aria-label="Persona responsable" value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Nombre y apellidos" />
      </label>
      <label className="fila" style={{ gap: 8, alignItems: 'flex-start' }}>
        <input type="checkbox" aria-label="Incluir Medina del Campo" checked={preparando || conMedina} disabled={preparando} onChange={(e) => setConMedina(e.target.checked)} />
        <span>Incluir <b>Medina del Campo</b> con su callejero real (instantánea de OpenStreetMap del proyecto). Es el caso de prueba del importador, no un requisito: puede trabajar solo con otros municipios.</span>
      </label>
      {error && <div className="t-info error" role="alert">{error}</div>}
      <button className="btn primario" disabled={nombre.trim().length < 3 || !!ocupado} onClick={async () => {
        const r = await crear({ nombre, roles: ['coordinador'] }, { incluirMedina: preparando || conMedina });
        setError(r.ok ? null : r.error ?? 'No se ha creado.');
      }}>{ocupado ?? 'Crear el espacio'}</button>
    </section>
  );
}

function Espacio({ tipo }: { tipo: TipoEspacio }) {
  const esp = useEspacios();
  const db = esp.db!;
  const persona = personaEspacio(db);
  const campanas = Object.values(db.campanas);
  const importaciones = Object.values(db.importaciones);
  const [generando, setGenerando] = useState(false);
  return (
    <div className="col" style={{ gap: 14 }}>
      <MunicipiosCampanas tipo={tipo} />
      <div className="inc-rejilla">
        <section className="tarjeta inc-bloque" aria-label="Estado del espacio">
          <h3>Estado</h3>
          <dl className="inc-dl">
            <dt>Responsable</dt><dd>{persona?.nombre}</dd>
            <dt>Creado</dt><dd>{db.meta.espacioCreado?.slice(0, 10)} · <span className="mono muted">{db.meta.espacioId?.slice(0, 8)}</span></dd>
            <dt>Municipios</dt><dd>{Object.keys(db.municipios).length}</dd>
            <dt>Campañas</dt><dd>{campanas.length || 'Ninguna todavía'}</dd>
            <dt>Registros</dt><dd>{fmt(Object.keys(db.registros).length)} · locales {fmt(Object.keys(db.locales).length)} · negocios {fmt(Object.keys(db.negocios).length)}</dd>
          </dl>
          {tipo === 'ensayo' && (
            <button className="btn s" disabled={generando} onClick={async () => {
              setGenerando(true);
              try { descargar(ARCHIVO_SINTETICO_C1E, await libroSinteticoC1e(Object.values(db.calles)) as BlobPart, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); } finally { setGenerando(false); }
            }}><Download size={14} /> {generando ? 'Generando…' : 'Descargar el archivo SINTÉTICO de ensayo'}</button>
          )}
        </section>
        <Almacenamiento tipo={tipo} />
        <RespaldoTarjeta tipo={tipo} />
        <section className="tarjeta inc-bloque" aria-label="Incorporaciones">
          <h3>Incorporaciones</h3>
          {importaciones.length === 0 ? <p className="muted">Ninguna.</p> : (
            <div className="tabla-scroll"><table className="tabla ap-tabla"><tbody>{importaciones.map((i) => (
              <tr key={i.id}><td>{i.archivo}<div className="mono muted">{i.huella.slice(0, 16)}…</div></td><td>{i.fecha.slice(0, 10)}</td><td>{i.estado === 'descartada' ? 'deshecha' : i.estado}</td><td className="num">{fmt(i.filas)} filas</td></tr>
            ))}</tbody></table></div>
          )}
        </section>
      </div>
      <section className="tarjeta inc-bloque" aria-label="Incorporar un censo">
        <h2 style={{ margin: 0 }}>Incorporar un censo histórico (Excel)</h2>
        <p className="muted">Primero el destino (municipio y campaña histórica), después el archivo. Un único importador: lectura segura (C1a), columnas (G1), interpretación (C1b), plan atómico y reversible (C1c) y decisiones trazadas (C1d). {tipo === 'real' ? 'El histórico 2025 se incorpora una única vez, con el Excel aprobado, respaldo comprobado y autorización temporal del servidor. La campaña se crea en la misma operación.' : 'Use archivos SINTÉTICOS.'}</p>
        <AsistenteEspacio tipo={tipo} />
      </section>
    </div>
  );
}

function Almacenamiento({ tipo }: { tipo: TipoEspacio }) {
  const remoto = useEspacios((s) => s.remoto);
  const a = useEspacios((s) => s.almacenamiento);
  const pedir = useEspacios((s) => s.solicitarPersistencia);
  const medir = useEspacios((s) => s.medirAlmacenamiento);
  if (remoto) {
    return (
      <section className="tarjeta inc-bloque" aria-label="Almacenamiento">
        <h3><HardDrive size={16} /> Dónde se guarda</h3>
        <p className="muted">Los datos de este espacio se guardan en <b>Supabase (servidor)</b>, no en la base IndexedDB de este navegador. Para acceder desde otro dispositivo debe iniciar sesión con una cuenta autorizada.</p>
        <dl className="inc-dl">
          <dt>Espacio</dt><dd className="mono">{remoto.espacioId}</dd>
          <dt>Permiso</dt><dd>{remoto.info?.rol ?? 'Pendiente de validar'}</dd>
          <dt>Escritura</dt><dd>{remoto.info?.preparacionHabilitada
            ? <span className="chip aviso">Solo preparación inicial · cierre automático</span>
            : remoto.info?.escrituraHabilitada
              ? <span className="chip ok">Habilitada en servidor</span>
              : <span className="chip aviso">Bloqueada en servidor</span>}</dd>
        </dl>
        <p className="muted">La persistencia en Supabase no sustituye a una copia de seguridad externa comprobada.</p>
      </section>
    );
  }
  return (
    <section className="tarjeta inc-bloque" aria-label="Almacenamiento">
      <h3><HardDrive size={16} /> Dónde se guarda</h3>
      <p className="muted">En la base IndexedDB <b className="mono">{BASE_INDEXEDDB[tipo]}</b> de <b>este navegador</b>, de este perfil y de esta dirección web. Otro navegador, otro equipo u otra dirección (p. ej., otra URL de Codespaces) no la ven. Borrar los datos del sitio la elimina. <b>No es un almacenamiento institucional:</b> conserve siempre un respaldo descargado.</p>
      <dl className="inc-dl">
        <dt>Uso / cuota</dt><dd>{a?.cuota !== undefined ? `${Math.round((a.usado ?? 0) / MiB)} MB de ${Math.round(a.cuota / MiB)} MB` : 'el navegador no lo informa'}</dd>
        <dt>Persistente</dt><dd>{a?.persistente ? <span className="chip ok">Sí</span> : <span className="chip aviso">No: el navegador podría borrarlo si le falta espacio</span>}</dd>
      </dl>
      <div className="fila">
        {!a?.persistente && <button className="btn s" onClick={() => void pedir()}>Pedir almacenamiento persistente</button>}
        <button className="btn s" onClick={() => void medir()}><RotateCcw size={13} /> Actualizar</button>
      </div>
    </section>
  );
}
