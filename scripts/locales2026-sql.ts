/**
 * Convierte `cambios.json` (de `locales2026-plan.ts`) en partes SQL aplicables, cada una por debajo del
 * límite de tamaño de una consulta:
 *
 *   npx tsx scripts/locales2026-sql.ts <cambios.json> <carpeta-salida> <version-actual-del-espacio>
 *
 * Cada parte: identidad del administrador activo, espacio real en estado seguro y con la versión EXACTA
 * esperada (si otra persona guardó algo entre medias, la parte no aplica nada), copia previa verificable
 * (solo la primera parte), `aplicar_interno` (operación e historial por entidad) y comprobación posterior.
 * Las partes contienen datos reales: la carpeta debe estar FUERA del repositorio y no subirse nunca.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ESPACIO = 'real-medina-del-campo-2026';
const LIMITE = 1_200_000;
type Cambio = { c: string; id: string; v: Record<string, unknown> | null };

const [entrada, salida, versionTxt] = process.argv.slice(2);
const version0 = Number(versionTxt);
if (!entrada || !salida || !Number.isInteger(version0) || version0 < 1) throw new Error('Uso: npx tsx scripts/locales2026-sql.ts <cambios.json> <carpeta-salida> <version>');
if (resolve(salida).startsWith(resolve(process.cwd()))) throw new Error('La carpeta de salida debe estar fuera del repositorio (contiene datos reales).');
const cambios: Cambio[] = JSON.parse(readFileSync(entrada, 'utf8'));
if (cambios.some((c) => c.v === null)) throw new Error('El plan no debe borrar nada.');

/** Agrupa por fila de origen (sufijo común «imp-c1-…-<fila>») para que cada fila quede completa en una parte. */
const fila = (c: Cambio) => /imp-c1-real-mun-medina-2026-it\d-[0-9a-f]+-\d+$/.exec(c.id)?.[0] ?? `${c.c}/${c.id}`;
const generales = cambios.filter((c) => c.c === '_raiz' || c.c === 'calles');
const grupos = new Map<string, Cambio[]>();
for (const c of cambios) if (!generales.includes(c)) grupos.set(fila(c), [...(grupos.get(fila(c)) ?? []), c]);
const partes: Cambio[][] = [[...generales]];
let bytes = JSON.stringify(generales).length;
for (const g of grupos.values()) {
  const b = JSON.stringify(g).length;
  if (bytes + b > LIMITE) { partes.push([]); bytes = 0; }
  partes.at(-1)!.push(...g);
  bytes += b;
}

const literal = (s: string) => `$cambios$${s}$cambios$`;
partes.forEach((p, i) => {
  if (p.some((c) => JSON.stringify(c).includes('$cambios$'))) throw new Error('Delimitador presente en los datos.');
  const v = version0 + i;
  const sql = `-- ULIT Censo · Locales propios de 2026 · parte ${i + 1} de ${partes.length} (${p.length} entidades). Versión esperada ${v} → ${v + 1}.
begin;
do $parte$
declare
  v_admin uuid; m ulit_censo.miembro; e ulit_censo.espacio; v_copia uuid; v_nueva bigint;
  v_cambios constant jsonb := ${literal(JSON.stringify(p))}::jsonb;
begin
  select usuario_id into v_admin from ulit_censo.miembro
   where espacio_id='${ESPACIO}' and rol='administrador' and baja_en is null order by alta_en limit 1;
  if v_admin is null then raise exception 'locales2026 · no hay administrador activo'; end if;
  perform pg_catalog.set_config('request.jwt.claim.sub', v_admin::text, true);
  perform pg_catalog.set_config('request.jwt.claims', pg_catalog.jsonb_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  select * into m from ulit_censo.miembro where espacio_id='${ESPACIO}' and usuario_id=v_admin and baja_en is null;
  select * into e from ulit_censo.espacio where id='${ESPACIO}' for update;
  if not found or e.tipo<>'real' or e.escritura_habilitada or e.preparacion_habilitada then
    raise exception 'locales2026 · el espacio real no está en estado seguro';
  end if;
  if e.version<>${v} then
    raise exception 'locales2026 · versión % distinta de la esperada ${v}: no se aplica nada', e.version using errcode='PT409';
  end if;
  -- Nada de lo que se va a CREAR puede existir ya (no se sobrescribe información confirmada).
  if exists (select 1 from jsonb_array_elements(v_cambios) as t(x) join ulit_censo.entidad en
      on en.espacio_id='${ESPACIO}' and en.coleccion=x->>'c' and en.id=x->>'id'
      where x->>'c' in ('locales','ocupaciones','negocios')) then
    raise exception 'locales2026 · una entidad nueva ya existe: no se aplica nada';
  end if;
  -- Las observaciones existentes solo pasan de «sin local» a su local nuevo; los vínculos, de sin local a local.
  if exists (select 1 from jsonb_array_elements(v_cambios) as t(x) join ulit_censo.entidad en
      on en.espacio_id='${ESPACIO}' and en.coleccion=x->>'c' and en.id=x->>'id'
      where x->>'c' in ('observaciones','vinculos') and (en.valor->>'localId' is not null
        or (en.valor - 'localId'::text - 'confianza'::text - 'revisadoPorId'::text - 'conciliaciones'::text) is distinct from
           ((x->'v') - 'localId'::text - 'confianza'::text - 'revisadoPorId'::text - 'conciliaciones'::text))) then
    raise exception 'locales2026 · una fila ya tiene local o ha cambiado: no se aplica nada';
  end if;
${i === 0 ? `  v_copia := public.ulit_censo_crear_copia('${ESPACIO}', 'Copia previa a crear los locales propios de 2026');
  if not exists (select 1 from ulit_censo.copia where id=v_copia and espacio_id='${ESPACIO}' and version=${v}
      and sha256 ~ '^[a-f0-9]{64}$' and bytes>0) then
    raise exception 'locales2026 · copia previa no verificable';
  end if;
  raise notice 'locales2026 · copia previa %', v_copia;
` : ''}  update ulit_censo.espacio set escritura_habilitada=true where id='${ESPACIO}';
  v_nueva := ulit_censo.aplicar_interno(m, '${ESPACIO}', ${v},
    'Oficina 2026 · locales propios de 2026 (sin mezclar años) · parte ${i + 1}/${partes.length}', v_cambios);
  update ulit_censo.espacio set escritura_habilitada=false where id='${ESPACIO}';
  if v_nueva<>${v + 1} or exists (select 1 from jsonb_array_elements(v_cambios) as t(x)
      where not exists (select 1 from ulit_censo.entidad en where en.espacio_id='${ESPACIO}'
        and en.coleccion=x->>'c' and en.id=x->>'id' and en.valor=x->'v')) then
    raise exception 'locales2026 · la comprobación posterior falla: se deshace la parte';
  end if;
end $parte$;
commit;
`;
  writeFileSync(resolve(salida, `parte-${i + 1}.sql`), sql);
  console.log(`parte-${i + 1}.sql · ${p.length} entidades · ${sql.length} bytes · versión ${v} → ${v + 1}`);
});
