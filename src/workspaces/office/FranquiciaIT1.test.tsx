import { useRef, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { baseVacia, type BaseDatos } from '../../domain/db';
import { FuenteOficinaContext } from '../../store/fuenteOficina';
import { crearColaFranquiciaIT1, type EstadoColaFranquiciaIT1 } from '../../store/colaFranquiciaIT1';
import { guardarFranquiciaIT1, type CambioFranquiciaIT1 } from '../../store/franquiciaIT1Real';
import { capacidadFranquiciaIT1 } from '../../store/franquiciaIT1Real';
import FranquiciaIT1 from './FranquiciaIT1';

vi.mock('../../store/franquiciaIT1Real',()=>({
  capacidadFranquiciaIT1: vi.fn(async()=>({habilitada:true})),
  guardarFranquiciaIT1: vi.fn(),
}));
function fixture(){
  const db=baseVacia();
  db.municipios.medina={id:'medina',nombre:'Villa Ficticia',provincia:'Valladolid',fuenteCallejero:'simulado'};
  db.campanas.c26={id:'c26',municipioId:'medina',anio:2026,nombre:'Censo 2026',
    tipo:'actualizacion',periodo:{inicio:'2026-01-01'},ambitoCalleIds:[],ampliacionCalleIds:[],
    estados:{planificacion:'pendiente',campo:'pendiente',revision:'pendiente',validacion:'pendiente'},
    procedencia:'importado'};
  db.itinerarios.it1={id:'it1',campanaId:'c26',codigo:'IT1',nombre:'IT1',
    origen:'excel',color:'#123',tramos:[],asignadosIds:[],creado:'2026-10-01'};
  db.importaciones.imp={id:'imp',campanaId:'c26',municipioId:'medina',
    archivo:'IT1.xlsx',tipo:'C-excel-itinerario',fecha:'2026-10-01',
    filas:4,huella:'abc',estado:'confirmada',resumen:{},procedencia:'importado'};
  for(const [id,nombre,valor,vacio] of [
    ['reg-11','Farmacia Ficticia','1',false],
    ['reg-22','Panadería Ficticia','0',false],
    ['reg-33','Peluquería Ficticia','',false],
    ['reg-44','Local vacío ficticio','',true],
  ] as const) db.registros[id]={id,importacionId:'imp',itinerarioId:'it1',
    fila:Number(id.slice(-2)),datos:{'Nombre del negocio':vacio?'':nombre,
      'Local Vacío':vacio?'1':'0','Franquicia':valor,Dirección:'Calle Ficticia',Num:'2',...(vacio?{'Long fachada':'4'}:{})}};
  return db;
}
function Pantalla({inicial=fixture,ruta='/'}:{inicial?:()=>BaseDatos;ruta?:string}){
  const [db,setDb]=useState(inicial);
  const [version,setVersion]=useState(20);
  const [estadoColaFranquiciaIT1,setEstadoColaFranquiciaIT1]=useState<EstadoColaFranquiciaIT1>({pendientes:[],error:''});
  const colaRef=useRef<ReturnType<typeof crearColaFranquiciaIT1> | null>(null);
  const aplicar=(cambio:CambioFranquiciaIT1)=>{
    setDb(prev=>({...prev,revisionesFranquiciaRegistros:{
      ...(prev.revisionesFranquiciaRegistros??{}),
      ...Object.fromEntries(cambio.revisiones.map(r=>[r.registroId,r])),
    }}));
    setVersion(cambio.version);
  };
  const encolar:NonNullable<import('../../store/fuenteOficina').FuenteOficina['encolarFranquiciaIT1']>=(decision)=>{
    if(!colaRef.current) colaRef.current=crearColaFranquiciaIT1(
      version,guardarFranquiciaIT1,aplicar,setEstadoColaFranquiciaIT1);
    return colaRef.current.encolar(decision);
  };
  return <FuenteOficinaContext.Provider value={{
    db,campanaId:'c26',personaId:'responsable',roles:['coordinador'],
    soloLectura:true,aplicar:()=>false,versionReal:version,
    estadoColaFranquiciaIT1,encolarFranquiciaIT1:encolar,
    reintentarColaFranquiciaIT1:()=>colaRef.current?.reintentar(),
  }}><MemoryRouter initialEntries={[ruta]}><FranquiciaIT1/></MemoryRouter></FuenteOficinaContext.Provider>;
}

beforeEach(()=>{
  vi.clearAllMocks();
  vi.mocked(capacidadFranquiciaIT1).mockResolvedValue({habilitada:true});
  vi.mocked(guardarFranquiciaIT1).mockImplementation(async(decision,version)=>({
    version:version+1,accion:decision.accion,
    revisiones:decision.ids.map(id=>({
      id,registroId:id,campanaId:'c26',
      estado:decision.accion==='rechazar'?'rechazada':decision.accion==='resolver'?'corregida':'aceptada',
      ...(decision.accion==='rechazar'?{}:{respuesta:decision.accion==='resolver'?decision.respuesta:id==='reg-11'?'si':'no'}),
      masiva:decision.accion==='aceptar-todas',porId:'responsable',fecha:'2026-11-25T10:00:00Z',
    })),
  }));
});

describe('IT1 · franquicias, interacción teclado y aceptación masiva',()=>{
  it('Enter confirma el valor del Excel y Supr rechaza: ese negocio pasa a nuevos',async()=>{
    // El rechazo pasa al paso 2 ANTES de que el servidor lo confirme. Se retiene esa confirmación para que la
    // prueba no dependa de la velocidad de la máquina (antes fallaba con la suite en paralelo).
    let liberar!:()=>void;
    const ack=new Promise<void>((r)=>{ liberar=r; });
    const base=vi.mocked(guardarFranquiciaIT1).getMockImplementation()!;
    vi.mocked(guardarFranquiciaIT1).mockImplementation(async(d,v)=>{ if(d.accion==='rechazar') await ack; return base(d,v); });
    render(<Pantalla/>);
    await waitFor(()=>expect(screen.getByRole('button',{name:/Correcto/})).toBeEnabled());
    expect(screen.getByText('Farmacia Ficticia')).toBeInTheDocument();
    fireEvent.keyDown(document.body,{key:'Enter'});
    await waitFor(()=>expect(screen.getByText('Panadería Ficticia')).toBeInTheDocument());
    fireEvent.keyDown(document.body,{key:'Delete'});
    await waitFor(()=>expect(screen.getByRole('button',{name:/Completar franquicias/})).toHaveTextContent('2 pendientes'));
    fireEvent.click(screen.getByRole('button',{name:/Completar franquicias/}));
    const ficha=screen.getByRole('region',{name:'Paso 2 · Completar'});
    expect(within(ficha).getByRole('heading',{level:2})).toHaveTextContent('Panadería Ficticia');
    expect(document.activeElement).toBe(ficha);
    // Mientras el rechazo está «por guardar», no se puede decidir de nuevo sobre ese negocio.
    expect(within(ficha).getByText('Por guardar en el servidor')).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement!,{key:'Delete'});
    expect(guardarFranquiciaIT1).not.toHaveBeenCalledWith(expect.objectContaining({accion:'resolver'}),expect.any(Number));
    // Confirmado por el servidor: ya se puede completar.
    liberar();
    await waitFor(()=>expect(within(ficha).getByText('Una cadena comercial no siempre es franquicia')).toBeInTheDocument());
    fireEvent.keyDown(document.activeElement!,{key:'Delete'});
    await waitFor(()=>expect(guardarFranquiciaIT1).toHaveBeenCalledWith(
      {accion:'resolver',ids:['reg-22'],respuesta:'no'},expect.any(Number)));
  });

  it('Enter en el mismo instante en que se habilita el botón no se pierde',async()=>{
    render(<Pantalla/>);
    const boton=screen.getByRole('button',{name:/Correcto/}) as HTMLButtonElement;
    expect(boton).toBeDisabled();
    // Máquina lenta: cada consulta del reloj avanza 10 ms, así React cede el turno tras pintar y deja los
    // efectos diferidos para después. Se pulsa justo en ese hueco (falló así en la integración continua).
    let reloj=performance.now();
    const lento=vi.spyOn(performance,'now').mockImplementation(()=>(reloj+=10));
    await new Promise<void>((listo)=>{
      const mirar=new MutationObserver(()=>{ if(boton.disabled) return; mirar.disconnect();
        fireEvent.keyDown(document.body,{key:'Enter'}); listo(); });
      mirar.observe(document.body,{subtree:true,attributes:true,childList:true});
    });
    lento.mockRestore();
    await waitFor(()=>expect(guardarFranquiciaIT1).toHaveBeenCalledWith(expect.objectContaining({accion:'aceptar'}),expect.any(Number)));
  });

  it('misma ficha y punto de atención al avanzar: solo cambian nombre, valor y contador',async()=>{
    render(<Pantalla/>);
    await waitFor(()=>expect(screen.getByRole('button',{name:/Correcto/})).toBeEnabled());
    const ficha = screen.getByRole('region',{name:'Paso 1 · Revisar'});
    const nombre = within(ficha).getByRole('heading',{level:2});
    const valor = ficha.querySelector('.franquicia-valor strong');
    const acciones = ficha.querySelector('.franquicia-decisiones');
    expect(nombre).toHaveTextContent('Farmacia Ficticia');
    expect(valor).toHaveTextContent('SÍ');
    expect(ficha).toHaveClass('franquicia-ficha');
    expect(acciones).toContainElement(within(ficha).getByRole('button',{name:/Correcto/}));
    fireEvent.keyDown(ficha,{key:'Enter'});
    await waitFor(()=>expect(nombre).toHaveTextContent('Panadería Ficticia'));
    expect(screen.getByRole('region',{name:'Paso 1 · Revisar'})).toBe(ficha);
    expect(within(ficha).getByRole('heading',{level:2})).toBe(nombre);
    expect(ficha.querySelector('.franquicia-valor strong')).toBe(valor);
    expect(ficha.querySelector('.franquicia-decisiones')).toBe(acciones);
    expect(valor).toHaveTextContent('NO');
    expect(within(ficha).getByText('Quedan 1')).toBeInTheDocument();
  });

  it('después de cambiar con ratón se recupera el foco y funcionan Enter/Supr',async()=>{
    render(<Pantalla/>);
    await waitFor(()=>expect(screen.getByRole('button',{name:/Correcto/})).toBeEnabled());
    const paso2 = screen.getByRole('button',{name:/Completar franquicias/});
    fireEvent.mouseDown(paso2);
    fireEvent.click(paso2);
    const ficha = screen.getByRole('region',{name:'Paso 2 · Completar'});
    expect(document.activeElement).toBe(ficha);
    expect(within(ficha).getByRole('heading',{level:2})).toHaveTextContent('Peluquería Ficticia');
    expect(within(ficha).getByText('SIN DATO')).toBeInTheDocument();
    fireEvent.keyDown(ficha,{key:'Delete'});
    await waitFor(()=>expect(guardarFranquiciaIT1).toHaveBeenCalledWith(
      {accion:'resolver',ids:['reg-33'],respuesta:'no'},expect.any(Number)));
  });

  it('ignora repeticiones del teclado para evitar aceptar varios negocios al mantener Enter pulsado',async()=>{
    render(<Pantalla/>);
    await waitFor(()=>expect(screen.getByRole('button',{name:/Correcto/})).toBeEnabled());
    const ficha = screen.getByRole('region',{name:'Paso 1 · Revisar'});
    fireEvent.keyDown(ficha,{key:'Enter',repeat:true});
    expect(guardarFranquiciaIT1).not.toHaveBeenCalled();
    expect(within(ficha).getByRole('heading',{level:2})).toHaveTextContent('Farmacia Ficticia');
  });

  it('confirmación masiva requiere segundo clic, acepta solo Excel con 0/1 y deja vacío pendiente',async()=>{
    render(<Pantalla/>);
    await waitFor(()=>expect(screen.getByRole('button',{name:/Aceptar todas las respuestas existentes/})).toBeEnabled());
    fireEvent.click(screen.getByRole('button',{name:/Aceptar todas las respuestas existentes/}));
    expect(guardarFranquiciaIT1).not.toHaveBeenCalled();
    expect(screen.getByText(/se aceptarán 2 respuestas/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:/Sí, dar las 2 por correctas/}));
    await waitFor(()=>expect(guardarFranquiciaIT1).toHaveBeenCalledWith(
      {accion:'aceptar-todas',ids:['reg-11','reg-22']},20));
    await waitFor(()=>expect(screen.getByRole('status',{name:'Estado del guardado'})).toHaveTextContent('2 de 3 confirmadas'));
    fireEvent.click(screen.getByRole('button',{name:/Completar franquicias/}));
    expect(screen.getByText('Peluquería Ficticia')).toBeInTheDocument();
    expect(screen.getByRole('status',{name:'Estado del guardado'})).toHaveTextContent('1 pendientes por decidir');
  });
});

/** Mismo flujo para el resto de itinerarios; el servidor decide si ya los acepta (0020). */
describe('Franquicias · otros itinerarios',()=>{
  const conIT2=()=>{
    const db=fixture();
    db.itinerarios.it2={...db.itinerarios.it1,id:'it2',codigo:'IT2',nombre:'IT2'};
    db.importaciones.imp2={...db.importaciones.imp,id:'imp2',archivo:'IT2.xlsx'};
    db.registros['reg-55']={...db.registros['reg-11'],id:'reg-55',importacionId:'imp2',itinerarioId:'it2',fila:55,
      datos:{...db.registros['reg-11'].datos,'Nombre del negocio':'Ferretería de IT2'}};
    return db;
  };
  it('?it=IT2 muestra solo ese itinerario y, sin 0020, no deja guardar',async()=>{
    render(<Pantalla inicial={conIT2} ruta="/?it=IT2"/>);
    expect(screen.getByRole('combobox',{name:'Itinerario'})).toHaveValue('IT2');
    expect(screen.getByText('Ferretería de IT2')).toBeInTheDocument();
    expect(screen.queryByText('Farmacia Ficticia')).not.toBeInTheDocument();
    expect(await screen.findByText(/solo acepta IT1: falta activar la revisión de IT2/)).toBeInTheDocument();
    expect(screen.getByRole('button',{name:/Correcto/})).toBeDisabled();
  });
  it('con 0020 guarda en IT2 y cambiar a IT1 no arrastra la ficha',async()=>{
    vi.mocked(capacidadFranquiciaIT1).mockResolvedValue({habilitada:true,todosItinerarios:true});
    render(<Pantalla inicial={conIT2} ruta="/?it=IT2"/>);
    await waitFor(()=>expect(screen.getByRole('button',{name:/Correcto/})).toBeEnabled());
    fireEvent.click(screen.getByRole('button',{name:/Correcto/}));
    await waitFor(()=>expect(guardarFranquiciaIT1).toHaveBeenCalledWith({accion:'aceptar',ids:['reg-55']},20));
    fireEvent.change(screen.getByRole('combobox',{name:'Itinerario'}),{target:{value:'IT1'}});
    expect(await screen.findByText('Farmacia Ficticia')).toBeInTheDocument();
    expect(screen.queryByText('Ferretería de IT2')).not.toBeInTheDocument();
  });
});

describe('Franquicias · Revisión general (Fase 1) pendiente',()=>{
  it('sin empezar no deja empezar y enlaza a la Revisión general del itinerario',()=>{
    const conIncidencia=()=>{ const db=fixture(); db.registros['reg-44'].datos['Nombre del negocio']='Tienda anterior'; return db; };
    render(<Pantalla inicial={conIncidencia}/>);
    const bloqueo=screen.getByRole('alert',{name:'Revisión general pendiente'});
    expect(bloqueo).toHaveTextContent('Antes de empezar la revisión de franquicias de IT1');
    expect(within(bloqueo).getByRole('link')).toHaveAttribute('href','/oficina/revision-general?it=IT1');
  });
});
