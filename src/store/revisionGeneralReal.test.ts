import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clienteServidor } from './clienteSupabase';
import { capacidadNumeroPortal, capacidadRevisionGeneral, deshacerLimpiezaVacio, guardarCorreccionRevisionGeneral, guardarNumeroPortal } from './revisionGeneralReal';
import { propuestaVacioLimpio, CAMPOS_DEL_NEGOCIO } from '../domain/revisionGeneral';
import type { CorreccionRegistro } from '../domain/types';

vi.mock('./clienteSupabase', () => ({ clienteServidor: vi.fn() }));

const REG='reg-imp-27';
const CAMP='real-camp-medina-2026-censo-medina-del-campo-2026';
const correccion=(valores: Record<string,string>): CorreccionRegistro => ({
  id:REG, registroId:REG, campanaId:CAMP, valores,
  fecha:'2026-11-13T12:00:00Z', porId:'responsable', motivo:'Revisión', historial:[],
});
const rpc=vi.fn();

describe('RPC restringida de revisión y respuesta para actualización instantánea', () => {
  beforeEach(()=>{vi.clearAllMocks();vi.mocked(clienteServidor).mockReturnValue({rpc} as never);});
  it('comprueba permiso específico para fachada y ocupación', async () => {
    rpc.mockResolvedValueOnce({data:{habilitada:true,version:9,alcance:'revision-vacios-completa'},error:null});
    const capacidad=await capacidadRevisionGeneral();
    expect(capacidad.habilitada).toBe(true);
    expect(rpc).toHaveBeenCalledWith('ulit_censo_revision_fase1_2026',expect.objectContaining({p_accion:'estado'}));
  });
  it('la transición a ocupado no manda metros, y devuelve la entidad completa', async () => {
    rpc.mockResolvedValueOnce({data:{version:10,registroId:REG,accion:'ocupar',
      correccion:correccion({vacio:'0'})},error:null});
    const resultado=await guardarCorreccionRevisionGeneral(REG,9,{vacio:'0',fachada:''});
    expect(resultado.version).toBe(10);
    expect(resultado.correccion?.valores.vacio).toBe('0');
    expect(rpc).toHaveBeenCalledWith('ulit_censo_revision_fase1_2026',expect.objectContaining({
      p_accion:'ocupar', p_metros:'', p_registro_id:REG, p_version_esperada:9,
    }));
  });
  it('fachada positiva se almacena sin pedir una segunda carga del censo', async () => {
    rpc.mockResolvedValueOnce({data:{version:10,registroId:REG,accion:'guardar',
      correccion:correccion({fachada:'4,5'})},error:null});
    const resultado=await guardarCorreccionRevisionGeneral(REG,9,{fachada:'4,5'});
    expect(resultado.correccion?.valores.fachada).toBe('4,5');
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it('rechaza cambios arbitrarios y estados no autorizados ANTES de invocar la RPC', async () => {
    await expect(guardarCorreccionRevisionGeneral(REG,9,{nombre:'otro'})).rejects.toThrow('Solo se permiten');
    await expect(guardarCorreccionRevisionGeneral(REG,9,{vacio:'1',fachada:''})).rejects.toThrow('Solo se permiten');
    await expect(guardarCorreccionRevisionGeneral(REG,9,{fachada:'0'})).rejects.toThrow('Solo se permiten');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('limpieza completa: acepta sólo campos de negocio vacíos y fachada positiva', async () => {
    const limpio=propuestaVacioLimpio('8');
    rpc.mockResolvedValueOnce({data:{version:10,registroId:REG,accion:'vaciar',
      correccion:{...correccion(limpio),tipoRevision:'vaciar'}},error:null});
    const respuesta=await guardarCorreccionRevisionGeneral(REG,9,limpio);
    expect(respuesta.correccion?.valores.nombre).toBe('');
    expect(CAMPOS_DEL_NEGOCIO.every((c)=>respuesta.correccion?.valores[c]==='')).toBe(true);
    expect(rpc).toHaveBeenCalledWith('ulit_censo_revision_fase1_2026',
      expect.objectContaining({p_accion:'vaciar',p_metros:'8'}));
    const mal={...limpio,instagram:'1'};
    await expect(guardarCorreccionRevisionGeneral(REG,10,mal)).rejects.toThrow('Solo se permiten');
  });
  it('permite limpiar exclusivamente la fachada de un local ya ocupado', async () => {
    rpc.mockResolvedValueOnce({data:{version:10,registroId:REG,accion:'limpiar-fachada',
      correccion:correccion({fachada:''})},error:null});
    const resultado=await guardarCorreccionRevisionGeneral(REG,9,{fachada:''});
    expect(resultado.accion).toBe('limpiar-fachada');
    expect(resultado.correccion?.valores.fachada).toBe('');
    expect(rpc).toHaveBeenCalledWith('ulit_censo_revision_fase1_2026',
      expect.objectContaining({p_accion:'limpiar-fachada',p_metros:''}));
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it('no acepta una respuesta de fachada no limpiada', async () => {
    rpc.mockResolvedValueOnce({data:{version:10,registroId:REG,accion:'limpiar-fachada',
      correccion:correccion({fachada:'8'})},error:null});
    await expect(guardarCorreccionRevisionGeneral(REG,9,{fachada:''}))
      .rejects.toThrow('no confirmó');
  });
  it('deshacer limpieza recupera corrección anterior o null sin segunda descarga', async () => {
    rpc.mockResolvedValueOnce({data:{version:10,registroId:REG,accion:'deshacer',
      correccion:null},error:null});
    const restaurado=await deshacerLimpiezaVacio(REG,9);
    expect(restaurado.correccion).toBeNull();
    expect(rpc).toHaveBeenCalledWith('ulit_censo_revision_fase1_2026',
      expect.objectContaining({p_accion:'deshacer',p_metros:''}));
  });
  it('no confirma una respuesta incoherente del servidor', async () => {
    rpc.mockResolvedValueOnce({data:{version:10,registroId:REG,accion:'ocupar',
      correccion:correccion({vacio:'1'})},error:null});
    await expect(guardarCorreccionRevisionGeneral(REG,9,{vacio:'0',fachada:''}))
      .rejects.toThrow('no confirmó');
  });
});

describe('RPC del número de portal (0022)', () => {
  beforeEach(()=>{vi.clearAllMocks();vi.mocked(clienteServidor).mockReturnValue({rpc} as never);});
  const respuesta=(numero: string)=>({version:10,registroId:REG,accion:'numero',correccion:correccion({numero}),entidades:[
    {c:'correccionesRegistros',id:REG,v:correccion({numero})},{c:'locales',id:'loc-g5-'+REG,v:{}},{c:'observaciones',id:'o',v:{}}]});
  it('sin la migración no se habilita y lo explica', async () => {
    rpc.mockResolvedValueOnce({data:null,error:{code:'PGRST202',message:'x'}});
    expect(await capacidadNumeroPortal()).toEqual({habilitada:false,motivo:expect.stringContaining('aún no está activado')});
  });
  it('envía el número normalizado y devuelve las entidades guardadas', async () => {
    rpc.mockResolvedValueOnce({data:respuesta('12B'),error:null});
    const r=await guardarNumeroPortal(REG,9,'12 b');
    expect(rpc).toHaveBeenCalledWith('ulit_censo_numero_portal_2026',expect.objectContaining({p_accion:'guardar',p_numero:'12B',p_version_esperada:9,p_registro_id:REG}));
    expect(r.version).toBe(10);
    expect(r.entidades).toHaveLength(3);
  });
  it('no llama al servidor con un número imposible ni da por buena una respuesta incompleta', async () => {
    await expect(guardarNumeroPortal(REG,9,'0')).rejects.toThrow('Indica un número');
    expect(rpc).not.toHaveBeenCalled();
    rpc.mockResolvedValueOnce({data:{...respuesta('12'),entidades:[]},error:null});
    await expect(guardarNumeroPortal(REG,9,'12')).rejects.toThrow('no confirmó el número');
    rpc.mockResolvedValueOnce({data:null,error:{code:'PT409',message:'x'}});
    await expect(guardarNumeroPortal(REG,9,'12')).rejects.toThrow('Recarga');
  });
});
