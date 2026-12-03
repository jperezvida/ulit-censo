import { DEF_VARIABLE, esExigible, numeroRedes } from './digital';
import type { CampoMetricaDigital, DecisionMetricaDigital, DecisionesOficialesDigitales, RevisionDigital } from './types';

export const LIMITE_ENTRADA_METRICA = 80;

export const METRICAS_DIGITALES = [
  'numResenas', 'respondeResenas', 'seguidoresInstagram', 'seguidoresFacebook', 'seguidoresTwitter',
] as const satisfies readonly CampoMetricaDigital[];

export function interpretarMetrica(campo: CampoMetricaDigital, entrada: string): DecisionMetricaDigital | undefined {
  const texto = entrada.trim();
  if (texto === 'sin-info') return { valor: 'sin-info' };
  if (campo === 'respondeResenas') {
    if (/^(1|s[ií])$/i.test(texto)) return { valor: 'si' };
    if (/^(0|no)$/i.test(texto)) return { valor: 'no' };
    return;
  }
  const abreviado = /^(\d+)(?:[,.](\d+))?\s*(mil|m)$/i.exec(texto);
  const valor = abreviado
    ? Number(abreviado[1] + '.' + (abreviado[2] ?? '0')) * (abreviado[3].toLowerCase() === 'mil' ? 1000 : 1_000_000)
    : /^\d+$/.test(texto) ? Number(texto) : NaN;
  const entero = Math.round(valor);
  if (!Number.isSafeInteger(entero)) return;
  return abreviado ? { valor: entero, aproximado: true } : { valor: entero };
}

function revisionDe(decisiones: DecisionesOficialesDigitales): Pick<RevisionDigital, 'datos'> {
  const datos: RevisionDigital['datos'] = {};
  for (const campo of ['googleBusiness', 'instagram', 'facebook', 'twitter'] as const) {
    const d = decisiones[campo];
    if (d) datos[campo] = { respuesta: d.valor, origen: 'manual' };
  }
  const resenas = decisiones.numResenas?.valor;
  if (typeof resenas === 'number') datos.numResenas = { respuesta: 'si', valor: resenas, origen: 'manual' };
  return { datos };
}

export const padreMetrica = (campo: CampoMetricaDigital) =>
  DEF_VARIABLE[campo].depende as 'googleBusiness' | 'instagram' | 'facebook' | 'twitter';

export function estadoMetrica(decisiones: DecisionesOficialesDigitales, campo: CampoMetricaDigital) {
  const padre = padreMetrica(campo);
  if (!decisiones[padre]) return 'pendiente';
  if (!esExigible(revisionDe(decisiones), campo)) return 'no-aplica';
  return decisiones[campo]?.valor === 'sin-info' ? 'sin-info' : decisiones[campo] ? 'confirmado' : 'pendiente';
}

export const redesOficiales = (decisiones: DecisionesOficialesDigitales) => numeroRedes(revisionDe(decisiones));

export function textoMetrica(d: DecisionMetricaDigital): string {
  if (d.valor === 'sin-info') return 'Sin información';
  if (d.valor === 'si') return 'Sí';
  if (d.valor === 'no') return 'No';
  return ('aproximado' in d ? '≈ ' : '') + d.valor.toLocaleString('es-ES');
}
