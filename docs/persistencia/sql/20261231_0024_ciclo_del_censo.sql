-- ULIT Censo · 0024 · Cerrar el ciclo del censo (PENDIENTE DE APLICAR)
--
-- 1. Un censo terminado queda protegido: ninguna operación cambia sus datos hasta reabrirlo.
-- 2. Medina puede terminar 2026, empezar el año siguiente y recibir su trabajo de calle.
-- 3. Reabrir un censo terminado, solo administración y con motivo.
--
-- No cambia ningún dato al aplicarse. Medina 2026 conserva sus operaciones de Excel y de revisión.
begin;

-- ───────────── Un censo terminado no se modifica ─────────────
-- Todas las escrituras pasan por `aplicar_interno`. Se conserva la función tal cual, con otro nombre, y se le
-- antepone la comprobación. Los censos históricos importados siguen con sus reglas de siempre.
alter function ulit_censo.aplicar_interno(ulit_censo.miembro, text, bigint, text, jsonb) rename to aplicar_sin_cierre;

create function ulit_censo.aplicar_interno(m ulit_censo.miembro, p_espacio text, p_version_esperada bigint, p_etiqueta text, p_cambios jsonb)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_cerradas text[]; v_nombre text; v_tipo text;
begin
  -- La fila del espacio se bloquea aquí: nadie puede terminar un censo entre esta comprobación y la escritura.
  select tipo into v_tipo from ulit_censo.espacio where id = p_espacio for update;
  if v_tipo = 'real' and jsonb_typeof(p_cambios) = 'array' then
    select array_agg(id) into v_cerradas from ulit_censo.entidad
     where espacio_id = p_espacio and coleccion = 'campanas'
       and valor ->> 'tipo' <> 'historico-importado' and valor -> 'estados' ->> 'validacion' = 'terminado';
  end if;
  if v_cerradas is not null then
    -- Cada dato, como llega y como estaba guardado, seguido hasta su campaña: directamente, por su itinerario,
    -- por su Excel o por la fila de Excel a la que se refiere.
    with cambio as (
      select x ->> 'c' as c, x ->> 'id' as id, nullif(x -> 'v', 'null'::jsonb) as v from jsonb_array_elements(p_cambios) as t(x)
    ), dato as (
      select c, v from cambio where v is not null
      union all
      select en.coleccion, en.valor from cambio x
        join ulit_censo.entidad en on en.espacio_id = p_espacio and en.coleccion = x.c and en.id = x.id
    ), pista as (
      select v ->> 'campanaId' as campana, v ->> 'desdeCampanaId' as desde, v ->> 'itinerarioId' as itinerario, v ->> 'importacionId' as importacion,
             coalesce(v ->> 'registroId', case when c = 'vinculos' and v -> 'origen' ->> 'tipo' = 'registro' then v -> 'origen' ->> 'id' end) as registro
        from dato
    ), campana as (
      select campana as id from pista union select desde from pista
      union select e.campana_id from ulit_censo.entidad e
        where e.espacio_id = p_espacio and e.coleccion = 'itinerarios' and e.id in (select itinerario from pista)
      union select e.campana_id from ulit_censo.entidad e
        where e.espacio_id = p_espacio and e.coleccion = 'importaciones' and e.id in (
          select importacion from pista
          union select r.valor ->> 'importacionId' from ulit_censo.entidad r
            where r.espacio_id = p_espacio and r.coleccion = 'registros' and r.id in (select registro from pista))
    )
    select e.valor ->> 'nombre' into v_nombre from ulit_censo.entidad e
     where e.espacio_id = p_espacio and e.coleccion = 'campanas' and e.id = any (v_cerradas) and e.id in (select id from campana)
     limit 1;
    if v_nombre is not null then
      raise exception 'ULIT Censo: «%» está terminado; hay que reabrirlo para cambiarlo', v_nombre using errcode = '55000';
    end if;
  end if;
  return ulit_censo.aplicar_sin_cierre(m, p_espacio, p_version_esperada, p_etiqueta, p_cambios);
end;
$$;
revoke all on function ulit_censo.aplicar_interno(ulit_censo.miembro, text, bigint, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function ulit_censo.aplicar_sin_cierre(ulit_censo.miembro, text, bigint, text, jsonb) from public, anon, authenticated, service_role;

-- ───────────── Qué puede hacer la cuenta ─────────────
create or replace function public.ulit_censo_capacidad_censos() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'reglas', 24,
    'puedeCrear', exists (select 1 from ulit_censo.miembro m join ulit_censo.espacio e on e.id = m.espacio_id
       where m.usuario_id = auth.uid() and m.baja_en is null and m.rol = 'administrador' and e.tipo = 'real'),
    'espacios', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'nombre', e.nombre, 'version', e.version, 'rol', m.rol,
         'personaId', m.persona_id, 'gestionCensos', e.gestion_censos) order by e.nombre)
       from ulit_censo.miembro m join ulit_censo.espacio e on e.id = m.espacio_id
      where m.usuario_id = auth.uid() and m.baja_en is null and e.tipo = 'real'), '[]'::jsonb));
$$;

-- ───────────── Escritura por operaciones ─────────────
-- Igual que en 0023, admitiendo además Medina. Solo la llama `ulit_censo_guardar_censos`, con sus comprobaciones.
create or replace function ulit_censo.escribir_censos(m ulit_censo.miembro, p_espacio text, p_version bigint, p_etiqueta text, p_cambios jsonb)
returns bigint
language plpgsql security definer set search_path = '' set enable_nestloop = off as $$
declare v bigint;
begin
  update ulit_censo.espacio set escritura_habilitada = true where id = p_espacio and tipo = 'real'
    and (gestion_censos or id = 'real-medina-del-campo-2026');
  if not found then raise exception 'ULIT Censo: espacio fuera del alcance' using errcode = '42501'; end if;
  v := ulit_censo.aplicar_interno(m, p_espacio, p_version, p_etiqueta, p_cambios);
  update ulit_censo.espacio set escritura_habilitada = false where id = p_espacio;
  return v;
end;
$$;

-- Operaciones, además de las de 0023 (alta, censo, excel, terminar):
--   reabrir   vuelve a abrir un censo terminado.
-- En Medina: censo, excel (solo de 2027 en adelante), terminar y reabrir.
create or replace function public.ulit_censo_guardar_censos(p_espacio text, p_operacion text, p_version_esperada bigint, p_lote uuid, p_partes integer)
returns bigint
language plpgsql security definer set search_path = '' set statement_timeout = '60s' as $$
declare
  m ulit_censo.miembro; e ulit_censo.espacio; v_todo jsonb; v_n integer; v_mal text; v_nueva bigint;
  v_camp jsonb; v_previa jsonb; v_imp jsonb; v_it text; v_mun text; v_permitidas text[]; v_etiqueta text; v_n0 integer;
  v_medina constant text := 'real-medina-del-campo-2026';
  v_medina_2026 constant text := 'real-camp-medina-2026-censo-medina-del-campo-2026';
begin
  m := ulit_censo.exigir(p_espacio, array['administrador', 'coordinador']);
  select * into e from ulit_censo.espacio where id = p_espacio for update;
  if not (e.gestion_censos or (p_espacio = v_medina and p_operacion in ('censo', 'excel', 'terminar', 'reabrir')))
     or e.tipo <> 'real' or e.escritura_habilitada or e.preparacion_habilitada then
    raise exception 'ULIT Censo: espacio fuera del alcance' using errcode = '42501';
  end if;
  if e.version is distinct from p_version_esperada then
    raise exception 'ULIT Censo: otra persona ha guardado antes; recargue' using errcode = 'PT409';
  end if;
  if (select count(*) from ulit_censo.lote_parte where lote = p_lote and espacio_id = p_espacio and usuario_id = auth.uid()) is distinct from p_partes::bigint then
    raise exception 'ULIT Censo: el envío no está completo' using errcode = '22023';
  end if;
  select jsonb_agg(x order by p.parte, o.n) into v_todo
    from ulit_censo.lote_parte p, jsonb_array_elements(p.cambios) with ordinality as o(x, n)
   where p.lote = p_lote and p.espacio_id = p_espacio and p.usuario_id = auth.uid();
  v_n := coalesce(jsonb_array_length(v_todo), 0);
  if v_n not between 1 and 20000 then raise exception 'ULIT Censo: envío vacío o demasiado grande' using errcode = '22023'; end if;

  drop table if exists pg_temp._g;
  create temporary table _g on commit drop as
    select x ->> 'c' as c, x ->> 'id' as id, x -> 'v' as v, en.valor as antes
      from jsonb_array_elements(v_todo) as t(x)
      left join ulit_censo.entidad en on en.espacio_id = p_espacio and en.coleccion = x ->> 'c' and en.id = x ->> 'id';

  v_permitidas := case p_operacion
    when 'alta' then array['_raiz', 'personas', 'municipios', 'calles']
    when 'censo' then array['campanas', 'itinerarios']
    when 'excel' then array['_raiz', 'itinerarios', 'importaciones', 'registros', 'vinculos', 'locales', 'negocios', 'observaciones',
                            'ocupaciones', 'digital', 'franquicias', 'clasificaciones']
    when 'terminar' then array['campanas']
    when 'reabrir' then array['campanas'] end;
  if v_permitidas is null then raise exception 'ULIT Censo: operación no válida' using errcode = '22023'; end if;
  select format('%s/%s', c, id) into v_mal from pg_temp._g
   where not coalesce(c = any (v_permitidas), false) or jsonb_typeof(v) is distinct from 'object'
      or (c <> '_raiz' and v ->> 'id' is distinct from id and c not in ('digital', 'franquicias', 'clasificaciones'))
      or (antes is not null and c <> '_raiz' and p_operacion not in ('terminar', 'reabrir')) limit 1;
  if v_mal is not null then raise exception 'ULIT Censo: cambio no permitido en esta operación (%)', v_mal using errcode = '42501'; end if;

  if p_operacion = 'alta' then
    if e.version <> 0 or (select count(*) from pg_temp._g where c = 'municipios') <> 1
       or (select count(*) from pg_temp._g where c = 'personas') <> 1
       or not exists (select 1 from pg_temp._g where c = 'personas' and id = m.persona_id)
       or (select count(*) from pg_temp._g where c = 'calles') < 20 then
      raise exception 'ULIT Censo: el alta necesita el municipio, su callejero y la persona que lo crea' using errcode = '22023';
    end if;
    select v into v_camp from pg_temp._g where c = 'municipios';
    if 'real-municipio-' || (v_camp ->> 'ine') is distinct from p_espacio
       or exists (select 1 from pg_temp._g where c = 'calles' and (v ->> 'municipioId' is distinct from v_camp ->> 'id'
                    or coalesce(v ->> 'procedencia', '') not in ('osm', 'importado'))) then
      raise exception 'ULIT Censo: el municipio o su callejero no corresponden a este espacio' using errcode = '22023';
    end if;
    v_etiqueta := 'Alta del municipio';
  else
    select id into v_mun from ulit_censo.entidad where espacio_id = p_espacio and coleccion = 'municipios';
    if v_mun is null then raise exception 'ULIT Censo: falta dar de alta el municipio' using errcode = '22023'; end if;
  end if;

  if p_operacion = 'censo' then
    select v into v_camp from pg_temp._g where c = 'campanas';
    if (select count(*) from pg_temp._g where c = 'campanas') <> 1
       or v_camp ->> 'municipioId' is distinct from v_mun or coalesce(v_camp ->> 'tipo', '') not in ('nuevo', 'actualizacion')
       or coalesce(v_camp ->> 'anio', '') !~ '^20[0-9]{2}$'
       or exists (select 1 from pg_temp._g where c = 'itinerarios' and v ->> 'campanaId' is distinct from v_camp ->> 'id') then
      raise exception 'ULIT Censo: censo no válido' using errcode = '22023';
    end if;
    if exists (select 1 from ulit_censo.entidad where espacio_id = p_espacio and coleccion = 'campanas' and valor ->> 'anio' = v_camp ->> 'anio') then
      raise exception 'ULIT Censo: ya existe el censo de %', v_camp ->> 'anio' using errcode = '23505';
    end if;
    if v_camp ? 'campanaReferenciaId' then
      select valor into v_previa from ulit_censo.entidad
       where espacio_id = p_espacio and coleccion = 'campanas' and id = v_camp ->> 'campanaReferenciaId';
      if v_previa is null or (v_previa ->> 'anio')::int >= (v_camp ->> 'anio')::int
         or v_previa -> 'estados' ->> 'validacion' is distinct from 'terminado' then
        raise exception 'ULIT Censo: el censo anterior no está terminado' using errcode = '22023';
      end if;
    end if;
    v_etiqueta := format('Censo %s creado', v_camp ->> 'anio');
  end if;

  if p_operacion = 'terminar' then
    select v, antes into v_camp, v_previa from pg_temp._g;
    if v_n <> 1 or v_previa is null or (v_camp - 'estados' - 'periodo') is distinct from (v_previa - 'estados' - 'periodo')
       or v_camp -> 'periodo' ->> 'inicio' is distinct from v_previa -> 'periodo' ->> 'inicio'
       or v_camp -> 'estados' is distinct from '{"planificacion":"terminado","campo":"terminado","revision":"terminado","validacion":"terminado"}'::jsonb
       or v_previa -> 'estados' ->> 'validacion' = 'terminado'
       or not exists (select 1 from ulit_censo.entidad where espacio_id = p_espacio and coleccion = 'importaciones'
                       and campana_id = v_camp ->> 'id' and valor ->> 'estado' = 'confirmada') then
      raise exception 'ULIT Censo: ese censo no se puede terminar' using errcode = '22023';
    end if;
    v_etiqueta := format('Censo %s terminado', v_camp ->> 'anio');
  end if;

  -- Reabrir: solo administración, y dejando escrito quién, cuándo y por qué. Lo anterior no se puede cambiar.
  if p_operacion = 'reabrir' then
    select v, antes into v_camp, v_previa from pg_temp._g;
    v_n0 := jsonb_array_length(coalesce(v_previa -> 'reaperturas', '[]'::jsonb));
    if m.rol <> 'administrador' then
      raise exception 'ULIT Censo: solo administración puede reabrir un censo' using errcode = '42501';
    end if;
    if v_n <> 1 or v_previa is null or v_previa ->> 'tipo' = 'historico-importado'
       or v_previa -> 'estados' ->> 'validacion' is distinct from 'terminado'
       or (v_camp - 'estados' - 'reaperturas') is distinct from (v_previa - 'estados' - 'reaperturas')
       or v_camp -> 'estados' is distinct from '{"planificacion":"terminado","campo":"terminado","revision":"en-curso","validacion":"pendiente"}'::jsonb
       or jsonb_typeof(v_camp -> 'reaperturas') is distinct from 'array'
       or jsonb_array_length(v_camp -> 'reaperturas') <> v_n0 + 1
       or ((v_camp -> 'reaperturas') - v_n0) is distinct from coalesce(v_previa -> 'reaperturas', '[]'::jsonb)
       or v_camp -> 'reaperturas' -> v_n0 ->> 'porId' is distinct from m.persona_id
       or length(trim(coalesce(v_camp -> 'reaperturas' -> v_n0 ->> 'motivo', ''))) not between 5 and 300 then
      raise exception 'ULIT Censo: ese censo no se puede reabrir así' using errcode = '22023';
    end if;
    v_etiqueta := format('Censo %s reabierto', v_camp ->> 'anio');
  end if;

  if p_operacion = 'excel' then
    select v into v_imp from pg_temp._g where c = 'importaciones';
    v_it := v_imp -> 'c1' -> 'itinerario' ->> 'id';
    select valor into v_camp from ulit_censo.entidad where espacio_id = p_espacio and coleccion = 'campanas' and id = v_imp ->> 'campanaId';
    if (select count(*) from pg_temp._g where c = 'importaciones') <> 1 or v_camp is null
       or v_camp ->> 'id' = v_medina_2026 -- Medina 2026 conserva su propia subida de Excel (0021)
       or v_camp ->> 'tipo' = 'historico-importado' or v_camp -> 'estados' ->> 'validacion' = 'terminado'
       or v_imp ->> 'municipioId' is distinct from v_mun or v_imp ->> 'estado' is distinct from 'confirmada'
       or coalesce(v_imp ->> 'huella', '') !~ '^[a-f0-9]{64}$'
       or v_imp -> 'c1' ->> 'anio' is distinct from v_camp ->> 'anio'
       or (select count(*) from pg_temp._g where c = 'itinerarios') > 1
       or exists (select 1 from pg_temp._g where c = 'itinerarios' and (id <> v_it
            or v ->> 'codigo' is distinct from v_imp -> 'c1' -> 'itinerario' ->> 'codigo'
            or exists (select 1 from ulit_censo.entidad x where x.espacio_id = p_espacio and x.coleccion = 'itinerarios'
                        and x.campana_id = v_camp ->> 'id' and x.valor ->> 'codigo' = v ->> 'codigo')))
       or not (exists (select 1 from pg_temp._g where c = 'itinerarios')
            or exists (select 1 from ulit_censo.entidad where espacio_id = p_espacio and coleccion = 'itinerarios' and id = v_it and campana_id = v_camp ->> 'id'))
       or v_imp ->> 'filas' is distinct from (select count(*)::text from pg_temp._g where c = 'registros') then
      raise exception 'ULIT Censo: el Excel no corresponde a un itinerario de un censo abierto' using errcode = '22023';
    end if;
    if exists (select 1 from ulit_censo.entidad where espacio_id = p_espacio and coleccion = 'importaciones'
        and campana_id = v_camp ->> 'id' and valor ->> 'estado' = 'confirmada'
        and (valor ->> 'huella' = v_imp ->> 'huella' or valor -> 'c1' -> 'itinerario' ->> 'id' = v_it)) then
      raise exception 'ULIT Censo: ese Excel o ese itinerario ya está subido' using errcode = '23505';
    end if;
    -- Sin mezclar años, itinerarios ni municipios. La raíz solo puede avanzar su contador.
    select format('%s/%s', c, id) into v_mal from pg_temp._g
     where (v ? 'campanaId' and v ->> 'campanaId' is distinct from v_camp ->> 'id')
        or (v ? 'municipioId' and v ->> 'municipioId' is distinct from v_mun)
        or (c in ('registros', 'observaciones') and v ->> 'itinerarioId' is distinct from v_it)
        or (c = 'registros' and v ->> 'importacionId' is distinct from v_imp ->> 'id')
        or (c = 'ocupaciones' and v ->> 'desdeCampanaId' is distinct from v_camp ->> 'id')
        or (c = '_raiz' and (antes is null or (v - 'secuencia') is distinct from (antes - 'secuencia')
             or (v ->> 'secuencia')::bigint < (antes ->> 'secuencia')::bigint)) limit 1;
    if v_mal is not null then raise exception 'ULIT Censo: el Excel intenta tocar otros datos (%)', v_mal using errcode = '42501'; end if;
    v_etiqueta := format('Excel de %s · censo %s', v_imp -> 'c1' -> 'itinerario' ->> 'codigo', v_camp ->> 'anio');
  end if;

  drop table pg_temp._g;
  v_nueva := ulit_censo.escribir_censos(m, p_espacio, p_version_esperada, v_etiqueta, v_todo);
  delete from ulit_censo.lote_parte where lote = p_lote;
  return v_nueva;
end;
$$;

commit;
