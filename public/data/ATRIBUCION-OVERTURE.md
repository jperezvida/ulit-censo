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
