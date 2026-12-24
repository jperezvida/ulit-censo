import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Camera, CheckCircle2, ChevronLeft, ChevronRight, ExternalLink, Search } from 'lucide-react';
import { useContexto } from '../../store/contexto';
import { useFuenteOficina } from '../../store/fuenteOficina';
import { capacidadNumeroPortal, capacidadRevisionGeneral, type CambioRevisionGeneralReal, type CapacidadRevisionGeneral } from '../../store/revisionGeneralReal';
import CorregirNumeroPortal from './CorregirNumeroPortal';
import CorregirRevisionGeneral, { type BorradorRevisionGeneral } from './CorregirRevisionGeneral';
import { auditarRevisionGeneral, filasSinLocal, INCIDENCIAS_DE_PORTAL, type FilaRevisionGeneral } from '../../domain/revisionGeneral';
import { streetViewParaRevision } from '../../domain/streetViewRevision';
import '../../styles/revision-general.css';

type Filtro = 'incidencias' | 'corregidos' | 'vacios' | 'ocupados';
const TEXTO_ESTADO = { vacio: 'Vacío', ocupado: 'Ocupado', desconocido: 'Estado por confirmar' };

function ValorOriginal({ fila }: { fila: FilaRevisionGeneral }) {
  const datos = Object.entries(fila.registro.datos);
  const originales = fila.registro.original;
  const celdas = datos.length ? datos : Object.entries(originales ?? {}).map(([k, v]) =>
    [k, v.t === 'vacio' ? '' : v.t === 'booleano' ? (v.v ? '1' : '0') : String(v.v)] as [string, string]);
  return <details className="rg-original">
    <summary>Consultar todas las columnas del Excel original</summary>
    <dl>
      {celdas.map(([columna, valor]) => <div key={columna}><dt>{columna}</dt><dd>{valor || '—'}</dd></div>)}
    </dl>
  </details>;
}

/**
 * Una única bandeja muy sencilla: el motor revisa, la persona valida.
 * No hay escrituras ni supuestas correcciones locales que se perderían al recargar.
 */
export default function RevisionGeneral() {
  const { db, campana } = useContexto();
  const fuente = useFuenteOficina();
  const resultado = useMemo(() => campana ? auditarRevisionGeneral(db, campana.id) : null, [db, campana?.id]);
  const [filtro, setFiltro] = useState<Filtro>('incidencias');
  const [busqueda, setBusqueda] = useState('');
  // Desde Categorización/Franquicias se llega ya filtrado (?it=IT2).
  const [parametros] = useSearchParams();
  const [itinerarioFiltro, setItinerarioFiltro] = useState(() => parametros.get('it')?.slice(0, 80) ?? '');
  const [seleccionado, setSeleccionado] = useState<string | null>(null);
  const [limite, setLimite] = useState(80);
  /** Conserva la secuencia original durante esta tanda, incluso tras resolver incidencias. */
  const [recorridoIds, setRecorridoIds] = useState<string[] | null>(null);
  const [reinicioFicha, setReinicioFicha] = useState(0);
  const [avisoGuardado, setAvisoGuardado] = useState('');
  /** Los borradores viven en la bandeja, no en la ficha desmontable al navegar. */
  const [borradores, setBorradores] = useState<Record<string, BorradorRevisionGeneral>>({});
  const [guardandoRegistro, setGuardandoRegistro] = useState(false);
  const [capacidad, setCapacidad] = useState<CapacidadRevisionGeneral>({ habilitada: false, motivo: 'Comprobando autorización…' });
  const [capacidadPortal, setCapacidadPortal] = useState<CapacidadRevisionGeneral>({ habilitada: false, motivo: 'Comprobando autorización…' });
  useEffect(() => {
    if (!fuente?.soloLectura || campana?.anio !== 2026) return;
    let vigente = true;
    void capacidadRevisionGeneral().then((r) => { if (vigente) setCapacidad(r); })
      .catch(() => { if (vigente) setCapacidad({ habilitada: false, motivo: 'No se ha podido verificar la autorización de guardado.' }); });
    void capacidadNumeroPortal().then((r) => { if (vigente) setCapacidadPortal(r); })
      .catch(() => { if (vigente) setCapacidadPortal({ habilitada: false, motivo: 'No se ha podido verificar la autorización de guardado.' }); });
    return () => { vigente = false; };
  }, [fuente?.soloLectura, campana?.id, campana?.anio]);
  if (!campana || !resultado) return null;

  const opciones = [
    { clave: 'incidencias' as const, etiqueta: 'Con incidencias', total: resultado.conIncidencias },
    { clave: 'corregidos' as const, etiqueta: 'Con corrección', total: resultado.filas.filter((f) => !!f.correccion).length },
    { clave: 'vacios' as const, etiqueta: 'Locales vacíos', total: resultado.filas.filter((f) => f.estado === 'vacio').length },
    { clave: 'ocupados' as const, etiqueta: 'Locales ocupados', total: resultado.filas.filter((f) => f.estado === 'ocupado').length },
  ];

  const itinerarios = [...new Set(resultado.filas.map((f) => f.itinerario))].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
  // Un ?it= que no existe no deja la bandeja vacía: se muestran todos.
  const itFiltro = itinerarios.includes(itinerarioFiltro) ? itinerarioFiltro : '';
  const texto = busqueda.trim().toLocaleLowerCase('es');
  const filtradas = resultado.filas.filter((f) =>
    (!itFiltro || f.itinerario === itFiltro)
    && (filtro === 'incidencias' ? f.incidencias.length > 0
      : filtro === 'corregidos' ? !!f.correccion
        : filtro === 'vacios' ? f.estado === 'vacio' : f.estado === 'ocupado')
    && (!texto || [f.direccion, f.numero, f.nombre, f.itinerario, f.archivo, String(f.registro.fila), ...f.incidencias.map((i) => i.titulo)]
      .join(' ').toLocaleLowerCase('es').includes(texto))
  );
  // Tras guardar, una fila deja de tener incidencias. Se conserva en el recorrido
  // para que «Anterior» permita consultarla; no se realiza otra petición al servidor.
  const porId = new Map(resultado.filas.map((fila) => [fila.id, fila]));
  const recorrido = recorridoIds
    ? recorridoIds.map((id) => porId.get(id)).filter((fila): fila is FilaRevisionGeneral => !!fila)
    : filtradas;
  const indice = Math.max(0, recorrido.findIndex((f) => f.id === seleccionado));
  const activa = recorrido[indice];
  const streetView = activa ? streetViewParaRevision(db, campana.id, activa) : null;
  const indicePendiente = recorrido.findIndex((fila, i) => i > indice && fila.incidencias.length > 0);
  const siguientePendiente = indicePendiente >= 0
    ? indicePendiente
    : recorrido.findIndex((fila, i) => i !== indice && fila.incidencias.length > 0);
  const pasar = (pos: number) => {
    if (guardandoRegistro || pos < 0 || pos >= recorrido.length) return;
    setSeleccionado(recorrido[pos].id);
    if (pos >= limite) setLimite(pos + 20);
    setReinicioFicha((n) => n + 1);
  };
  const reiniciarRecorrido = () => {
    if (guardandoRegistro) return;
    setSeleccionado(null);
    setRecorridoIds(null);
    setReinicioFicha((n) => n + 1);
    setLimite(80);
    setAvisoGuardado('');
  };
  const elegirFiltro = (f: Filtro) => {
    if (guardandoRegistro) return;
    setFiltro(f);
    reiniciarRecorrido();
  };
  const alGuardar = (cambio: CambioRevisionGeneralReal) => {
    if (!fuente || !activa) return;
    if (!fuente.aplicarCorreccionReal) throw new Error(
      'Esta sesión no admite actualización segura de correcciones.');
    // Fijar la secuencia ANTES de que la corrección quite una fila
    // del filtro «Con incidencias».
    if (!recorridoIds) setRecorridoIds(recorrido.map((f) => f.id));
    fuente.aplicarCorreccionReal(cambio);
    if (cambio.accion === 'numero' && activa.incidencias.some((i) => !INCIDENCIAS_DE_PORTAL.has(i.tipo))) {
      setSeleccionado(activa.id);
      setAvisoGuardado('Número guardado. Esta fila tiene además otra incidencia por revisar.');
      setReinicioFicha((n) => n + 1);
      return;
    }
    actualizarBorrador(activa.id, null);
    if (cambio.accion === 'deshacer') {
      setSeleccionado(activa.id);
      setAvisoGuardado('Corrección deshecha. Se recuperó el estado anterior y puedes revisarlo.');
      setReinicioFicha((n) => n + 1);
      return;
    }
    const pendientePosterior = recorrido.slice(indice + 1).find((f) => f.incidencias.length > 0);
    const siguiente = pendientePosterior ?? recorrido.slice(0, indice).find((f) => f.incidencias.length > 0);
    if (siguiente) {
      setSeleccionado(siguiente.id);
      const nuevaPos = recorrido.findIndex((f) => f.id === siguiente.id);
      if (nuevaPos >= limite) setLimite(nuevaPos + 20);
      setAvisoGuardado(pendientePosterior
        ? 'Guardado correctamente. Siguiente incidencia preparada.'
        : 'Guardado correctamente. Continuamos con una incidencia anterior pendiente.');
    } else {
      setSeleccionado(activa.id);
      setAvisoGuardado('Guardado. Has llegado al final de esta tanda. Puedes volver a las filas anteriores.');
    }
    setReinicioFicha((n) => n + 1);
  };
  // El número se corrige aparte: si es lo único que falla, no se pide además vacío/ocupado y metros.
  const corrigePortal = !!activa && (activa.incidencias.some((i) => INCIDENCIAS_DE_PORTAL.has(i.tipo)) || !!activa.correccion?.valores.numero);
  const corrigeEstado = !!activa && (activa.incidencias.some((i) => !INCIDENCIAS_DE_PORTAL.has(i.tipo))
    || Object.keys(activa.correccion?.valores ?? {}).some((k) => k !== 'numero'));
  const auditadas = new Set(resultado.filas.map((f) => f.id));
  const otrasSinLocal = filasSinLocal(db, campana.id).filter((r) => !auditadas.has(r.id)).length;
  const actualizarBorrador = (id: string, borrador: BorradorRevisionGeneral | null) => {
    setBorradores((anteriores) => {
      const nuevos = { ...anteriores };
      if (borrador) nuevos[id] = borrador;
      else delete nuevos[id];
      return nuevos;
    });
  };

  return <main className="pagina rg-pagina">
    <div className="pagina-cab">
      <div>
        <Link to="/oficina" className="btn s fantasma" aria-disabled={guardandoRegistro}
          onClick={(e) => { if (guardandoRegistro) e.preventDefault(); }}><ChevronLeft size={14} /> Volver a Oficina</Link>
        <div className="rotulo" style={{ marginTop: 14 }}>Oficina · {campana.nombre} · Fase 1</div>
        <h1>Revisión general</h1>
        <p>La aplicación detecta las incidencias. Revisa los datos directamente, guarda y continúa con la siguiente; puedes volver atrás.</p>
      </div>
    </div>

    {avisoGuardado && <p className="rg-previa ok" role="status">{avisoGuardado}</p>}
    {Object.keys(borradores).length > 0 && <p className="rg-borradores" role="status">
      {Object.keys(borradores).length} ficha(s) con cambios pendientes de guardar. Los borradores se conservan mientras recorres las fichas en esta pantalla.
    </p>}
    <div className="rg-resumen" role="status">
      <span><b>{resultado.examinadas}</b> registros comprobados</span>
      <span className={resultado.conIncidencias ? 'rg-alerta' : ''}><b>{resultado.conIncidencias}</b> con incidencias</span>
      <span><b>{resultado.sinIncidencias}</b> sin incidencias detectadas</span>
    </div>
    <p className="rg-aviso">Comprobación de coherencia, no validación definitiva. Los avisos pueden solaparse en una fila. Las correcciones se guardan por separado, únicamente con autorización y respaldo verificables; nunca se reescribe el Excel original.</p>

    <div className="rg-controles">
      <div className="rg-filtros" role="group" aria-label="Filtrar revisión general">
        {opciones.map((op) => <button key={op.clave} type="button"
          className={filtro === op.clave ? 'btn s primario' : 'btn s'}
          aria-pressed={filtro === op.clave} disabled={guardandoRegistro} onClick={() => elegirFiltro(op.clave)}>
          {op.etiqueta} <b>{op.total}</b>
        </button>)}
      </div>
      {itinerarios.length > 1 && <select className="input rg-itinerario" aria-label="Filtrar por itinerario"
        disabled={guardandoRegistro} value={itFiltro}
        onChange={(e) => { setItinerarioFiltro(e.target.value); reiniciarRecorrido(); }}>
        <option value="">Todos los itinerarios</option>
        {itinerarios.map((codigo) => <option key={codigo} value={codigo}>{codigo} · {resultado.filas.filter((f) => f.itinerario === codigo && f.incidencias.length).length} con incidencias</option>)}
      </select>}
      <label className="rg-buscador"><Search size={15} /><input aria-label="Buscar por calle, negocio, itinerario o fila" placeholder="Buscar calle, negocio o fila…"
        value={busqueda} disabled={guardandoRegistro}
        onChange={(e) => { setBusqueda(e.target.value); reiniciarRecorrido(); }} /></label>
    </div>

    {otrasSinLocal > 0 && <p className="rg-aviso">Además, {otrasSinLocal} fila(s) del censo importado de esta campaña no tienen local asociado. <Link to="/oficina/sin-local">Consultarlas</Link></p>}
    {resultado.examinadas === 0 && <div className="t-info">No hay filas de Excel confirmadas en esta campaña. La revisión comenzará cuando se incorporen sus itinerarios.</div>}
    {resultado.examinadas > 0 && <div className="rg-doscolumnas">
      <section className="rg-listado" aria-label="Registros para revisar">
        <div className="rg-listado-cab">
          {recorridoIds && filtro === 'incidencias'
            ? `${recorrido.filter((f) => f.incidencias.length > 0).length} pendientes · ${recorrido.filter((f) => f.incidencias.length === 0).length} revisadas en esta tanda`
            : `${filtradas.length} filas en esta vista`}
        </div>
        {recorrido.slice(0, limite).map((f) => <button key={f.id} type="button"
          className={`rg-fila ${activa?.id === f.id ? 'seleccionada' : ''}`}
          aria-pressed={activa?.id === f.id} disabled={guardandoRegistro}
          onClick={() => { setSeleccionado(f.id); setReinicioFicha((n) => n + 1); }}>
          <span className="rg-fila-arriba"><b>{f.nombre || (f.estado === 'vacio' ? 'Local vacío' : 'Sin nombre')}</b>
            <span className="rg-etiquetas">
              {borradores[f.id] && <span className="rg-chip-borrador">Sin guardar</span>}
              <span className={f.incidencias.length ? 'rg-chip-alerta' : 'rg-chip-ok'}>{f.incidencias.length ? `${f.incidencias.length} aviso(s)` : 'Sin incidencias'}</span>
            </span></span>
          <span className="rg-fila-abajo">{f.direccion}, {f.numero} · {f.itinerario} · fila {f.registro.fila}</span>
        </button>)}
        {recorrido.length === 0 && <div className="t-info">No hay registros con estos filtros.</div>}
        {recorrido.length > limite && <button className="btn s rg-mas" disabled={guardandoRegistro} onClick={() => setLimite((v) => v + 80)}>
          Mostrar más ({recorrido.length - limite} restantes)
        </button>}
      </section>

      <section className="rg-detalle" aria-label="Detalle de la revisión">
        {activa ? <>
          <div className="rg-detalle-cab">
            <div><small>{activa.itinerario} · Fila {activa.registro.fila} · {TEXTO_ESTADO[activa.estado]}{activa.correccion ? ' · Corrección registrada' : ''}</small>
              <h2>{activa.nombre || (activa.estado === 'vacio' ? 'Local vacío' : 'Nombre sin consignar')}</h2>
              <p>{activa.direccion}, {activa.numero}</p>
              {streetView && <div className="rg-streetview">
                <a className="btn s rg-streetview-enlace" href={streetView.url}
                  target="_blank" rel="noopener noreferrer"
                  aria-label={streetView.precision === 'verificada'
                    ? 'Abrir panorama de Street View próximo al local'
                    : 'Abrir Street View aproximado de la calle'}>
                  <Camera size={15} /> Ver Street View <ExternalLink size={13} />
                </a>
                <small className="rg-streetview-aviso">{streetView.aviso}</small>
              </div>}
            </div>
            <div className="rg-paginacion">
              <button className="btn s icono" aria-label="Registro anterior" onClick={() => pasar(indice - 1)} disabled={guardandoRegistro || indice === 0}><ChevronLeft size={15} /></button>
              <span>{indice + 1} / {recorrido.length}</span>
              <button className="btn s icono" aria-label="Registro siguiente" onClick={() => pasar(indice + 1)} disabled={guardandoRegistro || indice === recorrido.length - 1}><ChevronRight size={15} /></button>
            </div>
          </div>
          {siguientePendiente >= 0 && <div className="rg-siguiente-pendiente">
            <button type="button" className="btn s" disabled={guardandoRegistro}
              onClick={() => pasar(siguientePendiente)}>
              Siguiente con incidencias <ChevronRight size={14} />
            </button>
          </div>}
          {activa.incidencias.length ? <div className="rg-incidencias">
            {activa.incidencias.map((inc) => <div className="rg-incidencia" key={inc.tipo}>
              <AlertTriangle size={17} /><div><b>{inc.titulo}</b><p>{inc.detalle}</p></div>
            </div>)}
          </div> : <div className="rg-sin-inc"><CheckCircle2 size={17} /> No se han detectado contradicciones en esta fila.</div>}
          {fuente?.soloLectura && campana.anio === 2026
            && corrigePortal && (
            <CorregirNumeroPortal key={`portal-${activa.id}-${reinicioFicha}`} fila={activa}
              capacidad={capacidadPortal} version={fuente.versionReal} bloqueado={guardandoRegistro}
              onGuardada={alGuardar} onGuardandoChange={setGuardandoRegistro} />
          )}
          {fuente?.soloLectura && campana.anio === 2026
            && corrigeEstado && (
            <CorregirRevisionGeneral key={`${activa.id}-${reinicioFicha}`}
              fila={activa} habilitada={capacidad.habilitada}
              version={fuente.versionReal} motivoBloqueo={capacidad.motivo}
              borrador={borradores[activa.id]}
              onBorradorChange={(borrador) => actualizarBorrador(activa.id, borrador)}
              onGuardandoChange={setGuardandoRegistro}
              onCancelar={() => setReinicioFicha((n) => n + 1)}
              onGuardada={alGuardar}
            />
          )}
          <ValorOriginal fila={activa} />
          <p className="rg-origen">Origen: {activa.archivo} · fila {activa.registro.fila}. Los datos permanecen intactos.</p>
        </> : <p className="muted">Selecciona una fila para ver su comprobación.</p>}
      </section>
    </div>}
  </main>;
}
