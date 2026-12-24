import { useState } from 'react';
import { MapPin } from 'lucide-react';
import { datoRevisionGeneral, numeroPortalCorregido, type FilaRevisionGeneral } from '../../domain/revisionGeneral';
import { guardarNumeroPortal, type CapacidadRevisionGeneral, type CambioRevisionGeneralReal } from '../../store/revisionGeneralReal';

/** Número de portal (o «s/n») de una fila que no lo traía. Al guardarlo se crea también su local de 2026. */
export default function CorregirNumeroPortal({ fila, capacidad, version, bloqueado, onGuardada, onGuardandoChange }: {
  fila: FilaRevisionGeneral;
  capacidad: CapacidadRevisionGeneral;
  version?: number;
  bloqueado: boolean;
  onGuardada: (cambio: CambioRevisionGeneralReal) => void;
  onGuardandoChange: (guardando: boolean) => void;
}) {
  const corregido = fila.correccion?.valores.numero;
  const [numero, setNumero] = useState(corregido ?? '');
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const valor = numeroPortalCorregido(numero);
  const sinNumero = valor === 's/n';
  const enExcel = datoRevisionGeneral(fila.registro, 'numero');
  const puede = capacidad.habilitada && !!version && !!valor && valor !== corregido && !guardando && !bloqueado;

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!puede || !version || !valor) return;
    setGuardando(true); onGuardandoChange(true); setError('');
    try {
      onGuardada(await guardarNumeroPortal(fila.id, version, valor));
    } catch (x) {
      setError(x instanceof Error ? x.message : String(x));
    } finally {
      setGuardando(false); onGuardandoChange(false);
    }
  };

  return <form className="rg-editor" aria-label="Corregir número de portal" onSubmit={(e) => void guardar(e)}>
    <h3><MapPin size={15} /> Número de portal</h3>
    <p>{corregido ? <>Número guardado: <b>{corregido}</b>. Puedes cambiarlo si hay una errata.</>
      : <>En el Excel {enExcel ? <>pone «{enExcel}»</> : 'está en blanco'}. Escribe el número o marca que no tiene.</>}</p>
    <div className="rg-portal">
      <input className="input" aria-label="Número de portal" placeholder="Ej.: 12 o 12B" autoComplete="off" maxLength={12}
        value={sinNumero ? '' : numero} disabled={guardando || sinNumero || !capacidad.habilitada}
        onChange={(e) => setNumero(e.target.value)} />
      <button type="button" className={`rg-opcion${sinNumero ? ' elegida' : ''}`} aria-pressed={sinNumero}
        disabled={guardando || !capacidad.habilitada} onClick={() => setNumero(sinNumero ? '' : 's/n')}>No tiene número (s/n)</button>
      <button className="btn primario" type="submit" disabled={!puede}>{guardando ? 'Guardando…' : 'Guardar número · Siguiente'}</button>
    </div>
    {numero.trim() && !valor && <p className="rg-previa aviso">Escribe un número de portal, con letra si la tiene (12, 12B, 12 bis).</p>}
    {!capacidad.habilitada && <p className="rg-bloqueo" role="status">{capacidad.motivo || 'El guardado aún no está autorizado.'}</p>}
    {error && <p className="t-info error" role="alert">{error}</p>}
  </form>;
}
