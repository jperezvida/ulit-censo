"""
Callejero de un municipio desde Overture Maps (vías de OpenStreetMap, ODbL). Sin coste ni credenciales.

  python3 callejero.py --release 2026-12-16.0 --relacion 348849 --nombre Valladolid \
      --bbox=-4.94,41.51,-4.62,41.83 --salida public/data/valladolid-callejero.json

Escribe el MISMO formato que Overpass, que la aplicación ya sabe leer y comprobar (leerOsmMunicipio): el límite
municipal y las vías y plazas con nombre. `--relacion` es la relación OSM del MUNICIPIO (nivel 8), no la de la
provincia, que suele llamarse igual. Requiere pyarrow y shapely.
"""
import argparse, datetime, hashlib, json, sys

VIAS = {'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'pedestrian', 'trunk'}

def extraer(release, tema, bbox):
    import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as fs
    s3 = fs.S3FileSystem(anonymous=True, region='us-west-2')
    d = ds.dataset(f'overturemaps-us-west-2/release/{release}/{tema}/', filesystem=s3, format='parquet')
    c = lambda k: pc.field('bbox', k)
    f = (c('xmin') < bbox[2]) & (c('xmax') > bbox[0]) & (c('ymin') < bbox[3]) & (c('ymax') > bbox[1])
    return d.to_table(filter=f).to_pylist()

def fuentes(x): return [s['record_id'].split('@')[0] for s in x['sources'] or [] if s['dataset'] == 'OpenStreetMap' and s['record_id']]
def nombre(x): return ((x['names'] or {}).get('primary') or '').strip()
def puntos(coords): return [{'lat': round(y, 6), 'lon': round(x, 6)} for x, y in coords]

def main():
    import shapely
    from shapely.ops import linemerge
    a = argparse.ArgumentParser(); [a.add_argument(f'--{k}', required=True) for k in ('release', 'relacion', 'nombre', 'bbox', 'salida')]
    # `--bbox=-4.9,...` evita que el signo menos se confunda con una opción.
    o = a.parse_args(); bbox = [float(n) for n in o.bbox.split(',')]
    lim = [x for x in extraer(o.release, 'theme=divisions/type=division_area', bbox) if f'r{o.relacion}' in fuentes(x) and x['class'] == 'land']
    if len(lim) != 1 or nombre(lim[0]) != o.nombre or lim[0]['subtype'] != 'locality': sys.exit(f'Límite no válido: {[(nombre(x), x["subtype"]) for x in lim]}')
    g = shapely.from_wkb(lim[0]['geometry']); polis = list(getattr(g, 'geoms', [g])); shapely.prepare(g)
    miembros = [{'type': 'way', 'ref': i, 'role': 'outer', 'geometry': puntos(p.exterior.coords)} for i, p in enumerate(polis)]
    miembros += [{'type': 'way', 'ref': 1000 + i, 'role': 'inner', 'geometry': puntos(r.coords)} for i, r in enumerate(r for p in polis for r in p.interiors)]
    elementos = [{'type': 'relation', 'id': int(o.relacion), 'tags': {'boundary': 'administrative', 'admin_level': '8', 'name': o.nombre}, 'members': miembros}]

    vias = {}
    for x in extraer(o.release, 'theme=transportation/type=segment', bbox):
        geo = shapely.from_wkb(x['geometry']); ids = fuentes(x)
        if x['subtype'] == 'road' and x['class'] in VIAS and nombre(x) and ids and geo.intersects(g):
            vias.setdefault((ids[0], nombre(x)), [x['class'], []])[1].append(geo)
    usados, sueltos = set(), 0
    for (ref, n), (clase, geos) in sorted(vias.items()):
        m = linemerge(geos) if len(geos) > 1 else geos[0]
        for parte in getattr(m, 'geoms', [m]):
            i = int(ref[1:])
            # Un tramo no contiguo de la misma vía necesita otro identificador: se marca con un sufijo de 3 cifras.
            k = 0
            while i in usados: k += 1; i = int(ref[1:]) * 1000 + k
            sueltos += k > 0; usados.add(i)
            elementos.append({'type': 'way', 'id': i, 'tags': {'name': n, 'highway': clase}, 'geometry': puntos(parte.coords)})
    plazas = 0
    for x in extraer(o.release, 'theme=base/type=land_use', bbox):
        if x['subtype'] != 'pedestrian' or not nombre(x) or not fuentes(x): continue
        geo = shapely.from_wkb(x['geometry'])
        if not geo.intersects(g): continue
        for p in getattr(geo, 'geoms', [geo]):
            if p.geom_type != 'Polygon': continue
            i = int(fuentes(x)[0][1:])
            while i in usados: i = i * 1000 + 1
            usados.add(i); plazas += 1
            elementos.append({'type': 'way', 'id': i, 'tags': {'name': nombre(x), 'place': 'square'}, 'geometry': puntos(p.exterior.coords)})
    cuerpo = json.dumps(elementos, ensure_ascii=False, separators=(',', ':'))
    meta = {'origen': f'OpenStreetMap vía Overture Maps {o.release}', 'licencia': 'ODbL 1.0', 'atribucion': '© colaboradores de OpenStreetMap, Overture Maps Foundation',
            'urlLicencia': 'https://www.openstreetmap.org/copyright', 'fecha': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
            'fechaDatosOsm': o.release.split('.')[0], 'sha256': hashlib.sha256(cuerpo.encode()).hexdigest(), 'vias': len(elementos) - 1}
    with open(o.salida, 'w', encoding='utf-8') as f: f.write('{"__fuente":' + json.dumps(meta, ensure_ascii=False) + ',\n"elements":' + cuerpo.replace('},{"type":"way","id"', '},\n{"type":"way","id"') + '}\n')
    km2 = shapely.area(shapely.transform(g, lambda c: c * [111.32 * 0.7486, 111.13]))
    print(f'{len(elementos) - 1} elementos ({plazas} plazas, {sueltos} tramos sueltos) · límite {km2:.1f} km² en {len(polis)} partes · {o.salida}')

if __name__ == '__main__': main()
