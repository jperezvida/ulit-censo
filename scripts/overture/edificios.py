"""
Edificios de Overture Maps para la vista 3D del cuadro de mando. Sin coste y sin datos del censo.

  1) Extracción (una vez por versión; nunca desde funciones de Vercel):
       python3 scripts/overture/edificios.py extraer --release 2026-12-16.0 --salida edificios.parquet
  2) Instantánea compacta para la aplicación:
       python3 scripts/overture/edificios.py exportar --edificios edificios.parquet \
         --salida public/data/medina-edificios.json --release 2026-12-16.0

Requiere pyarrow y shapely. Origen: OpenStreetMap (ODbL) e Instituto Geográfico Nacional (CC BY 4.0).

Overture no publica la altura en metros de ningún edificio de esta zona, solo el número de plantas de una
parte. Los demás se marcan como ESTIMADOS (`e = 1`) y la interfaz lo dice: no son una medición.
"""
import argparse, collections, json, math

BBOX = (-4.9385, 41.2965, -4.8955, 41.3255)  # la misma zona que medina-callejero.json
ESCALA = 10 ** 6  # coordenadas en microgrados (≈ 0,1 m), en diferencias respecto al vértice anterior

def extraer(release, salida):
    import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as fs, pyarrow.parquet as pq
    s3 = fs.S3FileSystem(anonymous=True, region='us-west-2')
    d = ds.dataset(f'overturemaps-us-west-2/release/{release}/theme=buildings/type=building/', filesystem=s3, format='parquet')
    xmin, ymin, xmax, ymax = BBOX
    f = ((pc.field('bbox', 'xmin') < xmax) & (pc.field('bbox', 'xmax') > xmin)
         & (pc.field('bbox', 'ymin') < ymax) & (pc.field('bbox', 'ymax') > ymin))
    t = d.to_table(filter=f, columns=['id', 'geometry', 'height', 'num_floors', 'class', 'subtype', 'sources', 'is_underground'])
    pq.write_table(t, salida)
    print(f'{t.num_rows} edificios · release {release} · {salida}')

def plantas_estimadas(clase, area):
    """Solo para dar volumen cuando no consta el dato."""
    if clase in ('church', 'cathedral', 'chapel', 'monastery', 'castle'): return 4
    return 1 if area < 45 else 2

def anillo(coords):
    out, px, py = [], 0, 0
    for x, y in list(coords)[:-1]:  # sin repetir el vértice de cierre
        ix, iy = round(x * ESCALA), round(y * ESCALA)
        if out and ix == px and iy == py: continue
        out += [ix - px, iy - py]
        px, py = ix, iy
    return out

def exportar(edificios, salida, release):
    import pyarrow.parquet as pq
    from shapely import wkb
    filas, origen, con_dato = [], collections.Counter(), 0
    for r in pq.read_table(edificios).sort_by('id').to_pylist():
        if r.get('is_underground'): continue
        g = wkb.loads(bytes(r['geometry']))
        c = g.representative_point()
        if not (BBOX[0] <= c.x <= BBOX[2] and BBOX[1] <= c.y <= BBOX[3]): continue
        for p in (g.geoms if g.geom_type == 'MultiPolygon' else [g]):
            if p.geom_type != 'Polygon' or p.is_empty: continue
            p = p.simplify(0.000002)
            area = p.area * 111320 * math.cos(math.radians(c.y)) * 110540
            if area < 12: continue
            n = r.get('num_floors')
            con_dato += bool(n)
            filas.append([n or plantas_estimadas(r.get('class'), area), 0 if n else 1, anillo(p.exterior.coords), *[anillo(i.coords) for i in p.interiors]])
            origen.update({s['dataset'] for s in (r.get('sources') or [])})
    fuente = {'release': release, 'tema': 'buildings', 'zona': 'Medina del Campo (zona urbana)', 'bbox': BBOX, 'escala': ESCALA,
              'formato': '[plantas, estimadas (0/1), contorno, …patios]; contorno: x,y en microgrados, en diferencias',
              'edificios': len(filas), 'conPlantas': con_dato, 'origen': dict(origen),
              'licencia': 'OpenStreetMap: ODbL 1.0 · Instituto Geográfico Nacional: CC BY 4.0 · vía Overture Maps Foundation'}
    with open(salida, 'w', encoding='utf-8') as fh:
        fh.write('{"__fuente":' + json.dumps(fuente, ensure_ascii=False, separators=(',', ':')) + ',"edificios":[\n')
        fh.write(',\n'.join(json.dumps(f, separators=(',', ':')) for f in filas))
        fh.write('\n]}\n')
    print(json.dumps(fuente, ensure_ascii=False))

if __name__ == '__main__':
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    s = a.add_subparsers(dest='orden', required=True)
    x = s.add_parser('extraer'); x.add_argument('--release', required=True); x.add_argument('--salida', required=True)
    e = s.add_parser('exportar'); e.add_argument('--edificios', required=True); e.add_argument('--salida', required=True); e.add_argument('--release', required=True)
    o = a.parse_args()
    extraer(o.release, o.salida) if o.orden == 'extraer' else exportar(o.edificios, o.salida, o.release)
