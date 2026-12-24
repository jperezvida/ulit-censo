-- ULIT Censo · 0023 · Varios municipios y años. NO APLICADA: requiere autorización expresa.
--
-- Cada municipio nuevo es un ESPACIO propio, con sus personas y sus permisos. Medina no cambia: conserva
-- `gestion_censos = false` y ninguna función de aquí escribe en su espacio.
-- Los espacios nuevos siguen cerrados a la escritura general (`escritura_habilitada = false`). Solo se escriben
-- con operaciones concretas, que únicamente AÑADEN datos; la excepción es cerrar un censo.
begin;

alter table ulit_censo.espacio add column gestion_censos boolean not null default false;
comment on column ulit_censo.espacio.gestion_censos is
  'Espacio de municipio creado con 0023: admite las operaciones de ulit_censo_guardar_censos.';

-- ───────────── Qué puede hacer la cuenta ─────────────
create function public.ulit_censo_capacidad_censos() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'reglas', 23,
    'puedeCrear', exists (select 1 from ulit_censo.miembro m join ulit_censo.espacio e on e.id = m.espacio_id
       where m.usuario_id = auth.uid() and m.baja_en is null and m.rol = 'administrador' and e.tipo = 'real'),
    'espacios', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'nombre', e.nombre, 'version', e.version, 'rol', m.rol,
         'personaId', m.persona_id, 'gestionCensos', e.gestion_censos) order by e.nombre)
       from ulit_censo.miembro m join ulit_censo.espacio e on e.id = m.espacio_id
      where m.usuario_id = auth.uid() and m.baja_en is null and e.tipo = 'real'), '[]'::jsonb));
$$;

-- ───────────── Municipio nuevo ─────────────
-- Crea el espacio vacío y da de alta a quien lo crea. Si la carga del callejero falla, se puede repetir.
create function public.ulit_censo_crear_municipio(p_ine text, p_nombre text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id text; v_persona text; e ulit_censo.espacio;
begin
  if auth.uid() is null then raise exception 'ULIT Censo: sesión no iniciada' using errcode = '28000'; end if;
  if p_ine is null or p_ine !~ '^[0-9]{5}$' or length(trim(coalesce(p_nombre, ''))) not between 2 and 80 then
    raise exception 'ULIT Censo: municipio no válido' using errcode = '22023';
  end if;
  select m.persona_id into v_persona from ulit_censo.miembro m join ulit_censo.espacio x on x.id = m.espacio_id
   where m.usuario_id = auth.uid() and m.baja_en is null and m.rol = 'administrador' and x.tipo = 'real'
   order by x.creado_en limit 1;
  if v_persona is null then
    raise exception 'ULIT Censo: solo administración puede crear municipios' using errcode = '42501';
  end if;
  v_id := 'real-municipio-' || p_ine;
  insert into ulit_censo.espacio (id, tipo, nombre, escritura_habilitada, creado_por, gestion_censos)
  values (v_id, 'real', trim(p_nombre), false, auth.uid(), true) on conflict (id) do nothing;
  select * into e from ulit_censo.espacio where id = v_id for update;
  if e.version > 0 or e.creado_por is distinct from auth.uid() then
    raise exception 'ULIT Censo: ese municipio ya existe' using errcode = '23505';
  end if;
  insert into ulit_censo.miembro (espacio_id, usuario_id, rol, persona_id, alta_por)
  values (v_id, auth.uid(), 'administrador', v_persona, auth.uid()) on conflict (espacio_id, usuario_id) do nothing;
  return jsonb_build_object('espacioId', v_id, 'personaId', v_persona, 'version', e.version);
end;
$$;

-- ───────────── Escritura por operaciones ─────────────
-- Abre la escritura SOLO dentro de esta transacción, con la fila del espacio bloqueada, y la vuelve a cerrar.
-- Sin bucles anidados: con estadísticas anteriores al municipio, PostgreSQL creía que estaba vacío y cada
-- guardado recorría todo el lote por cada dato ya guardado.
create function ulit_censo.escribir_censos(m ulit_censo.miembro, p_espacio text, p_version bigint, p_etiqueta text, p_cambios jsonb)
returns bigint
language plpgsql security definer set search_path = '' set enable_nestloop = off as $$
declare v bigint;
begin
  update ulit_censo.espacio set escritura_habilitada = true where id = p_espacio and gestion_censos;
  if not found then raise exception 'ULIT Censo: espacio fuera del alcance' using errcode = '42501'; end if;
  v := ulit_censo.aplicar_interno(m, p_espacio, p_version, p_etiqueta, p_cambios);
  update ulit_censo.espacio set escritura_habilitada = false where id = p_espacio;
  return v;
end;
$$;
revoke all on function ulit_censo.escribir_censos(ulit_censo.miembro, text, bigint, text, jsonb) from public, anon, authenticated, service_role;

-- Operaciones (los cambios se suben antes por partes con ulit_censo_lote_subir):
--   alta      primera carga: raíz, persona, municipio y callejero;
--   censo     un censo nuevo y sus itinerarios;
--   excel     un Excel de itinerario (y ese itinerario, si es nuevo) en un censo sin terminar;
--   terminar  cierre de un censo (única que modifica algo existente: sus fases y su fecha de fin).
create function public.ulit_censo_guardar_censos(p_espacio text, p_operacion text, p_version_esperada bigint, p_lote uuid, p_partes integer)
returns bigint
language plpgsql security definer set search_path = '' set statement_timeout = '60s' as $$
declare
  m ulit_censo.miembro; e ulit_censo.espacio; v_todo jsonb; v_n integer; v_mal text; v_nueva bigint;
  v_camp jsonb; v_previa jsonb; v_imp jsonb; v_it text; v_mun text; v_permitidas text[]; v_etiqueta text;
begin
  m := ulit_censo.exigir(p_espacio, array['administrador', 'coordinador']);
  select * into e from ulit_censo.espacio where id = p_espacio for update;
  if not e.gestion_censos or e.escritura_habilitada then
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
    when 'terminar' then array['campanas'] end;
  if v_permitidas is null then raise exception 'ULIT Censo: operación no válida' using errcode = '22023'; end if;
  select format('%s/%s', c, id) into v_mal from pg_temp._g
   where not coalesce(c = any (v_permitidas), false) or jsonb_typeof(v) is distinct from 'object'
      or (c <> '_raiz' and v ->> 'id' is distinct from id and c not in ('digital', 'franquicias', 'clasificaciones'))
      or (antes is not null and c <> '_raiz' and p_operacion <> 'terminar') limit 1;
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

  if p_operacion = 'excel' then
    select v into v_imp from pg_temp._g where c = 'importaciones';
    v_it := v_imp -> 'c1' -> 'itinerario' ->> 'id';
    select valor into v_camp from ulit_censo.entidad where espacio_id = p_espacio and coleccion = 'campanas' and id = v_imp ->> 'campanaId';
    if (select count(*) from pg_temp._g where c = 'importaciones') <> 1 or v_camp is null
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

-- ───────────── Personas ─────────────
-- La cuenta debe existir ya. Crea a la vez su permiso y su ficha en el municipio.
create function public.ulit_censo_alta_persona(p_espacio text, p_version_esperada bigint, p_correo text, p_nombre text, p_rol text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m ulit_censo.miembro; v_usuario uuid; v_persona text; v_nombre text := trim(coalesce(p_nombre, '')); v bigint; v_ficha jsonb;
begin
  m := ulit_censo.exigir(p_espacio, array['administrador']);
  perform 1 from ulit_censo.espacio where id = p_espacio and gestion_censos and version > 0 for update;
  if not found then raise exception 'ULIT Censo: espacio fuera del alcance' using errcode = '42501'; end if;
  if length(v_nombre) not between 3 and 80 or coalesce(p_rol, '') not in ('administrador', 'coordinador', 'revisor', 'investigador') then
    raise exception 'ULIT Censo: indique el nombre y el permiso' using errcode = '22023';
  end if;
  select u.id into v_usuario from auth.users u where lower(u.email) = lower(trim(p_correo));
  if v_usuario is null then raise exception 'ULIT Censo: no existe una cuenta con ese correo' using errcode = 'P0002'; end if;
  if exists (select 1 from ulit_censo.miembro where espacio_id = p_espacio and usuario_id = v_usuario) then
    raise exception 'ULIT Censo: esa cuenta ya tiene acceso o lo tuvo' using errcode = '23505';
  end if;
  v_persona := 'real-p-' || replace(v_usuario::text, '-', '');
  v_ficha := jsonb_build_object('id', v_persona, 'nombre', v_nombre,
    'iniciales', upper(left(v_nombre, 1) || coalesce(left(split_part(v_nombre, ' ', 2), 1), '')), 'roles', jsonb_build_array(p_rol), 'color', '#1f6feb');
  insert into ulit_censo.miembro (espacio_id, usuario_id, rol, persona_id, alta_por) values (p_espacio, v_usuario, p_rol, v_persona, auth.uid());
  v := ulit_censo.escribir_censos(m, p_espacio, p_version_esperada, 'Persona añadida',
    jsonb_build_array(jsonb_build_object('c', 'personas', 'id', v_persona, 'v', v_ficha)));
  return jsonb_build_object('version', v, 'persona', v_ficha);
end;
$$;

-- ───────────── Lectura por bloques ─────────────
-- Igual que 0011, pero para cualquier espacio real de la cuenta y con bloques mayores.
create or replace function public.ulit_censo_leer_parte(
  p_espacio text, p_version_esperada bigint, p_despues_coleccion text, p_despues_id text, p_limite integer
) returns jsonb
language plpgsql stable security definer set search_path = '' set statement_timeout = '12s' as $func$
declare e ulit_censo.espacio; v_items jsonb;
begin
  if p_espacio is null or p_version_esperada is null
     or p_limite is null or p_limite not between 1 and 1000
     or p_despues_coleccion is null or p_despues_id is null
     or length(p_despues_coleccion) > 120 or length(p_despues_id) > 400
     or (p_despues_coleccion = '' and p_despues_id <> '') then
    raise exception 'ULIT Censo: petición de lectura paginada incorrecta' using errcode = '22023';
  end if;
  perform ulit_censo.exigir(p_espacio, ulit_censo.roles_lectura());
  select * into e from ulit_censo.espacio where id = p_espacio;
  if not found or e.tipo <> 'real' then
    raise exception 'ULIT Censo: espacio real no verificable' using errcode = '42501';
  end if;
  if e.version <> p_version_esperada then
    raise exception 'ULIT Censo: el censo cambió durante la lectura, recargue' using errcode = 'PT409';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('c', c, 'id', id, 'v', v) order by c, id), '[]'::jsonb) into v_items
    from (select coleccion as c, id, valor as v from ulit_censo.entidad
           where espacio_id = p_espacio and (coleccion, id) > (p_despues_coleccion, p_despues_id)
           order by coleccion, id limit p_limite) p;
  return jsonb_build_object('version', e.version, 'items', v_items, 'cantidad', jsonb_array_length(v_items));
end;
$func$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.ulit_censo_capacidad_censos()',
    'public.ulit_censo_crear_municipio(text, text)',
    'public.ulit_censo_guardar_censos(text, text, bigint, uuid, integer)',
    'public.ulit_censo_alta_persona(text, bigint, text, text, text)',
    'public.ulit_censo_leer_parte(text, bigint, text, text, integer)'
  ] loop
    execute format('revoke all on function %s from public, anon, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;

commit;
