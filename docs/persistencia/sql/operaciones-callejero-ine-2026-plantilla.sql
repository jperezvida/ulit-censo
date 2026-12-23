-- ULIT Censo · Callejero oficial INE: Plaza Mayor de la Hispanidad (alta), Doña Leonor y Pozo de la Nieve (alias)
-- y locales propios de 2026 de sus filas · versión esperada @@VERSION@@ → @@VERSION1@@.
-- Misma lógica que locales2026-sql.ts (17-12-2026), más el alta validada de la calle y la referencia del municipio.
begin;
create function pg_temp.ulit_censo_l26_celda(reg jsonb, k text) returns jsonb language sql immutable as $f$
  select case when reg->'interpretacion'->'celdas' ? k
    then case when reg->'interpretacion'->'celdas'->k->>'estado' in ('valido','transformado') then reg->'interpretacion'->'celdas'->k->'valor' end
    else case when coalesce(reg->'original'->k->>'t','vacio')<>'vacio' then reg->'original'->k->'v' end end
$f$;
do $callesine$
declare
  r_txt constant text := $receta$@@RECETA@@$receta$;
  r constant jsonb := r_txt::jsonb;
  esp constant text := 'real-medina-del-campo-2026';
  ensayo constant boolean := @@ENSAYO@@;
  v_admin uuid; m ulit_censo.miembro; e ulit_censo.espacio; v_copia uuid; v_nueva bigint;
  c jsonb := '[]'::jsonb; x jsonb; s text; v_reg jsonb; v_obs jsonb; v_vin jsonb; v_calle jsonb; v_it jsonb;
  v_loc text; v_ocu text; v_datos jsonb; i bigint; v_num jsonb; v_nom jsonb; v_fac jsonb; v_fec jsonb; v_vacio boolean; v_den text;
  v_resumen text;
begin
  if md5(r_txt) <> '@@MD5@@' then raise exception 'callesine · la receta no coincide con el plan (md5)'; end if;
  select usuario_id into v_admin from ulit_censo.miembro
   where espacio_id=esp and rol='administrador' and baja_en is null order by alta_en limit 1;
  if v_admin is null then raise exception 'callesine · no hay administrador activo'; end if;
  perform pg_catalog.set_config('request.jwt.claim.sub', v_admin::text, true);
  perform pg_catalog.set_config('request.jwt.claims', pg_catalog.jsonb_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  select * into m from ulit_censo.miembro where espacio_id=esp and usuario_id=v_admin and baja_en is null;
  select * into e from ulit_censo.espacio where id=esp for update;
  if not found or e.tipo<>'real' or e.escritura_habilitada or e.preparacion_habilitada then
    raise exception 'callesine · el espacio real no está en estado seguro';
  end if;
  if e.version<>@@VERSION@@ then
    raise exception 'callesine · versión % distinta de la esperada @@VERSION@@: no se aplica nada', e.version using errcode='PT409';
  end if;
  if (select (valor->>'secuencia')::bigint from ulit_censo.entidad where espacio_id=esp and coleccion='_raiz' and id='raiz')
     <> (r->>'secuencia')::bigint - jsonb_array_length(r->'obs') - jsonb_array_length(r->'loc') then
    raise exception 'callesine · la secuencia del espacio no es la del plan: no se aplica nada';
  end if;

  -- 0 · Alta VALIDADA de la calle nueva (construida con altaCalle + validarCalle del dominio) y referencia del municipio.
  if exists (select 1 from ulit_censo.entidad where espacio_id=esp and coleccion='calles' and (id=r->'calleNueva'->>'id'
       or upper(valor->>'nombre')=upper(r->'calleNueva'->>'nombre'))) then
    raise exception 'callesine · la calle nueva ya existe';
  end if;
  c := c || jsonb_build_array(jsonb_build_object('c','calles','id',r->'calleNueva'->>'id','v',r->'calleNueva'));
  if (select valor from ulit_censo.entidad where espacio_id=esp and coleccion='municipios' and id=r->>'municipioId') is distinct from r->'municipioAntes' then
    raise exception 'callesine · el municipio ha cambiado desde el plan';
  end if;
  c := c || jsonb_build_array(jsonb_build_object('c','municipios','id',r->>'municipioId','v',r->'municipioDespues'));

  -- 1 · Alias de calle (denominación alternativa con fuente, autor y fecha) e historial de la calle.
  for x in select * from jsonb_array_elements(r->'calles') loop
    v_calle := null;
    select y->'v' into v_calle from jsonb_array_elements(c) y where y->>'c'='calles' and y->>'id'=x->>0;
    if v_calle is null then
      select valor into v_calle from ulit_censo.entidad where espacio_id=esp and coleccion='calles' and id=x->>0;
    end if;
    if v_calle is null then raise exception 'callesine · falta la calle %', x->>0; end if;
    if exists (select 1 from jsonb_array_elements(coalesce(v_calle->'alias','[]')) a where upper(a->>'nombre')=upper(x->>1)) then
      raise exception 'callesine · el alias % ya existe', x->>1;
    end if;
    if exists (select 1 from ulit_censo.entidad en, jsonb_array_elements(coalesce(en.valor->'alias','[]')) a
        where en.espacio_id=esp and en.coleccion='calles' and en.id<>x->>0 and upper(a->>'nombre')=upper(x->>1) and not a ? 'retirado') then
      raise exception 'callesine · el alias % ya identifica otra calle', x->>1;
    end if;
    c := c || jsonb_build_array(jsonb_build_object('c','calles','id',x->>0,'v', v_calle || jsonb_build_object(
      'alias', coalesce(v_calle->'alias','[]') || jsonb_build_array(jsonb_build_object('nombre',x->>1,'tipo','alternativo','fuente',r->>'fuente','porId',r->>'porId','fecha',r->>'ahora')),
      'historial', coalesce(v_calle->'historial','[]') || jsonb_build_array(jsonb_build_object('fecha',r->>'ahora','porId',r->>'porId','accion','alias',
        'detalle','Denominación alternativa «' || (x->>1) || '» (fuente: ' || (r->>'fuente') || ').')))));
  end loop;
  -- Cada calle queda con su última versión (alta + alias).
  select jsonb_agg(y order by k) into c from (
    select distinct on (y->>'c', y->>'id') y, k from jsonb_array_elements(c) with ordinality t(y,k) order by y->>'c', y->>'id', k desc) z;

  -- 2 · Observaciones (y negocios) de las filas cuya calle se ha conciliado.
  for x, i in select t.x, t.i from jsonb_array_elements(r->'obs') with ordinality t(x,i) loop
    s := (r->'prefijos'->>((x->>0)::int)) || '-' || (x->>1);
    select valor into v_reg from ulit_censo.entidad where espacio_id=esp and coleccion='registros' and id='reg-'||s;
    select valor into v_vin from ulit_censo.entidad where espacio_id=esp and coleccion='vinculos' and id='vin-reg-'||s;
    select y->'v' into v_calle from jsonb_array_elements(c) y where y->>'c'='calles' and y->>'id'=r->'calles'->((x->>2)::int)->>0;
    select valor into v_it from ulit_censo.entidad where espacio_id=esp and coleccion='itinerarios' and id=v_reg->>'itinerarioId';
    v_den := btrim(pg_temp.ulit_censo_l26_celda(v_reg,'direccion')#>>'{}');
    if v_reg is null or v_vin is null or v_calle is null or v_it is null or v_vin->>'localId' is not null
       or v_vin->>'criterio' not like '%(calle-sin-correspondencia)%'
       or upper(v_den) is distinct from upper(r->'calles'->((x->>2)::int)->>1)
       or v_reg ? 'exclusion'
       or exists (select 1 from ulit_censo.entidad where espacio_id=esp and coleccion in ('observaciones','negocios') and id in ('obs-'||s,'neg-'||s))
       or exists (select 1 from ulit_censo.entidad where espacio_id=esp and coleccion='observaciones' and valor->>'registroId'='reg-'||s)
       or exists (select 1 from ulit_censo.entidad where espacio_id=esp and coleccion='oficinaItinerarios' and id=v_reg->>'itinerarioId' and valor->>'estado' in ('revision-cerrada','validado')) then
      raise exception 'callesine · la fila % ya no está como en el plan', s;
    end if;
    v_num := pg_temp.ulit_censo_l26_celda(v_reg,'numero');
    v_nom := pg_temp.ulit_censo_l26_celda(v_reg,'nombre');
    v_fac := pg_temp.ulit_censo_l26_celda(v_reg,'fachada');
    v_fec := pg_temp.ulit_censo_l26_celda(v_reg,'fecha');
    v_vacio := v_reg->'interpretacion'->>'local' = 'vacio';
    if v_reg->'interpretacion'->>'local' not in ('vacio','ocupado') then raise exception 'callesine · estado desconocido en %', s; end if;
    v_datos := jsonb_build_object('vacio', v_vacio,
      'numero', case when jsonb_typeof(v_num)='object' and v_num->>'tipo'='numero' then v_num->'numero'
                     when jsonb_typeof(v_num)='number' and (v_num::text)::numeric > 0 and (v_num::text)::numeric = trunc((v_num::text)::numeric) then v_num
                     else 'null'::jsonb end,
      'negocioId', case when not v_vacio and jsonb_typeof(v_nom)='string' and btrim(v_nom#>>'{}')<>'' then to_jsonb('neg-'||s) else 'null'::jsonb end)
      || case when jsonb_typeof(v_num)='object' and v_num->>'tipo'='numero' and coalesce(v_num->>'sufijo','')<>'' then jsonb_build_object('sufijo',v_num->'sufijo') else '{}'::jsonb end
      || case when not v_vacio and jsonb_typeof(v_nom)='string' and btrim(v_nom#>>'{}')<>'' then jsonb_build_object('nombre',v_nom) else '{}'::jsonb end
      || case when jsonb_typeof(v_fac)='number' then jsonb_build_object('metrosFachada',v_fac) else '{}'::jsonb end;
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
      || case when jsonb_typeof(v_fec)='string' and v_fec#>>'{}' ~ '^\d{4}-\d{2}-\d{2}' then jsonb_build_object('fecha',left(v_fec#>>'{}',10)) else '{}'::jsonb end));
  end loop;

  -- 3 · Un local de 2026 por fila con número (misma decisión que «crear local distinto»), su ocupación y el vínculo.
  for x, i in select t.x, t.i from jsonb_array_elements(r->'loc') with ordinality t(x,i) loop
    s := (r->'prefijos'->>((x->>0)::int)) || '-' || (x->>1);
    v_loc := 'loc-g5-reg-' || s; v_ocu := 'ocu-g5-reg-' || s;
    select valor into v_reg from ulit_censo.entidad where espacio_id=esp and coleccion='registros' and id='reg-'||s;
    select valor into v_vin from ulit_censo.entidad where espacio_id=esp and coleccion='vinculos' and id='vin-reg-'||s;
    v_obs := null;
    select y->'v' into v_obs from jsonb_array_elements(c) y where y->>'c'='observaciones' and y->>'id'='obs-'||s;
    if v_reg is null or v_vin is null or v_obs is null or v_vin->>'localId' is not null or v_obs->>'localId' is not null
       or v_obs->'datos'->>'numero' is null
       or jsonb_array_length(coalesce(v_vin->'candidatos','[]'))>0
       or exists (select 1 from ulit_censo.entidad where espacio_id=esp and coleccion in ('locales','ocupaciones') and id in (v_loc, v_ocu))
       -- Ningún local de 2026 en ese portal y sin filas de otros itinerarios en el mismo portal (posibles duplicados).
       or exists (select 1 from ulit_censo.entidad l, jsonb_array_elements(l.valor->'direcciones') d
           where l.espacio_id=esp and l.coleccion='locales' and d->>'desdeCampanaId'=r->>'campanaId'
             and d->>'calleId'=v_obs->>'calleId' and d->'numero'=v_obs->'datos'->'numero')
       or exists (select 1 from jsonb_array_elements(c) y where y->>'c'='observaciones' and y->'v'->>'calleId'=v_obs->>'calleId'
             and y->'v'->'datos'->'numero'=v_obs->'datos'->'numero' and y->'v'->>'itinerarioId'<>v_obs->>'itinerarioId') then
      raise exception 'callesine · la fila % no cumple las reglas de los locales de 2026', s;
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
  select jsonb_agg(y order by k) into c from (
    select distinct on (y->>'c', y->>'id') y, k from jsonb_array_elements(c) with ordinality t(y,k) order by y->>'c', y->>'id', k desc) z;

  -- 4 · Secuencia global de orden.
  c := c || jsonb_build_array(jsonb_build_object('c','_raiz','id','raiz','v',
    (select valor from ulit_censo.entidad where espacio_id=esp and coleccion='_raiz' and id='raiz') || jsonb_build_object('secuencia',(r->>'secuencia')::bigint)));

  select string_agg(col || ' ' || n, ', ' order by col) into v_resumen from (select y->>'c' col, count(*) n from jsonb_array_elements(c) y group by 1) q;
  if (select count(*) from jsonb_array_elements(c) y where y->>'c'='observaciones') <> jsonb_array_length(r->'obs')
     or (select count(*) from jsonb_array_elements(c) y where y->>'c'='locales') <> jsonb_array_length(r->'loc')
     or (select count(*) from jsonb_array_elements(c) y where y->>'c'='ocupaciones') <> jsonb_array_length(r->'loc')
     or (select count(*) from jsonb_array_elements(c) y where y->>'c'='vinculos') <> jsonb_array_length(r->'loc')
     or (select count(*) from jsonb_array_elements(c) y where y->>'c'='calles') <> 3
     or (select count(*) from jsonb_array_elements(c) y where y->>'c'='municipios') <> 1 then
    raise exception 'callesine · el resultado no cuadra con el plan: %', v_resumen;
  end if;
  if exists (select 1 from jsonb_array_elements(c) y join ulit_censo.entidad en on en.espacio_id=esp and en.coleccion=y->>'c' and en.id=y->>'id'
      where y->>'c' in ('locales','ocupaciones','negocios','observaciones') or (y->>'c'='calles' and y->>'id'=r->'calleNueva'->>'id')) then
    raise exception 'callesine · una entidad nueva ya existe: no se aplica nada';
  end if;

  v_copia := public.ulit_censo_crear_copia(esp, 'Copia previa: callejero oficial INE (Plaza Mayor, Doña Leonor, Pozo de la Nieve) y locales 2026 de sus filas');
  if not exists (select 1 from ulit_censo.copia where id=v_copia and espacio_id=esp and version=@@VERSION@@ and sha256 ~ '^[a-f0-9]{64}$' and bytes>0) then
    raise exception 'callesine · copia previa no verificable';
  end if;
  update ulit_censo.espacio set escritura_habilitada=true where id=esp;
  v_nueva := ulit_censo.aplicar_interno(m, esp, @@VERSION@@, 'Oficina 2026 · callejero oficial INE: Plaza Mayor de la Hispanidad, Doña Leonor y Pozo de la Nieve', c);
  update ulit_censo.espacio set escritura_habilitada=false where id=esp;
  if v_nueva<>@@VERSION1@@ or exists (select 1 from jsonb_array_elements(c) y
      where not exists (select 1 from ulit_censo.entidad en where en.espacio_id=esp and en.coleccion=y->>'c' and en.id=y->>'id' and en.valor=y->'v'))
     or (select escritura_habilitada from ulit_censo.espacio where id=esp) then
    raise exception 'callesine · la comprobación posterior falla: no se aplica nada';
  end if;
  if ensayo then
    raise exception 'ENSAYO OK (se deshace todo) · versión % · % entidades: % · muestra: %', v_nueva, jsonb_array_length(c), v_resumen,
      (select jsonb_agg(y) from jsonb_array_elements(c) y where y->>'id' in ('loc-g5-reg-'||(r->'prefijos'->>0)||'-'||(r->'loc'->0->>1), 'vin-reg-'||(r->'prefijos'->>0)||'-'||(r->'loc'->0->>1), 'obs-'||(r->'prefijos'->>0)||'-'||(r->'loc'->0->>1)));
  end if;
  raise notice 'callesine · aplicado: versión %, copia previa %, % entidades (%)', v_nueva, v_copia, jsonb_array_length(c), v_resumen;
end $callesine$;
commit;
