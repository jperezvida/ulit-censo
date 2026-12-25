# Lugares de Overture Maps · atribución y licencia

`medina-overture.json` es una instantánea compacta del tema `places` de **Overture Maps**
(versión `2026-11-18.0`, esquema 2.0) para la zona urbana de Medina del Campo: 1.045 lugares públicos.

- © Overture Maps Foundation — https://overturemaps.org/ . Cada registro conserva su identificador GERS
  y los datasets de origen con su fecha (Meta, Microsoft, BrightQuery, Foursquare…), con licencia
  **CDLA-Permissive-2.0** u **ODbL** según la fuente.
- No contiene datos del censo. El Radar la usa solo para PROPONER evidencias; nunca modifica el censo
  ni la ocupación de los locales (`operating_status` es solo informativo).

Para regenerarla (por lotes, nunca desde funciones de Vercel):
`python3 scripts/overture/cruzar.py extraer --release <versión> --salida medina.parquet` y después
`python3 scripts/overture/cruzar.py exportar --lugares medina.parquet --salida public/data/medina-overture.json --release <versión>`.

## Edificios y portales (vista 3D)

Versión `2026-12-16.0`, zona urbana de Medina del Campo. No contienen datos del censo.

- `medina-edificios.json` (tema `buildings`): 5.767 contornos con su número de plantas. Overture lo trae en
  1.773; en los demás es una **estimación** (`e = 1`). © colaboradores de OpenStreetMap, **ODbL 1.0** ·
  Instituto Geográfico Nacional, **CC BY 4.0**.
- `medina-portales.json` (tema `addresses`): 4.288 portales de 261 vías. Conjunto estatal de direcciones
  `es/countrywide` de OpenAddresses, **CC BY 4.0**.

Se regeneran con `scripts/overture/edificios.py` y `scripts/overture/portales.py` (instrucciones al principio de cada uno).
