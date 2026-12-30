import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Footprints, RotateCcw, Smartphone } from 'lucide-react';
import '../../styles/apie.css';
import type { Precenso } from '../../domain/precenso';
import { crearSesion, progreso } from '../../domain/aPieDeCalle';
import { cargarSesion, guardarSesion, sesionIlegible } from '../../store/sesionCalle';
import { descargar } from '../espacios/Respaldo';

/**
 * Paso de la profase a la calle: crea en este móvil la sesión con la lista actual, o continúa la que ya hay.
 * Empezar de nuevo descarga antes una copia de lo anotado, para no perder nada.
 */
export function EmpezarEnCalle({ precenso, campana, ruta }: { precenso: Precenso; campana: string; ruta: string }) {
  const nav = useNavigate();
  const [existente, setExistente] = useState(() => cargarSesion(precenso.campanaId, precenso.itinerarioId));
  const [ilegible] = useState(() => sesionIlegible(precenso.campanaId, precenso.itinerarioId));
  const [error, setError] = useState('');
  const p = existente ? progreso(existente) : null;

  const empezar = () => {
    if (ilegible) descargar(`a-pie-de-calle-${precenso.codigo}-sin-abrir-${new Date().toISOString().slice(0, 10)}.json`, ilegible, 'application/json');
    const s = crearSesion(precenso, campana, new Date().toISOString());
    if (!guardarSesion(s)) { setError('Este navegador no permite guardar datos (¿modo privado?). Abra ULIT en una ventana normal para trabajar en la calle.'); return; }
    nav(ruta);
  };
  const deNuevo = () => {
    if (!existente) return;
    const anotado = (p?.revisados ?? 0) + (p?.nuevos ?? 0);
    if (anotado > 0 && !window.confirm(`Ya hay ${anotado} anotaciones en este móvil. Se descargará una copia y se empezará con la lista actual. ¿Continuar?`)) return;
    if (anotado > 0) descargar(`a-pie-de-calle-${existente.codigo}-copia-${existente.actualizado.slice(0, 10)}.json`, JSON.stringify(existente, null, 1), 'application/json');
    setExistente(null);
    empezar();
  };

  return (
    <section className="tarjeta inc-bloque" aria-label="En la calle">
      <h3><Smartphone size={16} /> En la calle, con el móvil</h3>
      {existente && p ? (
        <>
          <p>Este móvil ya tiene este itinerario empezado: <b>{p.revisados} de {p.total} revisados</b> y <b>{p.nuevos} nuevos</b> (guardado {new Date(existente.actualizado).toLocaleString('es-ES')}).</p>
          <div className="pre-encalle">
            <button className="btn primario" onClick={() => nav(ruta)}><Footprints size={16} /> Continuar en la calle</button>
            <button className="btn s" onClick={deNuevo}><RotateCcw size={14} /> Empezar de nuevo con esta lista</button>
          </div>
        </>
      ) : (
        <>
          <p>Lleve esta lista al móvil: marque con un toque si cada negocio <b>está</b> o <b>no está</b>, y anote los negocios y locales vacíos nuevos. Se guarda en el propio móvil (funciona sin cobertura) y al terminar se envía a la oficina como archivo.</p>
          {ilegible && <div className="t-info aviso" role="alert"><AlertTriangle size={15} /> <span>Este móvil guarda trabajo de este itinerario que no se puede abrir. Al empezar se descargará una copia: consérvela.</span></div>}
          <div className="pre-encalle">
            <button className="btn primario" onClick={empezar}><Footprints size={16} /> Empezar en la calle</button>
          </div>
        </>
      )}
      {error && <div className="t-info error" role="alert"><AlertTriangle size={15} /> {error}</div>}
    </section>
  );
}
