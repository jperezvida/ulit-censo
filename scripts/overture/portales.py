"""
Portales oficiales (calle + número + posición) para situar los locales en la vista 3D. Sin datos del censo.

  1) python3 scripts/overture/portales.py extraer --release 2026-12-16.0 --salida portales.parquet
  2) python3 scripts/overture/portales.py exportar --portales portales.parquet \
       --salida public/data/medina-portales.json --release 2026-12-16.0 \
       --equivalencia "Plaza Mayor de la Hispanidad=PLAZA MAYOR" \
       --equivalencia "Calle de Leonor de Aragón=CALLE DOÑA LEONOR" \
       --equivalencia "Vereda del Pozo de la Nieve=CALLE POZO DE LA NIEVE"

Las equivalencias son nombres distintos de una misma vía YA documentados (docs/fase2/CALLEJERO-OFICIAL-INE.md);
no se deducen. Las que no existan entre los portales se avisan y no se guardan.

Requiere pyarrow y shapely. Origen: conjunto estatal de direcciones publicado en OpenAddresses
(`es/countrywide`, CC BY 4.0), vía Overture Maps (tema `addresses`). Se guarda por calle: {calle: [número, x, y, …]}.
"""
import argparse, json, re
from edificios import BBOX, ESCALA

def extraer(release, salida):
    import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as fs, pyarrow.parquet as pq
    s3 = fs.S3FileSystem(anonymous=True, region='us-west-2')
    d = ds.dataset(f'overturemaps-us-west-2/release/{release}/theme=addresses/type=address/', filesystem=s3, format='parquet')
    f = ((pc.field('bbox', 'xmin') < BBOX[2]) & (pc.field('bbox', 'xmax') > BBOX[0])
         & (pc.field('bbox', 'ymin') < BBOX[3]) & (pc.field('bbox', 'ymax') > BBOX[1]))
    t = d.to_table(filter=f, columns=['id', 'geometry', 'street', 'number', 'sources'])
    pq.write_table(t, salida)
    print(f'{t.num_rows} portales · release {release} · {salida}')

def exportar(portales, salida, release, equivalencias):
    import pyarrow.parquet as pq
    from shapely import wkb
    calles, fuera = {}, 0
    for r in pq.read_table(portales).to_pylist():
        num = re.sub(r'\s+', '', (r['number'] or '')).upper()
        g = wkb.loads(bytes(r['geometry']))
        if not r['street'] or not re.fullmatch(r'\d+[A-Z]?', num) or not (BBOX[0] <= g.x <= BBOX[2] and BBOX[1] <= g.y <= BBOX[3]):
            fuera += 1
            continue
        calles.setdefault(r['street'].strip(), {}).setdefault(num, (round(g.x * ESCALA), round(g.y * ESCALA)))
    n = sum(len(v) for v in calles.values())
    pares = dict(e.split('=', 1) for e in equivalencias)
    for nombre, calle in list(pares.items()):
        if calle not in calles: print(f'AVISO: «{calle}» no está entre los portales; se omite «{nombre}».'); del pares[nombre]
    fuente = {'release': release, 'tema': 'addresses', 'zona': 'Medina del Campo (zona urbana)', 'bbox': BBOX, 'escala': ESCALA,
              'formato': '{calle: [número, x, y, …]} en microgrados', 'portales': n, 'calles': len(calles), 'equivalencias': pares,
              'licencia': 'Direcciones es/countrywide (OpenAddresses): CC BY 4.0 · vía Overture Maps Foundation'}
    orden = lambda k: (int(re.match(r'\d+', k)[0]), k)
    with open(salida, 'w', encoding='utf-8') as fh:
        fh.write('{"__fuente":' + json.dumps(fuente, ensure_ascii=False, separators=(',', ':')) + ',"calles":{\n')
        fh.write(',\n'.join(json.dumps(c, ensure_ascii=False) + ':' + json.dumps([v for k in sorted(ps, key=orden) for v in (k, *ps[k])], separators=(',', ':')) for c, ps in sorted(calles.items())))
        fh.write('\n}}\n')
    print(json.dumps({**fuente, 'descartados': fuera}, ensure_ascii=False))

if __name__ == '__main__':
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    s = a.add_subparsers(dest='orden', required=True)
    x = s.add_parser('extraer'); x.add_argument('--release', required=True); x.add_argument('--salida', required=True)
    e = s.add_parser('exportar'); e.add_argument('--portales', required=True); e.add_argument('--salida', required=True); e.add_argument('--release', required=True); e.add_argument('--equivalencia', action='append', default=[])
    o = a.parse_args()
    extraer(o.release, o.salida) if o.orden == 'extraer' else exportar(o.portales, o.salida, o.release, o.equivalencia)
