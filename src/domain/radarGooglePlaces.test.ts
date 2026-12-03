import { describe,expect,it } from 'vitest';
import { enlacePlaceIdGoogle } from './radarGooglePlaces';
import { campoDeEnlace,urlCampo } from './radarInvestigacion';
import { decisionesDigitalValidas } from './revisionDigitalRegistros';
describe('Enlace directo a Google Maps',()=>{
  it('conserva el identificador en el enlace, el borrador y la decisión oficial',()=>{
    const id='ChIJ_ficticio-123';
    const enlace=enlacePlaceIdGoogle(id,'Tienda ficticia, Calle de prueba 3, Medina del Campo')!;
    const u=new URL(enlace);
    expect(u.origin).toBe('https://www.google.com');
    expect(u.pathname).toBe('/maps/search/');
    expect(u.searchParams.get('api')).toBe('1');
    expect(u.searchParams.get('query_place_id')).toBe(id);
    expect(campoDeEnlace(enlace)).toEqual({campo:'googleBusiness',url:enlace});
    expect(urlCampo('googleBusiness',enlace)).toBe(enlace);
    expect(decisionesDigitalValidas({googleBusiness:{valor:'si',url:enlace}})).toEqual({googleBusiness:{valor:'si',url:enlace}});
  });
  it('rechaza identificadores inválidos y consultas vacías y limita la longitud',()=>{
    for(const id of [null,'','https://example.com','x&foo=1','x'.repeat(513)]) expect(enlacePlaceIdGoogle(id,'Tienda ficticia')).toBeNull();
    expect(enlacePlaceIdGoogle('ChIJ_ficticio','')).toBeNull();
    const u=new URL(enlacePlaceIdGoogle('ChIJ_ficticio','á'.repeat(200))!);
    expect(u.searchParams.get('query_place_id')).toBe('ChIJ_ficticio');
    expect(u.href.length).toBeLessThanOrEqual(500);
  });
});
