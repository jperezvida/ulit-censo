-- ULIT Censo · Aplicación VERIFICADA de la migración 0019 (revisión digital por registro 2026 · v2)
-- Ejecutar UNA vez, completo, en el editor SQL de Supabase (rol postgres). Una sola transacción:
-- si cualquier comprobación falla, no queda NADA aplicado (ni la copia ni la función).
-- No escribe decisiones ni modifica registros. Requiere la 0018 instalada. Texto literal de la 0019; no editar a mano.
begin;

-- 0 · Identidad para la copia: el administrador activo del espacio real (solo dentro de esta transacción).
do $id$
declare v uuid;
begin
  select usuario_id into v from ulit_censo.miembro
   where espacio_id='real-medina-del-campo-2026' and rol='administrador' and baja_en is null
   order by alta_en limit 1;
  if v is null then raise exception '0019 · no hay administrador activo en el espacio real'; end if;
  perform pg_catalog.set_config('request.jwt.claim.sub', v::text, true);
  perform pg_catalog.set_config('request.jwt.claims', pg_catalog.jsonb_build_object('sub', v, 'role', 'authenticated')::text, true);
end $id$;

-- 1 · Dependencias vigentes (incluida la 0018) instaladas y 0019 aún no instalada; espacio en estado seguro.
do $previas$
declare e ulit_censo.espacio; f text;
begin
  -- La 0010 fue una propuesta no instalada en producción. La Fase 1 vigente
  -- corresponde a la RPC específica 0015, cuyo cuerpo se ha contrastado con el servidor.
  -- Se comprueban firmas exactas de las operaciones realmente instaladas y dependencias de 0018.
  foreach f in array array[
    'public.ulit_censo_crear_copia(text,text)',
    'public.ulit_censo_leer_parte(text,bigint,text,text,integer)',
    'public.ulit_censo_fachada_2026(text,text,bigint,text,text)',
    'public.ulit_censo_revision_fase1_2026(text,text,bigint,text,text)',
    'public.ulit_censo_categorizar_it1_2026(text,text,bigint,text,jsonb)',
    'public.ulit_censo_franquicias_it1_2026(text,text,bigint,text[],text)',
    'ulit_censo.aplicar_interno(ulit_censo.miembro,text,bigint,text,jsonb)',
    'public.ulit_censo_revision_digital_2026(text,text,bigint,text,jsonb,jsonb)'] loop
    if pg_catalog.to_regprocedure(f) is null then
      raise exception '0019 · falta una dependencia vigente: %', f;
    end if;
  end loop;
  if not ulit_censo.coleccion_valida('correccionesRegistros')
    or not ulit_censo.coleccion_valida('revisionesCategoriaRegistros') then
    raise exception '0019 · faltan colecciones de revisión vigentes';
  end if;
  if not ulit_censo.coleccion_valida('revisionesFranquiciaRegistros') then
    raise exception '0019 · la 0017 no está instalada (colección de franquicias)';
  end if;
  if not ulit_censo.coleccion_valida('revisionesDigitalRegistros') then
    raise exception '0019 · la 0018 no está instalada (colección digital)';
  end if;
  if pg_catalog.to_regprocedure('public.ulit_censo_rectificar_digital_2026(text,bigint,text,jsonb,text,jsonb,text)') is not null then
    raise exception '0019 · ya estaba instalada: no se vuelve a aplicar';
  end if;
  select * into e from ulit_censo.espacio where id='real-medina-del-campo-2026' for update;
  if not found or e.tipo<>'real' or e.version<8 or e.escritura_habilitada or e.preparacion_habilitada then
    raise exception '0019 · el espacio real no está en estado seguro (escritura o preparación abiertas)';
  end if;
end $previas$;

-- 2 · Huella de TODO el espacio antes de aplicar (entidades, historial, operaciones y versión).
create temporary table _huella_0019 on commit drop as
select 'entidad:'||coleccion as parte, count(*) as filas,
       pg_catalog.md5(pg_catalog.string_agg(id||'|'||version||'|'||valor::text, E'\n' order by id)) as md5
  from ulit_censo.entidad where espacio_id='real-medina-del-campo-2026' group by coleccion
union all select 'historial', count(*), pg_catalog.md5(coalesce(pg_catalog.string_agg(h::text, E'\n' order by h::text),''))
  from ulit_censo.entidad_historial h where h.espacio_id='real-medina-del-campo-2026'
union all select 'operaciones', count(*), pg_catalog.md5(coalesce(pg_catalog.string_agg(o::text, E'\n' order by o::text),''))
  from ulit_censo.operacion o where o.espacio_id='real-medina-del-campo-2026'
union all select 'espacio', 1, pg_catalog.md5(pg_catalog.jsonb_build_object('v',version,'w',escritura_habilitada,'p',preparacion_habilitada)::text)
  from ulit_censo.espacio where id='real-medina-del-campo-2026';

-- 3 · Copia de seguridad de la versión actual, verificada (hash, tamaño, versión y número de entidades).
do $copia$
declare v uuid; c ulit_censo.copia; ver bigint; n bigint;
begin
  v := public.ulit_censo_crear_copia('real-medina-del-campo-2026','Copia previa a la migración 0019 (revisión digital)');
  select * into c from ulit_censo.copia where id=v;
  select version into ver from ulit_censo.espacio where id='real-medina-del-campo-2026';
  select count(*) into n from ulit_censo.entidad where espacio_id='real-medina-del-campo-2026';
  if c.id is null or c.version<>ver or c.bytes<=0 or c.contenido->>'version'<>ver::text
     or c.contenido->>'espacioId'<>'real-medina-del-campo-2026'
     or c.sha256<>pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(c.contenido::text,'UTF8')),'hex')
     or (select count(*) from pg_catalog.jsonb_each(c.contenido->'entidades') col, pg_catalog.jsonb_each(col.value))<>n then
    raise exception '0019 · la copia previa no se pudo verificar';
  end if;
  raise notice '0019 · copia % verificada: versión %, % entidades, % bytes, sha256 %', c.id, c.version, n, c.bytes, c.sha256;
end $copia$;

-- 4 · Migración 0019 (texto literal, sin su begin/commit).

-- Validez de una decisión digital (inmutable, sin acceso a tablas).
create or replace function ulit_censo.decision_digital_valida_2026(p_campo text, p_d jsonb)
returns boolean language sql immutable set search_path = ''
as $f$
  select coalesce(p_campo in ('web','googleBusiness','instagram','facebook','twitter','ventaOnline')
    and pg_catalog.jsonb_typeof(p_d) = 'object'
    and (
      p_d = '{"valor":"no"}'::jsonb
      or p_d = '{"valor":"si"}'::jsonb
      or (pg_catalog.jsonb_typeof(p_d->'url') = 'string'
        and ((p_d - 'url') = '{"valor":"si"}'::jsonb or (p_d - 'url') = '{"valor":"si","tipo":"busqueda"}'::jsonb)
        and length(p_d->>'url') <= 2000
        and (p_d->>'url') ~ '^https://[a-zA-Z0-9][a-zA-Z0-9.-]*[.][a-zA-Z0-9-]+([/?#]|$)'
        and (p_d->>'url') !~ '[[:space:][:cntrl:]]'
        -- Nunca direcciones IP (red interna): solo dominios públicos.
        and (p_d->>'url') !~ '^https://[0-9.]+([/?#]|$)'
        -- Una búsqueda confirmada solo existe para Google Maps y con su URL de búsqueda pública.
        and (p_d->>'tipo' is null
          or (p_campo = 'googleBusiness' and (p_d->>'url') like 'https://www.google.com/maps/search/%')))
    ), false);
$f$;
revoke all on function ulit_censo.decision_digital_valida_2026(text, jsonb) from public, anon, authenticated, service_role;

-- Los últimos n elementos de un array JSON (rastro acotado).
create or replace function ulit_censo.ultimos_json(p jsonb, n integer)
returns jsonb language sql immutable set search_path = ''
as $f$
  select coalesce(pg_catalog.jsonb_agg(x order by i), '[]'::jsonb)
    from pg_catalog.jsonb_array_elements(coalesce(p, '[]'::jsonb)) with ordinality t(x, i)
   where i > pg_catalog.jsonb_array_length(coalesce(p, '[]'::jsonb)) - n;
$f$;
revoke all on function ulit_censo.ultimos_json(jsonb, integer) from public, anon, authenticated, service_role;

-- Identidad vigente de un registro ocupado de la campaña real 2026 (misma semántica que la 0018).
create or replace function ulit_censo.identidad_digital_2026(p_espacio text, p_registro_id text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $f$
declare
  v_camp constant text := 'real-camp-medina-2026-censo-medina-del-campo-2026';
  v_reg jsonb; v_imp jsonb; v_corr jsonb; v_identidad jsonb := '{}'::jsonb;
  v_clave text; v_cabecera text; v_texto text; v_celda jsonb;
  v_espacios constant text := E' \t\n\r\f\v' || pg_catalog.chr(160) || pg_catalog.chr(5760)
    || pg_catalog.chr(8192) || pg_catalog.chr(8193) || pg_catalog.chr(8194) || pg_catalog.chr(8195)
    || pg_catalog.chr(8196) || pg_catalog.chr(8197) || pg_catalog.chr(8198) || pg_catalog.chr(8199)
    || pg_catalog.chr(8200) || pg_catalog.chr(8201) || pg_catalog.chr(8202) || pg_catalog.chr(8232)
    || pg_catalog.chr(8233) || pg_catalog.chr(8239) || pg_catalog.chr(8287) || pg_catalog.chr(12288)
    || pg_catalog.chr(65279);
begin
  select valor into v_reg from ulit_censo.entidad where espacio_id=p_espacio
    and coleccion='registros' and id=p_registro_id;
  if v_reg is null or v_reg ? 'exclusion' then
    raise exception 'ULIT Censo: registro no disponible' using errcode='42501';
  end if;
  select valor into v_imp from ulit_censo.entidad where espacio_id=p_espacio
    and coleccion='importaciones' and id=v_reg->>'importacionId';
  if v_imp is null or v_imp->>'campanaId' is distinct from v_camp
    or v_imp->>'estado' is distinct from 'confirmada'
    or coalesce(v_imp->>'tipo','') not in ('C-excel-itinerario','D-actualizacion') then
    raise exception 'ULIT Censo: importación ajena a la campaña 2026' using errcode='42501';
  end if;
  if exists(select 1 from ulit_censo.entidad where espacio_id=p_espacio
     and coleccion='oficinaItinerarios' and id=v_reg->>'itinerarioId'
     and valor->>'estado' in ('revision-cerrada','validado')) then
    raise exception 'ULIT Censo: itinerario cerrado' using errcode='42501';
  end if;
  select valor into v_corr from ulit_censo.entidad where espacio_id=p_espacio
    and coleccion='correccionesRegistros' and id=p_registro_id;
  if v_corr is not null and v_corr->>'campanaId' is distinct from v_camp then
    raise exception 'ULIT Censo: corrección de otra campaña' using errcode='42501';
  end if;
  foreach v_clave in array array['vacio','nombre','direccion','numero'] loop
    v_cabecera := case v_clave when 'vacio' then 'Local Vacío' when 'nombre' then 'Nombre del negocio'
      when 'direccion' then 'Dirección' else 'Num' end;
    v_celda := v_reg->'original'->v_clave;
    v_texto := pg_catalog.btrim(coalesce(v_corr->'valores'->>v_clave,
      case when v_celda->>'t'='vacio' then ''
           when v_celda->>'t'='booleano' then case when v_celda->>'v'='true' then '1' else '0' end
           else v_celda->>'v' end,
      v_reg->'datos'->>v_clave,v_reg->'datos'->>v_cabecera,''),v_espacios);
    if v_clave='vacio' then
      if v_texto is distinct from '0' then
        raise exception 'ULIT Censo: el local no consta ocupado' using errcode='42501';
      end if;
    else
      v_identidad := v_identidad || pg_catalog.jsonb_build_object(v_clave,v_texto);
    end if;
  end loop;
  if v_identidad->>'nombre'='' or v_identidad->>'nombre' ~* '^(lv|l[.]? *v[.]?|local vac[ií]o|vac[ií]o|sin ocupante|sin actividad)$' then
    raise exception 'ULIT Censo: la identidad del negocio no coincide; vuelve a revisar' using errcode='PT409';
  end if;
  return v_identidad;
end;
$f$;
revoke all on function ulit_censo.identidad_digital_2026(text, text) from public, anon, authenticated, service_role;

-- Comprobaciones comunes del espacio real (devuelve el espacio bloqueado si p_bloquear).
create or replace function ulit_censo.espacio_digital_2026(p_espacio text, p_bloquear boolean)
returns ulit_censo.espacio language plpgsql security definer set search_path = ''
as $f$
declare v_e ulit_censo.espacio;
begin
  if p_bloquear then
    select * into v_e from ulit_censo.espacio where id=p_espacio for update;
  else
    select * into v_e from ulit_censo.espacio where id=p_espacio;
  end if;
  if not found or v_e.tipo <> 'real' or v_e.version < 8
     or v_e.escritura_habilitada or v_e.preparacion_habilitada
     or not exists(select 1 from ulit_censo.entidad where espacio_id=p_espacio
       and coleccion='campanas' and id='real-camp-medina-2026-censo-medina-del-campo-2026' and valor->>'anio'='2026') then
    raise exception 'ULIT Censo: datos reales no verificables' using errcode='42501';
  end if;
  return v_e;
end;
$f$;
revoke all on function ulit_censo.espacio_digital_2026(text, boolean) from public, anon, authenticated, service_role;

-- Escritura acotada: abre la escritura solo durante esta operación.
create or replace function ulit_censo.escribir_digital_2026(m ulit_censo.miembro, p_espacio text, p_version bigint,
  p_etiqueta text, p_registro_id text, p_valor jsonb)
returns bigint language plpgsql security definer set search_path = ''
as $f$
declare v_version bigint;
begin
  update ulit_censo.espacio set escritura_habilitada=true where id=p_espacio;
  v_version := ulit_censo.aplicar_interno(m,p_espacio,p_version,p_etiqueta,
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('c','revisionesDigitalRegistros','id',p_registro_id,'v',p_valor)));
  update ulit_censo.espacio set escritura_habilitada=false where id=p_espacio;
  return v_version;
end;
$f$;
revoke all on function ulit_censo.escribir_digital_2026(ulit_censo.miembro, text, bigint, text, text, jsonb) from public, anon, authenticated, service_role;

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
      'capacidades',pg_catalog.jsonb_build_array('sin-enlace','busqueda-maps','rectificar','historial-ocupante'));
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
    if not ulit_censo.decision_digital_valida_2026(v_clave, v_d) then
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
  v_fecha text; v_version bigint;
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
    or p_campo is null or p_campo not in ('web','googleBusiness','instagram','facebook','twitter','ventaOnline')
    or (p_decision is not null and not ulit_censo.decision_digital_valida_2026(p_campo, p_decision))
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
  v_nuevo := v_prev || pg_catalog.jsonb_build_object('decisiones',v_decisiones,'rectificaciones',v_rect,
    'porId',v_m.persona_id,'fecha',v_fecha);
  v_version := ulit_censo.escribir_digital_2026(v_m,p_espacio,p_version_esperada,
    'Oficina 2026 · rectificación digital por registro',p_registro_id,v_nuevo);
  return pg_catalog.jsonb_build_object('version',v_version,'registroId',p_registro_id,'revision',v_nuevo);
end;
$func$;
revoke all on function public.ulit_censo_rectificar_digital_2026(text,bigint,text,jsonb,text,jsonb,text) from public,anon,service_role;
grant execute on function public.ulit_censo_rectificar_digital_2026(text,bigint,text,jsonb,text,jsonb,text) to authenticated;

-- 5 · Comprobaciones posteriores: nada cambiado, permisos correctos, RPC operativa, escritura cerrada.
do $despues$
declare d text; r jsonb; f text := 'public.ulit_censo_revision_digital_2026(text,text,bigint,text,jsonb,jsonb)';
begin
  select pg_catalog.string_agg(parte, ', ') into d from (
    (select parte, filas, md5 from _huella_0019
     except select 'entidad:'||coleccion, count(*), pg_catalog.md5(pg_catalog.string_agg(id||'|'||version||'|'||valor::text, E'\n' order by id))
       from ulit_censo.entidad where espacio_id='real-medina-del-campo-2026' group by coleccion
     except select 'historial', count(*), pg_catalog.md5(coalesce(pg_catalog.string_agg(h::text, E'\n' order by h::text),''))
       from ulit_censo.entidad_historial h where h.espacio_id='real-medina-del-campo-2026'
     except select 'operaciones', count(*), pg_catalog.md5(coalesce(pg_catalog.string_agg(o::text, E'\n' order by o::text),''))
       from ulit_censo.operacion o where o.espacio_id='real-medina-del-campo-2026'
     except select 'espacio', 1, pg_catalog.md5(pg_catalog.jsonb_build_object('v',version,'w',escritura_habilitada,'p',preparacion_habilitada)::text)
       from ulit_censo.espacio where id='real-medina-del-campo-2026')) x;
  if d is not null then raise exception '0019 · la migración alteró datos existentes: %', d; end if;
  if (select count(*) from ulit_censo.entidad where espacio_id='real-medina-del-campo-2026')
     <> (select sum(filas) from _huella_0019 where parte like 'entidad:%') then
    raise exception '0019 · aparecieron entidades nuevas';
  end if;
  if not pg_catalog.has_function_privilege('authenticated', f, 'execute')
     or pg_catalog.has_function_privilege('anon', f, 'execute')
     or pg_catalog.has_function_privilege('service_role', f, 'execute')
     or not (select prosecdef from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure(f)) then
    raise exception '0019 · permisos de la RPC incorrectos';
  end if;
  if not ulit_censo.coleccion_valida('revisionesDigitalRegistros')
     or not ulit_censo.coleccion_valida('revisionesFranquiciaRegistros')
     or not ulit_censo.coleccion_valida('revisionesCategoriaRegistros') then
    raise exception '0019 · lista de colecciones incorrecta';
  end if;
  f := 'public.ulit_censo_rectificar_digital_2026(text,bigint,text,jsonb,text,jsonb,text)';
  if not pg_catalog.has_function_privilege('authenticated', f, 'execute')
     or pg_catalog.has_function_privilege('anon', f, 'execute')
     or pg_catalog.has_function_privilege('service_role', f, 'execute')
     or pg_catalog.has_function_privilege('authenticated', 'ulit_censo.escribir_digital_2026(ulit_censo.miembro,text,bigint,text,text,jsonb)', 'execute')
     or pg_catalog.has_function_privilege('authenticated', 'ulit_censo.identidad_digital_2026(text,text)', 'execute') then
    raise exception '0019 · permisos de la rectificación o de las funciones internas incorrectos';
  end if;
  r := public.ulit_censo_revision_digital_2026('real-medina-del-campo-2026','estado',0,'',null,null);
  if r->>'habilitada'<>'true' or r->>'alcance'<>'digital-registros-2026'
     or not (r->'capacidades' ? 'sin-enlace' and r->'capacidades' ? 'rectificar') then
    raise exception '0019 · la RPC no responde como se espera: %', r;
  end if;
  if (select escritura_habilitada or preparacion_habilitada from ulit_censo.espacio where id='real-medina-del-campo-2026') then
    raise exception '0019 · la escritura general quedó abierta';
  end if;
  raise notice '0019 · verificada: datos intactos, RPC % operativa en versión %, escritura general cerrada', r->>'alcance', r->>'version';
end $despues$;

select 'OK · 0019 aplicada y verificada' as resultado,
  (select version from ulit_censo.espacio where id='real-medina-del-campo-2026') as version_censo,
  (select id from ulit_censo.copia where espacio_id='real-medina-del-campo-2026' order by creada_en desc limit 1) as copia_previa;
commit;
