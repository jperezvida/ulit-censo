-- ULIT Censo · Aplicación VERIFICADA de la migración 0020 (categorías y franquicias en todos los itinerarios 2026)
-- Ejecutar UNA vez, completo, en el editor SQL de Supabase (rol postgres). Una sola transacción:
-- si cualquier comprobación falla, no queda NADA aplicado (ni la copia ni la función).
-- No escribe decisiones ni modifica registros. Requiere 0016, 0017 y 0018 instaladas (no depende de la 0019).
-- Texto literal de la 0020; no editar a mano.
begin;

-- 0 · Identidad para la copia: el administrador activo del espacio real (solo dentro de esta transacción).
do $id$
declare v uuid;
begin
  select usuario_id into v from ulit_censo.miembro
   where espacio_id='real-medina-del-campo-2026' and rol='administrador' and baja_en is null
   order by alta_en limit 1;
  if v is null then raise exception '0020 · no hay administrador activo en el espacio real'; end if;
  perform pg_catalog.set_config('request.jwt.claim.sub', v::text, true);
  perform pg_catalog.set_config('request.jwt.claims', pg_catalog.jsonb_build_object('sub', v, 'role', 'authenticated')::text, true);
end $id$;

-- 1 · Dependencias vigentes instaladas y 0020 aún no instalada; espacio en estado seguro.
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
      raise exception '0020 · falta una dependencia vigente: %', f;
    end if;
  end loop;
  if not ulit_censo.coleccion_valida('correccionesRegistros')
    or not ulit_censo.coleccion_valida('revisionesCategoriaRegistros') then
    raise exception '0020 · faltan colecciones de revisión vigentes';
  end if;
  if not ulit_censo.coleccion_valida('revisionesFranquiciaRegistros') then
    raise exception '0020 · la 0017 no está instalada (colección de franquicias)';
  end if;
  if not ulit_censo.coleccion_valida('revisionesDigitalRegistros') then
    raise exception '0020 · la 0018 no está instalada (colección digital)';
  end if;
  if pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.ulit_censo_categorizar_it1_2026(text,text,bigint,text,jsonb)')) like '%todosItinerarios%'
     or pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.ulit_censo_franquicias_it1_2026(text,text,bigint,text[],text)')) like '%todosItinerarios%' then
    raise exception '0020 · ya estaba instalada: no se vuelve a aplicar';
  end if;
  select * into e from ulit_censo.espacio where id='real-medina-del-campo-2026' for update;
  if not found or e.tipo<>'real' or e.version<8 or e.escritura_habilitada or e.preparacion_habilitada then
    raise exception '0020 · el espacio real no está en estado seguro (escritura o preparación abiertas)';
  end if;
end $previas$;

-- 2 · Huella de TODO el espacio antes de aplicar (entidades, historial, operaciones y versión).
create temporary table _huella_0020 on commit drop as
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
  v := public.ulit_censo_crear_copia('real-medina-del-campo-2026','Copia previa a la migración 0020 (revisiones en todos los itinerarios)');
  select * into c from ulit_censo.copia where id=v;
  select version into ver from ulit_censo.espacio where id='real-medina-del-campo-2026';
  select count(*) into n from ulit_censo.entidad where espacio_id='real-medina-del-campo-2026';
  if c.id is null or c.version<>ver or c.bytes<=0 or c.contenido->>'version'<>ver::text
     or c.contenido->>'espacioId'<>'real-medina-del-campo-2026'
     or c.sha256<>pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(c.contenido::text,'UTF8')),'hex')
     or (select count(*) from pg_catalog.jsonb_each(c.contenido->'entidades') col, pg_catalog.jsonb_each(col.value))<>n then
    raise exception '0020 · la copia previa no se pudo verificar';
  end if;
  raise notice '0020 · copia % verificada: versión %, % entidades, % bytes, sha256 %', c.id, c.version, n, c.bytes, c.sha256;
end $copia$;

-- 4 · Migración 0020 (texto literal, sin su begin/commit).
create or replace function public.ulit_censo_categorizar_it1_2026(
  p_espacio text, p_accion text, p_version_esperada bigint,
  p_registro_id text, p_valores jsonb
) returns jsonb
language plpgsql security definer
set search_path = ''
set statement_timeout = '60s'
as $func$
declare
  v_m ulit_censo.miembro;
  v_e ulit_censo.espacio;
  v_camp constant text := 'real-camp-medina-2026-censo-medina-del-campo-2026';
  v_itin jsonb;
  v_reg jsonb;
  v_imp jsonb;
  v_prev jsonb;
  v_corr jsonb;
  v_actual jsonb := '{}'::jsonb;
  v_nuevo jsonb;
  v_copia uuid;
  v_version bigint;
  v_campo text;
  v_original text;
  v_efectivo text;
  v_claves constant text[] := array[
    'grupoActividad','grupoComercio','subgrupo','actividad','descripcionActividad'
  ];
begin
  if p_espacio is distinct from 'real-medina-del-campo-2026'
     or p_accion is null or p_accion not in ('estado','aceptar','rechazar','corregir') then
    raise exception 'ULIT Censo: categorización fuera de alcance' using errcode='42501';
  end if;
  v_m := ulit_censo.exigir(p_espacio, array['administrador','coordinador']);
  if p_accion='estado' then
    select * into v_e from ulit_censo.espacio where id=p_espacio;
  else
    select * into v_e from ulit_censo.espacio where id=p_espacio for update;
  end if;
  if not found or v_e.tipo <> 'real' or v_e.version < 8
     or v_e.escritura_habilitada or v_e.preparacion_habilitada
     or not exists(select 1 from ulit_censo.entidad where espacio_id=p_espacio
       and coleccion='campanas' and id=v_camp and valor->>'anio'='2026') then
    raise exception 'ULIT Censo: datos reales de 2026 no verificables' using errcode='42501';
  end if;
  if p_accion='estado' then
    return pg_catalog.jsonb_build_object('habilitada',true,'motivo','',
      'version',v_e.version,'alcance','it1-categorias-supervisadas',
      'todosItinerarios',true);
  end if;
  if p_version_esperada is null or p_version_esperada <> v_e.version then
    raise exception 'ULIT Censo: hay otra versión; recarga antes de guardar'
      using errcode='PT409';
  end if;
  if p_registro_id is null or length(p_registro_id) not between 5 and 350
     or p_valores is null or pg_catalog.jsonb_typeof(p_valores) <> 'object'
     or (select count(*) from pg_catalog.jsonb_object_keys(p_valores)) <> 5 then
    raise exception 'ULIT Censo: clasificación incompleta' using errcode='22023';
  end if;
  foreach v_campo in array v_claves loop
    if pg_catalog.jsonb_typeof(p_valores->v_campo) is distinct from 'string'
       or length(p_valores->>v_campo) > 300
       or (p_valores->>v_campo) is distinct from pg_catalog.btrim(p_valores->>v_campo) then
      raise exception 'ULIT Censo: campo de categoría incorrecto (%)',v_campo
        using errcode='22023';
    end if;
  end loop;
  if exists(select 1 from pg_catalog.jsonb_object_keys(p_valores) as x(k)
      where k <> all(v_claves)) then
    raise exception 'ULIT Censo: columna no permitida' using errcode='22023';
  end if;
  select valor into v_reg from ulit_censo.entidad
    where espacio_id=p_espacio and coleccion='registros' and id=p_registro_id;
  if v_reg is null or v_reg ? 'exclusion' or coalesce(v_reg->>'itinerarioId','')='' then
    raise exception 'ULIT Censo: el registro no es de un itinerario de 2026' using errcode='42501';
  end if;
  -- 0020: cualquier itinerario de la campaña 2026, siempre que siga abierto.
  select valor into v_itin from ulit_censo.entidad
    where espacio_id=p_espacio and coleccion='itinerarios' and id=v_reg->>'itinerarioId';
  if v_itin is null or v_itin->>'campanaId' is distinct from v_camp
     or coalesce(v_itin->>'codigo','')='' then
    raise exception 'ULIT Censo: el registro no es de un itinerario de 2026' using errcode='42501';
  end if;
  if exists(select 1 from ulit_censo.entidad where espacio_id=p_espacio
     and coleccion='oficinaItinerarios' and id=v_reg->>'itinerarioId'
     and valor->>'estado' in ('revision-cerrada','validado')) then
    raise exception 'ULIT Censo: itinerario cerrado' using errcode='42501';
  end if;
  select valor into v_imp from ulit_censo.entidad
    where espacio_id=p_espacio and coleccion='importaciones'
      and id=v_reg->>'importacionId';
  if v_imp is null or v_imp->>'campanaId' is distinct from v_camp
     or v_imp->>'estado' is distinct from 'confirmada'
     or v_imp->>'tipo' not in ('C-excel-itinerario','D-actualizacion') then
    raise exception 'ULIT Censo: el Excel del itinerario no está confirmado' using errcode='42501';
  end if;
  select valor into v_corr from ulit_censo.entidad
    where espacio_id=p_espacio and coleccion='correccionesRegistros' and id=p_registro_id;
  if coalesce(v_corr->'valores'->>'vacio',
    v_reg->'original'->'vacio'->>'v',v_reg->'datos'->>'Local Vacío') <> '0' then
    raise exception 'ULIT Censo: los locales vacíos no se categorizan' using errcode='42501';
  end if;
  select valor into v_prev from ulit_censo.entidad
    where espacio_id=p_espacio and coleccion='revisionesCategoriaRegistros'
      and id=p_registro_id;
  if v_prev is not null and (v_prev->>'registroId' is distinct from p_registro_id
    or v_prev->>'campanaId' is distinct from v_camp) then
    raise exception 'ULIT Censo: revisión anterior inválida' using errcode='42501';
  end if;
  -- Valores de origen fieles: Fase 1 prevalece (limpieza o corrección).
  -- Si existe una categorización corregida para 2026, es la vigente.
  foreach v_campo in array v_claves loop
    v_original := case v_campo
      when 'grupoActividad' then 'GrActividad'
      when 'grupoComercio' then 'Gr Comercio'
      when 'subgrupo' then 'Subgrupo de actividad'
      when 'actividad' then 'Actividad'
      else 'Descripción'
    end;
    v_efectivo := coalesce(v_corr->'valores'->>v_campo,
      v_prev->'valores'->>v_campo,
      v_reg->'original'->v_campo->>'v',
      v_reg->'datos'->>v_original, '');
    v_actual := v_actual || pg_catalog.jsonb_build_object(v_campo,pg_catalog.btrim(v_efectivo));
  end loop;
  if p_accion in ('aceptar','rechazar') then
    if not exists(select 1 from pg_catalog.jsonb_each_text(v_actual) as a
        where pg_catalog.btrim(a.value)<>'') then
      raise exception 'ULIT Censo: no hay categoría que aceptar o rechazar' using errcode='22023';
    end if;
    if p_valores is distinct from v_actual then
      raise exception 'ULIT Censo: la propuesta cambió; revisa de nuevo' using errcode='PT409';
    end if;
  elsif p_accion='corregir' then
    if p_valores->>'grupoActividad' not in ('Comercio','Servicios','Hostelería y Restauración')
      or pg_catalog.btrim(p_valores->>'subgrupo')=''
      or (p_valores->>'grupoActividad'='Comercio'
        and pg_catalog.btrim(p_valores->>'grupoComercio')='')
      or (p_valores->>'grupoActividad'<>'Comercio'
        and p_valores->>'grupoComercio'<>'') then
      raise exception 'ULIT Censo: selecciona una categoría oficial de 2026 coherente'
        using errcode='22023';
    end if;
  end if;
  if v_prev is not null and v_prev->'valores'=p_valores
     and v_prev->>'estado'=(case p_accion when 'aceptar' then 'aceptada'
       when 'rechazar' then 'rechazada' else 'corregida' end) then
    raise exception 'ULIT Censo: esta decisión ya está guardada' using errcode='22023';
  end if;

  -- Respaldo verificable al iniciar el trabajo con la NUEVA colección.
  if not exists(select 1 from ulit_censo.entidad
      where espacio_id=p_espacio and coleccion='revisionesCategoriaRegistros') then
    v_copia := public.ulit_censo_crear_copia(
      p_espacio,'Copia previa a iniciar la categorización 2026');
    if not exists(select 1 from ulit_censo.copia
        where id=v_copia and espacio_id=p_espacio and version=v_e.version
          and sha256 ~ '^[a-f0-9]{64}$' and bytes>0
          and contenido->>'version'=v_e.version::text
          and contenido->>'espacioId'=p_espacio) then
      raise exception 'ULIT Censo: copia previa no verificable' using errcode='42501';
    end if;
  end if;
  v_nuevo := pg_catalog.jsonb_build_object(
    'id',p_registro_id,'registroId',p_registro_id,'campanaId',v_camp,
    'estado',case p_accion when 'aceptar' then 'aceptada'
      when 'rechazar' then 'rechazada' else 'corregida' end,
    'valores',p_valores,'porId',v_m.persona_id,
    'fecha',pg_catalog.to_char(pg_catalog.clock_timestamp() at time zone 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );
  update ulit_censo.espacio set escritura_habilitada=true where id=p_espacio;
  v_version := ulit_censo.aplicar_interno(v_m,p_espacio,p_version_esperada,
    'Oficina 2026 · ' || (v_itin->>'codigo') || ' · ' || p_accion || ' categorización',
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'c','revisionesCategoriaRegistros','id',p_registro_id,'v',v_nuevo)));
  update ulit_censo.espacio set escritura_habilitada=false where id=p_espacio;
  return pg_catalog.jsonb_build_object(
    'version',v_version,'registroId',p_registro_id,'accion',p_accion,'revision',v_nuevo);
end;
$func$;

revoke all on function public.ulit_censo_categorizar_it1_2026(text,text,bigint,text,jsonb)
  from public,anon,service_role;
grant execute on function public.ulit_censo_categorizar_it1_2026(text,text,bigint,text,jsonb)
  to authenticated;

create or replace function public.ulit_censo_franquicias_it1_2026(
  p_espacio text, p_accion text, p_version_esperada bigint, p_ids text[],
  p_respuesta text default null
) returns jsonb
language plpgsql security definer
set search_path = ''
set statement_timeout = '60s'
as $func$
declare
  v_m ulit_censo.miembro;
  v_e ulit_censo.espacio;
  v_camp constant text := 'real-camp-medina-2026-censo-medina-del-campo-2026';
  v_itin jsonb;
  v_itin_id text;
  v_id text;
  v_reg jsonb;
  v_imp jsonb;
  v_corr jsonb;
  v_prev jsonb;
  v_excel text;
  v_respuesta text;
  v_estado text;
  v_revision jsonb;
  v_revisiones jsonb := '[]'::jsonb;
  v_ops jsonb := '[]'::jsonb;
  v_copia uuid;
  v_version bigint;
  v_fecha text;
begin
  if p_espacio is distinct from 'real-medina-del-campo-2026'
    or p_accion is null or p_accion not in
      ('estado','aceptar','rechazar','resolver','aceptar-todas') then
    raise exception 'ULIT Censo: revisión de franquicias fuera de alcance'
      using errcode = '42501';
  end if;
  v_m := ulit_censo.exigir(p_espacio, array['administrador','coordinador']);
  if p_accion = 'estado' then
    select * into v_e from ulit_censo.espacio where id=p_espacio;
  else
    select * into v_e from ulit_censo.espacio where id=p_espacio for update;
  end if;
  if not found or v_e.tipo <> 'real' or v_e.version < 8
    or v_e.escritura_habilitada or v_e.preparacion_habilitada
    or not exists(select 1 from ulit_censo.entidad where espacio_id=p_espacio
      and coleccion='campanas' and id=v_camp and valor->>'anio'='2026') then
    raise exception 'ULIT Censo: estado del censo real no verificable'
      using errcode='42501';
  end if;
  if p_accion = 'estado' then
    return pg_catalog.jsonb_build_object(
      'habilitada',true,'version',v_e.version,'alcance','it1-franquicias-supervisadas',
      'todosItinerarios',true);
  end if;
  if p_version_esperada is null or p_version_esperada <> v_e.version then
    raise exception 'ULIT Censo: hay otra versión; recarga antes de guardar'
      using errcode='PT409';
  end if;
  if p_ids is null or pg_catalog.array_length(p_ids,1) is null
    or pg_catalog.array_length(p_ids,1) > 200
    or (select count(distinct a.id) from pg_catalog.unnest(p_ids) as a(id)) <> pg_catalog.array_length(p_ids,1)
    or exists(select 1 from pg_catalog.unnest(p_ids) as a(id) where a.id is null or length(a.id) not between 5 and 350)
    or (p_accion <> 'aceptar-todas' and pg_catalog.array_length(p_ids,1) <> 1)
    or (p_accion='resolver' and (p_respuesta is null or p_respuesta not in ('si','no')))
    or (p_accion <> 'resolver' and p_respuesta is not null) then
    raise exception 'ULIT Censo: decisión de franquicia inválida'
      using errcode='22023';
  end if;

  v_fecha := pg_catalog.to_char(pg_catalog.clock_timestamp() at time zone 'UTC',
    'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  foreach v_id in array p_ids loop
    select valor into v_reg from ulit_censo.entidad
      where espacio_id=p_espacio and coleccion='registros' and id=v_id;
    if v_reg is null or v_reg ? 'exclusion' or coalesce(v_reg->>'itinerarioId','')='' then
      raise exception 'ULIT Censo: registro ajeno a los itinerarios de 2026'
        using errcode='42501';
    end if;
    -- 0020: cualquier itinerario abierto de 2026; una operación, un solo itinerario.
    if v_itin_id is null then
      v_itin_id := v_reg->>'itinerarioId';
      select valor into v_itin from ulit_censo.entidad
        where espacio_id=p_espacio and coleccion='itinerarios' and id=v_itin_id;
      if v_itin is null or v_itin->>'campanaId' is distinct from v_camp
        or coalesce(v_itin->>'codigo','')='' then
        raise exception 'ULIT Censo: registro ajeno a los itinerarios de 2026'
          using errcode='42501';
      end if;
      if exists(select 1 from ulit_censo.entidad where espacio_id=p_espacio
        and coleccion='oficinaItinerarios' and id=v_itin_id
        and valor->>'estado' in ('revision-cerrada','validado')) then
        raise exception 'ULIT Censo: itinerario cerrado' using errcode='42501';
      end if;
    elsif v_reg->>'itinerarioId' is distinct from v_itin_id then
      raise exception 'ULIT Censo: una confirmación masiva no puede mezclar itinerarios'
        using errcode='22023';
    end if;
    select valor into v_imp from ulit_censo.entidad
      where espacio_id=p_espacio and coleccion='importaciones'
        and id=v_reg->>'importacionId';
    if v_imp is null or v_imp->>'campanaId' is distinct from v_camp
      or v_imp->>'estado' is distinct from 'confirmada'
      or v_imp->>'tipo' not in ('C-excel-itinerario','D-actualizacion') then
      raise exception 'ULIT Censo: el Excel del itinerario no está confirmado'
        using errcode='42501';
    end if;
    select valor into v_corr from ulit_censo.entidad
      where espacio_id=p_espacio and coleccion='correccionesRegistros' and id=v_id;
    if coalesce(v_corr->'valores'->>'vacio',
      v_reg->'original'->'vacio'->>'v',v_reg->'datos'->>'Local Vacío') <> '0' then
      raise exception 'ULIT Censo: no se revisan franquicias de locales vacíos'
        using errcode='42501';
    end if;
    select valor into v_prev from ulit_censo.entidad
      where espacio_id=p_espacio and coleccion='revisionesFranquiciaRegistros' and id=v_id;
    if v_prev is not null and (v_prev->>'registroId' is distinct from v_id
      or v_prev->>'campanaId' is distinct from v_camp) then
      raise exception 'ULIT Censo: decisión anterior no verificable' using errcode='42501';
    end if;
    v_excel := pg_catalog.btrim(coalesce(v_corr->'valores'->>'franquicia',
      v_reg->'original'->'franquicia'->>'v',v_reg->'datos'->>'Franquicia',''));
    if p_accion in ('aceptar','rechazar','aceptar-todas') and v_excel not in ('0','1') then
      raise exception 'ULIT Censo: el Excel no tiene una propuesta 0/1'
        using errcode='22023';
    end if;
    if p_accion='aceptar-todas' and v_prev is not null then
      raise exception 'ULIT Censo: la propuesta cambió; revisa antes de confirmar todas'
        using errcode='PT409';
    end if;
    v_estado := case p_accion
      when 'aceptar' then 'aceptada' when 'aceptar-todas' then 'aceptada'
      when 'rechazar' then 'rechazada' else 'corregida' end;
    v_respuesta := case p_accion
      when 'aceptar' then case v_excel when '1' then 'si' else 'no' end
      when 'aceptar-todas' then case v_excel when '1' then 'si' else 'no' end
      when 'resolver' then p_respuesta else null end;
    if v_prev is not null and v_prev->>'estado'=v_estado
      and v_prev->>'respuesta' is not distinct from v_respuesta then
      raise exception 'ULIT Censo: esta decisión ya está guardada' using errcode='22023';
    end if;
    v_revision := pg_catalog.jsonb_build_object(
      'id',v_id,'registroId',v_id,'campanaId',v_camp,'estado',v_estado,
      'porId',v_m.persona_id,'fecha',v_fecha,
      'masiva',(p_accion='aceptar-todas')
    );
    if v_respuesta is not null then
      v_revision := v_revision || pg_catalog.jsonb_build_object('respuesta',v_respuesta);
    end if;
    v_revisiones := v_revisiones || pg_catalog.jsonb_build_array(v_revision);
    v_ops := v_ops || pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'c','revisionesFranquiciaRegistros','id',v_id,'v',v_revision));
  end loop;

  -- Primera decisión de franquicias: respaldo íntegro con versión y huella verificadas.
  if not exists(select 1 from ulit_censo.entidad
      where espacio_id=p_espacio and coleccion='revisionesFranquiciaRegistros') then
    v_copia := public.ulit_censo_crear_copia(
      p_espacio,'Copia previa a revisar franquicias 2026');
    if not exists(select 1 from ulit_censo.copia
        where id=v_copia and espacio_id=p_espacio and version=v_e.version
          and sha256 ~ '^[a-f0-9]{64}$' and bytes>0
          and contenido->>'version'=v_e.version::text
          and contenido->>'espacioId'=p_espacio) then
      raise exception 'ULIT Censo: copia previa no verificable' using errcode='42501';
    end if;
  end if;
  update ulit_censo.espacio set escritura_habilitada=true where id=p_espacio;
  v_version := ulit_censo.aplicar_interno(v_m,p_espacio,p_version_esperada,
    'Oficina 2026 · ' || (v_itin->>'codigo') || ' · ' || p_accion || ' franquicias',v_ops);
  update ulit_censo.espacio set escritura_habilitada=false where id=p_espacio;
  return pg_catalog.jsonb_build_object(
    'version',v_version,'accion',p_accion,'revisiones',v_revisiones);
end;
$func$;

revoke all on function public.ulit_censo_franquicias_it1_2026(text,text,bigint,text[],text)
  from public,anon,service_role;
grant execute on function public.ulit_censo_franquicias_it1_2026(text,text,bigint,text[],text)
  to authenticated;

-- 5 · Comprobaciones posteriores: nada cambiado, permisos correctos, RPC operativas, escritura cerrada.
do $despues$
declare d text; r jsonb; f text;
begin
  select pg_catalog.string_agg(parte, ', ') into d from (
    (select parte, filas, md5 from _huella_0020
     except select 'entidad:'||coleccion, count(*), pg_catalog.md5(pg_catalog.string_agg(id||'|'||version||'|'||valor::text, E'\n' order by id))
       from ulit_censo.entidad where espacio_id='real-medina-del-campo-2026' group by coleccion
     except select 'historial', count(*), pg_catalog.md5(coalesce(pg_catalog.string_agg(h::text, E'\n' order by h::text),''))
       from ulit_censo.entidad_historial h where h.espacio_id='real-medina-del-campo-2026'
     except select 'operaciones', count(*), pg_catalog.md5(coalesce(pg_catalog.string_agg(o::text, E'\n' order by o::text),''))
       from ulit_censo.operacion o where o.espacio_id='real-medina-del-campo-2026'
     except select 'espacio', 1, pg_catalog.md5(pg_catalog.jsonb_build_object('v',version,'w',escritura_habilitada,'p',preparacion_habilitada)::text)
       from ulit_censo.espacio where id='real-medina-del-campo-2026')) x;
  if d is not null then raise exception '0020 · la migración alteró datos existentes: %', d; end if;
  if (select count(*) from ulit_censo.entidad where espacio_id='real-medina-del-campo-2026')
     <> (select sum(filas) from _huella_0020 where parte like 'entidad:%') then
    raise exception '0020 · aparecieron entidades nuevas';
  end if;
  foreach f in array array[
    'public.ulit_censo_categorizar_it1_2026(text,text,bigint,text,jsonb)',
    'public.ulit_censo_franquicias_it1_2026(text,text,bigint,text[],text)'] loop
    if not pg_catalog.has_function_privilege('authenticated', f, 'execute')
       or pg_catalog.has_function_privilege('anon', f, 'execute')
       or pg_catalog.has_function_privilege('service_role', f, 'execute')
       or not (select prosecdef from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure(f)) then
      raise exception '0020 · permisos incorrectos en %', f;
    end if;
  end loop;
  r := public.ulit_censo_categorizar_it1_2026('real-medina-del-campo-2026','estado',0,'','{}');
  if r->>'habilitada'<>'true' or r->>'alcance'<>'it1-categorias-supervisadas' or r->>'todosItinerarios'<>'true' then
    raise exception '0020 · la categorización no responde como se espera: %', r;
  end if;
  r := public.ulit_censo_franquicias_it1_2026('real-medina-del-campo-2026','estado',0,array[]::text[],null);
  if r->>'habilitada'<>'true' or r->>'alcance'<>'it1-franquicias-supervisadas' or r->>'todosItinerarios'<>'true' then
    raise exception '0020 · las franquicias no responden como se espera: %', r;
  end if;
  if (select escritura_habilitada or preparacion_habilitada from ulit_censo.espacio where id='real-medina-del-campo-2026') then
    raise exception '0020 · la escritura general quedó abierta';
  end if;
  raise notice '0020 · verificada: datos intactos, categorías y franquicias abiertas a todos los itinerarios 2026, escritura cerrada';
end $despues$;

select 'OK · 0020 aplicada y verificada' as resultado,
  (select version from ulit_censo.espacio where id='real-medina-del-campo-2026') as version_censo,
  (select id from ulit_censo.copia where espacio_id='real-medina-del-campo-2026' order by creada_en desc limit 1) as copia_previa;
commit;
