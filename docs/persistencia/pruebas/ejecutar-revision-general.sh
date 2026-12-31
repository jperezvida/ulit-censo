#!/usr/bin/env bash
# PostgreSQL 17 completamente desechable: NO se conecta a Supabase ni a redes.
set -euo pipefail
D="${1:?directorio temporal}"
B=/usr/lib/postgresql/17/bin
SQL=/work/docs/persistencia/sql
P=/work/docs/persistencia/pruebas
rm -rf "$D"
mkdir -p "$D"
chown postgres "$D"
su postgres -c "$B/initdb -D $D/datos -A trust -U postgres >/dev/null"
su postgres -c "$B/pg_ctl -D $D/datos -o '-p 54339 -k $D -c listen_addresses=' -l $D/log.txt start >/dev/null"
trap 'su postgres -c "$B/pg_ctl -D $D/datos stop -m fast >/dev/null"' EXIT
q() { psql -h "$D" -p 54339 -U postgres -d postgres -X -v ON_ERROR_STOP=1 -q "$@"; }
q -f "$P/emulacion_supabase.sql"
q -f "$SQL/20261104_0001_ulit_censo_esquema.sql"
q -f "$SQL/20261104_0002_ulit_censo_operaciones.sql"
q -f "$SQL/20261105_0004_ulit_censo_inicializacion_real.sql"
q -f "$SQL/20261110_0010_revision_general_2026.sql"
q -f "$SQL/20261111_0011_lectura_paginada_real.sql"
q -f "$SQL/20261112_0012_fachada_real_2026.sql"
q -f "$P/revision_general_2026.sql"
q -f "$P/lectura_paginada_2026.sql"
q -f "$P/fachada_real_2026.sql"
q -f "$SQL/20261113_0013_revision_ocupacion_y_rapidez.sql"
q -f "$P/revision_ocupacion_rapida_2026.sql"
q -f "$SQL/20261114_0014_vacios_limpieza_integral.sql"
q -f "$P/vacios_limpieza_integral_2026.sql"
q -f "$SQL/20261114_0015_ocupados_sin_fachada.sql"
q -f "$P/ocupado_quitar_fachada_2026.sql"
q -f "$SQL/20261116_0016_categorizar_it1_2026.sql"
q -f "$P/categorizar_it1_2026.sql"
q -f "$SQL/20261125_0017_franquicias_it1_2026.sql"
q -f "$P/franquicias_it1_2026.sql"
q -f "$SQL/20261130_0018_revision_digital_registros_2026.sql"
q -f "$P/revision_digital_2026.sql"
q -f "$SQL/20261203_0019_revision_digital_v2_2026.sql"
q -f "$P/revision_digital_v2_2026.sql"
q -f "$SQL/20261217_0020_revisiones_todos_itinerarios_2026.sql"
q -f "$P/revisiones_todos_itinerarios_2026.sql"
q -f "$SQL/20261226_0023_municipios_y_censos.sql"
q -f "$SQL/20261231_0024_ciclo_del_censo.sql"
q -f "$P/ciclo_del_censo.sql"
echo '✓ Fase 1, categorización, franquicias y revisión digital: migraciones 0010–0020, 0023 y 0024 verificadas en PostgreSQL 17 aislado'
