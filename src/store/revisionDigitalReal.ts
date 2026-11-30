import type { RevisionDigitalRegistro } from '../domain/types';
import { decisionesDigitalValidas, type DecisionesDigitalRegistro } from '../domain/revisionDigitalRegistros';
import { clienteServidor } from './clienteSupabase';
import { ESPACIO_REVISION_2026 } from './revisionGeneralReal';
const RPC = 'ulit_censo_revision_digital_2026';
export interface CambioDigitalReal { registroId: string; version: number; revision: RevisionDigitalRegistro; sinCambios?: boolean }
export async function capacidadDigitalReal(): Promise<boolean> {
  const c=clienteServidor(); if(!c) return false;
  const {data,error}=await c.rpc(RPC,{p_espacio:ESPACIO_REVISION_2026,p_accion:'estado',p_version_esperada:0,p_registro_id:'',p_identidad:{},p_decisiones:{}});
  return !error && data?.habilitada===true && data?.alcance==='digital-registros-2026';
}
export async function guardarDigitalReal(registroId:string,version:number,identidad:RevisionDigitalRegistro['identidad'],decisiones:DecisionesDigitalRegistro):Promise<CambioDigitalReal>{
  const c=clienteServidor(), d=decisionesDigitalValidas(decisiones);
  if(!c || !registroId || !Number.isSafeInteger(version) || version<8 || !Object.keys(d).length || Object.keys(d).length!==Object.keys(decisiones).length) throw Error('Confirmaciones inválidas o servidor no disponible.');
  const {data,error}=await c.rpc(RPC,{p_espacio:ESPACIO_REVISION_2026,p_accion:'guardar',p_version_esperada:version,p_registro_id:registroId,p_identidad:identidad,p_decisiones:d});
  if(error) throw Error(error.code==='PT409'?'Conflicto con el censo o una decisión oficial. Recarga y revisa; no se ha sobrescrito.':error.message.replace(/^ULIT Censo: /,''));
  const r=data as CambioDigitalReal|null;
  if(!r || r.registroId!==registroId || r.version!==(r.sinCambios?version:version+1) || r.revision?.id!==registroId || r.revision.registroId!==registroId || r.revision.campanaId!=='real-camp-medina-2026-censo-medina-del-campo-2026' || !r.revision.porId || !r.revision.fecha || !Object.entries(identidad).every(([k,v])=>r.revision.identidad[k as keyof typeof identidad]===v) || !Object.entries(d).every(([k,v])=>{const x=r.revision.decisiones[k as keyof typeof d];return x?.valor===v.valor && x?.url===v.url;})) throw Error('El servidor no ha confirmado el guardado. Recarga antes de repetir.');
  return r;
}
