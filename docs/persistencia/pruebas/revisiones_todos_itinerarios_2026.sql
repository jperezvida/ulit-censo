-- Solo PostgreSQL 17 desechable con datos SINTÉTICOS. Se ejecuta tras 0016–0019 y sus pruebas.
select pg_catalog.set_config('request.jwt.claim.sub',
 '00000000-0000-0000-0000-00000000000c',false);

-- IT2 abierto (con su propio Excel confirmado), IT3 cerrado y un itinerario de otra campaña.
insert into ulit_censo.entidad(espacio_id,coleccion,id,valor,version)
select 'real-medina-del-campo-2026', x.c, x.id, x.v::jsonb,
  (select version from ulit_censo.espacio where id='real-medina-del-campo-2026')
from (values
 ('itinerarios','it-sint-2026-it2',
  '{"id":"it-sint-2026-it2","campanaId":"real-camp-medina-2026-censo-medina-del-campo-2026","codigo":"IT2"}'),
 ('itinerarios','it-sint-2026-it3',
  '{"id":"it-sint-2026-it3","campanaId":"real-camp-medina-2026-censo-medina-del-campo-2026","codigo":"IT3"}'),
 ('itinerarios','it-sint-2025-it9',
  '{"id":"it-sint-2025-it9","campanaId":"camp-sintetica-2025","codigo":"IT9"}'),
 ('oficinaItinerarios','it-sint-2026-it3',
  '{"itinerarioId":"it-sint-2026-it3","estado":"revision-cerrada","historial":[]}'),
 ('importaciones','imp-sint-it2',
  '{"id":"imp-sint-it2","campanaId":"real-camp-medina-2026-censo-medina-del-campo-2026","estado":"confirmada","tipo":"C-excel-itinerario"}'),
 ('importaciones','imp-sint-it2-borrador',
  '{"id":"imp-sint-it2-borrador","campanaId":"real-camp-medina-2026-censo-medina-del-campo-2026","estado":"borrador","tipo":"C-excel-itinerario"}'),
 ('registros','reg-it2-a',
  '{"id":"reg-it2-a","importacionId":"imp-sint-it2","itinerarioId":"it-sint-2026-it2","fila":2,"datos":{"Local Vacío":"0","Nombre del negocio":"Taller ficticio IT2","GrActividad":"Servicios","Gr Comercio":"","Subgrupo de actividad":"Reparaciones","Actividad":"Reparaciones","Descripción":"","Franquicia":"1"}}'),
 ('registros','reg-it2-b',
  '{"id":"reg-it2-b","importacionId":"imp-sint-it2","itinerarioId":"it-sint-2026-it2","fila":3,"datos":{"Local Vacío":"0","Nombre del negocio":"Bazar ficticio IT2","Franquicia":"0"}}'),
 ('registros','reg-it2-sin-excel',
  '{"id":"reg-it2-sin-excel","importacionId":"imp-sint-it2-borrador","itinerarioId":"it-sint-2026-it2","fila":4,"datos":{"Local Vacío":"0","Nombre del negocio":"Excel sin confirmar","Franquicia":"1"}}'),
 ('registros','reg-it3-a',
  '{"id":"reg-it3-a","importacionId":"imp-sint-it2","itinerarioId":"it-sint-2026-it3","fila":2,"datos":{"Local Vacío":"0","Nombre del negocio":"Cerrado ficticio IT3","GrActividad":"Servicios","Gr Comercio":"","Subgrupo de actividad":"Reparaciones","Actividad":"Reparaciones","Descripción":"","Franquicia":"1"}}'),
 ('registros','reg-it9-a',
  '{"id":"reg-it9-a","importacionId":"imp-sint-it2","itinerarioId":"it-sint-2025-it9","fila":2,"datos":{"Local Vacío":"0","Nombre del negocio":"Otra campaña ficticia","Franquicia":"1"}}'),
 ('registros','reg-sin-it',
  '{"id":"reg-sin-it","importacionId":"imp-sint-it2","fila":2,"datos":{"Local Vacío":"0","Nombre del negocio":"Sin itinerario ficticio","Franquicia":"1"}}'),
 ('registros','reg-it1-extra',
  '{"id":"reg-it1-extra","importacionId":"imp-sintetica-it1","itinerarioId":"real-it-medina-2026-censo-medina-del-c-it1","fila":90,"datos":{"Local Vacío":"0","Nombre del negocio":"IT1 sigue funcionando","GrActividad":"Servicios","Gr Comercio":"","Subgrupo de actividad":"Reparaciones","Actividad":"Reparaciones","Descripción":"","Franquicia":"0"}}')
) as x(c,id,v);

do $prueba$
declare
  v jsonb;
  ver bigint;
  antes jsonb;
  cat jsonb := '{"grupoActividad":"Servicios","grupoComercio":"","subgrupo":"Reparaciones","actividad":"Reparaciones","descripcionActividad":""}';
  esp constant text := 'real-medina-del-campo-2026';
begin
  ver := (select version from ulit_censo.espacio where id=esp);
  antes := (select valor from ulit_censo.entidad where espacio_id=esp and coleccion='registros' and id='reg-it2-a');

  -- La app solo abre otros itinerarios cuando el servidor lo anuncia.
  v := public.ulit_censo_categorizar_it1_2026(esp,'estado',0,'','{}');
  if v->>'alcance'<>'it1-categorias-supervisadas' or (v->>'todosItinerarios')::boolean is not true then
    raise exception 'Categorías: estado sin todosItinerarios'; end if;
  v := public.ulit_censo_franquicias_it1_2026(esp,'estado',0,array[]::text[],null);
  if v->>'alcance'<>'it1-franquicias-supervisadas' or (v->>'todosItinerarios')::boolean is not true then
    raise exception 'Franquicias: estado sin todosItinerarios'; end if;

  -- IT2 abierto: se categoriza y se registra con su código.
  v := public.ulit_censo_categorizar_it1_2026(esp,'aceptar',ver,'reg-it2-a',cat);
  if (v->>'version')::bigint<>ver+1 or v->'revision'->>'estado'<>'aceptada' then
    raise exception 'IT2: no aceptó la categoría'; end if;
  ver := ver+1;
  if not exists(select 1 from ulit_censo.operacion where espacio_id=esp and version=ver
      and etiqueta='Oficina 2026 · IT2 · aceptar categorización') then
    raise exception 'IT2: el cambio no identifica el itinerario'; end if;
  if (select valor from ulit_censo.entidad where espacio_id=esp and coleccion='registros'
      and id='reg-it2-a') is distinct from antes then
    raise exception 'IT2: se modificó el Excel original'; end if;

  -- IT2 abierto: franquicias, una a una y en bloque dentro del mismo itinerario.
  v := public.ulit_censo_franquicias_it1_2026(esp,'aceptar',ver,array['reg-it2-a'],null);
  if (v->>'version')::bigint<>ver+1 or v->'revisiones'->0->>'respuesta'<>'si' then
    raise exception 'IT2: no aceptó la franquicia'; end if;
  ver := ver+1;
  begin
    perform public.ulit_censo_franquicias_it1_2026(esp,'aceptar-todas',ver,
      array['reg-it2-b','reg-it1-extra'],null);
    raise exception 'Mezcló itinerarios en una confirmación masiva';
  exception when sqlstate '22023' then null;
  end;
  v := public.ulit_censo_franquicias_it1_2026(esp,'aceptar-todas',ver,array['reg-it2-b'],null);
  if (v->>'version')::bigint<>ver+1 or v->'revisiones'->0->>'respuesta'<>'no' then
    raise exception 'IT2: no aceptó en bloque'; end if;
  ver := ver+1;

  -- IT1 sigue igual que antes.
  v := public.ulit_censo_categorizar_it1_2026(esp,'aceptar',ver,'reg-it1-extra',cat);
  if (v->>'version')::bigint<>ver+1 then raise exception 'IT1 dejó de funcionar'; end if;
  ver := ver+1;

  -- Cerrado, otra campaña, sin itinerario o Excel sin confirmar: nunca.
  begin
    perform public.ulit_censo_categorizar_it1_2026(esp,'aceptar',ver,'reg-it3-a',cat);
    raise exception 'Categorizó un itinerario cerrado';
  exception when sqlstate '42501' then null;
  end;
  begin
    perform public.ulit_censo_franquicias_it1_2026(esp,'aceptar',ver,array['reg-it3-a'],null);
    raise exception 'Revisó franquicias de un itinerario cerrado';
  exception when sqlstate '42501' then null;
  end;
  begin
    perform public.ulit_censo_franquicias_it1_2026(esp,'aceptar',ver,array['reg-it9-a'],null);
    raise exception 'Aceptó un itinerario de otra campaña';
  exception when sqlstate '42501' then null;
  end;
  begin
    perform public.ulit_censo_franquicias_it1_2026(esp,'aceptar',ver,array['reg-sin-it'],null);
    raise exception 'Aceptó un registro sin itinerario';
  exception when sqlstate '42501' then null;
  end;
  begin
    perform public.ulit_censo_franquicias_it1_2026(esp,'aceptar',ver,array['reg-it2-sin-excel'],null);
    raise exception 'Aceptó un Excel sin confirmar';
  exception when sqlstate '42501' then null;
  end;

  if (select version from ulit_censo.espacio where id=esp)<>ver then
    raise exception 'Un rechazo cambió la versión'; end if;
  if (select escritura_habilitada from ulit_censo.espacio where id=esp) then
    raise exception 'Se dejó abierta la escritura general'; end if;

  perform pg_catalog.set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000d',false);
  begin
    perform public.ulit_censo_categorizar_it1_2026(esp,'aceptar',ver,'reg-it2-b',cat);
    raise exception 'Un miembro externo pudo categorizar';
  exception when sqlstate '42501' then null;
  end;
end $prueba$;
select 'OK: 0020 — categorías y franquicias en todos los itinerarios abiertos de 2026; cerrados y ajenos bloqueados' as resultado;
