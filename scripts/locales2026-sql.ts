/**
 * Convierte el plan de `locales2026-plan.ts` en UN SQL compacto que el servidor aplica en una sola operación:
 *
 *   npx tsx scripts/locales2026-sql.ts <carpeta-del-plan> <version-actual-del-espacio>
 *
 * El SQL no lleva las entidades completas: lleva una «receta» (filas, calles y números de orden) y el
 * servidor construye cada entidad a partir de lo que ya tiene guardado, con las mismas reglas que
 * `src/domain/locales2026.ts`. Antes de aplicarlo en real se ensaya en un PostgreSQL local con la instantánea
 * y se comprueba que el resultado es IDÉNTICO, entidad por entidad, a `cambios.json` (lo calculado por el
 * dominio).
 *
 * Salvaguardas: identidad del administrador activo; espacio real en estado seguro y con la versión EXACTA
 * esperada (si alguien guardó algo entre medias no se aplica nada); nada de lo que se crea existe ya; cada
 * fila sigue sin local; copia previa verificable; `aplicar_interno` (operación + historial por entidad);
 * comprobación posterior. Todo en una transacción.
 * La salida contiene datos reales: la carpeta debe estar FUERA del repositorio y no subirse nunca.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';

const ESPACIO = 'real-medina-del-campo-2026';
type V = Record<string, unknown>;
type Cambio = { c: string; id: string; v: V | null };

const [carpeta, versionTxt] = process.argv.slice(2);
const version = Number(versionTxt);
if (!carpeta || !Number.isInteger(version) || version < 1) throw new Error('Uso: npx tsx scripts/locales2026-sql.ts <carpeta-del-plan> <version>');
if (resolve(carpeta).startsWith(resolve(process.cwd()))) throw new Error('La carpeta debe estar fuera del repositorio (contiene datos reales).');
const cambios: Cambio[] = JSON.parse(readFileSync(resolve(carpeta, 'cambios.json'), 'utf8'));
const { ahora } = JSON.parse(readFileSync(resolve(carpeta, 'resumen.json'), 'utf8')) as { ahora: string };
if (cambios.some((c) => c.v === null)) throw new Error('El plan no debe borrar nada.');
const de = (col: string) => cambios.filter((c) => c.c === col);

// Sufijos de fila «imp-c1-…-<fila>» comprimidos como [prefijo, fila].
const prefijos: string[] = [];
const suf = (id: string): [number, number] => {
  const k = /^(?:loc-g5-reg-|vin-reg-|obs-|neg-|ocu-g5-reg-)(imp-c1-.+)-(\d+)$/.exec(id);
  if (!k) throw new Error(`Identificador inesperado: ${id}`);
  let i = prefijos.indexOf(k[1]);
  if (i < 0) i = prefijos.push(k[1]) - 1;
  return [i, Number(k[2])];
};

const vinculos = de('vinculos');
const locales = de('locales');
const ocupaciones = new Map(de('ocupaciones').map((o) => [String(o.v!.desdeObservacionId), o.v!]));
const obsNuevas = de('observaciones').filter((o) => String(o.v!.nota).includes('Calle conciliada'));
const ultima = (vinculos[0].v!.conciliaciones as V[]).at(-1)!;
const raiz = de('_raiz')[0].v!;
if (locales.length !== vinculos.length || ocupaciones.size !== locales.length) throw new Error('Plan incoherente: cada local nuevo debe tener su vínculo y su ocupación.');
if (de('negocios').length !== obsNuevas.filter((o) => (o.v!.datos as V).negocioId).length) throw new Error('Negocios y observaciones no cuadran.');

const callesIds = de('calles').map((c) => c.id);
const consecutivos = (xs: number[]) => xs.every((x, i) => x === xs[0] + i);
const ordenObs = obsNuevas.map((o) => Number(o.v!.orden));
const filasLoc = locales.map((l) => {
  const [p, f] = suf(l.id);
  const ocu = ocupaciones.get(`obs-${prefijos[p]}-${f}`);
  if (!ocu) throw new Error(`Falta la ocupación de ${l.id}`);
  return { p, f, orden: Number(ocu.orden) };
});
if (!consecutivos(ordenObs) || !consecutivos(filasLoc.map((x) => x.orden)) || (ordenObs.length && filasLoc.length && filasLoc[0].orden !== ordenObs.at(-1)! + 1)) throw new Error('Los números de orden no son consecutivos.');
const receta = {
  ahora, porId: String(vinculos[0].v!.revisadoPorId), fuente: String(ultima.motivo), campanaId: String(ultima.campanaId),
  municipioId: String(locales[0].v!.municipioId), secuencia: raiz.secuencia,
  calles: de('calles').map((c) => [c.id, String((c.v!.alias as V[]).at(-1)!.nombre)]),
  // [prefijo, fila, índice de la calle]; datos, denominación y fecha los deduce el servidor del registro.
  obs: obsNuevas.map((o) => {
    const i = callesIds.indexOf(String(o.v!.calleId));
    if (i < 0) throw new Error(`Calle sin alias: ${o.v!.calleId}`);
    return [...suf(o.id), i];
  }),
  ordenObs0: ordenObs[0] ?? 0,
  loc: filasLoc.map((x) => [x.p, x.f]),
  ordenLoc0: filasLoc[0]?.orden ?? 0,
  prefijos,
};
const total = { calles: receta.calles.length, negocios: de('negocios').length, obsNuevas: receta.obs.length, locales: receta.loc.length };
const json = JSON.stringify(receta);
if (json.includes('$receta$')) throw new Error('Delimitador presente en los datos.');

const sql = `-- ULIT Censo · Locales propios de 2026 (sin mezclar años) · versión esperada ${version} → ${version + 1}.
-- ${JSON.stringify(total)} · ${cambios.length} entidades.
begin;
-- Celda efectiva de un registro (función temporal de esta sesión; desaparece al terminar).
create function pg_temp.ulit_censo_l26_celda(reg jsonb, k text) returns jsonb language sql immutable as $f$
  select case when reg->'interpretacion'->'celdas' ? k
    then case when reg->'interpretacion'->'celdas'->k->>'estado' in ('valido','transformado') then reg->'interpretacion'->'celdas'->k->'valor' end
    else case when coalesce(reg->'original'->k->>'t','vacio')<>'vacio' then reg->'original'->k->'v' end end
$f$;
do $locales2026$
declare
  r_txt constant text := $receta$${json}$receta$;
  r constant jsonb := r_txt::jsonb;
  esp constant text := '${ESPACIO}';
  v_admin uuid; m ulit_censo.miembro; e ulit_censo.espacio; v_copia uuid; v_nueva bigint;
  c jsonb := '[]'::jsonb; x jsonb; s text; v_reg jsonb; v_obs jsonb; v_vin jsonb; v_calle jsonb; v_it jsonb;
  v_loc text; v_ocu text; v_datos jsonb; i bigint; v_num jsonb; v_nom jsonb; v_fac jsonb; v_fec jsonb; v_vacio boolean; v_den text;
begin
  -- Suma de control: si la receta llegara alterada en un solo carácter, no se aplica nada.
  if md5(r_txt) <> '${createHash('md5').update(json, 'utf8').digest('hex')}' then raise exception 'locales2026 · la receta no coincide con el plan (md5)'; end if;
  select usuario_id into v_admin from ulit_censo.miembro
   where espacio_id=esp and rol='administrador' and baja_en is null order by alta_en limit 1;
  if v_admin is null then raise exception 'locales2026 · no hay administrador activo'; end if;
  perform pg_catalog.set_config('request.jwt.claim.sub', v_admin::text, true);
  perform pg_catalog.set_config('request.jwt.claims', pg_catalog.jsonb_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  select * into m from ulit_censo.miembro where espacio_id=esp and usuario_id=v_admin and baja_en is null;
  select * into e from ulit_censo.espacio where id=esp for update;
  if not found or e.tipo<>'real' or e.escritura_habilitada or e.preparacion_habilitada then
    raise exception 'locales2026 · el espacio real no está en estado seguro';
  end if;
  if e.version<>${version} then
    raise exception 'locales2026 · versión % distinta de la esperada ${version}: no se aplica nada', e.version using errcode='PT409';
  end if;
  if (select (valor->>'secuencia')::bigint from ulit_censo.entidad where espacio_id=esp and coleccion='_raiz' and id='raiz')
     <> (r->>'secuencia')::bigint - jsonb_array_length(r->'obs') - jsonb_array_length(r->'loc') then
    raise exception 'locales2026 · la secuencia del espacio no es la del plan: no se aplica nada';
  end if;

  -- 1 · Alias de calle (denominación alternativa con fuente, autor y fecha) e historial de la calle.
  for x in select * from jsonb_array_elements(r->'calles') loop
    select valor into v_calle from ulit_censo.entidad where espacio_id=esp and coleccion='calles' and id=x->>0;
    if v_calle is null then raise exception 'locales2026 · falta la calle %', x->>0; end if;
    if exists (select 1 from jsonb_array_elements(coalesce(v_calle->'alias','[]')) a where upper(a->>'nombre')=upper(x->>1)) then
      raise exception 'locales2026 · el alias % ya existe', x->>1;
    end if;
    c := c || jsonb_build_array(jsonb_build_object('c','calles','id',x->>0,'v', v_calle || jsonb_build_object(
      'alias', coalesce(v_calle->'alias','[]') || jsonb_build_array(jsonb_build_object('nombre',x->>1,'tipo','alternativo','fuente',r->>'fuente','porId',r->>'porId','fecha',r->>'ahora')),
      'historial', coalesce(v_calle->'historial','[]') || jsonb_build_array(jsonb_build_object('fecha',r->>'ahora','porId',r->>'porId','accion','alias',
        'detalle','Denominación alternativa «' || (x->>1) || '» (fuente: ' || (r->>'fuente') || ').')))));
  end loop;

  -- 2 · Observaciones (y negocios) de las filas cuya calle se ha conciliado.
  for x, i in select t.x, t.i from jsonb_array_elements(r->'obs') with ordinality t(x,i) loop
    s := (r->'prefijos'->>((x->>0)::int)) || '-' || (x->>1);
    select valor into v_reg from ulit_censo.entidad where espacio_id=esp and coleccion='registros' and id='reg-'||s;
    select valor into v_vin from ulit_censo.entidad where espacio_id=esp and coleccion='vinculos' and id='vin-reg-'||s;
    select valor into v_calle from ulit_censo.entidad where espacio_id=esp and coleccion='calles' and id=r->'calles'->((x->>2)::int)->>0;
    select valor into v_it from ulit_censo.entidad where espacio_id=esp and coleccion='itinerarios' and id=v_reg->>'itinerarioId';
    if v_reg is null or v_vin is null or v_calle is null or v_it is null or v_vin->>'localId' is not null
       or v_vin->>'criterio' not like '%(calle-sin-correspondencia)%'
       or exists (select 1 from ulit_censo.entidad where espacio_id=esp and coleccion in ('observaciones','negocios') and id in ('obs-'||s,'neg-'||s))
       or exists (select 1 from ulit_censo.entidad where espacio_id=esp and coleccion='oficinaItinerarios' and id=v_reg->>'itinerarioId' and valor->>'estado' in ('revision-cerrada','validado')) then
      raise exception 'locales2026 · la fila % ya no está como en el plan', s;
    end if;
    -- Celdas efectivas (interpretación guardada si la hay; si no, el original), como la incorporación.
    v_num := pg_temp.ulit_censo_l26_celda(v_reg,'numero');
    v_nom := pg_temp.ulit_censo_l26_celda(v_reg,'nombre');
    v_fac := pg_temp.ulit_censo_l26_celda(v_reg,'fachada');
    v_fec := pg_temp.ulit_censo_l26_celda(v_reg,'fecha');
    v_vacio := v_reg->'interpretacion'->>'local' = 'vacio';
    if v_reg->'interpretacion'->>'local' not in ('vacio','ocupado') then raise exception 'locales2026 · estado desconocido en %', s; end if;
    v_datos := jsonb_build_object('vacio', v_vacio,
      'numero', case when jsonb_typeof(v_num)='object' and v_num->>'tipo'='numero' then v_num->'numero'
                     when jsonb_typeof(v_num)='number' and (v_num::text)::numeric > 0 and (v_num::text)::numeric = trunc((v_num::text)::numeric) then v_num
                     else 'null'::jsonb end,
      'negocioId', case when not v_vacio and jsonb_typeof(v_nom)='string' and btrim(v_nom#>>'{}')<>'' then to_jsonb('neg-'||s) else 'null'::jsonb end)
      || case when jsonb_typeof(v_num)='object' and v_num->>'tipo'='numero' and coalesce(v_num->>'sufijo','')<>'' then jsonb_build_object('sufijo',v_num->'sufijo') else '{}'::jsonb end
      || case when not v_vacio and jsonb_typeof(v_nom)='string' and btrim(v_nom#>>'{}')<>'' then jsonb_build_object('nombre',v_nom) else '{}'::jsonb end
      || case when jsonb_typeof(v_fac)='number' then jsonb_build_object('metrosFachada',v_fac) else '{}'::jsonb end;
    v_den := btrim(pg_temp.ulit_censo_l26_celda(v_reg,'direccion')#>>'{}');
    if v_datos->>'negocioId' is not null then
      c := c || jsonb_build_array(jsonb_build_object('c','negocios','id','neg-'||s,'v',
        jsonb_build_object('id','neg-'||s,'nombre',v_datos->>'nombre','procedencia','importado')));
    end if;
    c := c || jsonb_build_array(jsonb_build_object('c','observaciones','id','obs-'||s,'v', jsonb_build_object(
      'id','obs-'||s,'campanaId',r->>'campanaId','localId',null,'calleId',r->'calles'->((x->>2)::int)->>0,'registrado',r->>'ahora','fuente','importacion',
      'tipo', case when (v_datos->>'vacio')::boolean then 'vacio' else 'confirmado' end,'datos',v_datos,
      'itinerarioId',v_reg->>'itinerarioId','registroId','reg-'||s,'orden',(r->>'ordenObs0')::bigint + i - 1,
      'nota','Itinerario ' || (v_it->>'codigo') || ': Excel de campo (fila ' || (v_reg->>'fila') || '). Calle conciliada después de la incorporación: «'
        || v_den || '» → «' || (v_calle->>'nombre') || '» (' || (r->>'fuente') || ').','verificacion','pendiente')
      || case when jsonb_typeof(v_fec)='string' and v_fec#>>'{}' ~ '^\\d{4}-\\d{2}-\\d{2}' then jsonb_build_object('fecha',left(v_fec#>>'{}',10)) else '{}'::jsonb end));
  end loop;

  -- 3 · Un local de 2026 por fila (misma decisión que «crear local distinto»), su ocupación y el vínculo.
  for x, i in select t.x, t.i from jsonb_array_elements(r->'loc') with ordinality t(x,i) loop
    s := (r->'prefijos'->>((x->>0)::int)) || '-' || (x->>1);
    v_loc := 'loc-g5-reg-' || s; v_ocu := 'ocu-g5-reg-' || s;
    select valor into v_reg from ulit_censo.entidad where espacio_id=esp and coleccion='registros' and id='reg-'||s;
    select valor into v_vin from ulit_censo.entidad where espacio_id=esp and coleccion='vinculos' and id='vin-reg-'||s;
    v_obs := null;
    select y->'v' into v_obs from jsonb_array_elements(c) y where y->>'c'='observaciones' and y->>'id'='obs-'||s;
    if v_obs is null then
      select valor into v_obs from ulit_censo.entidad where espacio_id=esp and coleccion='observaciones' and id='obs-'||s;
    end if;
    if v_reg is null or v_vin is null or v_obs is null or v_vin->>'localId' is not null or v_obs->>'localId' is not null
       or v_obs->>'registroId' is distinct from 'reg-'||s or v_obs->>'campanaId' is distinct from r->>'campanaId'
       or v_obs->'datos'->>'numero' is null
       or exists (select 1 from ulit_censo.entidad where espacio_id=esp and coleccion in ('locales','ocupaciones') and id in (v_loc, v_ocu))
       or exists (select 1 from ulit_censo.entidad where espacio_id=esp and coleccion='oficinaItinerarios' and id=v_reg->>'itinerarioId' and valor->>'estado' in ('revision-cerrada','validado')) then
      raise exception 'locales2026 · la fila % ya no está como en el plan', s;
    end if;
    c := c || jsonb_build_array(
      jsonb_build_object('c','locales','id',v_loc,'v', jsonb_build_object('id',v_loc,'municipioId',r->>'municipioId','estado','activo','procedencia','importado',
        'direcciones', jsonb_build_array(jsonb_build_object('calleId',v_obs->>'calleId','numero',v_obs->'datos'->'numero','desdeCampanaId',r->>'campanaId')
          || case when coalesce(v_obs->'datos'->>'sufijo','')<>'' then jsonb_build_object('sufijo',v_obs->'datos'->>'sufijo') else '{}'::jsonb end))),
      jsonb_build_object('c','ocupaciones','id',v_ocu,'v', jsonb_build_object('id',v_ocu,'localId',v_loc,
        'negocioId', case when (v_obs->'datos'->>'vacio')::boolean then 'null'::jsonb else coalesce(v_obs->'datos'->'negocioId','null'::jsonb) end,
        'desdeCampanaId',r->>'campanaId','hastaCampanaId',r->>'campanaId','desdeObservacionId',v_obs->>'id','orden',(r->>'ordenLoc0')::bigint + i - 1)
        || case when v_obs->'datos' ? 'metrosFachada' then jsonb_build_object('metrosFachada',v_obs->'datos'->'metrosFachada') else '{}'::jsonb end
        || case when v_obs ? 'fecha' then jsonb_build_object('desdeFecha',v_obs->'fecha') else '{}'::jsonb end),
      jsonb_build_object('c','vinculos','id','vin-reg-'||s,'v', v_vin || jsonb_build_object('localId',v_loc,'confianza','confirmada','revisadoPorId',r->>'porId',
        'conciliaciones', coalesce(v_vin->'conciliaciones','[]') || jsonb_build_array(jsonb_build_object('accion','local-nuevo','localId',v_loc,
          'porId',r->>'porId','fecha',r->>'ahora','motivo',r->>'fuente','campanaId',r->>'campanaId',
          'antes', jsonb_build_object('localId',v_vin->'localId','confianza',v_vin->'confianza','observacionLocalId',v_obs->'localId')
            || case when v_vin ? 'revisadoPorId' then jsonb_build_object('revisadoPorId',v_vin->'revisadoPorId') else '{}'::jsonb end,
          'creadas', jsonb_build_object('locales',jsonb_build_array(v_loc),'ocupaciones',jsonb_build_array(v_ocu)))
          || case when v_reg ? 'itinerarioId' then jsonb_build_object('itinerarioId',v_reg->'itinerarioId') else '{}'::jsonb end))),
      jsonb_build_object('c','observaciones','id',v_obs->>'id','v', v_obs || jsonb_build_object('localId',v_loc)));
  end loop;
  -- Una observación nueva aparece dos veces (creada y luego con su local): se conserva la última.
  select jsonb_agg(y order by k) into c from (
    select distinct on (y->>'c', y->>'id') y, k from jsonb_array_elements(c) with ordinality t(y,k) order by y->>'c', y->>'id', k desc) z;

  -- 4 · Secuencia global de orden.
  c := c || jsonb_build_array(jsonb_build_object('c','_raiz','id','raiz','v',
    (select valor from ulit_censo.entidad where espacio_id=esp and coleccion='_raiz' and id='raiz') || jsonb_build_object('secuencia',(r->>'secuencia')::bigint)));

  if jsonb_array_length(c)<>${cambios.length} then
    raise exception 'locales2026 · se han preparado % entidades y el plan tiene ${cambios.length}', jsonb_array_length(c);
  end if;
  if exists (select 1 from jsonb_array_elements(c) y join ulit_censo.entidad en on en.espacio_id=esp and en.coleccion=y->>'c' and en.id=y->>'id'
      where y->>'c' in ('locales','ocupaciones','negocios')) then
    raise exception 'locales2026 · una entidad nueva ya existe: no se aplica nada';
  end if;

  v_copia := public.ulit_censo_crear_copia(esp, 'Copia previa a crear los locales propios de 2026');
  if not exists (select 1 from ulit_censo.copia where id=v_copia and espacio_id=esp and version=${version} and sha256 ~ '^[a-f0-9]{64}$' and bytes>0) then
    raise exception 'locales2026 · copia previa no verificable';
  end if;
  update ulit_censo.espacio set escritura_habilitada=true where id=esp;
  v_nueva := ulit_censo.aplicar_interno(m, esp, ${version}, 'Oficina 2026 · locales propios de 2026 (sin mezclar años)', c);
  update ulit_censo.espacio set escritura_habilitada=false where id=esp;
  if v_nueva<>${version + 1} or exists (select 1 from jsonb_array_elements(c) y
      where not exists (select 1 from ulit_censo.entidad en where en.espacio_id=esp and en.coleccion=y->>'c' and en.id=y->>'id' and en.valor=y->'v')) then
    raise exception 'locales2026 · la comprobación posterior falla: no se aplica nada';
  end if;
  raise notice 'locales2026 · aplicado: versión %, copia previa %, % entidades', v_nueva, v_copia, jsonb_array_length(c);
end $locales2026$;
commit;
`;
writeFileSync(resolve(carpeta, 'aplicar.sql'), sql);
console.log(`aplicar.sql · ${sql.length} bytes · ${JSON.stringify(total)} · ${cambios.length} entidades · versión ${version} → ${version + 1}`);
