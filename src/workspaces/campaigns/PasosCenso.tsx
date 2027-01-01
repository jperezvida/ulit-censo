import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, CheckCircle2, FileSpreadsheet, Footprints, MapPinned, Plus, UserPlus } from 'lucide-react';
import { useContexto, useIndices } from '../../store/contexto';
import { useFuenteOficina } from '../../store/fuenteOficina';
import {
  anadirPersona, crearMunicipioConCenso, espacioDeMunicipio, guardarCensos, MUNICIPIOS_DISPONIBLES, prepararExceles, tieneCenso, type ExcelElegido, type PasoExcel,
} from '../../store/censosReal';
import { importacionesDeCampana, itinerariosDe } from '../../domain/campanaOperativa';
import { censoTerminado, claseCampana } from '../../domain/municipios';
import { itinerarioEnOficina } from '../../domain/calleAOficina';
import { abrirCensoSiguiente, censoDeCalle, motivoNoTerminable, reabrirCenso, resumenCierre, terminarCenso } from '../../domain/cicloCenso';
import { avanceCampana, filasOficina, resumenItinerarios } from '../../domain/oficina';
import { codigoItinerarioExcel } from '../../domain/flujoExcelReal';
import { exclusionesDeCopias } from '../../domain/incorporacion';
import { LIMITES_XLSX } from '../../domain/xlsx/lector';
import { leerBytes } from '../espacios/leerArchivo';
import { SubirDeLaCalle } from '../salida/PasarAOficina';
import { cliente, Fallo, texto, useOperacion } from './operacionCenso';
import { Modal, fmt } from '../../components/ui';
import '../../styles/territorio.css';
import '../../styles/incorporacion.css';

/** Botón «Añadir municipio»: solo si el servidor lo admite, la cuenta administra y queda alguno por añadir. */
export function AnadirMunicipio() {
  const fuente = useFuenteOficina();
  const [abierto, setAbierto] = useState(false);
  const libres = MUNICIPIOS_DISPONIBLES.filter((m) => !fuente?.censos?.espacios.some((e) => e.id === espacioDeMunicipio(m.ine) && tieneCenso(e)));
  if (!fuente?.censos?.puedeCrear || !fuente.elegirEspacio || !libres.length) return null;
  return <>
    <button className="btn primario" onClick={() => setAbierto(true)}><Plus size={16} /> Añadir municipio</button>
    {abierto && <NuevoMunicipio libres={libres} onCerrar={() => setAbierto(false)} />}
  </>;
}

function NuevoMunicipio({ libres, onCerrar }: { libres: (typeof MUNICIPIOS_DISPONIBLES)[number][]; onCerrar: () => void }) {
  const fuente = useFuenteOficina()!;
  const [ine, setIne] = useState<string>(libres[0].ine);
  const [anio, setAnio] = useState('2026');
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState('');
  const anioOk = /^20\d{2}$/.test(anio);
  const aMedias = fuente.censos?.espacios.some((e) => e.id === espacioDeMunicipio(ine) && e.version > 0);
  const crear = async () => {
    setOcupado(true); setError('');
    try {
      const id = await crearMunicipioConCenso(cliente(), libres.find((m) => m.ine === ine)!, Number(anio), fuente.db.personas[fuente.personaId]?.nombre ?? 'Administración');
      await fuente.elegirEspacio!(id);
    } catch (e) { setError(texto(e)); setOcupado(false); }
  };
  return (
    <Modal titulo="Añadir municipio" sub="Tendrá sus propios datos y su propio equipo. Los demás municipios no cambian." onCerrar={() => { if (!ocupado) onCerrar(); }}
      pie={<>
        <button className="btn" disabled={ocupado} onClick={onCerrar}>Cancelar</button>
        <button className="btn primario" disabled={ocupado || !anioOk} onClick={() => void crear()}>{ocupado ? 'Creando…' : 'Crear municipio'}</button>
      </>}>
      <div className="grid2">
        <div className="campo"><label htmlFor="nm-mun">Municipio</label>
          <select id="nm-mun" className="input" value={ine} onChange={(e) => setIne(e.target.value)}>
            {libres.map((m) => <option key={m.ine} value={m.ine}>{m.nombre}</option>)}
          </select></div>
        <div className="campo"><label htmlFor="nm-anio">Año del censo que ya tienes</label>
          <input id="nm-anio" className="input num" inputMode="numeric" value={anio} onChange={(e) => setAnio(e.target.value.trim())} /></div>
      </div>
      <p className="muted" style={{ marginTop: 14 }}>Después subirás los Excel de ese censo, lo darás por terminado y empezarás el del año siguiente.</p>
      {aMedias && <div className="t-info" role="note">El alta de este municipio quedó a medias. Al crearlo se continúa donde se quedó.</div>}
      {error && <div className="t-info error" role="alert"><AlertTriangle size={15} />{error}</div>}
    </Modal>
  );
}

/** Pasos del censo activo: subir → terminar → empezar el siguiente → salir a la calle → pasar a Oficina → terminar. */
export function PasosCenso() {
  const { db, campana, campanas, municipio } = useContexto();
  const fuente = useFuenteOficina();
  // Medina tiene los mismos pasos desde la migración 0024; los Excel de 2026 siguen subiéndose en «Datos».
  if (!fuente || !(fuente.gestionCensos || fuente.censos?.cierre) || !campana || claseCampana(campana) !== 'operativa') return null;
  const admin = fuente.roles.includes('administrador');
  const puede = admin || fuente.roles.includes('coordinador');
  const terminado = censoTerminado(campana);
  const siguiente = campanas.find((c) => c.campanaReferenciaId === campana.id);
  const deCalle = censoDeCalle(db, campana.id);
  return (
    <section className="tarjeta pasos-censo" aria-label={`Pasos del ${campana.nombre}`}>
      <div className="fila"><MapPinned size={18} /><h2 className="esp">{campana.nombre}</h2>
        <span className={`chip ${terminado ? 'ok' : 'azul'}`}>{terminado ? 'Terminado' : deCalle ? 'Trabajo de campo' : fuente.gestionCensos ? 'Subiendo datos' : 'En curso'}</span></div>
      {terminado ? <>{siguiente
        ? <p className="fila">Ya está abierto el {siguiente.nombre}. <button className="btn s" onClick={() => fuente.elegirCampana?.(siguiente.id)}>Abrir {siguiente.nombre}</button></p>
        : <EmpezarSiguiente puede={puede} />}{admin && fuente.censos?.cierre && <ReabrirCenso />}</>
        : deCalle ? <DeLaCalle puede={puede} />
          : !fuente.gestionCensos ? (puede ? <TerminarCenso /> : <p className="muted">La coordinación lo dará por terminado cuando acabe la revisión.</p>)
            : puede ? <><SubirExceles /><TerminarCenso paso={2} /></> : <p className="muted">La coordinación está subiendo los Excel de {municipio.nombre}.</p>}
      {admin && fuente.gestionCensos && <Equipo />}
    </section>
  );
}

/** Censo que se hace en la calle: qué itinerarios faltan por llegar a Oficina y, cuando están todos, terminarlo. */
function DeLaCalle({ puede }: { puede: boolean }) {
  const { db, campana } = useContexto();
  const its = itinerariosDe(db, campana!.id);
  const entregados = its.filter((i) => itinerarioEnOficina(db, campana!.id, i.id));
  const lista = (xs: typeof its) => xs.map((i) => i.codigo).sort((a, b) => a.localeCompare(b, 'es', { numeric: true })).join(', ');
  return <>
    <div className="col" style={{ gap: 10 }}>
      <p style={{ margin: 0 }}>{its.length} itinerarios, con los locales de {db.campanas[campana!.campanaReferenciaId!]?.anio} como punto de partida. <b>En Oficina: {entregados.length} de {its.length}</b>{entregados.length ? ` (${lista(entregados)})` : ''}.</p>
      {(!its.length || entregados.length < its.length) && <><div><Link className="btn primario" to="/salida"><Footprints size={16} /> Salir a la calle</Link></div>
      <p className="muted" style={{ margin: 0 }}>{puede
        ? 'Al acabar un itinerario, pásalo a Oficina desde el propio móvil (botón de enviar). Si lo ha hecho otra persona, sube aquí el archivo que te mande.'
        : 'Al acabar un itinerario, envía el archivo a la coordinación desde el propio móvil (botón de enviar).'}</p>
      {puede && <SubirDeLaCalle />}</>}
    </div>
    {puede && <TerminarCenso />}
  </>;
}

function SubirExceles() {
  const { db, campana } = useContexto();
  const { fuente, ocupado, error, hacer } = useOperacion();
  const [archivos, setArchivos] = useState<ExcelElegido[]>([]);
  const [plan, setPlan] = useState<{ pasos: PasoExcel[]; version: number } | null>(null);
  const [aviso, setAviso] = useState('');
  const [hecho, setHecho] = useState('');
  const subidos = importacionesDeCampana(db, campana!.id);

  const elegir = async (lista: FileList | null) => {
    const nuevos = [...(lista ?? [])]; // antes de esperar: al vaciar el campo se vacía también la lista
    setAviso(''); setHecho(''); setPlan(null);
    const validos = nuevos.filter((f) => /\.xlsx$/i.test(f.name) && f.size > 0 && f.size <= LIMITES_XLSX.maxBytesArchivo);
    if (validos.length < nuevos.length) setAviso(`${nuevos.length - validos.length} archivo(s) no son Excel .xlsx válidos y no se han añadido.`);
    try {
      const leidos = await Promise.all(validos.map(async (f) => ({ nombre: f.name, bytes: await leerBytes(f), codigo: codigoItinerarioExcel(f.name) ?? '' })));
      setArchivos((xs) => [...xs.filter((x) => !leidos.some((l) => l.nombre === x.nombre)), ...leidos]
        .sort((a, b) => a.codigo.localeCompare(b.codigo, 'es', { numeric: true })));
    } catch (e) { setAviso(texto(e)); }
  };
  const comprobar = (xs: ExcelElegido[]) => hacer(async (_c, fresco) => {
    setArchivos(xs); setPlan(null);
    setPlan({ pasos: await prepararExceles(fresco.db, campana!.id, fuente.personaId, xs), version: fresco.info.version });
  });
  const guardar = async () => {
    let guardados = 0;
    await hacer(async (c, fresco) => {
      if (!plan || fresco.info.version !== plan.version) { setPlan(null); throw new Error('Otra persona ha guardado mientras tanto. Vuelve a comprobar los Excel.'); }
      let v = plan.version;
      try {
        for (const p of plan.pasos) { v = await guardarCensos(c, fresco.info.espacioId, 'excel', p.antes, p.analisis!.lote.dbResultado!, v); guardados++; }
      } finally {
        // Lo ya guardado no se vuelve a enviar, aunque falle uno posterior.
        const quedan = plan.pasos.slice(guardados).map((p) => p.archivo);
        setArchivos(quedan); setPlan(null);
        if (guardados) setHecho(`${guardados} Excel guardado${guardados === 1 ? '' : 's'}.`);
      }
    });
    if (guardados) await fuente.recargarReal?.().catch(() => setAviso('Los Excel están guardados, pero la pantalla no se ha podido actualizar. Recarga la página.'));
  };
  const codigos = archivos.map((a) => a.codigo);
  const codigosOk = codigos.every((c) => /^IT[1-9]\d{0,2}$/.test(c)) && new Set(codigos).size === codigos.length;
  const listo = !!plan && plan.pasos.every((p) => !p.error);

  return (
    <div className="col paso-censo" style={{ gap: 12 }}>
      <h3><b>1</b> Sube los Excel de los itinerarios</h3>
      {subidos.length > 0 && <p className="muted" style={{ margin: 0 }}>Ya subidos: {subidos.map((i) => i.c1!.itinerario!.codigo).sort((a, b) => a.localeCompare(b, 'es', { numeric: true })).join(', ')} · {fmt(subidos.reduce((a, i) => a + i.filas, 0))} filas.</p>}
      <div><label className={`btn ${archivos.length ? '' : 'primario'}`}><FileSpreadsheet size={16} /> {archivos.length ? 'Añadir más Excel' : 'Elegir Excel'}
        <input type="file" multiple hidden disabled={ocupado} accept=".xlsx" aria-label="Excel de los itinerarios"
          onChange={(e) => { void elegir(e.target.files); e.target.value = ''; }} /></label></div>
      {archivos.length > 0 && <ul className="lista-excel">{archivos.map((a, i) => {
        const p = plan?.pasos[i];
        const inf = p?.analisis?.lote.archivos[0];
        return <li key={a.nombre}>
          <div className="fila" style={{ flexWrap: 'wrap' }}>
            <input className="input codigo-it" value={a.codigo} placeholder="IT1" maxLength={5} disabled={ocupado} aria-label={`Itinerario de ${a.nombre}`}
              onChange={(e) => { const codigo = e.target.value.toUpperCase().replace(/\s/g, ''); setPlan(null); setArchivos((xs) => xs.map((x, k) => (k === i ? { ...x, codigo } : x))); }} />
            <span className="esp nombre-excel">{a.nombre}</span>
            {p && !p.error && inf && <span className="chip ok">{fmt(inf.filas)} filas · {fmt(inf.pendientes)} sin local</span>}
            <button className="btn s fantasma" disabled={ocupado} onClick={() => { setPlan(null); setArchivos((xs) => xs.filter((_, k) => k !== i)); }}>Quitar</button>
          </div>
          {p?.error && <Fallo error={p.error} />}
          {!!inf?.copias?.length && <details className="t-info aviso"><summary>{fmt(inf.copias.length)} filas repiten lo que ya trae otro itinerario</summary>
            <ul>{inf.copias.map((c) => <li key={c.fila}>Fila {c.fila} · {c.detalle}</li>)}</ul>
            <button className="btn s" disabled={ocupado} onClick={() => void comprobar(archivos.map((x, k) => (k === i
              ? { ...x, exclusiones: [...(x.exclusiones ?? []), ...exclusionesDeCopias(inf.copias!, fuente.personaId, new Date().toISOString().slice(0, 10))] } : x)))}>No contar esas filas</button></details>}
        </li>;
      })}</ul>}
      {!codigosOk && archivos.length > 0 && <p className="muted" style={{ margin: 0 }}>Indica el itinerario de cada Excel (IT1, IT2…), sin repetir.</p>}
      {aviso && <div className="t-info aviso" role="status"><AlertTriangle size={15} />{aviso}</div>}
      <Fallo error={error} />
      {hecho && <div className="t-info ok" role="status"><CheckCircle2 size={15} />{hecho}</div>}
      {archivos.length > 0 && <div>{listo
        ? <button className="btn primario" disabled={ocupado} onClick={() => void guardar()}>{ocupado ? 'Guardando…' : `Guardar ${archivos.length} Excel`}</button>
        : <button className="btn primario" disabled={ocupado || !codigosOk} onClick={() => void comprobar(archivos)}>{ocupado ? 'Comprobando…' : 'Comprobar Excel'}</button>}</div>}
    </div>
  );
}

function TerminarCenso({ paso }: { paso?: number }) {
  const { db, campana } = useContexto();
  const { fuente, ocupado, error, hacer } = useOperacion();
  const [seguro, setSeguro] = useState(false);
  const motivo = motivoNoTerminable(db, campana!.id);
  const r = resumenCierre(db, campana!.id);
  const ix = useIndices();
  const enCola = (fuente.estadoColaCategoriaIT1?.pendientes.length ?? 0) + (fuente.estadoColaFranquiciaIT1?.pendientes.length ?? 0);
  // Las mismas cifras que Oficina. Solo avisa: la revisión puede darse por buena sin estar completa.
  const porRevisar = useMemo(() => (fuente.gestionCensos ? [] : avanceCampana(resumenItinerarios(db, campana!.id, filasOficina(db, campana!.id, ix))))
    .filter((p) => p.fase !== 'campo' && p.c.pendientes > 0), [fuente.gestionCensos, db, campana, ix]);
  const terminar = async () => {
    const ok = await hacer(async (c, fresco) => {
      await guardarCensos(c, fresco.info.espacioId, 'terminar', fresco.db, terminarCenso(fresco.db, campana!.id), fresco.info.version);
    });
    if (ok) await fuente.recargarReal?.();
  };
  return (
    <div className="col paso-censo" style={{ gap: 12 }}>
      <h3>{paso && <b>{paso}</b>}Da el censo por terminado</h3>
      {motivo ? <p className="muted" style={{ margin: 0 }}>{motivo}</p> : <>
        <p style={{ margin: 0 }}>{r.itinerarios} itinerarios y {fmt(r.filas)} filas. {fmt(r.conLocal)} saldrán en la lista de calle del año siguiente.</p>
        {r.sinLocal.length > 0 && <details className="t-info aviso"><summary>{fmt(r.sinLocal.length)} filas no saldrán en esa lista</summary>
          <ul>{r.sinLocal.map((x) => <li key={x.registroId}>{x.itinerario} · fila {x.fila}: {x.motivo}</li>)}</ul></details>}
        {porRevisar.length > 0 && <div className="t-info aviso" role="note"><AlertTriangle size={15} /><span>Queda trabajo de Oficina en {campana!.anio}: {porRevisar.map((p) => `${p.titulo.toLowerCase()}, ${fmt(p.c.pendientes)}`).join(' · ')}. Al terminarlo ya no se podrá revisar.</span></div>}
        {enCola > 0 && <p className="muted" style={{ margin: 0 }}>Espera: hay {enCola} decisiones de Oficina guardándose.</p>}
        <label className="fila"><input type="checkbox" checked={seguro} onChange={(e) => setSeguro(e.target.checked)} /> {fuente.censos?.cierre
          ? `Están todos los itinerarios. Los datos de ${campana!.anio} quedarán cerrados; solo administración podrá reabrirlos.`
          : 'Están todos los itinerarios. Después no se podrán subir más Excel a este censo.'}</label>
        <Fallo error={error} />
        <div><button className="btn primario" disabled={!seguro || ocupado || enCola > 0} onClick={() => void terminar()}>{ocupado ? 'Guardando…' : `Terminar censo ${campana!.anio}`}</button></div>
      </>}
    </div>
  );
}

function ReabrirCenso() {
  const { campana } = useContexto();
  const { fuente, ocupado, error, hacer } = useOperacion();
  const [motivo, setMotivo] = useState('');
  const reabrir = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await hacer(async (c, fresco) => {
      await guardarCensos(c, fresco.info.espacioId, 'reabrir', fresco.db, reabrirCenso(fresco.db, campana!.id, motivo, { porId: fuente.personaId }), fresco.info.version);
    });
    if (ok) await fuente.recargarReal?.();
  };
  return (
    <details className="paso-censo"><summary>Reabrir el censo {campana!.anio} para corregirlo</summary>
      <form className="col" style={{ gap: 10, marginTop: 10 }} onSubmit={(e) => void reabrir(e)}>
        <p className="muted" style={{ margin: 0 }}>No se borra nada. Queda anotado quién lo reabre, cuándo y por qué. Cuando acabes, vuelve a darlo por terminado.</p>
        <div className="campo"><label htmlFor="rc-motivo">Motivo</label>
          <input id="rc-motivo" className="input" required minLength={5} maxLength={300} value={motivo} onChange={(e) => setMotivo(e.target.value)} /></div>
        <Fallo error={error} />
        <div><button className="btn" disabled={ocupado}>{ocupado ? 'Reabriendo…' : `Reabrir censo ${campana!.anio}`}</button></div>
      </form>
    </details>
  );
}

function EmpezarSiguiente({ puede }: { puede: boolean }) {
  const { campana } = useContexto();
  const { fuente, ocupado, error, hacer } = useOperacion();
  const anio = campana!.anio + 1;
  const empezar = async () => {
    let nueva = '';
    const ok = await hacer(async (c, fresco) => {
      const r = abrirCensoSiguiente(fresco.db, campana!.id, {}, { prefijo: 'real', porId: fuente.personaId });
      await guardarCensos(c, fresco.info.espacioId, 'censo', fresco.db, r.db, fresco.info.version);
      nueva = r.campanaId;
    });
    if (ok) { await fuente.recargarReal?.(); fuente.elegirCampana?.(nueva); }
  };
  return (
    <div className="col" style={{ gap: 12 }}>
      <p style={{ margin: 0 }}>El censo de {anio} tendrá los mismos itinerarios. Los datos de {campana!.anio} no cambian: sirven de lista para comprobar en la calle.</p>
      <Fallo error={error} />
      {puede && <div><button className="btn primario" disabled={ocupado} onClick={() => void empezar()}>{ocupado ? 'Creando…' : <>Empezar censo {anio} <ArrowRight size={16} /></>}</button></div>}
    </div>
  );
}

function Equipo() {
  const { db, municipio } = useContexto();
  const { fuente, ocupado, error, hacer } = useOperacion();
  const [d, setD] = useState({ correo: '', nombre: '', rol: 'coordinador' });
  const anadir = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await hacer(async (c, fresco) => { await anadirPersona(c, fresco.info.espacioId, fresco.info.version, d); });
    if (ok) { setD({ correo: '', nombre: '', rol: 'coordinador' }); await fuente.recargarReal?.(); }
  };
  return (
    <details className="paso-censo"><summary><UserPlus size={15} /> Equipo de {municipio.nombre} ({Object.keys(db.personas).length})</summary>
      <p className="muted">{Object.values(db.personas).map((p) => p.nombre).join(', ')}</p>
      <form className="col" style={{ gap: 10 }} onSubmit={(e) => void anadir(e)}>
        <div className="grid2">
          <div className="campo"><label htmlFor="eq-nombre">Nombre</label><input id="eq-nombre" className="input" required minLength={3} value={d.nombre} onChange={(e) => setD({ ...d, nombre: e.target.value })} /></div>
          <div className="campo"><label htmlFor="eq-correo">Correo de su cuenta</label><input id="eq-correo" className="input" type="email" required value={d.correo} onChange={(e) => setD({ ...d, correo: e.target.value })} /></div>
          <div className="campo"><label htmlFor="eq-rol">Puede</label><select id="eq-rol" className="input" value={d.rol} onChange={(e) => setD({ ...d, rol: e.target.value })}>
            <option value="coordinador">Subir censos y salir a la calle</option><option value="investigador">Solo salir a la calle</option></select></div>
        </div>
        <Fallo error={error} />
        <div><button className="btn" disabled={ocupado}>{ocupado ? 'Añadiendo…' : 'Añadir persona'}</button></div>
      </form>
    </details>
  );
}
