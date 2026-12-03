/** Solo IDs de Google Places; los nombres/direcciones proceden del propio censo. */
export function enlacePlaceIdGoogle(id: unknown, consulta: string): string | null {
  if(typeof id!=='string' || !/^[A-Za-z0-9_-]{1,512}$/.test(id) || !consulta.trim()) return null;
  const u=new URL('https://www.google.com/maps/search/');
  u.searchParams.set('api','1');
  u.searchParams.set('query',consulta.trim());
  u.searchParams.set('query_place_id',id);
  return u.href.length<=2000?u.href:null;
}
