import type { CampoDigitalRegistro, CampoMetricaDigital, DecisionDigitalRegistro, DecisionMetricaDigital, DecisionesOficialesDigitales, RevisionDigitalRegistro } from '../domain/types';
import { decisionesDigitalValidas } from '../domain/revisionDigitalRegistros';
import { interpretarMetrica, METRICAS_DIGITALES } from '../domain/metricasDigitalesRegistro';
import { clienteServidor } from './clienteSupabase';
import { ESPACIO_REVISION_2026 } from './revisionGeneralReal';
const RPC = 'ulit_censo_revision_digital_2026';
const RPC_RECTIFICAR = 'ulit_censo_rectificar_digital_2026';
const CAMPANA = 'real-camp-medina-2026-censo-medina-del-campo-2026';
export interface CambioDigitalReal { registroId: string; version: number; revision: RevisionDigitalRegistro; sinCambios?: boolean }

/** Lo que el servidor permite. `sinEnlace`, `busquedaMaps` y `rectificar` existen con la migración 0019. */
export interface CapacidadDigital { metricas?: boolean; habilitada: boolean; sinEnlace: boolean; busquedaMaps: boolean; rectificar: boolean }
export const SIN_CAPACIDAD: CapacidadDigital = { habilitada: false, sinEnlace: false, busquedaMaps: false, rectificar: false };

export async function capacidadDigitalReal(): Promise<CapacidadDigital> {
  const c=clienteServidor(); if(!c) return SIN_CAPACIDAD;
  const {data,error}=await c.rpc(RPC,{p_espacio:ESPACIO_REVISION_2026,p_accion:'estado',p_version_esperada:0,p_registro_id:'',p_identidad:{},p_decisiones:{}});
  if(error || data?.habilitada!==true || data?.alcance!=='digital-registros-2026') return SIN_CAPACIDAD;
  const cap=Array.isArray(data.capacidades)?data.capacidades as unknown[]:[];
  return { habilitada:true, sinEnlace:cap.includes('sin-enlace'), busquedaMaps:cap.includes('busqueda-maps'), rectificar:cap.includes('rectificar'), ...(cap.includes('metricas-digitales') ? { metricas: true } : {}) };
}

function mismaDecision(a?: DecisionDigitalRegistro | DecisionMetricaDigital, b?: DecisionDigitalRegistro | DecisionMetricaDigital) {
  const entradas = Object.entries(b ?? {});
  return Object.keys(a ?? {}).length === entradas.length
    && entradas.every(([k, v]) => (a as Record<string, unknown> | undefined)?.[k] === v);
}

function decisionesOficiales(dato: DecisionesOficialesDigitales): DecisionesOficialesDigitales {
  const resultado: DecisionesOficialesDigitales = decisionesDigitalValidas(dato);
  for (const campo of METRICAS_DIGITALES) {
    const d = dato[campo];
    if (!d) continue;
    const validada = interpretarMetrica(campo, String(d.valor));
    if (validada && ('aproximado' in d ? typeof validada.valor === 'number' && d.aproximado === true : true))
      resultado[campo] = 'aproximado' in d && typeof validada.valor === 'number'
        ? { valor: validada.valor, aproximado: true } : validada;
  }
  return resultado;
}
const mensajeError=(error:{code?:string;message:string})=>error.code==='PT409'
  ?'Conflicto con el censo o una decisión oficial. Recarga y revisa; no se ha sobrescrito.'
  :error.message.replace(/^ULIT Censo: /,'');
/** El servidor debe devolver exactamente lo pedido; si no, no se da por guardado. */
function comprobar(r:CambioDigitalReal|null, registroId:string, version:number, identidad:RevisionDigitalRegistro['identidad']):r is CambioDigitalReal {
  return !!r && r.registroId===registroId && r.version===(r.sinCambios?version:version+1) && r.revision?.id===registroId
    && r.revision.registroId===registroId && r.revision.campanaId===CAMPANA && !!r.revision.porId && !!r.revision.fecha
    && Object.entries(identidad).every(([k,v])=>r.revision.identidad[k as keyof typeof identidad]===v);
}

export async function guardarDigitalReal(registroId:string,version:number,identidad:RevisionDigitalRegistro['identidad'],decisiones:DecisionesOficialesDigitales):Promise<CambioDigitalReal>{
  const c=clienteServidor(), d=decisionesOficiales(decisiones);
  if(!c || !registroId || !Number.isSafeInteger(version) || version<8 || !Object.keys(d).length || Object.keys(d).length!==Object.keys(decisiones).length) throw Error('Confirmaciones inválidas o servidor no disponible.');
  const {data,error}=await c.rpc(RPC,{p_espacio:ESPACIO_REVISION_2026,p_accion:'guardar',p_version_esperada:version,p_registro_id:registroId,p_identidad:identidad,p_decisiones:d});
  if(error) throw Error(mensajeError(error));
  const r=data as CambioDigitalReal|null;
  if(!comprobar(r,registroId,version,identidad) || !Object.entries(d).every(([k,v])=>mismaDecision(r.revision.decisiones[k as keyof DecisionesOficialesDigitales],v)))
    throw Error('El servidor no ha confirmado el guardado. Recarga antes de repetir.');
  return r;
}

/** Rectificación supervisada (0019): cambia o retira (null) UN campo oficial, con motivo. */
export async function rectificarDigitalReal(registroId:string,version:number,identidad:RevisionDigitalRegistro['identidad'],
  campo:CampoDigitalRegistro | CampoMetricaDigital,decision:DecisionDigitalRegistro | DecisionMetricaDigital | null,motivo:string):Promise<CambioDigitalReal>{
  const c=clienteServidor(), m=motivo.trim();
  const d=decision ? decisionesOficiales({[campo]:decision})[campo] : null;
  if(!c || !registroId || !Number.isSafeInteger(version) || version<8 || (decision && !d) || m.length<5 || m.length>500)
    throw Error('Rectificación inválida: indica un motivo de 5 a 500 caracteres.');
  const {data,error}=await c.rpc(RPC_RECTIFICAR,{p_espacio:ESPACIO_REVISION_2026,p_version_esperada:version,p_registro_id:registroId,
    p_identidad:identidad,p_campo:campo,p_decision:d,p_motivo:m});
  if(error) throw Error(mensajeError(error));
  const r=data as CambioDigitalReal|null;
  const final=r?.revision?.decisiones?.[campo];
  if(!comprobar(r,registroId,version,identidad) || r.sinCambios || (d ? !mismaDecision(final,d) : !!final)
    || r.revision.rectificaciones?.at(-1)?.motivo!==m)
    throw Error('El servidor no ha confirmado la rectificación. Recarga antes de repetir.');
  return r;
}
