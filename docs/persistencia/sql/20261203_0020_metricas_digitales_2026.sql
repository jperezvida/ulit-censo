-- Revisión oficial 2026 sobre la 0019. Aplicar solo con autorización.
begin;

-- Dependencias de las cinco métricas; el total de redes se deriva de las tres presencias.
create function ulit_censo.padre_metrica_digital_2026(p_campo text)
returns text language sql immutable set search_path = ''
as $f$
  select case p_campo
    when 'numResenas' then 'googleBusiness'
    when 'respondeResenas' then 'googleBusiness'
    when 'seguidoresInstagram' then 'instagram'
    when 'seguidoresFacebook' then 'facebook'
    when 'seguidoresTwitter' then 'twitter'
  end;
$f$;
revoke all on function ulit_censo.padre_metrica_digital_2026(text) from public, anon, authenticated, service_role;

create function ulit_censo.metrica_digital_aplica_2026(p_campo text, p_decisiones jsonb)
returns boolean language sql immutable set search_path = ''
as $f$
  select coalesce(p_decisiones->ulit_censo.padre_metrica_digital_2026(p_campo)->>'valor' = 'si', false)
    and (p_campo <> 'respondeResenas' or p_decisiones->'numResenas'->'valor' is distinct from '0'::jsonb);
$f$;
revoke all on function ulit_censo.metrica_digital_aplica_2026(text,jsonb) from public, anon, authenticated, service_role;

create function ulit_censo.confirmacion_digital_valida_2026(p_campo text, p_d jsonb)
returns boolean language sql immutable set search_path = ''
as $f$
  select case
    when ulit_censo.padre_metrica_digital_2026(p_campo) is null then ulit_censo.decision_digital_valida_2026(p_campo,p_d)
    when p_d = '{"valor":"sin-info"}'::jsonb then true
    when p_campo = 'respondeResenas' then coalesce(p_d in ('{"valor":"si"}'::jsonb,'{"valor":"no"}'::jsonb),false)
    when pg_catalog.jsonb_typeof(p_d->'valor') = 'number' then
      (p_d - 'valor') in ('{}'::jsonb,'{"aproximado":true}'::jsonb)
      and (p_d->>'valor')::numeric between 0 and 9007199254740991
      and pg_catalog.trunc((p_d->>'valor')::numeric) = (p_d->>'valor')::numeric
    else false
  end;
$f$;
revoke all on function ulit_censo.confirmacion_digital_valida_2026(text,jsonb) from public, anon, authenticated, service_role;

create or replace function public.ulit_censo_revision_digital_2026(
  p_espacio text, p_accion text, p_version_esperada bigint,
  p_registro_id text, p_identidad jsonb, p_decisiones jsonb
) returns jsonb language plpgsql security definer
set search_path = '' set statement_timeout = '60s'
as $func$
declare
  v_m ulit_censo.miembro;
  v_e ulit_censo.espacio;
  v_camp constant text := 'real-camp-medina-2026-censo-medina-del-campo-2026';
  v_prev jsonb; v_nuevo jsonb; v_identidad jsonb;
  v_decisiones jsonb := '{}'::jsonb; v_anteriores jsonb := '[]'::jsonb; v_rect jsonb := '[]'::jsonb;
  v_clave text; v_d jsonb; v_copia uuid; v_version bigint;
begin
  if auth.uid() is null or p_espacio is distinct from 'real-medina-del-campo-2026'
    or p_accion is null or p_accion not in ('estado','guardar') then
    raise exception 'ULIT Censo: revisión digital fuera de alcance' using errcode='42501';
  end if;
  v_m := ulit_censo.exigir(p_espacio, array['administrador','coordinador']);
  v_e := ulit_censo.espacio_digital_2026(p_espacio, p_accion='guardar');
  if p_accion='estado' then
    return pg_catalog.jsonb_build_object('habilitada',true,'version',v_e.version,
      'alcance','digital-registros-2026',
      'capacidades',pg_catalog.jsonb_build_array('sin-enlace','busqueda-maps','rectificar','historial-ocupante','metricas-digitales'));
  end if;
  if p_version_esperada is distinct from v_e.version then
    raise exception 'ULIT Censo: otra operación cambió el censo; recarga' using errcode='PT409';
  end if;
  if p_registro_id is null or length(p_registro_id) not between 5 and 350
    or pg_catalog.jsonb_typeof(p_identidad) is distinct from 'object'
    or pg_catalog.jsonb_typeof(p_decisiones) is distinct from 'object'
    or pg_catalog.octet_length(p_decisiones::text)>16000
    or p_decisiones='{}'::jsonb then
    raise exception 'ULIT Censo: confirmaciones inválidas' using errcode='22023';
  end if;
  v_identidad := ulit_censo.identidad_digital_2026(p_espacio, p_registro_id);
  if v_identidad is distinct from p_identidad then
    raise exception 'ULIT Censo: la identidad del negocio no coincide; vuelve a revisar' using errcode='PT409';
  end if;
  for v_clave,v_d in select key,value from pg_catalog.jsonb_each(p_decisiones) loop
    if not ulit_censo.confirmacion_digital_valida_2026(v_clave, v_d) then
      raise exception 'ULIT Censo: campo o decisión no permitidos' using errcode='22023';
    end if;
  end loop;
  select valor into v_prev from ulit_censo.entidad where espacio_id=p_espacio
    and coleccion='revisionesDigitalRegistros' and id=p_registro_id;
  if v_prev is not null and (v_prev->>'registroId' is distinct from p_registro_id
    or v_prev->>'campanaId' is distinct from v_camp) then
    raise exception 'ULIT Censo: revisión anterior inválida' using errcode='42501';
  end if;
  if v_prev is not null then
    v_anteriores := coalesce(v_prev->'anteriores','[]'::jsonb);
    if v_prev->'identidad'=v_identidad then
      v_decisiones := coalesce(v_prev->'decisiones','{}'::jsonb);
      v_rect := coalesce(v_prev->'rectificaciones','[]'::jsonb);
    else
      -- Otro ocupante o dirección: se conserva la revisión anterior, nunca se reutilizan sus decisiones.
      v_anteriores := ulit_censo.ultimos_json(v_anteriores || pg_catalog.jsonb_build_array(v_prev - 'anteriores'), 20);
    end if;
  end if;
  -- Nunca se sustituye en silencio una confirmación oficial: para eso existe la rectificación.
  if exists(select 1 from pg_catalog.jsonb_each(p_decisiones) a
    where v_decisiones ? a.key and v_decisiones->a.key is distinct from a.value) then
    raise exception 'ULIT Censo: hay una decisión oficial diferente; no se ha sobrescrito' using errcode='PT409';
  end if;
  v_decisiones := v_decisiones || p_decisiones;
  if exists(select 1 from pg_catalog.jsonb_object_keys(v_decisiones) as k(campo)
    where ulit_censo.padre_metrica_digital_2026(k.campo) is not null
      and not ulit_censo.metrica_digital_aplica_2026(k.campo,v_decisiones)) then
    raise exception 'ULIT Censo: hay métricas no aplicables' using errcode='22023';
  end if;
  if v_prev->'identidad'=v_identidad and v_prev->'decisiones'=v_decisiones then
    return pg_catalog.jsonb_build_object('version',v_e.version,'registroId',p_registro_id,'revision',v_prev,'sinCambios',true);
  end if;
  if not exists(select 1 from ulit_censo.entidad where espacio_id=p_espacio and coleccion='revisionesDigitalRegistros') then
    v_copia := public.ulit_censo_crear_copia(p_espacio,'Copia previa a la revisión digital por registro 2026');
    if not exists(select 1 from ulit_censo.copia where id=v_copia and espacio_id=p_espacio and version=v_e.version
      and sha256 ~ '^[a-f0-9]{64}$' and bytes>0 and contenido->>'version'=v_e.version::text
      and contenido->>'espacioId'=p_espacio) then
      raise exception 'ULIT Censo: copia previa no verificable' using errcode='42501';
    end if;
  end if;
  v_nuevo := pg_catalog.jsonb_build_object('id',p_registro_id,'registroId',p_registro_id,'campanaId',v_camp,
    'identidad',v_identidad,'decisiones',v_decisiones,'porId',v_m.persona_id,
    'fecha',pg_catalog.to_char(pg_catalog.clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    || case when pg_catalog.jsonb_array_length(v_rect)>0 then pg_catalog.jsonb_build_object('rectificaciones',v_rect) else '{}'::jsonb end
    || case when pg_catalog.jsonb_array_length(v_anteriores)>0 then pg_catalog.jsonb_build_object('anteriores',v_anteriores) else '{}'::jsonb end;
  v_version := ulit_censo.escribir_digital_2026(v_m,p_espacio,p_version_esperada,
    'Oficina 2026 · revisión digital por registro',p_registro_id,v_nuevo);
  return pg_catalog.jsonb_build_object('version',v_version,'registroId',p_registro_id,'revision',v_nuevo);
end;
$func$;
revoke all on function public.ulit_censo_revision_digital_2026(text,text,bigint,text,jsonb,jsonb) from public,anon,service_role;
grant execute on function public.ulit_censo_revision_digital_2026(text,text,bigint,text,jsonb,jsonb) to authenticated;

-- Rectificación supervisada de UN campo oficial: cambia la decisión o la retira (vuelve a pendiente).
create or replace function public.ulit_censo_rectificar_digital_2026(
  p_espacio text, p_version_esperada bigint, p_registro_id text, p_identidad jsonb,
  p_campo text, p_decision jsonb, p_motivo text
) returns jsonb language plpgsql security definer
set search_path = '' set statement_timeout = '60s'
as $func$
declare
  v_m ulit_censo.miembro; v_e ulit_censo.espacio;
  v_camp constant text := 'real-camp-medina-2026-censo-medina-del-campo-2026';
  v_prev jsonb; v_nuevo jsonb; v_identidad jsonb; v_decisiones jsonb; v_rect jsonb;
  v_motivo text := pg_catalog.btrim(coalesce(p_motivo,''));
  v_fecha text; v_version bigint; v_campo text;
begin
  if auth.uid() is null or p_espacio is distinct from 'real-medina-del-campo-2026' then
    raise exception 'ULIT Censo: rectificación digital fuera de alcance' using errcode='42501';
  end if;
  v_m := ulit_censo.exigir(p_espacio, array['administrador','coordinador']);
  v_e := ulit_censo.espacio_digital_2026(p_espacio, true);
  if p_version_esperada is distinct from v_e.version then
    raise exception 'ULIT Censo: otra operación cambió el censo; recarga' using errcode='PT409';
  end if;
  if p_registro_id is null or length(p_registro_id) not between 5 and 350
    or pg_catalog.jsonb_typeof(p_identidad) is distinct from 'object'
    or p_campo is null or (
      p_campo not in ('web','googleBusiness','instagram','facebook','twitter','ventaOnline')
      and ulit_censo.padre_metrica_digital_2026(p_campo) is null)
    or (p_decision is not null and not ulit_censo.confirmacion_digital_valida_2026(p_campo, p_decision))
    or length(v_motivo) not between 5 and 500 or v_motivo ~ '[[:cntrl:]]' then
    raise exception 'ULIT Censo: rectificación inválida (motivo de 5 a 500 caracteres)' using errcode='22023';
  end if;
  v_identidad := ulit_censo.identidad_digital_2026(p_espacio, p_registro_id);
  if v_identidad is distinct from p_identidad then
    raise exception 'ULIT Censo: la identidad del negocio no coincide; vuelve a revisar' using errcode='PT409';
  end if;
  select valor into v_prev from ulit_censo.entidad where espacio_id=p_espacio
    and coleccion='revisionesDigitalRegistros' and id=p_registro_id;
  if v_prev is null or v_prev->>'registroId' is distinct from p_registro_id
    or v_prev->>'campanaId' is distinct from v_camp or v_prev->'identidad' is distinct from v_identidad
    or not coalesce(v_prev->'decisiones' ? p_campo, false) then
    raise exception 'ULIT Censo: no hay una decisión oficial vigente que rectificar' using errcode='PT409';
  end if;
  if p_decision is not null and v_prev->'decisiones'->p_campo = p_decision then
    raise exception 'ULIT Censo: la rectificación no cambia nada' using errcode='22023';
  end if;
  v_rect := coalesce(v_prev->'rectificaciones','[]'::jsonb);
  if pg_catalog.jsonb_array_length(v_rect) >= 100 then
    raise exception 'ULIT Censo: demasiadas rectificaciones en este registro; revisa con coordinación' using errcode='42501';
  end if;
  v_fecha := pg_catalog.to_char(pg_catalog.clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_decisiones := case when p_decision is null then (v_prev->'decisiones') - p_campo
    else (v_prev->'decisiones') || pg_catalog.jsonb_build_object(p_campo,p_decision) end;
  v_rect := v_rect || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('campo',p_campo,
    'anterior',v_prev->'decisiones'->p_campo,'nueva',coalesce(p_decision,'null'::jsonb),
    'motivo',v_motivo,'porId',v_m.persona_id,'fecha',v_fecha));
  -- Retira métricas que pierden su requisito. Su valor queda en el historial del registro.
  for v_campo in select key from pg_catalog.jsonb_each(v_decisiones)
    where ulit_censo.padre_metrica_digital_2026(key) is not null
      and not ulit_censo.metrica_digital_aplica_2026(key,v_decisiones)
  loop
    v_rect := v_rect || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('campo',v_campo,
      'anterior',v_decisiones->v_campo,'nueva',null,'motivo',v_motivo,'porId',v_m.persona_id,'fecha',v_fecha));
    v_decisiones := v_decisiones - v_campo;
  end loop;
  if pg_catalog.jsonb_array_length(v_rect) > 100 then
    raise exception 'ULIT Censo: demasiadas rectificaciones en este registro; revisa con coordinación' using errcode='42501';
  end if;
  v_nuevo := v_prev || pg_catalog.jsonb_build_object('decisiones',v_decisiones,'rectificaciones',v_rect,
    'porId',v_m.persona_id,'fecha',v_fecha);
  v_version := ulit_censo.escribir_digital_2026(v_m,p_espacio,p_version_esperada,
    'Oficina 2026 · rectificación digital por registro',p_registro_id,v_nuevo);
  return pg_catalog.jsonb_build_object('version',v_version,'registroId',p_registro_id,'revision',v_nuevo);
end;
$func$;
revoke all on function public.ulit_censo_rectificar_digital_2026(text,bigint,text,jsonb,text,jsonb,text) from public,anon,service_role;
grant execute on function public.ulit_censo_rectificar_digital_2026(text,bigint,text,jsonb,text,jsonb,text) to authenticated;
commit;
