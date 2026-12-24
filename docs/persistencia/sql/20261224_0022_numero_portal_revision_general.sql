-- ULIT Censo · 0022 · Número de portal desde la Revisión general (24-12-2026)
-- Las «filas sin local» de 2026 son filas cuyo Excel no traía un número de portal válido (vacío, «0»…).
-- Se resuelven donde ya se revisan los demás errores: al indicar el número (o «s/n») se guarda la
-- corrección de la fila y, en la MISMA operación, se crea su local de 2026 si aún no lo tenía.
--  · El Excel original (registros) no se modifica. Censo 2025: no se lee ni se modifica.
--  · Solo filas sin local, o cuyo local se creó por esta misma vía (para corregir una errata).
--  · Varios negocios pueden compartir número; se rechaza el MISMO negocio en el mismo portal.
--  · Una persona administradora o coordinadora, versión comprobada, historial y copia previa.
-- Además, «confirmar vacío y limpiar» conserva el número de portal ya corregido.
-- No inserta ni modifica datos del censo al instalarse.
begin;

create or replace function public.ulit_censo_numero_portal_2026(
  p_espacio text, p_accion text, p_version_esperada bigint, p_registro_id text, p_numero text
) returns jsonb
language plpgsql security definer set search_path = '' set statement_timeout to '60s'
as $num$
declare
  v_camp constant text := 'real-camp-medina-2026-censo-medina-del-campo-2026';
  v_mun constant text := 'real-mun-medina';
  v_motivo_copia constant text := 'Automática previa a corregir números de portal de 2026';
  v_m ulit_censo.miembro; v_e ulit_censo.espacio;
  v_reg jsonb; v_imp jsonb; v_ant jsonb; v_vin jsonb; v_obs jsonb; v_raiz jsonb; v_local jsonb;
  v_n int; v_txt text; v_partes text[]; v_num jsonb; v_suf text; v_valor text;
  v_loc text; v_ocu text; v_sec bigint; v_alta boolean;
  v_datos jsonb; v_dir jsonb; v_corr jsonb; v_c jsonb; v_fecha text; v_otro text;
  v_copia uuid; v_version bigint;
begin
  if p_espacio is distinct from 'real-medina-del-campo-2026' or p_accion is null
     or p_accion not in ('estado','guardar') then
    raise exception 'ULIT Censo: solicitud fuera de alcance' using errcode='42501';
  end if;
  v_m := ulit_censo.exigir(p_espacio, array['administrador','coordinador']);
  if p_accion = 'estado' then
    select * into v_e from ulit_censo.espacio where id=p_espacio;
  else
    select * into v_e from ulit_censo.espacio where id=p_espacio for update;
  end if;
  if not found or v_e.tipo <> 'real' or v_e.escritura_habilitada or v_e.preparacion_habilitada then
    raise exception 'ULIT Censo: el espacio real no está cerrado o es incompatible' using errcode='42501';
  end if;
  if not exists (select 1 from ulit_censo.entidad where espacio_id=p_espacio and coleccion='campanas'
      and id=v_camp and valor->>'anio'='2026') then
    raise exception 'ULIT Censo: campaña 2026 no verificable' using errcode='42501';
  end if;
  if p_accion = 'estado' then
    return pg_catalog.jsonb_build_object('habilitada',true,'version',v_e.version,'alcance','numero-portal');
  end if;
  if p_version_esperada is null or p_version_esperada <> v_e.version then
    raise exception 'ULIT Censo: la base cambió; recarga antes de guardar' using errcode='PT409';
  end if;
  if p_registro_id is null or length(p_registro_id) not between 5 and 350 then
    raise exception 'ULIT Censo: identificador incorrecto' using errcode='22023';
  end if;

  -- Número: «12», «12 B», «12 bis» o «s/n» (mismas formas que admite el importador).
  v_txt := pg_catalog.btrim(coalesce(p_numero,''));
  if v_txt ~* '^s\s*/\s*n\.?$' then
    v_num := 'null'::jsonb; v_suf := null; v_valor := 's/n';
  else
    v_partes := pg_catalog.regexp_match(v_txt, '^([1-9][0-9]{0,3})\s*-?\s*([A-Za-zñÑ]{1,3})?$');
    if v_partes is null then
      raise exception 'ULIT Censo: número de portal no válido; use un número o «s/n»' using errcode='22023';
    end if;
    v_num := pg_catalog.to_jsonb(v_partes[1]::int);
    v_suf := nullif(upper(coalesce(v_partes[2],'')),'');
    v_valor := v_partes[1] || coalesce(v_suf,'');
  end if;

  select valor into v_reg from ulit_censo.entidad
    where espacio_id=p_espacio and coleccion='registros' and id=p_registro_id;
  if v_reg is null or v_reg ? 'exclusion' then
    raise exception 'ULIT Censo: la fila no está autorizada' using errcode='42501';
  end if;
  select valor into v_imp from ulit_censo.entidad
    where espacio_id=p_espacio and coleccion='importaciones' and id=v_reg->>'importacionId';
  if v_imp is null or v_imp->>'campanaId' is distinct from v_camp or v_imp->>'estado' is distinct from 'confirmada'
     or coalesce(v_imp->>'tipo','') not in ('C-excel-itinerario','D-actualizacion')
     or not exists (select 1 from ulit_censo.entidad where espacio_id=p_espacio and coleccion='itinerarios'
        and id=v_reg->>'itinerarioId' and valor->>'campanaId'=v_camp) then
    raise exception 'ULIT Censo: la fila no pertenece a los itinerarios confirmados 2026' using errcode='42501';
  end if;

  select count(*) into v_n from ulit_censo.entidad where espacio_id=p_espacio and coleccion='vinculos'
    and valor->'origen'->>'tipo'='registro' and valor->'origen'->>'id'=p_registro_id;
  if v_n <> 1 then
    raise exception 'ULIT Censo: la fila no tiene un vínculo único' using errcode='42501';
  end if;
  select valor into v_vin from ulit_censo.entidad where espacio_id=p_espacio and coleccion='vinculos'
    and valor->'origen'->>'tipo'='registro' and valor->'origen'->>'id'=p_registro_id;
  select count(*) into v_n from ulit_censo.entidad where espacio_id=p_espacio and coleccion='observaciones'
    and valor->>'registroId'=p_registro_id and valor->>'campanaId'=v_camp;
  if v_n <> 1 then
    raise exception 'ULIT Censo: la calle de esta fila no está reconocida; revísela antes de indicar el número' using errcode='22023';
  end if;
  select valor into v_obs from ulit_censo.entidad where espacio_id=p_espacio and coleccion='observaciones'
    and valor->>'registroId'=p_registro_id and valor->>'campanaId'=v_camp;
  if not exists (select 1 from ulit_censo.entidad where espacio_id=p_espacio and coleccion='calles'
      and id=v_obs->>'calleId' and valor->>'municipioId'=v_mun) then
    raise exception 'ULIT Censo: la calle de esta fila no está reconocida; revísela antes de indicar el número' using errcode='22023';
  end if;

  select valor into v_ant from ulit_censo.entidad
    where espacio_id=p_espacio and coleccion='correccionesRegistros' and id=p_registro_id;
  if v_ant is not null and (v_ant->>'registroId' is distinct from p_registro_id
      or v_ant->>'campanaId' is distinct from v_camp
      or pg_catalog.jsonb_typeof(v_ant->'valores') is distinct from 'object'
      or pg_catalog.jsonb_typeof(v_ant->'historial') is distinct from 'array') then
    raise exception 'ULIT Censo: revisión anterior incoherente' using errcode='42501';
  end if;
  if v_ant->'valores'->>'numero' = v_valor then
    raise exception 'ULIT Censo: el número no ha cambiado' using errcode='22023';
  end if;

  v_loc := 'loc-g5-' || p_registro_id; v_ocu := 'ocu-g5-' || p_registro_id;
  v_alta := v_vin->>'localId' is null;
  if v_alta then
    if v_obs->>'localId' is not null or exists (select 1 from ulit_censo.entidad where espacio_id=p_espacio
        and ((coleccion='locales' and id=v_loc) or (coleccion='ocupaciones' and id=v_ocu))) then
      raise exception 'ULIT Censo: la fila ya tiene un local relacionado' using errcode='42501';
    end if;
  else
    -- Corregir una errata: solo el local que creó esta misma vía y que nadie más usa.
    select valor into v_local from ulit_censo.entidad where espacio_id=p_espacio and coleccion='locales' and id=v_loc;
    if v_vin->>'localId' <> v_loc or v_local is null or not coalesce(v_ant->'valores' ? 'numero', false)
       or v_obs->>'localId' is distinct from v_loc or pg_catalog.jsonb_array_length(v_local->'direcciones') <> 1
       or exists (select 1 from ulit_censo.entidad where espacio_id=p_espacio
          and ((coleccion='vinculos' and valor->>'localId'=v_loc and id <> v_vin->>'id')
            or (coleccion='observaciones' and valor->>'localId'=v_loc and id <> v_obs->>'id'))) then
      raise exception 'ULIT Censo: el número de un local ya asociado no se cambia desde aquí' using errcode='42501';
    end if;
  end if;

  -- Mismo negocio en el mismo portal de 2026 (este u otro itinerario): probable copia, no otro local.
  if coalesce((v_obs->'datos'->>'vacio')::boolean, false) is false and pg_catalog.btrim(coalesce(v_obs->'datos'->>'nombre','')) <> '' then
    select coalesce(it.valor->>'codigo','otro itinerario') || ' · fila ' || coalesce(r.valor->>'fila','?') into v_otro
      from ulit_censo.entidad o
      join ulit_censo.entidad r on r.espacio_id=o.espacio_id and r.coleccion='registros' and r.id=o.valor->>'registroId'
      left join ulit_censo.entidad it on it.espacio_id=o.espacio_id and it.coleccion='itinerarios' and it.id=r.valor->>'itinerarioId'
     where o.espacio_id=p_espacio and o.coleccion='observaciones' and o.id <> v_obs->>'id'
       and o.valor->>'campanaId'=v_camp and o.valor->>'localId' is not null and not r.valor ? 'exclusion'
       and o.valor->>'calleId'=v_obs->>'calleId' and coalesce(o.valor->'datos'->'numero','null'::jsonb)=v_num
       and upper(coalesce(o.valor->'datos'->>'sufijo',''))=coalesce(v_suf,'')
       and lower(pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(o.valor->'datos'->>'nombre','')),'\s+',' ','g'))
         = lower(pg_catalog.regexp_replace(pg_catalog.btrim(v_obs->'datos'->>'nombre'),'\s+',' ','g'))
     limit 1;
    if v_otro is not null then
      raise exception 'ULIT Censo: ese negocio ya consta en ese portal (%); compruebe si es una fila repetida', v_otro using errcode='22023';
    end if;
  end if;

  if not exists (select 1 from ulit_censo.copia where espacio_id=p_espacio and motivo=v_motivo_copia) then
    v_copia := public.ulit_censo_crear_copia(p_espacio, v_motivo_copia);
    if not exists (select 1 from ulit_censo.copia where id=v_copia and espacio_id=p_espacio and version=v_e.version
        and sha256 ~ '^[0-9a-f]{64}$' and bytes > 0) then
      raise exception 'ULIT Censo: no se verificó la copia previa; no se guardó' using errcode='42501';
    end if;
  end if;

  v_fecha := pg_catalog.to_char(pg_catalog.clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_corr := pg_catalog.jsonb_build_object('id',p_registro_id,'registroId',p_registro_id,'campanaId',v_camp,
    'valores', coalesce(v_ant->'valores','{}'::jsonb) || pg_catalog.jsonb_build_object('numero',v_valor),
    'fecha',v_fecha,'porId',v_m.persona_id,'tipoRevision','numero',
    'motivo','Número de portal indicado en la Revisión general',
    'historial', coalesce(v_ant->'historial','[]'::jsonb) || case when v_ant is null then '[]'::jsonb else
      pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('fecha',v_ant->>'fecha','porId',v_ant->>'porId',
        'motivo',v_ant->>'motivo','valoresAnteriores',v_ant->'valores')) end);
  v_datos := ((v_obs->'datos') - 'sufijo'::text) || pg_catalog.jsonb_build_object('numero',v_num)
    || case when v_suf is null then '{}'::jsonb else pg_catalog.jsonb_build_object('sufijo',v_suf) end;
  v_dir := pg_catalog.jsonb_build_object('calleId',v_obs->>'calleId','numero',v_num,'desdeCampanaId',v_camp)
    || case when v_suf is null then '{}'::jsonb else pg_catalog.jsonb_build_object('sufijo',v_suf) end;

  v_c := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('c','correccionesRegistros','id',p_registro_id,'v',v_corr),
    pg_catalog.jsonb_build_object('c','observaciones','id',v_obs->>'id','v',
      v_obs || pg_catalog.jsonb_build_object('datos',v_datos,'localId',v_loc)));
  if v_alta then
    select valor into v_raiz from ulit_censo.entidad where espacio_id=p_espacio and coleccion='_raiz' and id='raiz';
    v_sec := (v_raiz->>'secuencia')::bigint + 1;
    if v_sec is null then
      raise exception 'ULIT Censo: secuencia del espacio no verificable' using errcode='42501';
    end if;
    v_c := v_c || pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('c','_raiz','id','raiz','v', v_raiz || pg_catalog.jsonb_build_object('secuencia',v_sec)),
      pg_catalog.jsonb_build_object('c','locales','id',v_loc,'v', pg_catalog.jsonb_build_object('id',v_loc,'municipioId',v_mun,
        'estado','activo','procedencia','importado','direcciones',pg_catalog.jsonb_build_array(v_dir))),
      pg_catalog.jsonb_build_object('c','ocupaciones','id',v_ocu,'v', pg_catalog.jsonb_build_object('id',v_ocu,'localId',v_loc,
        'negocioId', case when (v_obs->'datos'->>'vacio')::boolean then 'null'::jsonb else coalesce(v_obs->'datos'->'negocioId','null'::jsonb) end,
        'desdeCampanaId',v_camp,'hastaCampanaId',v_camp,'desdeObservacionId',v_obs->>'id','orden',v_sec)
        || case when v_obs->'datos' ? 'metrosFachada' then pg_catalog.jsonb_build_object('metrosFachada',v_obs->'datos'->'metrosFachada') else '{}'::jsonb end
        || case when v_obs ? 'fecha' then pg_catalog.jsonb_build_object('desdeFecha',v_obs->'fecha') else '{}'::jsonb end),
      pg_catalog.jsonb_build_object('c','vinculos','id',v_vin->>'id','v', v_vin || pg_catalog.jsonb_build_object(
        'localId',v_loc,'confianza','confirmada','revisadoPorId',v_m.persona_id,
        'conciliaciones', coalesce(v_vin->'conciliaciones','[]'::jsonb) || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object('accion','local-nuevo','localId',v_loc,'porId',v_m.persona_id,'fecha',v_fecha,
            'motivo','Número de portal «' || v_valor || '» indicado en la Revisión general','campanaId',v_camp,
            'itinerarioId',v_reg->>'itinerarioId',
            'antes', pg_catalog.jsonb_build_object('localId',null,'confianza',v_vin->'confianza','observacionLocalId',null)
              || case when v_vin ? 'revisadoPorId' then pg_catalog.jsonb_build_object('revisadoPorId',v_vin->'revisadoPorId') else '{}'::jsonb end,
            'creadas', pg_catalog.jsonb_build_object('locales',pg_catalog.jsonb_build_array(v_loc),'ocupaciones',pg_catalog.jsonb_build_array(v_ocu))))))
    );
  else
    v_c := v_c || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('c','locales','id',v_loc,'v',
      v_local || pg_catalog.jsonb_build_object('direcciones',pg_catalog.jsonb_build_array(v_dir))));
  end if;

  update ulit_censo.espacio set escritura_habilitada=true where id=p_espacio;
  v_version := ulit_censo.aplicar_interno(v_m, p_espacio, p_version_esperada, 'Oficina 2026 · número de portal', v_c);
  update ulit_censo.espacio set escritura_habilitada=false where id=p_espacio;
  if v_version <> p_version_esperada + 1 then
    raise exception 'ULIT Censo: versión inesperada; no se guardó' using errcode='42501';
  end if;
  return pg_catalog.jsonb_build_object('version',v_version,'registroId',p_registro_id,'accion','numero',
    'correccion',v_corr,'entidades',v_c);
end $num$;

revoke all on function public.ulit_censo_numero_portal_2026(text,text,bigint,text,text) from public, anon, authenticated, service_role;
grant execute on function public.ulit_censo_numero_portal_2026(text,text,bigint,text,text) to authenticated;
comment on function public.ulit_censo_numero_portal_2026(text,text,bigint,text,text)
is 'Revisión general 2026 (0022): número de portal o «s/n» de una fila sin número válido, con alta de su local de 2026; atómica, versionada y con historial.';

-- «Confirmar vacío y limpiar» (0015) sustituía todos los valores corregidos: conservar el número.
-- Cambio de UNA línea sobre el cuerpo exacto de 0015; si el servidor tiene otro, no se aplica nada.
do $parche$
declare
  f regprocedure := 'public.ulit_censo_revision_fase1_2026(text,text,bigint,text,text)'::regprocedure;
  v_def text := pg_catalog.pg_get_functiondef(f);
  v_antes constant text := $l$v_vals := pg_catalog.jsonb_build_object('vacio','1','fachada',pg_catalog.btrim(p_metros));$l$;
  v_despues constant text := $l$v_vals := pg_catalog.jsonb_build_object('vacio','1','fachada',pg_catalog.btrim(p_metros))
      || case when v_ant->'valores' ? 'numero' then pg_catalog.jsonb_build_object('numero',v_ant->'valores'->'numero') else '{}'::jsonb end;$l$;
begin
  if (select md5(prosrc) from pg_catalog.pg_proc where oid=f) <> 'b135fd7ea71d359fc73c9a137d58bbf5'
     or (length(v_def) - length(replace(v_def, v_antes, ''))) <> length(v_antes) then
    raise exception 'ULIT Censo 0022: la función de la Revisión general no es la de 0015; no se aplica nada';
  end if;
  execute replace(v_def, v_antes, v_despues);
end $parche$;
commit;
