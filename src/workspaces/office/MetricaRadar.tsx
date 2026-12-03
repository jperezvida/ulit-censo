import { useState } from 'react';
import { DEF_VARIABLE } from '../../domain/digital';
import { interpretarMetrica, LIMITE_ENTRADA_METRICA, textoMetrica } from '../../domain/metricasDigitalesRegistro';
import type { CampoMetricaDigital, DecisionMetricaDigital } from '../../domain/types';

interface Props {
  campo: CampoMetricaDigital;
  excel: string;
  entrada: string;
  guardado?: DecisionMetricaDigital;
  ocupado: boolean;
  editar: (entrada: string) => void;
  rectificar: (decision: DecisionMetricaDigital | null, motivo: string) => Promise<boolean>;
}

export function MetricaRadar({ campo, excel, entrada, guardado, ocupado, editar, rectificar }: Props) {
  const [corrigiendo, corregir] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [correccion, setCorreccion] = useState('');
  const etiqueta = DEF_VARIABLE[campo].etiqueta;
  const valor = corrigiendo ? correccion : entrada;
  const cambiar = corrigiendo ? setCorreccion : editar;
  const interpretado = interpretarMetrica(campo, valor);
  const invalido = !!valor && !interpretado;
  const enviar = async (decision: DecisionMetricaDigital | null) => {
    if (await rectificar(decision, motivo)) corregir(false);
  };

  return <div className="radar-metrica" role="group" aria-label={etiqueta}>
    <strong>{etiqueta}</strong>
    <small>Excel original: {excel || '—'}</small>
    {guardado && !corrigiendo ? <>
      <span>{textoMetrica(guardado)} · Guardado</span>
      <button type="button" className="btn s" disabled={ocupado} onClick={() => {
        setCorreccion(''); setMotivo(''); corregir(true);
      }}>Rectificar {etiqueta.toLowerCase()}</button>
    </> : <>
      {campo === 'respondeResenas' ? <select aria-label={etiqueta} value={valor} disabled={ocupado}
        onChange={e => cambiar(e.target.value)}>
        <option value="">Pendiente</option><option value="si">Sí</option><option value="no">No</option>
        <option value="sin-info">Sin información</option>
      </select> : <>
        <input aria-label={etiqueta} placeholder="Pendiente · ej. 42,9 mil" maxLength={LIMITE_ENTRADA_METRICA} value={valor === 'sin-info' ? '' : valor}
          disabled={ocupado} aria-invalid={invalido} onChange={e => cambiar(e.target.value)}/>
        <button type="button" className="btn s" disabled={ocupado} aria-pressed={valor === 'sin-info'}
          onClick={() => cambiar(valor === 'sin-info' ? '' : 'sin-info')}>Sin información</button>
      </>}
      {interpretado && <small>{textoMetrica(interpretado)} · Por guardar</small>}
      {invalido && <small role="alert">Introduce un recuento válido.</small>}
      {interpretarMetrica(campo, excel) && <button type="button" className="btn s" disabled={ocupado}
        onClick={() => {
          const anterior = interpretarMetrica(campo, excel)!;
          cambiar(campo === 'respondeResenas' ? String(anterior.valor) : excel);
        }}>Confirmar Excel</button>}
    </>}
    {corrigiendo && <div className="radar-metrica">
      <input aria-label={`Motivo · ${etiqueta}`} placeholder="Motivo de rectificación" disabled={ocupado} value={motivo}
        maxLength={500} onChange={e => setMotivo(e.target.value)}/>
      <button type="button" className="btn s" disabled={ocupado || !interpretado || motivo.trim().length < 5}
        onClick={() => interpretado && void enviar(interpretado)}>Guardar rectificación</button>
      <button type="button" className="btn s" disabled={ocupado || motivo.trim().length < 5}
        onClick={() => void enviar(null)}>Retirar</button>
      <button type="button" className="btn s" disabled={ocupado} onClick={() => corregir(false)}>Cancelar</button>
    </div>}
  </div>;
}
