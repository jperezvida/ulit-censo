import { describe, expect, it } from 'vitest';
import { resumenItinerarios } from './oficina';
import { baseVacia } from './db';
import { CAMPOS_DIGITAL_REGISTRO, esBusquedaMaps, textoDecisionDigital, decisionesDigitalValidas, digitalRegistroCompleta, prepararDigitalRegistros } from './revisionDigitalRegistros';

function fixture(){
  const db=baseVacia();
  db.campanas.c26={id:'c26',municipioId:'medina',anio:2026,nombre:'Censo 2026',tipo:'actualizacion',
    periodo:{inicio:'2026-01-01'},ambitoCalleIds:[],ampliacionCalleIds:[],estados:{planificacion:'pendiente',campo:'pendiente',revision:'pendiente',validacion:'pendiente'},procedencia:'importado'};
  db.importaciones.imp={id:'imp',campanaId:'c26',municipioId:'medina',tipo:'C-excel-itinerario',archivo:'IT1.xlsx',huella:'abc',fecha:'2026-10-01',filas:2,estado:'confirmada',resumen:{},procedencia:'importado'};
  db.registros.r1={id:'r1',importacionId:'imp',fila:2,datos:{'Nombre del negocio':'Tienda ficticia','Local Vacío':'0','Dirección':'Calle Ejemplo','Num':'5'}};
  db.registros.r2={id:'r2',importacionId:'imp',fila:3,datos:{'Nombre del negocio':'','Local Vacío':'1','Dirección':'Calle Ejemplo','Num':'7'}};
  return db;
}
describe('Revisión digital oficial por registro',()=>{
  it('solo guarda decisiones explícitas con enlaces HTTPS; no inventa ausencias',()=>{
    expect(decisionesDigitalValidas({web:{valor:'si',url:'https://example.com'},instagram:{valor:'si',url:'javascript:alert(1)'},facebook:{valor:'no'},twitter:{valor:'pendiente'},googleBusiness:{valor:'si'}})).toEqual({web:{valor:'si',url:'https://example.com/'},facebook:{valor:'no'},googleBusiness:{valor:'si'}});
  });
  it('0019: «sí» sin enlace y búsqueda de Maps marcada; un enlace inválido nunca se rebaja a «sí sin enlace»',()=>{
    const maps='https://www.google.com/maps/search/?api=1&query=Tienda%20ficticia';
    expect(decisionesDigitalValidas({
      googleBusiness:{valor:'si',url:maps,tipo:'busqueda'},
      web:{valor:'si',url:'https://a.es/',tipo:'busqueda'},
      instagram:{valor:'si',url:'http://a.es/'},
      facebook:{valor:'si',url:''},
    })).toEqual({googleBusiness:{valor:'si',url:maps,tipo:'busqueda'}});
    expect(esBusquedaMaps({url:maps})).toBe(true);
    expect(esBusquedaMaps({url:maps+'&query_place_id=ChIJ'})).toBe(false);
    expect(textoDecisionDigital({valor:'si'})).toBe('Sí (sin enlace)');
    expect(textoDecisionDigital({valor:'no'})).toBe('No tiene');
    expect(textoDecisionDigital({valor:'si',url:maps,tipo:'busqueda'})).toMatch(/^Sí · búsqueda en Maps confirmada: https/);
  });
  it('nunca oficializa enlaces a IP, puertos ni credenciales (igual que la RPC 0018)',()=>{
    expect(decisionesDigitalValidas({web:{valor:'si',url:'https://192.168.1.1/'},instagram:{valor:'si',url:'https://[::1]/'},
      facebook:{valor:'si',url:'https://a.es:8443/'},twitter:{valor:'si',url:'https://u:p@a.es/'}})).toEqual({});
  });
  it('el resumen del itinerario exige seguidores si consta la presencia oficial de una red', () => {
    const db = fixture();
    db.registros.r1.itinerarioId = 'it1';
    db.itinerarios.it1 = { id: 'it1', campanaId: 'c26', codigo: 'IT1', nombre: 'Itinerario 1',
      color: '#123', origen: 'excel', tramos: [], asignadosIds: [], creado: '2026-12-03' };
    db.revisionesDigitalRegistros!.r1 = {
      id: 'r1', registroId: 'r1', campanaId: 'c26', identidad: { nombre: 'Tienda ficticia', direccion: 'Calle Ejemplo', numero: '5' },
      decisiones: { web: { valor: 'no' }, googleBusiness: { valor: 'no' }, instagram: { valor: 'si' },
        facebook: { valor: 'no' }, twitter: { valor: 'no' }, ventaOnline: { valor: 'no' } },
      porId: 'persona', fecha: '2026-12-03',
    };
    expect(resumenItinerarios(db, 'c26', [])[0].digitalExcel).toEqual({ hechos: 0, pendientes: 1 });
    db.revisionesDigitalRegistros!.r1.decisiones.seguidoresInstagram = { valor: 0 };
    expect(resumenItinerarios(db, 'c26', [])[0].digitalExcel).toEqual({ hechos: 1, pendientes: 0 });
  });

  it('distingue guardado parcial, completo y cambio de identidad sin modificar el original',()=>{
    const db=fixture();
    const antes=JSON.stringify(db.registros);
    expect(prepararDigitalRegistros(db,'c26')).toHaveLength(1);
    const r={id:'r1',registroId:'r1',campanaId:'c26',identidad:{nombre:'Tienda ficticia',direccion:'Calle Ejemplo',numero:'5'},decisiones:{web:{valor:'no' as const}},porId:'persona',fecha:'2026-11-30T12:00:00Z'};
    db.revisionesDigitalRegistros!.r1=r;
    expect(prepararDigitalRegistros(db,'c26')[0].completa).toBe(false);
    db.revisionesDigitalRegistros!.r1={...r,decisiones:Object.fromEntries(CAMPOS_DIGITAL_REGISTRO.map(c=>[c,{valor:'no' as const}]))};
    expect(digitalRegistroCompleta(db.revisionesDigitalRegistros!.r1)).toBe(true);
    expect(prepararDigitalRegistros(db,'c26')[0].completa).toBe(true);
    expect(JSON.stringify(db.registros)).toBe(antes);
    db.registros.r1.datos['Nombre del negocio']='Otro negocio';
    expect(prepararDigitalRegistros(db,'c26')[0].revision).toBeUndefined();
  });
});
