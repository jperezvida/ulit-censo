import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft, Check, ChevronLeft, ChevronRight, CircleSlash, DoorOpen, Download, Flag, MessageSquareText, PencilLine, Phone, Plus, Ruler, Search, Send, Share2,
  Store, Trash2, Undo2, Upload, X,
} from 'lucide-react';
import '../../styles/apie.css';
import { useContexto } from '../../store/contexto';
import {
  GRUPOS_CATEGORIA, RESULTADO_TXT, anadirNuevo, anotar, notaDe, borrarNuevo, buscarCategorias, buscarEnSesion, corregir, csvSesion, desmarcar, editarNuevo, filasCalle, filasDe, ladoDe, ladosDe,
  leerSesion, marcar, marcarExportado, numeroSugerido, progreso, terminarCalle,
  type Categoria, type DatosNuevo, type Encontrado, type Fila, type ItemCalle, type Lado, type Marca, type Nuevo, type Resultado, type SesionCalle,
} from '../../domain/aPieDeCalle';
import { cargarSesion, guardarSesion, pedirGuardadoPersistente } from '../../store/sesionCalle';
import { useFuenteOficina } from '../../store/fuenteOficina';
import { itinerarioEnOficina } from '../../domain/calleAOficina';
import { descargar } from '../espacios/Respaldo';
import { leerTexto } from '../espacios/leerArchivo';
import { PasarAOficina, puedePasarCalle } from './PasarAOficina';

/**
 * «A pie de calle»: la lista de la profase en el móvil. Un toque para «Está», otro para «No está» (y qué hay
 * ahora), «+» para anotar negocios y locales vacíos nuevos. Todo se guarda en este móvil al momento. Al acabar,
 * la coordinación lo pasa a Oficina desde aquí; el resto del equipo lo envía como archivo.
 */
export default function APieDeCalle() {
  const { itId = '' } = useParams();
  const { db, campana } = useContexto();
  const campanaId = campana?.id ?? '';
  const [sesion, setSesion] = useState<SesionCalle | null>(() => (campanaId ? cargarSesion(campanaId, itId) : null));
  const [guardado, setGuardado] = useState<'ok' | 'error'>('ok');
  const historial = useRef<SesionCalle[]>([]);
  const [aviso, setAviso] = useState<{ texto: string; deshacer: boolean } | null>(null);
  const [hoja, setHoja] = useState<HojaTipo | null>(null);

  const raiz = useRef<HTMLDivElement>(null);
  /** La aplicación desplaza su contenido (no la ventana): se sube al principio de la pantalla. */
  const subir = () => raiz.current?.scrollIntoView?.({ block: 'start' });
  useEffect(() => {
    pedirGuardadoPersistente();
    subir();
    document.body.classList.add('ap-en-calle');
    return () => document.body.classList.remove('ap-en-calle');
  }, []);
  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAviso(null), 5000);
    return () => clearTimeout(t);
  }, [aviso]);

  const calles = useMemo(() => (sesion ? [...sesion.calles].sort((a, b) => a.orden - b.orden) : []), [sesion]);
  const [calleId, setCalleId] = useState<string>(() => {
    if (!sesion) return '';
    const orden = [...sesion.calles].sort((a, b) => a.orden - b.orden);
    return (orden.find((c) => !sesion.callesTerminadas.includes(c.calleId)) ?? orden[0])?.calleId ?? '';
  });
  const lados = useMemo(() => (sesion && calleId ? ladosDe(sesion, calleId) : []), [sesion, calleId]);
  const [lado, setLado] = useState<Lado>('impar');
  /** «lado»: separando impares y pares; «todos»: listado completo de la calle. Se recuerda en el móvil. */
  const [modo, setModo] = useState<Modo>(() => leerModo());
  useEffect(() => { if (lados.length && !lados.includes(lado)) setLado(lados[0]); }, [lados, lado]);
  const [buscando, setBuscando] = useState(false);

  /** Tarjeta a la que hay que volver tras cambiar de vista, y tarjeta a resaltar (búsqueda o recién guardada). */
  const [ancla, setAncla] = useState<{ clave: string; numero: number | null } | null>(null);
  const [destino, setDestino] = useState<string | null>(null);
  const tarjetas = () => [...(raiz.current?.querySelectorAll<HTMLElement>('[data-clave]') ?? [])];
  const anclaVisible = () => {
    const tope = raiz.current?.querySelector('.ap-cab')?.getBoundingClientRect().bottom ?? 0;
    const el = tarjetas().find((t) => t.getBoundingClientRect().bottom > tope + 4);
    return el ? { clave: el.dataset.clave ?? '', numero: el.dataset.num ? Number(el.dataset.num) : null } : null;
  };
  const cambiarVista = (m: Modo, l?: Lado) => {
    const a = anclaVisible();
    setModo(m);
    guardarModo(m);
    if (l) setLado(l);
    if (a) setAncla(a);
  };
  useLayoutEffect(() => {
    if (!ancla) return;
    const ts = tarjetas();
    // La misma tarjeta si sigue a la vista; si no (otra acera), la de número más cercano.
    const el = ts.find((t) => t.dataset.clave === ancla.clave)
      ?? (ancla.numero === null ? undefined : [...ts].filter((t) => t.dataset.num).sort((a, b) => Math.abs(Number(a.dataset.num) - ancla.numero!) - Math.abs(Number(b.dataset.num) - ancla.numero!))[0]);
    el?.scrollIntoView?.({ block: 'start' });
    setAncla(null);
  }, [ancla]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!destino) return;
    const el = tarjetas().find((t) => t.dataset.clave === destino);
    setDestino(null);
    if (!el) return;
    el.scrollIntoView?.({ block: 'center' });
    el.classList.add('ap-destacada');
    setTimeout(() => el.classList.remove('ap-destacada'), 1600);
  }, [destino, sesion, modo, lado, calleId]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Lleva a una tarjeta: su calle, su acera (si se separan) y la resalta. */
  const irA = (clave: string, calleDestino: string, numero: number | null) => {
    if (calleDestino !== calleId) setCalleId(calleDestino);
    if (modo === 'lado') setLado(ladoDe(numero));
    setDestino(clave);
  };

  const actualRef = useRef(sesion);
  actualRef.current = sesion;
  const aplicar = useCallback((nueva: SesionCalle, texto: string) => {
    const actual = actualRef.current;
    if (!actual || nueva === actual) return;
    historial.current = [...historial.current.slice(-49), actual];
    actualRef.current = nueva;
    setGuardado(guardarSesion(nueva) ? 'ok' : 'error');
    setSesion(nueva);
    setAviso({ texto, deshacer: true });
  }, []);

  const deshacer = () => {
    const previa = historial.current.pop();
    if (!previa) return;
    actualRef.current = previa;
    setGuardado(guardarSesion(previa) ? 'ok' : 'error');
    setSesion(previa);
    setAviso({ texto: 'Deshecho', deshacer: false });
  };

  if (!campana || !sesion) {
    return (
      <div className="ap">
        <div className="ap-vacio">
          <Store size={28} />
          <p><b>Todavía no se ha empezado este itinerario en este móvil.</b></p>
          <p>Prepare la salida y pulse «Empezar en la calle».</p>
          <Link className="btn primario" to={`/salida/${itId}`}>Preparar la salida</Link>
        </div>
      </div>
    );
  }

  const ahora = () => new Date().toISOString();
  const i = calles.findIndex((c) => c.calleId === calleId);
  const calle = calles[i];
  const filas = calle ? (modo === 'todos' ? filasCalle(sesion, calle.calleId) : filasDe(sesion, calle.calleId, lado)) : [];
  const pCalle = progreso(sesion, calleId);
  const pTotal = progreso(sesion);
  const terminada = sesion.callesTerminadas.includes(calleId);
  const sinEnviar = !sesion.exportado || sesion.exportado < sesion.actualizado;
  const ir = (d: -1 | 1) => { const c = calles[i + d]; if (c) { setCalleId(c.calleId); subir(); } };
  const cuantos = (l: Lado) => filasDe(sesion, calleId, l).length;

  return (
    <div className="ap" ref={raiz}>
      <header className={`ap-cab ${buscando ? 'buscando' : ''}`}>
        {buscando ? (
          <Buscador sesion={sesion} cerrar={() => setBuscando(false)}
            elegir={(e) => { setBuscando(false); irA(e.clave, e.calleId, e.numero); }} />
        ) : (
          <div className="ap-cab-fila">
            <Link to={`/salida/${itId}`} className="ap-icono" aria-label="Volver a preparar la salida"><ArrowLeft size={20} /></Link>
            <div className="ap-titulo">
              <b className="ap-calle-txt">{calle?.nombre ?? '—'}</b>
              <span className="ap-sub-cab">
                {guardado === 'ok'
                  ? <span className="ap-ok" role="status"><Check size={13} strokeWidth={3} aria-hidden /><span className="sr">Guardado en este móvil</span></span>
                  : <span className="ap-guardado error" role="status">No se ha podido guardar: descargue una copia</span>}
                <span className="ap-sub-txt">{sesion.codigo} · Calle {i + 1}/{calles.length}{terminada ? ' · terminada' : ''} · {pCalle.revisados}/{pCalle.total} revisados</span>
              </span>
            </div>
            <button className="ap-icono" onClick={() => setBuscando(true)} aria-label="Buscar un local"><Search size={20} /></button>
            <button className="ap-icono" onClick={deshacer} disabled={!historial.current.length} aria-label="Deshacer"><Undo2 size={20} /></button>
            <button className={`ap-icono ${sinEnviar ? 'aviso' : ''}`} onClick={() => setHoja({ tipo: 'oficina' })} aria-label="Enviar a la oficina"><Send size={20} /></button>
          </div>
        )}
        <div className="ap-nav">
          <button className="ap-icono" onClick={() => ir(-1)} disabled={i <= 0} aria-label="Calle anterior"><ChevronLeft size={22} /></button>
          <div className="ap-lados" role="tablist" aria-label="Acera">
            {lados.map((l) => (
              <button key={l} role="tab" aria-selected={modo === 'lado' && lado === l} className={modo === 'lado' && lado === l ? 'on' : ''}
                aria-label={`${LADO_TXT[l]} (${cuantos(l)})`} onClick={() => cambiarVista('lado', l)}>
                {LADO_CORTO[l]} <span>{cuantos(l)}</span>
              </button>
            ))}
            <button role="tab" aria-selected={modo === 'todos'} className={modo === 'todos' ? 'on' : ''}
              aria-label={`Todos, listado completo (${calle ? filasCalle(sesion, calle.calleId).length : 0})`} onClick={() => cambiarVista('todos')}>
              Todos <span>{calle ? filasCalle(sesion, calle.calleId).length : 0}</span>
            </button>
          </div>
          <button className="ap-icono" onClick={() => ir(1)} disabled={i >= calles.length - 1} aria-label="Calle siguiente"><ChevronRight size={22} /></button>
        </div>
        <div className="ap-barra" role="progressbar" aria-label="Revisados en esta calle" aria-valuemin={0} aria-valuemax={pCalle.total} aria-valuenow={pCalle.revisados}>
          <i style={{ width: `${pCalle.total ? (100 * pCalle.revisados) / pCalle.total : 100}%` }} />
        </div>
      </header>

      {itinerarioEnOficina(db, campanaId, itId) && <p className="ap-entregado" role="note">{sesion.codigo} ya está en Oficina: lo que anotes ahora solo queda en este móvil.</p>}
      <ol className="ap-lista" aria-label={`${calle?.nombre ?? ''} · ${modo === 'todos' ? 'Todos' : LADO_TXT[lado]}`}>
        {filas.length === 0 && <li className="ap-nada">No hay nada previsto {modo === 'todos' ? 'en esta calle' : 'en esta acera'}. Anote lo que vea con los botones de abajo.</li>}
        {filas.map((f) => f.clase === 'item'
          ? <TarjetaItem key={f.item.id} fila={f} nota={notaDe(sesion, f.item.id)} anotar={() => setHoja({ tipo: 'nota', item: f.item })}
              esta={() => aplicar(marcar(sesion, f.item.id, { tipo: 'esta' }, ahora()), `«${f.item.nombre}»: está`)}
              noEsta={() => setHoja({ tipo: 'no-esta', item: f.item })}
              cambiar={() => aplicar(desmarcar(sesion, f.item.id, ahora()), `«${f.item.nombre}»: pendiente otra vez`)}
              corregir={() => setHoja({ tipo: 'corregir', item: f.item, marca: f.marca })} />
          : <TarjetaNuevo key={f.nuevo.id} nuevo={f.nuevo} editar={() => setHoja({ tipo: f.nuevo.tipo === 'vacio' ? 'nuevo-vacio' : 'nuevo-negocio', nuevo: f.nuevo })} />)}
      </ol>

      <div className="ap-fin">
        {terminada
          ? <button className="btn" onClick={() => aplicar(terminarCalle(sesion, calleId, false, ahora()), 'Calle reabierta')}>Reabrir esta calle</button>
          : <button className="btn primario ap-grande" onClick={() => { aplicar(terminarCalle(sesion, calleId, true, ahora()), `${calle?.nombre} terminada`); ir(1); }}>
              <Flag size={18} /> Terminar calle{i < calles.length - 1 ? ' y pasar a la siguiente' : ''}
            </button>}
        {!terminada && pCalle.pendientes > 0 && <p className="ap-nota">Quedan {pCalle.pendientes} sin revisar en esta calle (en todas sus aceras).</p>}
        <p className="ap-nota">Itinerario: {pTotal.revisados} de {pTotal.total} revisados · {pTotal.nuevos} anotados nuevos.</p>
      </div>

      <div className="ap-barra-inf">
        <button className="ap-anadir" onClick={() => setHoja({ tipo: 'nuevo-negocio' })}><Plus size={20} /> Negocio nuevo</button>
        <button className="ap-anadir vacio" onClick={() => setHoja({ tipo: 'nuevo-vacio' })}><DoorOpen size={20} /> Local vacío</button>
      </div>

      {aviso && (
        <div className="ap-aviso" role="status">
          <span>{aviso.texto}</span>
          {aviso.deshacer && <button onClick={deshacer}>Deshacer</button>}
        </div>
      )}

      {hoja && (
        <Hoja cerrar={() => setHoja(null)} titulo={tituloHoja(hoja)}>
          <ContenidoHoja hoja={hoja} sesion={sesion} calleId={calleId} lado={modo === 'todos' ? 'todos' : lado} cerrar={() => setHoja(null)} setHoja={setHoja} irA={(clave, n) => irA(clave, calleId, n)}
            aplicar={aplicar} ahora={ahora} restaurar={(s) => { aplicar(s, 'Copia restaurada'); setCalleId(s.calles[0]?.calleId ?? ''); }} />
        </Hoja>
      )}
    </div>
  );
}

const LADO_TXT: Record<Lado, string> = { impar: 'Impares', par: 'Pares', 'sin-numero': 'Sin número' };
const LADO_CORTO: Record<Lado, string> = { impar: 'Impares', par: 'Pares', 'sin-numero': 'S/n' };

type Modo = 'lado' | 'todos';
const CLAVE_MODO = 'ulit:a-pie-de-calle:modo';
function leerModo(): Modo {
  try { return localStorage.getItem(CLAVE_MODO) === 'todos' ? 'todos' : 'lado'; } catch { return 'lado'; }
}
function guardarModo(m: Modo): void {
  try { localStorage.setItem(CLAVE_MODO, m); } catch { /* sin almacenamiento: solo se pierde la preferencia */ }
}

const ESTADO_TXT: Record<Encontrado['estado'], string> = {
  pendiente: 'Pendiente', esta: 'Está', otro: 'Ahora es otro', vacio: 'Vacío', 'no-existe': 'No existe', nuevo: 'Nuevo', 'nuevo-vacio': 'Vacío nuevo',
};

/** Búsqueda en todo el itinerario: ocupa la fila de la cabecera solo mientras se usa. */
function Buscador({ sesion, elegir, cerrar }: { sesion: SesionCalle; elegir: (e: Encontrado) => void; cerrar: () => void }) {
  const [q, setQ] = useState('');
  const res = useMemo(() => buscarEnSesion(sesion, q), [sesion, q]);
  return (
    <div className="ap-buscador">
      <div className="ap-buscador-fila">
        <div className="ap-buscador-campo">
          <Search size={18} aria-hidden />
          <input autoFocus type="search" enterKeyHint="search" placeholder="Nombre o número" aria-label="Buscar un local"
            value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') cerrar(); }} />
        </div>
        <button className="ap-icono" onClick={cerrar} aria-label="Cerrar búsqueda"><X size={20} /></button>
      </div>
      {q.trim() && (
        <ul className="ap-resultados" aria-label="Resultados de la búsqueda">
          {res.length === 0 && <li className="ap-nada">Nada con «{q.trim()}» en este itinerario.</li>}
          {res.map((e) => (
            <li key={e.clave}>
              <button onClick={() => elegir(e)} data-estado={e.estado}>
                <span className="ap-num mini">{numeroTxt(e.numero)}</span>
                <span className="ap-res-txt"><b>{e.nombre}</b><small>{e.calle} · {ESTADO_TXT[e.estado]}</small></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type HojaTipo =
  | { tipo: 'no-esta'; item: ItemCalle }
  | { tipo: 'otro'; item: ItemCalle }
  | { tipo: 'vacio'; item: ItemCalle }
  | { tipo: 'corregir'; item: ItemCalle; marca?: Marca }
  | { tipo: 'nota'; item: ItemCalle }
  | { tipo: 'nuevo-negocio'; nuevo?: Nuevo }
  | { tipo: 'nuevo-vacio'; nuevo?: Nuevo }
  | { tipo: 'oficina' };

const tituloHoja = (h: HojaTipo) => {
  switch (h.tipo) {
    case 'no-esta': return `«${h.item.nombre}» no está. ¿Qué hay?`;
    case 'otro': return 'Ahora hay otro negocio';
    case 'vacio': return 'Local vacío';
    case 'corregir': return `Corregir «${h.item.nombre}»`;
    case 'nota': return `Nota de «${h.item.nombre}»`;
    case 'nuevo-negocio': return h.nuevo ? 'Editar negocio nuevo' : 'Negocio nuevo';
    case 'nuevo-vacio': return h.nuevo ? 'Editar local vacío' : 'Local vacío nuevo';
    case 'oficina': return 'Enviar a la oficina';
  }
};

const numeroTxt = (n: number | null, sufijo = '') => (n === null ? 's/n' : `${n}${sufijo}`);

function TarjetaItem({ fila, nota, anotar: abrirNota, esta, noEsta, cambiar, corregir: abrirCorregir }: { fila: Extract<Fila, { clase: 'item' }>; nota?: string; anotar: () => void; esta: () => void; noEsta: () => void; cambiar: () => void; corregir: () => void }) {
  const { item, marca, numero } = fila;
  const r = marca?.resultado;
  const nombre = marca?.correccion?.nombre ?? item.nombre;
  const categoria = marca?.correccion?.categoria?.nombre ?? item.categoria;
  const portal = numeroTxt(numero, marca?.correccion?.numero !== undefined ? undefined : item.sufijo);
  const botonNota = <button className="ap-mini" onClick={abrirNota} aria-label={`Nota de ${nombre}`}><MessageSquareText size={15} /> Nota</button>;
  return (
    <li className={`ap-tarjeta ${r ? `r-${r.tipo}` : 'pendiente'}`} data-clave={item.id} data-num={numero ?? undefined}>
      <div className="ap-num" aria-label={`Número ${portal}`}>{portal}</div>
      <div className="ap-cuerpo">
        <div className="ap-nombre">
          <b className={r && r.tipo !== 'esta' ? 'tachado' : ''}>{nombre}</b>
          {item.marca && item.marca.trim().toLowerCase() !== nombre.trim().toLowerCase() && <span className="ap-marca">{item.marca}</span>}
        </div>
        <div className="ap-sub">
          {categoria && <span>{categoria}</span>}
          {item.situacion === 'vacio-anterior' && <span className="ap-etq">Vacío en el censo anterior</span>}
          {item.situacion === 'sin-rastro' && <span className="ap-etq">Del censo anterior</span>}
          {item.dudoso && <span className="ap-etq dudoso">Ubicación dudosa</span>}
          {!r && botonNota}
        </div>
        {nota && <p className="ap-nota-local">{nota}</p>}
        {r ? (
          <div className="ap-hecho">
            <span className="ap-estado">{r.tipo === 'esta' ? <Check size={16} /> : r.tipo === 'vacio' ? <DoorOpen size={16} /> : r.tipo === 'otro' ? <Store size={16} /> : <CircleSlash size={16} />} <span>{r.tipo === 'esta' ? RESULTADO_TXT.esta : resumenResultado(r)}{marca?.correccion ? ' (corregido)' : ''}</span></span>
            <span className="ap-acciones">
              {botonNota}
              {r.tipo === 'esta' && <button className="ap-mini" onClick={abrirCorregir} aria-label={`Corregir ${nombre}`}><PencilLine size={15} /> Corregir</button>}
              <button className="ap-mini" onClick={cambiar} aria-label={`Cambiar ${nombre}`}><Undo2 size={15} /> Cambiar</button>
            </span>
          </div>
        ) : (
          <div className="ap-botones">
            <button className="ap-si" onClick={esta} aria-label={`Está: ${item.nombre}`}><Check size={22} /> Está</button>
            <button className="ap-no" onClick={noEsta} aria-label={`No está: ${item.nombre}`}><X size={22} /> No está</button>
          </div>
        )}
      </div>
    </li>
  );
}

function resumenResultado(r: Resultado): string {
  if (r.tipo === 'otro') return `Ahora: ${r.nombre}${r.categoria ? ` · ${r.categoria.nombre}` : ''}${r.telefono ? ` · ${r.telefono}` : ''}`;
  if (r.tipo === 'vacio') return ['Vacío', r.fachadaM ? `${fmtNum(r.fachadaM)} m de fachada` : '', r.superficieM2 ? `${fmtNum(r.superficieM2)} m²` : '', r.refCatastral ? `Catastro ${r.refCatastral}` : ''].filter(Boolean).join(' · ');
  if (r.tipo === 'no-existe') return 'No existe: se quitará de la lista';
  return '';
}
const fmtNum = (n: number) => n.toLocaleString('es-ES', { maximumFractionDigits: 1 });

function TarjetaNuevo({ nuevo, editar }: { nuevo: Nuevo; editar: () => void }) {
  return (
    <li className={`ap-tarjeta nuevo ${nuevo.tipo}`} data-clave={nuevo.id} data-num={nuevo.numero ?? undefined}>
      <div className="ap-num">{numeroTxt(nuevo.numero)}</div>
      <div className="ap-cuerpo">
        <div className="ap-nombre"><b>{nuevo.tipo === 'vacio' ? 'Local vacío' : nuevo.nombre}</b> <span className="ap-etq nuevo">Nuevo</span></div>
        <div className="ap-sub">
          {nuevo.categoria && <span>{nuevo.categoria.nombre}</span>}
          {nuevo.telefono && <span><Phone size={12} /> {nuevo.telefono}</span>}
          {nuevo.fachadaM && <span><Ruler size={12} /> {fmtNum(nuevo.fachadaM)} m</span>}
          {nuevo.superficieM2 && <span>{fmtNum(nuevo.superficieM2)} m²</span>}
          {nuevo.refCatastral && <span>Catastro {nuevo.refCatastral}</span>}
        </div>
        {nuevo.nota && <p className="ap-nota-local">{nuevo.nota}</p>}
        <div className="ap-hecho"><button className="ap-mini" onClick={editar} aria-label={`Editar ${nuevo.nombre ?? 'local vacío'} ${numeroTxt(nuevo.numero)}`}><PencilLine size={15} /> Editar</button></div>
      </div>
    </li>
  );
}

function Hoja({ titulo, cerrar, children }: { titulo: string; cerrar: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const alCerrar = useRef(cerrar);
  alCerrar.current = cerrar;
  // Solo al abrir: si se repitiera al redibujar la pantalla, el cursor saltaría al primer campo mientras se escribe.
  useEffect(() => {
    const anterior = document.activeElement as HTMLElement | null;
    const t = setTimeout(() => ref.current?.querySelector<HTMLElement>('input, button.ap-opcion, button.btn')?.focus(), 30);
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') alCerrar.current(); };
    document.addEventListener('keydown', tecla);
    return () => { clearTimeout(t); document.removeEventListener('keydown', tecla); anterior?.focus?.(); };
  }, []);
  return (
    <div className="ap-velo" onClick={(e) => { if (e.target === e.currentTarget) cerrar(); }}>
      <div className="ap-hoja" role="dialog" aria-modal="true" aria-label={titulo} ref={ref}>
        <div className="ap-hoja-cab"><h2>{titulo}</h2><button className="ap-icono" onClick={cerrar} aria-label="Cerrar"><X size={20} /></button></div>
        {children}
      </div>
    </div>
  );
}

interface PropsContenido {
  hoja: HojaTipo; sesion: SesionCalle; calleId: string; lado: Lado | 'todos'; cerrar: () => void; setHoja: (h: HojaTipo) => void;
  aplicar: (s: SesionCalle, texto: string) => void; ahora: () => string; restaurar: (s: SesionCalle) => void;
  /** Lleva a la tarjeta guardada (cambia de acera si hace falta) y la resalta. */
  irA: (clave: string, numero: number | null) => void;
}

function ContenidoHoja({ hoja, sesion, calleId, lado, cerrar, setHoja, aplicar, ahora, restaurar, irA }: PropsContenido) {
  switch (hoja.tipo) {
    case 'no-esta': {
      const { item } = hoja;
      return (
        <div className="ap-opciones">
          <button className="ap-opcion" onClick={() => setHoja({ tipo: 'otro', item })}><Store size={22} /><span><b>Ahora es otro negocio</b><small>Anotar su nombre y, si quiere, su categoría</small></span></button>
          <button className="ap-opcion" onClick={() => setHoja({ tipo: 'vacio', item })}><DoorOpen size={22} /><span><b>Local vacío</b><small>Con metros de fachada y catastro (opcional)</small></span></button>
          <button className="ap-opcion peligro" onClick={() => { aplicar(marcar(sesion, item.id, { tipo: 'no-existe' }, ahora()), `«${item.nombre}»: no existe`); cerrar(); }}><Trash2 size={22} /><span><b>No existe / borrar</b><small>No es un local o no está en esta calle</small></span></button>
        </div>
      );
    }
    case 'otro':
      return <FormNegocio conNumero={false} guardarTxt="Guardar" inicial={{ nota: notaDe(sesion, hoja.item.id) }} onGuardar={(d) => {
        const s = marcar(sesion, hoja.item.id, { tipo: 'otro', nombre: d.nombre ?? '', categoria: d.categoria, telefono: d.telefono }, ahora());
        if (s === sesion) return false;
        aplicar(anotar(s, hoja.item.id, d.nota ?? '', ahora()), `Nº ${numeroTxt(hoja.item.numero)}: ahora ${d.nombre}`); cerrar(); return true;
      }} />;
    case 'vacio':
      return <FormVacio conNumero={false} inicial={{ fachadaM: hoja.item.metrosPrevios, nota: notaDe(sesion, hoja.item.id) }} onGuardar={(d) => {
        const s = marcar(sesion, hoja.item.id, { tipo: 'vacio', fachadaM: d.fachadaM, superficieM2: d.superficieM2, refCatastral: d.refCatastral }, ahora());
        aplicar(anotar(s, hoja.item.id, d.nota ?? '', ahora()), `Nº ${numeroTxt(hoja.item.numero)}: local vacío`);
        cerrar(); return true;
      }} />;
    case 'corregir': {
      const { item, marca } = hoja;
      return <FormNegocio conNumero conTelefono={false} guardarTxt="Guardar corrección"
        inicial={{ nombre: marca?.correccion?.nombre ?? item.nombre, numero: marca?.correccion?.numero !== undefined ? marca.correccion.numero : item.numero, categoria: marca?.correccion?.categoria, nota: notaDe(sesion, item.id) }}
        onGuardar={(d) => { aplicar(anotar(corregir(sesion, item.id, { nombre: d.nombre, numero: d.numero, categoria: d.categoria }, ahora()), item.id, d.nota ?? '', ahora()), `«${d.nombre ?? item.nombre}» corregido`); irA(item.id, d.numero !== undefined ? d.numero : (marca?.correccion?.numero !== undefined ? marca.correccion.numero : item.numero)); cerrar(); return true; }} />;
    }
    case 'nota':
      return <FormNota inicial={notaDe(sesion, hoja.item.id) ?? ''} onGuardar={(nota) => { aplicar(anotar(sesion, hoja.item.id, nota, ahora()), nota.trim() ? 'Nota guardada' : 'Nota borrada'); cerrar(); }} />;
    case 'nuevo-negocio':
    case 'nuevo-vacio': {
      const ed = hoja.nuevo;
      const base = { calleId: ed?.calleId ?? calleId, numero: ed ? ed.numero : numeroSugerido(sesion, calleId, lado) };
      const guardar = (d: Partial<DatosNuevo>, tipo: 'negocio' | 'vacio') => {
        const datos: DatosNuevo = { ...base, ...d, tipo, numero: d.numero !== undefined ? d.numero : base.numero };
        let clave = ed?.id ?? '';
        if (ed) { const s = editarNuevo(sesion, ed.id, datos, ahora()); if (s === sesion) return false; aplicar(s, 'Cambios guardados'); }
        else { const r = anadirNuevo(sesion, datos, ahora()); if (!r.id) return false; clave = r.id; aplicar(r.sesion, tipo === 'vacio' ? `Local vacío nº ${numeroTxt(datos.numero)} anotado` : `«${datos.nombre}» anotado`); }
        // Mostrar dónde ha quedado la anotación (p. ej. un nº par apuntado desde «Impares»).
        irA(clave, datos.numero);
        cerrar(); return true;
      };
      const borrar = ed ? () => { aplicar(borrarNuevo(sesion, ed.id, ahora()), 'Anotación borrada'); cerrar(); } : undefined;
      return hoja.tipo === 'nuevo-negocio'
        ? <FormNegocio conNumero guardarTxt={ed ? 'Guardar cambios' : 'Guardar negocio'} inicial={{ ...ed, numero: base.numero }} onGuardar={(d) => guardar(d, 'negocio')} borrar={borrar} />
        : <FormVacio conNumero inicial={{ ...ed, numero: base.numero }} onGuardar={(d) => guardar(d, 'vacio')} borrar={borrar} />;
    }
    case 'oficina':
      return <Oficina sesion={sesion} aplicar={aplicar} ahora={ahora} restaurar={(s) => { restaurar(s); cerrar(); }} />;
  }
}

// ── Formularios ──────────────────────────────────────────────────────────────────────────────────────

/** Lee números escritos en el móvil: admite coma decimal. */
const leerNum = (t: string): number | undefined => {
  const s = t.trim().replace(',', '.');
  if (!s) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
};
const txtNum = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n).replace('.', ','));

function CampoNumero({ valor, set }: { valor: string; set: (v: string) => void }) {
  const id = useId();
  const paso = (d: number) => { const n = leerNum(valor); const v = Math.max(0, (n ?? 0) + d); set(String(v)); };
  return (
    <div className="ap-campo"><label htmlFor={id}>Número</label>
      <div className="ap-numero">
        <button type="button" onClick={() => paso(-2)} aria-label="Restar 2">−2</button>
        <input id={id} className="input" inputMode="numeric" value={valor} onChange={(e) => set(e.target.value.replace(/[^\d]/g, '').slice(0, 4))} placeholder="s/n" />
        <button type="button" onClick={() => paso(2)} aria-label="Sumar 2">+2</button>
      </div>
    </div>
  );
}

function CampoNota({ valor, set }: { valor: string; set: (v: string) => void }) {
  return (
    <label className="ap-campo"><span>Nota <small>(opcional, llega a Oficina)</small></span>
      <textarea className="input" rows={2} maxLength={300} value={valor} onChange={(e) => set(e.target.value)} aria-label="Nota" />
    </label>
  );
}

function FormNota({ inicial, onGuardar }: { inicial: string; onGuardar: (nota: string) => void }) {
  const [nota, setNota] = useState(inicial);
  return (
    <form className="ap-form" onSubmit={(e) => { e.preventDefault(); onGuardar(nota); }}>
      <CampoNota valor={nota} set={setNota} />
      <div className="ap-form-pie"><button type="submit" className="btn primario ap-grande"><Check size={18} /> Guardar nota</button></div>
    </form>
  );
}

function FormNegocio({ inicial, conNumero, conTelefono = true, guardarTxt, onGuardar, borrar }: {
  inicial?: Partial<DatosNuevo>; conNumero: boolean; conTelefono?: boolean; guardarTxt: string; onGuardar: (d: Partial<DatosNuevo>) => boolean; borrar?: () => void;
}) {
  const [nombre, setNombre] = useState(inicial?.nombre ?? '');
  const [numero, setNumero] = useState(txtNum(inicial?.numero));
  const [categoria, setCategoria] = useState<Categoria | undefined>(inicial?.categoria);
  const [telefono, setTelefono] = useState(inicial?.telefono ?? '');
  const [nota, setNota] = useState(inicial?.nota ?? '');
  const [error, setError] = useState('');
  return (
    <form className="ap-form" onSubmit={(e) => {
      e.preventDefault();
      if (!nombre.trim()) { setError('Escriba el nombre del negocio.'); return; }
      const n = leerNum(numero);
      if (!onGuardar({ nombre, categoria, telefono, nota, ...(conNumero ? { numero: n === undefined ? null : n } : {}) })) setError('Revise los datos.');
    }}>
      {conNumero && <CampoNumero valor={numero} set={setNumero} />}
      <label className="ap-campo"><span>Nombre del negocio</span>
        <input className="input" value={nombre} onChange={(e) => { setNombre(e.target.value); setError(''); }} autoCapitalize="words" autoComplete="off" maxLength={120} aria-label="Nombre del negocio" />
      </label>
      <SelectorCategoria valor={categoria} set={setCategoria} />
      {conTelefono && (
        <label className="ap-campo"><span>Móvil o teléfono <small>(opcional)</small></span>
          <input className="input" type="tel" inputMode="tel" value={telefono} onChange={(e) => setTelefono(e.target.value)} maxLength={20} aria-label="Móvil o teléfono" />
        </label>
      )}
      <CampoNota valor={nota} set={setNota} />
      {error && <p className="ap-error" role="alert">{error}</p>}
      <div className="ap-form-pie">
        {borrar && <button type="button" className="btn peligro" onClick={borrar}><Trash2 size={16} /> Borrar</button>}
        <button type="submit" className="btn primario ap-grande"><Check size={18} /> {guardarTxt}</button>
      </div>
    </form>
  );
}

function FormVacio({ inicial, conNumero, onGuardar, borrar }: { inicial?: Partial<DatosNuevo>; conNumero: boolean; onGuardar: (d: Partial<DatosNuevo>) => boolean; borrar?: () => void }) {
  const [numero, setNumero] = useState(txtNum(inicial?.numero));
  const [fachada, setFachada] = useState(txtNum(inicial?.fachadaM));
  const [superficie, setSuperficie] = useState(txtNum(inicial?.superficieM2));
  const [ref, setRef] = useState(inicial?.refCatastral ?? '');
  const [nota, setNota] = useState(inicial?.nota ?? '');
  const [error, setError] = useState('');
  return (
    <form className="ap-form" onSubmit={(e) => {
      e.preventDefault();
      const f = leerNum(fachada); const s = leerNum(superficie);
      if ((fachada && (f === undefined || f <= 0 || f > 500)) || (superficie && (s === undefined || s <= 0 || s > 100000))) { setError('Revise las medidas.'); return; }
      const n = leerNum(numero);
      if (!onGuardar({ fachadaM: f, superficieM2: s, refCatastral: ref, nota, ...(conNumero ? { numero: n === undefined ? null : n } : {}) })) setError('Revise los datos.');
    }}>
      {conNumero && <CampoNumero valor={numero} set={setNumero} />}
      <div className="ap-dos">
        <label className="ap-campo"><span>Fachada (m)</span>
          <input className="input" inputMode="decimal" value={fachada} onChange={(e) => { setFachada(e.target.value); setError(''); }} placeholder="p. ej. 6,5" aria-label="Metros de fachada" />
        </label>
        <label className="ap-campo"><span>Superficie (m²) <small>catastro</small></span>
          <input className="input" inputMode="decimal" value={superficie} onChange={(e) => { setSuperficie(e.target.value); setError(''); }} placeholder="opcional" aria-label="Superficie en metros cuadrados" />
        </label>
      </div>
      <label className="ap-campo"><span>Referencia catastral <small>(opcional)</small></span>
        <input className="input" value={ref} onChange={(e) => setRef(e.target.value.toUpperCase())} maxLength={24} autoCapitalize="characters" autoComplete="off" aria-label="Referencia catastral" />
      </label>
      <CampoNota valor={nota} set={setNota} />
      {error && <p className="ap-error" role="alert">{error}</p>}
      <div className="ap-form-pie">
        {borrar && <button type="button" className="btn peligro" onClick={borrar}><Trash2 size={16} /> Borrar</button>}
        <button type="submit" className="btn primario ap-grande"><Check size={18} /> Guardar local vacío</button>
      </div>
    </form>
  );
}

function SelectorCategoria({ valor, set }: { valor?: Categoria; set: (c?: Categoria) => void }) {
  const [grupo, setGrupo] = useState<string>('');
  const [q, setQ] = useState('');
  const resultados = useMemo(() => buscarCategorias(q), [q]);
  const g = GRUPOS_CATEGORIA.find((x) => x.id === grupo);
  if (valor) {
    return (
      <div className="ap-campo"><span>Categoría</span>
        <div className="ap-cat-elegida"><b>{valor.nombre}</b><button type="button" className="ap-mini" onClick={() => set(undefined)} aria-label="Quitar la categoría">Cambiar</button></div>
      </div>
    );
  }
  return (
    <div className="ap-campo"><span>Categoría <small>(opcional)</small></span>
      <div className="ap-buscar"><Search size={15} /><input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar: farmacia, bar, ropa…" aria-label="Buscar categoría" /></div>
      {q.trim().length >= 2 ? (
        <div className="ap-chips" aria-label="Categorías encontradas">
          {resultados.length === 0 && <span className="ap-nota">Sin resultados. Elija un grupo o déjelo sin categoría.</span>}
          {resultados.map((c) => <button type="button" key={c.id} className="ap-chip" onClick={() => { set(c); setQ(''); }}>{c.nombre}</button>)}
        </div>
      ) : (
        <>
          <div className="ap-chips" aria-label="Grupos de actividad">
            {GRUPOS_CATEGORIA.map((x) => <button type="button" key={x.id} className={`ap-chip grupo ${grupo === x.id ? 'on' : ''}`} aria-pressed={grupo === x.id} onClick={() => setGrupo(grupo === x.id ? '' : x.id)}>{x.nombre}</button>)}
          </div>
          {g && (
            <div className="ap-chips" aria-label={`Categorías de ${g.nombre}`}>
              <button type="button" className="ap-chip" onClick={() => set({ id: g.id, nombre: g.nombre })}>{g.nombre} (sin detallar)</button>
              {g.subgrupos.map((c) => <button type="button" key={c.id} className="ap-chip" onClick={() => set(c)}>{c.nombre}</button>)}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ── Envío a la oficina ───────────────────────────────────────────────────────────────────────────────

function Oficina({ sesion, aplicar, ahora, restaurar }: { sesion: SesionCalle; aplicar: (s: SesionCalle, t: string) => void; ahora: () => string; restaurar: (s: SesionCalle) => void }) {
  const p = progreso(sesion);
  const fuente = useFuenteOficina();
  const pasar = puedePasarCalle(fuente, sesion.campanaId);
  const [error, setError] = useState('');
  const base = `a-pie-de-calle-${sesion.codigo}-${ahora().slice(0, 10)}`;
  const json = () => JSON.stringify(sesion, null, 1);
  const hecho = (t: string) => aplicar(marcarExportado(sesion, ahora()), t);
  const puedeCompartir = typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof File === 'function';
  const compartir = async () => {
    try {
      const archivo = new File([json()], `${base}.json`, { type: 'application/json' });
      if (navigator.canShare && !navigator.canShare({ files: [archivo] })) { setError('Este móvil no permite compartir archivos: use «Descargar».'); return; }
      await navigator.share({ files: [archivo], title: `ULIT · ${sesion.codigo}` });
      hecho('Archivo compartido');
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') setError('No se ha podido compartir: use «Descargar».');
    }
  };
  return (
    <div className="ap-form">
      <div className="ap-resumen">
        <div><b>{p.revisados}/{p.total}</b><span>revisados</span></div>
        <div><b>{p.esta}</b><span>están</span></div>
        <div><b>{p.otro}</b><span>otro negocio</span></div>
        <div><b>{p.vacio}</b><span>vacíos</span></div>
        <div><b>{p['no-existe']}</b><span>no existen</span></div>
        <div><b>{p.nuevos}</b><span>nuevos</span></div>
      </div>
      <p className="ap-nota">{sesion.exportado ? `Último envío: ${new Date(sesion.exportado).toLocaleString('es-ES')}.` : 'Todavía no se ha enviado.'} Lo anotado está guardado en este móvil hasta que lo envíe; envíelo al terminar cada jornada.</p>
      {pasar && <PasarAOficina sesion={sesion} alGuardar={() => hecho(`${sesion.codigo} pasado a Oficina`)} />}
      {puedeCompartir && <button className={`btn ${pasar ? '' : 'primario'} ap-grande`} onClick={() => void compartir()}><Share2 size={18} /> Compartir el archivo</button>}
      <button className={`btn ${puedeCompartir || pasar ? '' : 'primario'} ap-grande`} onClick={() => { descargar(`${base}.json`, json(), 'application/json'); hecho('Archivo descargado'); }}><Download size={18} /> Descargar el archivo</button>
      <button className="btn" onClick={() => descargar(`${base}.csv`, csvSesion(sesion), 'text/csv;charset=utf-8')}><Download size={16} /> Descargar en CSV (hoja de cálculo)</button>
      <label className="btn ap-archivo"><Upload size={16} /> Restaurar una copia
        <input type="file" accept=".json,application/json" aria-label="Archivo de copia" onChange={async (e) => {
          const f = e.target.files?.[0]; e.target.value = '';
          if (!f) return;
          const r = leerSesion(await leerTexto(f), { campanaId: sesion.campanaId, itinerarioId: sesion.itinerarioId });
          if (!r.ok) { setError(r.error); return; }
          if (!window.confirm(`¿Sustituir lo anotado en este móvil por la copia del ${new Date(r.sesion.actualizado).toLocaleString('es-ES')}?`)) return;
          restaurar(r.sesion);
        }} />
      </label>
      {error && <p className="ap-error" role="alert">{error}</p>}
    </div>
  );
}
