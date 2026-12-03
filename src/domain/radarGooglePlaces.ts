/** Solo IDs de Google Places; los nombres/direcciones proceden del propio censo. */
export function enlacePlaceIdGoogle(id: unknown, consulta: string): string | null {
  if(typeof id!=='string' || !/^[A-Za-z0-9_-]{1,512}$/.test(id) || !consulta.trim()) return null;
  const u=new URL('https://www.google.com/maps/search/');
  u.searchParams.set('api','1');
  u.searchParams.set('query',consulta.trim());
  u.searchParams.set('query_place_id',id);
  // El borrador del Radar limita las URLs a 500 caracteres. El ID prevalece sobre la consulta de respaldo.
  if(u.href.length>500) u.searchParams.set('query','Medina del Campo');
  return u.href.length<=500?u.href:null;
}
