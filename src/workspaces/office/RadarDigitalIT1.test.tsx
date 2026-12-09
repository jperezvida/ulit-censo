import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { baseVacia } from '../../domain/db';
import { FuenteOficinaContext } from '../../store/fuenteOficina';
import RadarDigitalIT1 from './RadarDigitalIT1';
import { capacidadDigitalReal, guardarDigitalReal, rectificarDigitalReal, type CambioDigitalReal } from '../../store/revisionDigitalReal';
vi.mock('../../store/revisionDigitalReal',()=>({SIN_CAPACIDAD:{habilitada:false,sinEnlace:false,busquedaMaps:false,rectificar:false},
  capacidadDigitalReal:vi.fn(async()=>({habilitada:true,sinEnlace:false,busquedaMaps:false,rectificar:false})),guardarDigitalReal:vi.fn(),rectificarDigitalReal:vi.fn()}));
import { RITMO_RADAR, guardarResultadosAuto, huellaNegocio } from '../../domain/radarInvestigacion';
import { CARGA_OVERTURE, capaDesdeJSON } from '../../domain/radarOverture';

vi.mock('../../store/clienteSupabase',()=>({
  clienteServidor:vi.fn(()=>({auth:{getSession:async()=>({data:{session:{access_token:'test-jwt'}}})}})),
}));
function fixture(){
  const db=baseVacia();
  db.municipios.medina={id:'medina',nombre:'Medina del Campo',provincia:'Valladolid',fuenteCallejero:'simulado'};
  db.campanas.c26={id:'c26',municipioId:'medina',anio:2026,nombre:'Censo 2026',tipo:'actualizacion',
    periodo:{inicio:'2026-01-01'},ambitoCalleIds:[],ampliacionCalleIds:[],
    estados:{planificacion:'pendiente',campo:'pendiente',revision:'pendiente',validacion:'pendiente'},procedencia:'importado'};
  db.itinerarios.it1={id:'it1',campanaId:'c26',codigo:'IT1',nombre:'IT1',origen:'excel',color:'#123',tramos:[],asignadosIds:[],creado:'2026-10-01'};
  db.importaciones.imp={id:'imp',campanaId:'c26',municipioId:'medina',tipo:'C-excel-itinerario',archivo:'it1.xlsx',
    huella:'abc',fecha:'2026-10-01',filas:12,estado:'confirmada',resumen:{},procedencia:'importado'};
  for(let i=1;i<=11;i++){
    db.registros['reg'+i]={id:'reg'+i,importacionId:'imp',itinerarioId:'it1',
      fila:i+1,datos:{'Nombre del negocio':i===11?'':'Comercio ficticio '+i,
      'Local Vacío':i===11?'1':'0','Dirección':'Calle Inventada','Num':'4','web':i===1?'0':'',
      'Google My Bussines':'1'}};
  }
  return db;
}
let db=fixture();
function Pantalla(){
  return <FuenteOficinaContext.Provider value={{
    db,campanaId:'c26',personaId:'revisor',roles:['coordinador'],
    soloLectura:true,aplicar:()=>{throw Error('El Radar no debe escribir en el censo');},versionReal:20,
  }}><MemoryRouter><RadarDigitalIT1/></MemoryRouter></FuenteOficinaContext.Provider>;
}
/** Servidor simulado: OpenStreetMap, Wikidata y webs ficticias. */
let marcas:number[]=[];
/** Overture simulado (por defecto vacío: no altera las demás pruebas). */
let capaOverture:{__fuente:{release:string};lugares:unknown[]}={__fuente:{release:'2026-11-18.0'},lugares:[]};
function servidor(){
  marcas=[];
  return vi.spyOn(globalThis,'fetch').mockImplementation(async(_url,init)=>{
    marcas.push(Date.now());
    const cuerpo=JSON.parse(String(init?.body));
    const json=(d:unknown)=>new Response(JSON.stringify(d),{status:200,headers:{'content-type':'application/json'}});
    if(cuerpo.accion==='osm') return json({lugares:[
      {id:'node/1',nombre:'Comercio ficticio 1',calle:'Calle Inventada',numero:'4',
        web:'https://comercio-ficticio-1.es/',instagram:'https://www.instagram.com/ficticio1'},
      {id:'node/2',nombre:'Comercio ficticio 2',instagram:'https://www.instagram.com/ficticio2'},
      {id:'node/3',nombre:'Comercio ficticio 3',calle:'C/ Inventada',instagram:'https://www.instagram.com/ficticio3'},
    ]});
    if(cuerpo.accion==='paginas') return json({resultados:cuerpo.urls.map((u:string)=>u==='https://comercio-ficticio-1.es/'
      ?{url:u,pagina:{url:u,solicitada:u,menciones:['nombre','municipio'],
        redes:{facebook:'https://www.facebook.com/ficticio1'},fichaGoogle:'https://maps.app.goo.gl/Ficticio1',indiciosVenta:[]}}
      :{url:u,error:'No se puede comprobar una dirección de red pública segura.'})});
    return json({marcas:[]});
  });
}
const trabajo=()=>JSON.parse(localStorage.getItem('ulit-censo-radar-trabajo-v2:c26')??'{}');
const fila=(n:number)=>within(screen.getByRole('navigation',{name:'Negocios de la campaña'}))
  .getByRole('button',{name:new RegExp(`^Comercio ficticio ${n} Calle`)});
const foco=()=>screen.getByRole('region',{name:'Investigación del establecimiento'});
async function investigarTodo(){
  render(<Pantalla/>);
  fireEvent.click(screen.getByRole('button',{name:'A fondo: 10 siguientes'}));
  await waitFor(()=>expect(screen.getByText(/Investigación terminada/)).toBeInTheDocument());
}

beforeEach(()=>{localStorage.clear();vi.restoreAllMocks();db=fixture();RITMO_RADAR.nominatimMs=15;
  capaOverture={__fuente:{release:'2026-11-18.0'},lugares:[]};
  CARGA_OVERTURE.descargar=async()=>capaDesdeJSON(capaOverture)!;});
describe('Radar Digital IT1 · bandeja de investigación automática',()=>{
  it('antes de investigar: 10 negocios, valores del Excel visibles y búsqueda manual preparada',()=>{
    render(<Pantalla/>);
    expect(screen.getAllByRole('button',{name:/^Comercio ficticio \d+ Calle/})).toHaveLength(10);
    expect(screen.getByRole('button',{name:/10 Sin investigar/})).toBeInTheDocument();
    const filaWeb=within(foco()).getAllByRole('row')[1];
    expect(filaWeb).toHaveTextContent('Web oficial');
    expect(filaWeb).toHaveTextContent('No');
    expect(within(filaWeb).getByRole('link',{name:/^Buscar Web/})).toHaveAttribute('href',expect.stringContaining('google.com/search?q='));
  });

  it('Maps: confirma el mismo enlace de búsqueda, sin API ni copiar URL; no confirma otros campos',()=>{
    const red=vi.spyOn(globalThis,'fetch');
    render(<Pantalla/>);
    const google=within(foco()).getAllByRole('row')[2];
    const url=within(google).getByRole('link',{name:'Buscar en Maps'}).getAttribute('href')!;
    expect(trabajo().reg1?.decisiones?.googleBusiness).toBeUndefined();
    fireEvent.click(within(google).getByRole('button',{name:'Es correcto'}));
    expect(trabajo().reg1.decisiones).toMatchObject({googleBusiness:{valor:'si',url}});
    expect(Object.keys(trabajo().reg1.decisiones)).toEqual(['googleBusiness']);
    expect(within(foco()).getByRole('link',{name:'Búsqueda en Maps confirmada'})).toHaveAttribute('href',url);
    expect(red).not.toHaveBeenCalled();
  });

  it('Maps real: Es correcto y guardar usa solo la RPC digital y conserva el enlace tras recuperar la revisión',async()=>{
    vi.mocked(capacidadDigitalReal).mockResolvedValue({habilitada:true,sinEnlace:false,busquedaMaps:false,rectificar:false});
    const aplicar=vi.fn();
    const ui=()=> <FuenteOficinaContext.Provider value={{
      db,campanaId:'c26',personaId:'revisor',roles:['coordinador'],soloLectura:true,
      aplicar:()=>{throw Error('No se admite escritura general');},versionReal:20,aplicarRevisionDigitalReal:aplicar,
    }}><MemoryRouter><RadarDigitalIT1/></MemoryRouter></FuenteOficinaContext.Provider>;
    const {unmount}=render(ui());
    const google=within(foco()).getAllByRole('row')[2];
    const url=within(google).getByRole('link',{name:'Buscar en Maps'}).getAttribute('href')!;
    const cambio:CambioDigitalReal={registroId:'reg1',version:21,revision:{id:'reg1',registroId:'reg1',campanaId:'c26',
      identidad:{nombre:'Comercio ficticio 1',direccion:'Calle Inventada',numero:'4'},
      decisiones:{googleBusiness:{valor:'si',url}},porId:'revisor',fecha:'2026-12-03T10:00:00Z'}};
    vi.mocked(guardarDigitalReal).mockResolvedValueOnce(cambio);
    const boton=within(google).getByRole('button',{name:'Es correcto y guardar'});
    await waitFor(()=>expect(boton).toBeEnabled());
    fireEvent.click(boton);
    await waitFor(()=>expect(aplicar).toHaveBeenCalledWith(cambio));
    expect(guardarDigitalReal).toHaveBeenCalledWith('reg1',20,cambio.revision.identidad,{googleBusiness:{valor:'si',url}});
    expect(trabajo().reg1?.decisiones?.googleBusiness).toBeUndefined();
    unmount();
    db.revisionesDigitalRegistros={reg1:cambio.revision};
    render(ui());
    fireEvent.click(fila(1));
    const recuperada=within(foco()).getAllByRole('row')[2];
    expect(recuperada).toHaveTextContent('Guardado en censo: Sí');
    expect(within(recuperada).getByRole('link',{name:'Búsqueda en Maps confirmada'})).toHaveAttribute('href',url);
    expect(within(recuperada).queryByRole('button',{name:'Es correcto y guardar'})).not.toBeInTheDocument();
  });

  it('campaña completa: incluye todos los ocupados, filtra itinerario y barre Overture sin red externa',async()=>{
    db.itinerarios.it2={...db.itinerarios.it1,id:'it2',codigo:'IT2',nombre:'IT2'};
    for(let i=12;i<=75;i++){
      db.registros['reg'+i]={...db.registros.reg1,id:'reg'+i,itinerarioId:'it2',fila:i+1,
        datos:{...db.registros.reg1.datos,'Nombre del negocio':'Nuevo negocio 2026 '+i}};
    }
    const original=JSON.stringify(db.registros);
    const red=servidor();
    render(<Pantalla/>);
    expect(screen.getByRole('button',{name:'Investigar 74 con Overture'})).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox',{name:'Filtrar por itinerario'}),{target:{value:'IT2'}});
    expect(screen.getByRole('button',{name:'Investigar 64 con Overture'})).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Investigar 64 con Overture'}));
    await waitFor(()=>expect(screen.getByRole('button',{name:'Barrido local completado'})).toBeDisabled(),{timeout:8000});
    expect(red).not.toHaveBeenCalled();
    expect(screen.getByRole('status',{name:'Cobertura de la campaña'})).toHaveTextContent('64 consultados en Overture');
    fireEvent.change(screen.getByRole('combobox',{name:'Filtrar por itinerario'}),{target:{value:''}});
    expect(screen.getByRole('button',{name:'Investigar 10 con Overture'})).toBeInTheDocument();
    expect(JSON.stringify(db.registros)).toBe(original);
  });
  it('desde el panel de un itinerario se abre ya filtrado (?it=); un valor desconocido no oculta nada',()=>{
    db.itinerarios.it2={...db.itinerarios.it1,id:'it2',codigo:'IT2',nombre:'IT2'};
    db.registros.reg20={...db.registros.reg1,id:'reg20',itinerarioId:'it2',fila:30,datos:{...db.registros.reg1.datos,'Nombre del negocio':'Solo en IT2'}};
    const ui=(q:string)=><FuenteOficinaContext.Provider value={{db,campanaId:'c26',personaId:'revisor',roles:['coordinador'],soloLectura:true,
      aplicar:()=>{throw Error('no');},versionReal:20}}><MemoryRouter initialEntries={['/oficina/radar-digital-it1'+q]}><RadarDigitalIT1/></MemoryRouter></FuenteOficinaContext.Provider>;
    const {unmount}=render(ui('?it=IT2'));
    expect(screen.getByRole('combobox',{name:'Filtrar por itinerario'})).toHaveValue('IT2');
    expect(within(screen.getByRole('navigation',{name:'Negocios de la campaña'})).getAllByRole('button')).toHaveLength(1);
    unmount();
    render(ui('?it=<script>'));
    expect(within(screen.getByRole('navigation',{name:'Negocios de la campaña'})).getAllByRole('button')).toHaveLength(11);
  });
  it('investiga en lote, clasifica en bandejas y no escribe nada en el censo',async()=>{
    const red=servidor();
    const original=JSON.stringify(db.registros);
    await investigarTodo();
    const acciones=red.mock.calls.map(([,init])=>JSON.parse(String(init?.body)).accion);
    // Una consulta a OpenStreetMap por negocio, espaciadas ≥1,1 s (política de Nominatim).
    expect(acciones.filter(a=>a==='osm')).toHaveLength(10);
    const tiempos=red.mock.calls.flatMap(([,init],i)=>JSON.parse(String(init?.body)).accion==='osm'?[marcas[i]]:[]);
    for(let i=1;i<tiempos.length;i++) expect(tiempos[i]-tiempos[i-1]).toBeGreaterThanOrEqual(14);
    expect(acciones.filter(a=>a==='paginas')).toHaveLength(10);
    // 1: web relacionada pero el Excel dice No · 2: Instagram sin calle · 3: Instagram con nombre y calle.
    expect(screen.getByRole('button',{name:/^1 Listos para confirmar/})).toBeInTheDocument();
    // Aunque OSM no devuelva perfiles, el Excel dice «Sí» para Google en 7 negocios.
    // Esos casos se priorizan como intervención, no como «sin evidencias» irrelevantes.
    expect(screen.getByRole('button',{name:/^9 Requieren intervención/})).toBeInTheDocument();
    expect(screen.getByRole('button',{name:/^0 Sin evidencias automáticas/})).toBeInTheDocument();
    expect(JSON.stringify(db.registros)).toBe(original);
  });

  it('prioriza los Sí del Excel sin enlace y permite buscar el siguiente con un solo clic',async()=>{
    servidor();
    await investigarTodo();
    fireEvent.click(fila(4));
    const nota=within(foco()).getByRole('note');
    expect(nota).toHaveTextContent('1 dato pendiente del Excel');
    expect(nota).toHaveTextContent('Ficha de Google');
    const abrir=vi.spyOn(window,'open').mockImplementation(()=>null);
    fireEvent.click(within(nota).getByRole('button',{name:'Buscar siguiente: Ficha de Google'}));
    expect(abrir).toHaveBeenCalledWith(
      expect.stringContaining('https://www.google.com/maps/search/?api=1&query='),
      '_blank','noopener,noreferrer');
    expect(trabajo().reg4?.decisiones?.googleBusiness).toBeUndefined();
    // Solo una decisión explícita elimina la necesidad de buscar ese campo.
    fireEvent.click(within(within(foco()).getAllByRole('row')[2])
      .getByRole('button',{name:'Ficha de Google: comprobado que no tiene'}));
    expect(within(foco()).queryByRole('note')).not.toBeInTheDocument();
  });

  it('muestra procedencia verificable y criterios; Enter confirma solo lo relacionado, avanza y se deshace con Z',async()=>{
    servidor();
    await investigarTodo();
    fireEvent.click(fila(1));
    const web=within(foco()).getAllByRole('row')[1];
    expect(web).toHaveTextContent('Probablemente relacionado');
    expect(web).toHaveTextContent('Mismo nombre');
    expect(web).toHaveTextContent('Misma calle');
    expect(web).toHaveTextContent('Discrepa del Excel');
    expect(within(web).getByRole('link',{name:/OpenStreetMap/})).toHaveAttribute('href','https://www.openstreetmap.org/node/1');
    expect(within(web).getByRole('link',{name:/Web analizada/})).toHaveAttribute('href','https://comercio-ficticio-1.es/');
    expect(within(foco()).getByRole('button',{name:/Confirmar 4 relacionadas y siguiente/})).toBeInTheDocument();
    fireEvent.keyDown(document.body,{key:'Enter'});
    expect(trabajo().reg1).toMatchObject({estado:'revisado',decisiones:{
      web:{valor:'si',url:'https://comercio-ficticio-1.es/'},
      instagram:{valor:'si',url:'https://www.instagram.com/ficticio1'},
      facebook:{valor:'si',url:'https://www.facebook.com/ficticio1'},
      googleBusiness:{valor:'si',url:'https://maps.app.goo.gl/Ficticio1'},
    }});
    // Nunca convierte «sin coincidencias» en «No».
    expect(trabajo().reg1.decisiones.twitter).toBeUndefined();
    expect(within(foco()).getByRole('heading',{level:2})).not.toHaveTextContent(/^Comercio ficticio 1$/);
    expect(screen.getByRole('status',{name:'Progreso de la campaña'})).toHaveTextContent('1 de 10 revisados');
    fireEvent.keyDown(document.body,{key:'z'});
    expect(trabajo().reg1).toMatchObject({estado:'pendiente',decisiones:{}});
    expect(within(foco()).getByRole('heading',{level:2})).toHaveTextContent('Comercio ficticio 1');
  });

  it('una coincidencia débil exige intervención; se puede descartar y no vuelve a proponerse',async()=>{
    servidor();
    await investigarTodo();
    fireEvent.click(fila(2));
    const ig=within(foco()).getAllByRole('row')[3];
    expect(ig).toHaveTextContent('Encontrado · comprobar');
    expect(ig).toHaveTextContent('Falta la calle o el municipio');
    // Enter no da por revisado un negocio con coincidencias sin decidir.
    expect(within(foco()).getByRole('button',{name:/Quedan 1 por comprobar/})).toBeInTheDocument();
    fireEvent.keyDown(document.body,{key:'Enter'});
    expect(screen.getByText(/Quedan 1 coincidencias por comprobar/)).toBeInTheDocument();
    expect(within(foco()).getByRole('heading',{level:2})).toHaveTextContent('Comercio ficticio 2');
    expect(trabajo().reg2?.estado).not.toBe('revisado');
    fireEvent.click(within(ig).getByRole('button',{name:'Instagram: la coincidencia no corresponde'}));
    expect(within(foco()).getAllByRole('row')[3]).toHaveTextContent('Descartado');
    expect(trabajo().reg2.descartadas).toEqual(['instagram|https://www.instagram.com/ficticio2']);
    fireEvent.keyDown(document.body,{key:'Enter'});
    expect(trabajo().reg2.estado).toBe('revisado');
    expect(within(foco()).getByRole('heading',{level:2})).not.toHaveTextContent(/^Comercio ficticio 2$/);
  });

  it('teclas 1–6: confirma una propuesta, pero sin propuesta BUSCA en vez de inventar «No tiene»',async()=>{
    servidor();
    await investigarTodo();
    fireEvent.click(fila(2));
    fireEvent.keyDown(document.body,{key:'3'});
    expect(trabajo().reg2.decisiones.instagram).toMatchObject({valor:'si',url:'https://www.instagram.com/ficticio2'});
    const abrir=vi.spyOn(window,'open').mockImplementation(()=>null);
    fireEvent.keyDown(document.body,{key:'5'});
    expect(abrir).toHaveBeenCalledWith(
      'https://www.google.com/search?q='+encodeURIComponent('Comercio ficticio 2 twitter'),
      '_blank','noopener,noreferrer');
    expect(trabajo().reg2.decisiones.twitter).toBeUndefined();
    expect(screen.getByText(/sin propuesta que confirmar/)).toBeInTheDocument();
    fireEvent.click(within(within(foco()).getAllByRole('row')[5])
      .getByRole('button',{name:'X / Twitter: comprobado que no tiene'}));
    expect(trabajo().reg2.decisiones.twitter).toMatchObject({valor:'no'});
    fireEvent.keyDown(document.body,{key:'5'});
    expect(trabajo().reg2.decisiones.twitter).toBeUndefined();
  });

  it('pegar un enlace lo asigna a su campo como candidato SIN validar; se confirma con su número',()=>{
    render(<Pantalla/>);
    const evento=new Event('paste',{bubbles:true,cancelable:true}) as Event & {clipboardData:unknown};
    evento.clipboardData={getData:()=>'https://www.facebook.com/comercio.ficticio1?ref=bookmarks'};
    act(()=>{document.body.dispatchEvent(evento);});
    expect(trabajo().reg1.decisiones.facebook).toBeUndefined();
    expect(trabajo().reg1.manuales.facebook).toBe('https://www.facebook.com/comercio.ficticio1');
    expect(screen.getByText(/candidato sin validar/)).toBeInTheDocument();
    const fb=within(foco()).getAllByRole('row')[4];
    expect(fb).toHaveTextContent('Encontrado · comprobar');
    expect(fb).toHaveTextContent('Aportado por ti');
    fireEvent.keyDown(document.body,{key:'4'});
    expect(trabajo().reg1.decisiones.facebook).toMatchObject({valor:'si',url:'https://www.facebook.com/comercio.ficticio1',manual:true});
    const campo=screen.getByPlaceholderText(/Pega aquí/);
    fireEvent.change(campo,{target:{value:'javascript:alert(1)'}});
    fireEvent.keyDown(campo,{key:'Enter'});
    expect(screen.getByText(/no es un enlace HTTPS/)).toBeInTheDocument();
    expect(Object.keys(trabajo().reg1.decisiones)).toEqual(['facebook']);
  });

  it('una cuenta de twitter.com pegada se reconoce como X y queda pendiente de comprobar',()=>{
    render(<Pantalla/>);
    const evento=new Event('paste',{bubbles:true,cancelable:true}) as Event & {clipboardData:unknown};
    evento.clipboardData={getData:()=>'https://twitter.com/HeladeriaFicticia'};
    act(()=>{document.body.dispatchEvent(evento);});
    expect(trabajo().reg1.manuales.twitter).toBe('https://x.com/HeladeriaFicticia');
    expect(trabajo().reg1.decisiones.twitter).toBeUndefined();
  });

  it('búsquedas manuales: amplia (nombre + plataforma) y específica (plataforma + municipio) en cada red',()=>{
    render(<Pantalla/>);
    const x=within(foco()).getAllByRole('row')[5];
    expect(decodeURIComponent(within(x).getByRole('link',{name:/^Buscar X/}).getAttribute('href')!)).toContain('q=Comercio ficticio 1 twitter');
    expect(decodeURIComponent(within(x).getByRole('link',{name:/específica/}).getAttribute('href')!)).toContain('(site:twitter.com OR site:x.com)');
  });

  it('pegar la web de un negocio la analiza al momento y propone las redes que enlaza',async()=>{
    servidor();
    render(<Pantalla/>);
    const evento=new Event('paste',{bubbles:true,cancelable:true}) as Event & {clipboardData:unknown};
    evento.clipboardData={getData:()=>'https://comercio-ficticio-1.es/'};
    act(()=>{document.body.dispatchEvent(evento);});
    expect(trabajo().reg1.manuales.web).toBe('https://comercio-ficticio-1.es/');
    await waitFor(()=>expect(within(foco()).getAllByRole('row')[4]).toHaveTextContent('Probablemente relacionado'));
    expect(within(foco()).getAllByRole('row')[4]).toHaveTextContent('facebook.com/ficticio1');
    expect(within(foco()).getAllByRole('row')[4]).toHaveTextContent('Enlazado desde la web');
  });

  it('pegar una web analiza solo esa URL: no reconsulta OSM ni pierde las evidencias anteriores',async()=>{
    const red=servidor();
    await investigarTodo();
    fireEvent.click(fila(1));
    expect(within(foco()).getAllByRole('row')[3]).toHaveTextContent('instagram.com/ficticio1');
    red.mockClear();
    const evento=new Event('paste',{bubbles:true,cancelable:true}) as Event & {clipboardData:unknown};
    evento.clipboardData={getData:()=>'https://comercio-ficticio-1.es/'};
    act(()=>{document.body.dispatchEvent(evento);});
    await waitFor(()=>expect(red.mock.calls.length).toBe(1));
    await waitFor(()=>expect(screen.getByText(/Investigación terminada/)).toBeInTheDocument());
    const acciones=red.mock.calls.map(([,init])=>JSON.parse(String(init?.body)).accion);
    expect(acciones).toEqual(['paginas']);
    expect(within(foco()).getAllByRole('row')[3]).toHaveTextContent('instagram.com/ficticio1');
    expect(within(foco()).getAllByRole('row')[4]).toHaveTextContent('facebook.com/ficticio1');
  });

  it('si OpenStreetMap falla, sigue con las webs y lo avisa, sin perder trabajo',async()=>{
    vi.spyOn(globalThis,'fetch').mockImplementation(async(_u,init)=>{
      const cuerpo=JSON.parse(String(init?.body));
      if(cuerpo.accion==='osm') return new Response(JSON.stringify({error:'OpenStreetMap no está disponible ahora mismo (504).'}),{status:502});
      return new Response(JSON.stringify({resultados:cuerpo.urls.map((u:string)=>({url:u,error:'sin respuesta'}))}),{status:200});
    });
    await investigarTodo();
    expect(screen.getByText('1 avisos de la última investigación')).toBeInTheDocument();
    // No haber podido consultar una fuente no es «sin evidencias»: queda incompleta y se puede reintentar.
    expect(screen.getByRole('button',{name:/^10 Investigación incompleta/})).toBeInTheDocument();
    expect(screen.getByRole('button',{name:/^0 Sin evidencias automáticas/})).toBeInTheDocument();
    // Causa distinguible, hora del intento y enfriamiento: una sola consulta a OSM en todo el lote.
    expect(within(foco()).getByRole('status',{name:'Estado de las fuentes'})).toHaveTextContent(/OpenStreetMap — servidor no disponible \(504\)|OpenStreetMap — en pausa/);
    expect(within(foco()).getByRole('status',{name:'Estado de las fuentes'})).toHaveTextContent(/Último intento: \d{2}:\d{2}/);
    expect((globalThis.fetch as unknown as {mock:{calls:[unknown,RequestInit][]}}).mock.calls
      .filter(([,i])=>JSON.parse(String(i.body)).accion==='osm')).toHaveLength(1);
    expect(screen.getByRole('button',{name:'A fondo: 10 siguientes'})).toBeEnabled();
    // Durante el enfriamiento no se insiste; se puede continuar sin OSM y revisar igualmente.
    expect(within(foco()).getByRole('button',{name:/Reintentar OpenStreetMap \(desde las/})).toBeDisabled();
    expect(within(foco()).getByRole('button',{name:/Reintentar OpenStreetMap/}).textContent).not.toMatch(/svg/i);
    fireEvent.click(within(foco()).getByRole('button',{name:'Continuar sin OSM y buscar a mano'}));
    expect(screen.getByRole('button',{name:/^9 Investigación incompleta/})).toBeInTheDocument();
    expect(within(foco()).queryByText(/Investigación incompleta\./)).not.toBeInTheDocument();
  });

  it('un 500 interno del Radar no consulta OpenStreetMap diez veces ni impone pausa del proveedor',async()=>{
    const red=vi.spyOn(globalThis,'fetch').mockImplementation(async(_u,init)=>{
      const cuerpo=JSON.parse(String(init?.body));
      if(cuerpo.accion==='osm') return new Response(JSON.stringify({error:'Error interno del servidor del Radar'}),{status:500});
      if(cuerpo.accion==='paginas') return new Response(JSON.stringify({resultados:cuerpo.urls.map((u:string)=>({url:u,error:'sin respuesta'}))}),{status:200});
      return new Response(JSON.stringify({marcas:[]}),{status:200});
    });
    await investigarTodo();
    const tipos=red.mock.calls.map(([,init])=>JSON.parse(String(init?.body)).accion);
    expect(tipos.filter((t)=>t==='osm')).toHaveLength(1);
    expect(screen.getByRole('button',{name:/^10 Investigación incompleta/})).toBeInTheDocument();
    expect(localStorage.getItem('ulit-censo-radar-osm-pausa')).toBeNull();
    expect(screen.getByText(/Servidor del Radar: error interno \(500\)/)).toBeInTheDocument();
  });

  it('tras reparar el servidor, elimina una vez el enfriamiento antiguo causado por un 500',async()=>{
    const n={nombre:'Comercio ficticio 1',direccion:'Calle Inventada',numero:'4'};
    guardarResultadosAuto('c26',{reg1:{
      huella:huellaNegocio(n),fecha:new Date().toISOString(),evidencias:[],avisos:[],
      incompleto:['OpenStreetMap — fallo interno del servidor del Radar (500), no de OpenStreetMap'],
    }});
    localStorage.setItem('ulit-censo-radar-osm-pausa',String(Date.now()+600_000));
    const red=servidor();
    render(<Pantalla/>);
    fireEvent.click(screen.getByRole('button',{name:'A fondo: 10 siguientes'}));
    await waitFor(()=>expect(screen.getByText(/Investigación terminada/)).toBeInTheDocument());
    const tipos=red.mock.calls.map(([,init])=>JSON.parse(String(init?.body)).accion);
    expect(tipos.filter((t)=>t==='osm')).toHaveLength(10);
    expect(localStorage.getItem('ulit-censo-radar-osm-pausa')).toBeNull();
    expect(localStorage.getItem('ulit-censo-radar-servidor-500-recuperado-v1')).toBe('1');
  });

  it('«Reintentar OpenStreetMap» repite SOLO OSM: no vuelve a pedir webs ni borra decisiones',async()=>{
    let osmCae=true;
    const red=vi.spyOn(globalThis,'fetch').mockImplementation(async(_u,init)=>{
      const cuerpo=JSON.parse(String(init?.body));
      const json=(d:unknown,status=200)=>new Response(JSON.stringify(d),{status});
      if(cuerpo.accion==='osm') return osmCae ? json({error:'OpenStreetMap (Nominatim) no está disponible ahora mismo (429).'},502)
        : json({lugares:[{id:'node/1',nombre:'Comercio ficticio 1',calle:'Calle Inventada',numero:'4',instagram:'https://www.instagram.com/ficticio1'}]});
      return json({resultados:cuerpo.urls.map((u:string)=>({url:u,error:'sin respuesta'}))});
    });
    await investigarTodo();
    fireEvent.click(fila(1));
    expect(within(foco()).getByRole('status',{name:'Estado de las fuentes'})).toHaveTextContent('límite de uso del proveedor (429)');
    // «No tiene» se marca expresamente (la tecla 5 sin propuesta solo abre la búsqueda).
    fireEvent.click(within(within(foco()).getAllByRole('row')[5]).getByRole('button',{name:'X / Twitter: comprobado que no tiene'}));
    localStorage.removeItem('ulit-censo-radar-osm-pausa');
    osmCae=false;
    const antes=red.mock.calls.length;
    fireEvent.click(fila(2)); fireEvent.click(fila(1));
    fireEvent.click(within(foco()).getByRole('button',{name:'Reintentar OpenStreetMap'}));
    await waitFor(()=>expect(within(foco()).getAllByRole('row')[3]).toHaveTextContent('instagram.com/ficticio1'));
    const nuevas=red.mock.calls.slice(antes).map(([,i])=>JSON.parse(String(i?.body)).accion);
    expect(nuevas).toEqual(['osm']);
    expect(trabajo().reg1.decisiones.twitter).toMatchObject({valor:'no'});
    expect(within(foco()).queryByText(/Investigación incompleta\./)).not.toBeInTheDocument();
  });

  it('mide propuestas correctas e incorrectas tras la revisión humana',async()=>{
    servidor();
    await investigarTodo();
    const avance=screen.getByText(/Precisión de las propuestas revisadas/);
    expect(avance).toHaveTextContent('0 correctas · 0 incorrectas');
    fireEvent.click(fila(2));
    fireEvent.click(within(within(foco()).getAllByRole('row')[3]).getByRole('button',{name:'Instagram: la coincidencia no corresponde'}));
    fireEvent.click(fila(1));
    fireEvent.keyDown(document.body,{key:'Enter'});
    expect(avance).toHaveTextContent('4 correctas · 1 incorrectas');
  });

  it('Overture: propone web, redes y categoría con su nivel; se aceptan con un clic y el censo no cambia',async()=>{
    capaOverture.lugares=[{id:'f5'.padEnd(32,'0'),n:'Bar Comercio ficticio 5',d:'Calle Inventada, 4',c:0.9,
      k:'bar',h:['food_and_drink','bar'],w:['https://ficticio5.es/'],s:['https://www.facebook.com/500600700800'],
      f:[['meta','2026-11-02']],p:[41.3,-4.9]}];
    const red=servidor();
    const original=JSON.stringify(db.registros);
    await investigarTodo();
    // La web de Overture se analiza (sus redes aparecen); OSM se sigue consultando una vez por negocio.
    const paginas=red.mock.calls.flatMap(([,init])=>{const c=JSON.parse(String(init?.body));return c.accion==='paginas'?c.urls:[];});
    expect(paginas).toContain('https://ficticio5.es/');
    fireEvent.click(fila(5));
    const filas=within(foco()).getAllByRole('row');
    expect(filas[1]).toHaveTextContent('ficticio5.es');
    expect(filas[1]).toHaveTextContent('Coincidencia fiable');
    expect(within(filas[1]).getByRole('link',{name:'Overture Maps'})).toHaveAttribute('href',expect.stringContaining('openstreetmap.org/?mlat=41.3'));
    expect(filas[4]).toHaveTextContent('facebook.com/500600700800');
    const cat=within(foco()).getByRole('group',{name:'Categoría propuesta'});
    expect(cat).toHaveTextContent('Bares y cafeterías › Bar');
    fireEvent.click(within(cat).getByRole('button',{name:'Categoría: aceptar propuesta'}));
    expect(trabajo().reg5.categoria).toMatchObject({valor:'si',id:'c26.H.bares-y-cafeterias.bar'});
    fireEvent.click(within(filas[1]).getByRole('button',{name:'Web oficial: confirmar propuesta'}));
    expect(trabajo().reg5.decisiones.web).toMatchObject({valor:'si',url:'https://ficticio5.es/'});
    expect(JSON.stringify(db.registros)).toBe(original);
  });

  it('resultados vigentes sin Overture se completan sin repetir OpenStreetMap ni borrar lo anterior',async()=>{
    capaOverture.lugares=[{id:'f3'.padEnd(32,'0'),n:'Comercio ficticio 3',d:'Calle Inventada, 4',c:0.9,
      s:['https://www.facebook.com/300300300300'],f:[['meta','2026-11-02']],p:[41.3,-4.9]}];
    const r=db.registros.reg3;
    const n={nombre:'Comercio ficticio 3',direccion:'Calle Inventada',numero:'4'};
    guardarResultadosAuto('c26',{reg3:{huella:huellaNegocio(n),fecha:new Date().toISOString(),avisos:[],analizadas:[],
      evidencias:[{campo:'instagram',url:'https://www.instagram.com/ficticio3',procedencias:[{fuente:'osm',origen:'https://www.openstreetmap.org/node/3'}],criterios:['osm','nombre','calle']}]}});
    expect(r).toBeDefined();
    const red=servidor();
    render(<Pantalla/>);
    fireEvent.click(screen.getByRole('button',{name:'A fondo: 10 siguientes'}));
    await waitFor(()=>expect(screen.getByText(/Investigación terminada/)).toBeInTheDocument());
    const osm=red.mock.calls.filter(([,init])=>JSON.parse(String(init?.body)).accion==='osm').length;
    expect(osm).toBe(9); // el negocio 3 no repite OSM
    fireEvent.click(fila(3));
    const filas=within(foco()).getAllByRole('row');
    expect(filas[3]).toHaveTextContent('instagram.com/ficticio3');
    expect(filas[4]).toHaveTextContent('facebook.com/300300300300');
    expect(screen.getByRole('button',{name:'Nada pendiente a fondo'})).toBeDisabled();
  });
});

describe('Radar Digital · guardado oficial ágil (0018–0020)',()=>{
  const V2={habilitada:true,sinEnlace:true,busquedaMaps:true,rectificar:true};
  const identidad=(i:number)=>({nombre:'Comercio ficticio '+i,direccion:'Calle Inventada',numero:'4'});
  const revision=(i:number,decisiones:CambioDigitalReal['revision']['decisiones'],extra={})=>({id:'reg'+i,registroId:'reg'+i,campanaId:'c26',
    identidad:identidad(i),decisiones,porId:'revisor',fecha:'2026-12-03T10:00:00Z',...extra});
  function Real({aplicar=vi.fn(), version=20}:{aplicar?:(c:CambioDigitalReal)=>void; version?:number}={}){
    return <FuenteOficinaContext.Provider value={{
      db,campanaId:'c26',personaId:'revisor',roles:['coordinador'],soloLectura:true,
      aplicar:()=>{throw Error('No se admite escritura general');},versionReal:version,aplicarRevisionDigitalReal:aplicar,
    }}><MemoryRouter><RadarDigitalIT1/></MemoryRouter></FuenteOficinaContext.Provider>;
  }
  const filaCampo=(n:number)=>within(foco()).getAllByRole('row')[n];

  it('revisión rápida: No avanza un campo, Omitir no confirma y volver conserva las decisiones',()=>{
    render(<Pantalla/>);
    const boton=(name:string)=>within(foco()).getByRole('button',{name});
    const campo=()=>within(foco()).getByRole('table',{name:'Presencia digital'});
    fireEvent.click(boton('Revisión rápida'));
    expect(within(campo()).getAllByRole('row')).toHaveLength(1);
    expect(campo()).toHaveTextContent('Web oficial');
    fireEvent.click(boton('Web oficial: comprobado que no tiene'));
    expect(campo()).toHaveTextContent('Ficha de Google');
    expect(trabajo().reg1.decisiones.web.valor).toBe('no');
    fireEvent.click(boton('Omitir campo'));
    expect(campo()).toHaveTextContent('Venta online');
    expect(trabajo().reg1.decisiones.googleBusiness).toBeUndefined();
    fireEvent.click(boton('Anterior campo'));
    fireEvent.click(boton('Anterior campo'));
    expect(campo()).toHaveTextContent('Confirmado por ti: No tiene');
    fireEvent.click(boton('Revisión completa'));
    expect(within(campo()).getAllByRole('row')).toHaveLength(7);
  });

  it('revisión rápida con la 0020: confirma Maps en borrador, conserva reseñas al navegar y guarda solo lo explícito',async()=>{
    vi.mocked(capacidadDigitalReal).mockResolvedValue({...V2,metricas:true});
    guardarResultadosAuto('c26',{reg1:{huella:huellaNegocio(identidad(1)),fecha:new Date().toISOString(),avisos:[],
      evidencias:[{campo:'instagram',url:'https://www.instagram.com/ficticio1',procedencias:[{fuente:'osm',origen:'https://www.openstreetmap.org/node/1'}],criterios:['osm','nombre','calle']}]}});
    const aplicar=vi.fn();
    render(<Real aplicar={aplicar}/>);
    fireEvent.click(fila(1));
    await waitFor(()=>expect(screen.getByRole('status',{name:'Revisión digital oficial'})).toHaveTextContent('guardado oficial habilitado'));
    const boton=(name:string)=>within(foco()).getByRole('button',{name});
    fireEvent.click(boton('Revisión rápida'));
    fireEvent.click(boton('Web oficial: comprobado que no tiene'));
    const url=within(foco()).getByRole('link',{name:'Buscar en Maps'}).getAttribute('href')!;
    fireEvent.click(boton('Sí, búsqueda correcta'));
    expect(guardarDigitalReal).not.toHaveBeenCalled();
    fireEvent.change(await screen.findByRole('textbox',{name:'Nº de reseñas'}),{target:{value:'25'}});
    fireEvent.change(within(foco()).getByRole('combobox',{name:'Responde reseñas'}),{target:{value:'si'}});
    fireEvent.click(boton('Siguiente campo'));
    fireEvent.click(boton('Anterior campo'));
    expect(screen.getByRole('textbox',{name:'Nº de reseñas'})).toHaveValue('25');
    // La propuesta automática de Instagram se omite; navegar no la acepta.
    for(let i=0;i<5;i++) fireEvent.click(boton('Omitir campo'));
    expect(screen.getByText('Resumen de decisiones')).toBeInTheDocument();
    expect(trabajo().reg1.decisiones.instagram).toBeUndefined();
    const decisiones={web:{valor:'no'},googleBusiness:{valor:'si',url,tipo:'busqueda'},numResenas:{valor:25},respondeResenas:{valor:'si'}} as const;
    const cambio={registroId:'reg1',version:21,revision:revision(1,decisiones)};
    vi.mocked(guardarDigitalReal).mockRejectedValueOnce(Error('Conflicto de prueba rápida'));
    fireEvent.click(within(foco()).getByRole('button',{name:/Guardar en censo y siguiente establecimiento/}));
    await screen.findByText('Conflicto de prueba rápida');
    expect(within(foco()).getByRole('heading',{name:'Comercio ficticio 1'})).toBeInTheDocument();
    expect(trabajo().reg1.metricas.numResenas.entrada).toBe('25');
    vi.mocked(guardarDigitalReal).mockResolvedValueOnce(cambio);
    fireEvent.click(within(foco()).getByRole('button',{name:/Guardar en censo y siguiente establecimiento/}));
    await waitFor(()=>expect(aplicar).toHaveBeenCalledWith(cambio));
    expect(guardarDigitalReal).toHaveBeenLastCalledWith('reg1',20,identidad(1),decisiones);
    expect(trabajo().reg1.estado).toBe('pendiente');
    expect(trabajo().reg1.decisiones.instagram).toBeUndefined();
    await waitFor(()=>expect(within(foco()).getByRole('heading',{name:'Comercio ficticio 2'})).toBeInTheDocument());
    expect(screen.getByText('Paso 1 de 6')).toBeInTheDocument();
  });


  it('Enter guarda en el censo lo decidido y avanza; si el servidor falla, no avanza ni pierde el borrador',async()=>{
    vi.mocked(capacidadDigitalReal).mockResolvedValue(V2);
    const aplicar=vi.fn();
    render(<Real aplicar={aplicar}/>);
    await waitFor(()=>expect(screen.getByRole('status',{name:'Revisión digital oficial'})).toHaveTextContent('guardado oficial habilitado'));
    expect(within(foco()).getByRole('heading',{name:'Comercio ficticio 1'})).toBeInTheDocument();
    fireEvent.click(within(filaCampo(1)).getByRole('button',{name:'Web oficial: comprobado que no tiene'}));
    vi.mocked(guardarDigitalReal).mockRejectedValueOnce(Error('Conflicto con el censo'));
    fireEvent.keyDown(document.body,{key:'Enter'});
    await waitFor(()=>expect(screen.getByText(/Conflicto con el censo/)).toBeInTheDocument());
    expect(within(foco()).getByRole('heading',{name:'Comercio ficticio 1'})).toBeInTheDocument();
    expect(trabajo().reg1.decisiones.web.valor).toBe('no');
    const cambio:CambioDigitalReal={registroId:'reg1',version:21,revision:revision(1,{web:{valor:'no'}})};
    vi.mocked(guardarDigitalReal).mockResolvedValueOnce(cambio);
    fireEvent.click(screen.getByRole('button',{name:/Guardar en censo y siguiente/}));
    await waitFor(()=>expect(aplicar).toHaveBeenCalledWith(cambio));
    expect(guardarDigitalReal).toHaveBeenLastCalledWith('reg1',20,identidad(1),{web:{valor:'no'}});
    await waitFor(()=>expect(within(foco()).getByRole('heading',{name:'Comercio ficticio 2'})).toBeInTheDocument());
  });

  it('«Sí, sin enlace»: con la 0019 se guarda sin URL (también con Mayús+número); con la 0018 se queda en el borrador',async()=>{
    vi.mocked(capacidadDigitalReal).mockResolvedValue(V2);
    const {unmount}=render(<Real/>);
    await waitFor(()=>expect(within(filaCampo(4)).getByRole('button',{name:'Facebook: tiene, sin copiar el enlace'})).toBeInTheDocument());
    fireEvent.keyDown(document.body,{key:'!',code:'Digit4',shiftKey:true});
    expect(trabajo().reg1.decisiones.facebook).toMatchObject({valor:'si'});
    expect(trabajo().reg1.decisiones.facebook.url).toBeUndefined();
    expect(filaCampo(4)).toHaveTextContent('Sin enlace');
    vi.mocked(guardarDigitalReal).mockResolvedValueOnce({registroId:'reg1',version:21,revision:revision(1,{facebook:{valor:'si'}})});
    fireEvent.keyDown(document.body,{key:'Enter'});
    await waitFor(()=>expect(guardarDigitalReal).toHaveBeenLastCalledWith('reg1',20,identidad(1),{facebook:{valor:'si'}}));
    unmount();
    vi.mocked(guardarDigitalReal).mockClear();
    vi.mocked(capacidadDigitalReal).mockResolvedValue({...V2,sinEnlace:false,busquedaMaps:false,rectificar:false});
    render(<Real/>);
    fireEvent.click(fila(2));
    await waitFor(()=>expect(screen.getByRole('status',{name:'Revisión digital oficial'})).toHaveTextContent('hasta aplicar la 0019'));
    expect(within(filaCampo(4)).queryByRole('button',{name:/sin copiar el enlace/})).not.toBeInTheDocument();
    fireEvent.keyDown(document.body,{key:'!',code:'Digit4',shiftKey:true});
    expect(trabajo().reg2).toBeUndefined();
  });

  it('con la 0019 mantiene los controles de presencia y oculta las métricas', async () => {
    vi.mocked(capacidadDigitalReal).mockResolvedValue(V2);
    db.revisionesDigitalRegistros = { reg1: revision(1, { googleBusiness: { valor: 'si' } }) };
    render(<Real/>);
    await within(filaCampo(2)).findByRole('button', { name: /rectificar la decisión oficial/ });
    expect(screen.queryByRole('textbox', { name: 'Nº de reseñas' })).not.toBeInTheDocument();
  });

  it('con la 0020 Enter guarda las métricas y presencias juntas y avanza', async () => {
    vi.mocked(capacidadDigitalReal).mockResolvedValue({ ...V2, metricas: true });
    db.revisionesDigitalRegistros = { reg1: revision(1, { googleBusiness: { valor: 'si' } }) };
    const aplicar = vi.fn();
    render(<Real aplicar={aplicar}/>);
    const resenas = await screen.findByRole('textbox', { name: 'Nº de reseñas' });
    expect(resenas).toHaveValue('');
    fireEvent.change(within(filaCampo(2)).getByRole('combobox'), { target: { value: 'si' } });
    fireEvent.change(resenas, { target: { value: '0' } });
    expect(within(filaCampo(2)).queryByRole('combobox')).not.toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: '!', code: 'Digit3', shiftKey: true });
    fireEvent.change(screen.getByRole('textbox', { name: 'Seguidores Instagram' }), { target: { value: '42,9 mil' } });
    const decisiones = { instagram: { valor: 'si' }, numResenas: { valor: 0 }, seguidoresInstagram: { valor: 42900, aproximado: true } } as const;
    const cambio = { registroId: 'reg1', version: 21, revision: revision(1, { ...decisiones, googleBusiness: { valor: 'si' } }) };
    vi.mocked(guardarDigitalReal).mockResolvedValueOnce(cambio);
    fireEvent.keyDown(document.body, { key: 'Enter' });
    await waitFor(() => expect(aplicar).toHaveBeenCalledWith(cambio));
    expect(guardarDigitalReal).toHaveBeenLastCalledWith('reg1', 20, identidad(1), decisiones);
    expect(trabajo().reg1.metricas.respondeResenas.entrada).toBe('si');
    expect(within(foco()).getByRole('heading', { name: 'Comercio ficticio 2' })).toBeInTheDocument();
  });

  it('conserva métricas entre negocios, recargas y cambios de versión ajenos', async () => {
    vi.mocked(capacidadDigitalReal).mockResolvedValue({ ...V2, metricas: true });
    db.revisionesDigitalRegistros = { reg1: revision(1, { googleBusiness: { valor: 'si' } }),
      reg2: revision(2, { instagram: { valor: 'si' } }) };
    const aplicar = vi.fn();
    const primera = render(<Real aplicar={aplicar}/>);
    fireEvent.change(await screen.findByRole('textbox', { name: 'Nº de reseñas' }), { target: { value: '25' } });
    fireEvent.click(fila(2));
    fireEvent.change(screen.getByRole('textbox', { name: 'Seguidores Instagram' }), { target: { value: '42,9 mil' } });
    primera.unmount();
    render(<Real aplicar={aplicar} version={21}/>);
    fireEvent.click(fila(1));
    expect(await screen.findByRole('textbox', { name: 'Nº de reseñas' })).toHaveValue('25');
    fireEvent.click(fila(2));
    expect(screen.getByRole('textbox', { name: 'Seguidores Instagram' })).toHaveValue('42,9 mil');
  });

  it('Enter preserva los datos sin guardar ante un error y mantiene incompleta la revisión parcial', async () => {
    vi.mocked(capacidadDigitalReal).mockResolvedValue({ ...V2, metricas: true });
    db.revisionesDigitalRegistros = { reg1: revision(1, {
      web: { valor: 'no' }, googleBusiness: { valor: 'si' }, instagram: { valor: 'no' },
      facebook: { valor: 'no' }, twitter: { valor: 'no' }, ventaOnline: { valor: 'no' },
    }) };
    render(<Real/>);
    const resenas = await screen.findByRole('textbox', { name: 'Nº de reseñas' });
    expect(within(fila(1)).getByText('6/8')).not.toHaveClass('completo');
    fireEvent.change(resenas, { target: { value: '25' } });
    vi.mocked(guardarDigitalReal).mockRejectedValueOnce(Error('Conflicto de prueba'));
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(await screen.findByText('Conflicto de prueba')).toBeInTheDocument();
    expect(resenas).toHaveValue('25');
    const guardado = { ...db.revisionesDigitalRegistros.reg1,
      decisiones: { ...db.revisionesDigitalRegistros.reg1.decisiones, numResenas: { valor: 25 } } };
    vi.mocked(guardarDigitalReal).mockResolvedValueOnce({ registroId: 'reg1', version: 21, revision: guardado });
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(await screen.findByText(/la revisión digital sigue incompleta/)).toBeInTheDocument();
    expect(trabajo().reg1.estado).toBe('pendiente');
    expect(trabajo().reg1.metricas?.numResenas).toBeUndefined();
  });

  it('Maps con la 0019: la búsqueda confirmada se guarda marcada como búsqueda, no como ficha',async()=>{
    vi.mocked(capacidadDigitalReal).mockResolvedValue(V2);
    render(<Real/>);
    const google=filaCampo(2);
    const url=within(google).getByRole('link',{name:'Buscar en Maps'}).getAttribute('href')!;
    vi.mocked(guardarDigitalReal).mockResolvedValueOnce({registroId:'reg1',version:21,revision:revision(1,{googleBusiness:{valor:'si',url,tipo:'busqueda'}})});
    const boton=within(google).getByRole('button',{name:'Es correcto y guardar'});
    await waitFor(()=>expect(boton).toBeEnabled());
    fireEvent.click(boton);
    await waitFor(()=>expect(guardarDigitalReal).toHaveBeenLastCalledWith('reg1',20,identidad(1),{googleBusiness:{valor:'si',url,tipo:'busqueda'}}));
  });

  it('un borrador de otro ocupante (otra huella) no se aplica; uno antiguo sin huella se conserva y exige reconfirmar',()=>{
    localStorage.setItem('ulit-censo-radar-trabajo-v2:c26',JSON.stringify({
      reg1:{decisiones:{web:{valor:'no',fecha:''}},descartadas:[],manuales:{},estado:'revisado',actualizado:'2026-11-01T00:00:00Z',huella:'otro negocio|calle|9'},
      reg2:{decisiones:{web:{valor:'no',fecha:''}},descartadas:[],manuales:{},estado:'revisado',actualizado:'2026-11-01T00:00:00Z'},
    }));
    render(<Pantalla/>);
    // Ni el de otro ocupante ni el antiguo cuentan como revisados.
    expect(screen.getByRole('button',{name:/^0 Revisados/})).toBeInTheDocument();
    expect(filaCampo(1)).not.toHaveTextContent('Confirmado por ti');
    fireEvent.click(within(filaCampo(2)).getByRole('button',{name:'Ficha de Google: comprobado que no tiene'}));
    expect(trabajo().reg1.decisiones).toEqual({googleBusiness:expect.objectContaining({valor:'no'})});
    expect(trabajo().reg1.huella).toBe(huellaNegocio(identidad(1)));
    fireEvent.click(fila(2));
    expect(filaCampo(1)).not.toHaveTextContent('Confirmado por ti');
    const caja=screen.getByRole('group',{name:'Decisiones por reconfirmar'});
    expect(caja).toHaveTextContent('Web oficial No');
    // Otra acción en el negocio no lo adopta en silencio: sigue conservado aparte.
    fireEvent.click(within(filaCampo(2)).getByRole('button',{name:'Ficha de Google: comprobado que no tiene'}));
    expect(trabajo().reg2.decisiones.web).toBeUndefined();
    expect(trabajo().reg2.porReconfirmar.web.valor).toBe('no');
    expect(trabajo().reg2.huella).toBe(huellaNegocio(identidad(2)));
    fireEvent.click(within(caja).getByRole('button',{name:'Reconfirmar para este negocio'}));
    expect(filaCampo(1)).toHaveTextContent('Confirmado por ti: No tiene');
    expect(trabajo().reg2.porReconfirmar).toBeUndefined();
    expect(screen.queryByRole('group',{name:'Decisiones por reconfirmar'})).not.toBeInTheDocument();
  });

  it('con el censo real, un borrador antiguo no se oficializa con Enter: no guarda ni avanza hasta reconfirmar',async()=>{
    vi.mocked(capacidadDigitalReal).mockResolvedValue(V2);
    localStorage.setItem('ulit-censo-radar-trabajo-v2:c26',JSON.stringify({
      reg1:{decisiones:{web:{valor:'no',fecha:'2026-10-01T00:00:00Z'}},descartadas:[],manuales:{},estado:'pendiente',actualizado:'2026-10-01T00:00:00Z'},
    }));
    render(<Real/>);
    await waitFor(()=>expect(screen.getByRole('status',{name:'Revisión digital oficial'})).toHaveTextContent('guardado oficial habilitado'));
    expect(within(foco()).getByRole('button',{name:/Sin guardar en el censo: no avanza/})).toBeInTheDocument();
    fireEvent.keyDown(document.body,{key:'Enter'});
    await waitFor(()=>expect(screen.getByText(/por reconfirmar para este negocio\. No se avanza/)).toBeInTheDocument());
    expect(guardarDigitalReal).not.toHaveBeenCalled();
    expect(within(foco()).getByRole('heading',{name:'Comercio ficticio 1'})).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Reconfirmar para este negocio'}));
    vi.mocked(guardarDigitalReal).mockResolvedValueOnce({registroId:'reg1',version:21,revision:revision(1,{web:{valor:'no'}})});
    fireEvent.keyDown(document.body,{key:'Enter'});
    await waitFor(()=>expect(guardarDigitalReal).toHaveBeenLastCalledWith('reg1',20,identidad(1),{web:{valor:'no'}}));
    await waitFor(()=>expect(within(foco()).getByRole('heading',{name:'Comercio ficticio 2'})).toBeInTheDocument());
  });

  it('una decisión retirada por rectificación no reaparece desde el borrador de otro navegador',async()=>{
    vi.mocked(capacidadDigitalReal).mockResolvedValue(V2);
    // En el censo: la web se retiró el 2/12 (vuelve a pendiente); instagram sigue guardado.
    db.revisionesDigitalRegistros={reg1:revision(1,{instagram:{valor:'no'}},{rectificaciones:[
      {campo:'web',anterior:{valor:'si',url:'https://a-ficticia.es/'},nueva:null,motivo:'Era de un homónimo',porId:'revisor',fecha:'2026-12-02T12:00:00Z'}]})};
    // Borrador de otro navegador (o copia importada) anterior a la retirada.
    localStorage.setItem('ulit-censo-radar-trabajo-v2:c26',JSON.stringify({
      reg1:{decisiones:{web:{valor:'si',url:'https://a-ficticia.es/',fecha:'2026-12-01T09:00:00Z'}},descartadas:[],manuales:{},
        estado:'pendiente',actualizado:'2026-12-01T09:00:00Z',huella:huellaNegocio(identidad(1))},
    }));
    render(<Real/>);
    await waitFor(()=>expect(screen.getByRole('status',{name:'Revisión digital oficial'})).toHaveTextContent('guardado oficial habilitado'));
    expect(filaCampo(1)).not.toHaveTextContent('Confirmado por ti');
    expect(screen.getByRole('group',{name:'Decisiones por reconfirmar'})).toHaveTextContent('Web oficial Sí (https://a-ficticia.es/)');
    expect(screen.getByRole('button',{name:'Guardar en censo'})).toBeDisabled();
    fireEvent.keyDown(document.body,{key:'Enter'});
    await waitFor(()=>expect(screen.getByText(/No se avanza/)).toBeInTheDocument());
    expect(guardarDigitalReal).not.toHaveBeenCalled();
  });

  it('sin permiso del servidor, Enter no avanza con decisiones sin guardar; «Revisar en local» y «Omitir» son explícitos',async()=>{
    vi.mocked(capacidadDigitalReal).mockResolvedValue({habilitada:false,sinEnlace:false,busquedaMaps:false,rectificar:false});
    render(<Real/>);
    await waitFor(()=>expect(screen.getByRole('status',{name:'Revisión digital oficial'})).toBeInTheDocument());
    fireEvent.click(within(filaCampo(1)).getByRole('button',{name:'Web oficial: comprobado que no tiene'}));
    expect(within(foco()).getByRole('button',{name:/Sin guardar en el censo: no avanza/})).toBeInTheDocument();
    fireEvent.keyDown(document.body,{key:'Enter'});
    await waitFor(()=>expect(screen.getByText(/el servidor no autoriza el guardado oficial\. No se avanza/)).toBeInTheDocument());
    expect(within(foco()).getByRole('heading',{name:'Comercio ficticio 1'})).toBeInTheDocument();
    expect(trabajo().reg1.estado).toBe('pendiente');
    expect(guardarDigitalReal).not.toHaveBeenCalled();
    // Omitir: pasa al siguiente sin tocar nada.
    fireEvent.click(screen.getByRole('button',{name:'Omitir'}));
    expect(within(foco()).getByRole('heading',{name:'Comercio ficticio 2'})).toBeInTheDocument();
    expect(trabajo().reg2).toBeUndefined();
    fireEvent.click(fila(1));
    // Revisar en local: decisión explícita, queda solo en este navegador.
    fireEvent.click(screen.getByRole('button',{name:'Revisar en local y siguiente'}));
    expect(trabajo().reg1).toMatchObject({estado:'revisado',decisiones:{web:{valor:'no'}}});
    expect(screen.getByText(/revisado solo en este navegador \(no guardado en el censo\)/)).toBeInTheDocument();
    expect(guardarDigitalReal).not.toHaveBeenCalled();
  });

  it('con la 0018, un «sí sin enlace» del borrador no se pierde ni se da por guardado: Enter guarda lo posible y no avanza',async()=>{
    vi.mocked(capacidadDigitalReal).mockResolvedValue({habilitada:true,sinEnlace:false,busquedaMaps:false,rectificar:false});
    localStorage.setItem('ulit-censo-radar-trabajo-v2:c26',JSON.stringify({
      reg1:{decisiones:{facebook:{valor:'si',fecha:'2026-12-03T09:00:00Z'},web:{valor:'no',fecha:'2026-12-03T09:00:00Z'}},descartadas:[],manuales:{},
        estado:'pendiente',actualizado:'2026-12-03T09:00:00Z',huella:huellaNegocio(identidad(1))},
    }));
    const aplicar=vi.fn();
    render(<Real aplicar={aplicar}/>);
    await waitFor(()=>expect(within(foco()).getByRole('button',{name:/Guardar en censo lo posible \(no avanza\)/})).toBeInTheDocument());
    vi.mocked(guardarDigitalReal).mockResolvedValueOnce({registroId:'reg1',version:21,revision:revision(1,{web:{valor:'no'}})});
    fireEvent.keyDown(document.body,{key:'Enter'});
    await waitFor(()=>expect(guardarDigitalReal).toHaveBeenLastCalledWith('reg1',20,identidad(1),{web:{valor:'no'}}));
    await waitFor(()=>expect(screen.getByText(/«sí sin enlace» antes de la migración 0019\)\. No se avanza/)).toBeInTheDocument());
    expect(within(foco()).getByRole('heading',{name:'Comercio ficticio 1'})).toBeInTheDocument();
    expect(trabajo().reg1.decisiones.facebook).toMatchObject({valor:'si'});
    expect(trabajo().reg1.estado).toBe('pendiente');
  });

  it('rectificar una decisión oficial exige motivo, usa la RPC de rectificación y muestra el historial',async()=>{
    vi.mocked(capacidadDigitalReal).mockResolvedValue(V2);
    db.revisionesDigitalRegistros={reg1:revision(1,{web:{valor:'si',url:'https://a-ficticia.es/'}})};
    const aplicar=vi.fn();
    render(<Real aplicar={aplicar}/>);
    const rect=await within(filaCampo(1)).findByRole('button',{name:'Web oficial: rectificar la decisión oficial'});
    fireEvent.click(rect);
    const form=screen.getByRole('form',{name:'Rectificar Web oficial'});
    const enviar=within(form).getByRole('button',{name:'Guardar rectificación'});
    expect(enviar).toBeDisabled();
    fireEvent.change(within(form).getByRole('textbox'),{target:{value:'La web era de un homónimo'}});
    const cambio:CambioDigitalReal={registroId:'reg1',version:21,revision:revision(1,{web:{valor:'no'}},{rectificaciones:[
      {campo:'web',anterior:{valor:'si',url:'https://a-ficticia.es/'},nueva:{valor:'no'},motivo:'La web era de un homónimo',porId:'revisor',fecha:'2026-12-03T11:00:00Z'}]})};
    vi.mocked(rectificarDigitalReal).mockResolvedValueOnce(cambio);
    fireEvent.click(enviar);
    await waitFor(()=>expect(aplicar).toHaveBeenCalledWith(cambio));
    expect(rectificarDigitalReal).toHaveBeenCalledWith('reg1',20,identidad(1),'web',{valor:'no'},'La web era de un homónimo');
    expect(guardarDigitalReal).not.toHaveBeenCalled();
  });
});
