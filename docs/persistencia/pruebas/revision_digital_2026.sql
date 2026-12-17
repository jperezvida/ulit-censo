-- Solo PostgreSQL desechable con datos SINTÉTICOS. Se ejecuta después de franquicias_it1_2026.sql.
select pg_catalog.set_config('request.jwt.claim.sub',
 '00000000-0000-0000-0000-00000000000c',false);

insert into ulit_censo.entidad(espacio_id,coleccion,id,valor,version)
select 'real-medina-del-campo-2026','registros',x.id,x.valor::jsonb,
  (select version from ulit_censo.espacio where id='real-medina-del-campo-2026')
from (values
 ('reg-dig-a','{"id":"reg-dig-a","importacionId":"imp-sintetica-it1","itinerarioId":"real-it-medina-2026-censo-medina-del-c-it1","fila":30,"datos":{"Local Vacío":"0","Nombre del negocio":"Comercio digital ficticio","Dirección":"Calle Inventada","Num":"4","web":"0"}}'),
 -- Espacio duro y tabulador al final, como llegan a veces del Excel: el cliente los recorta con trim().
 ('reg-dig-nbsp','{"id":"reg-dig-nbsp","importacionId":"imp-sintetica-it1","itinerarioId":"real-it-medina-2026-censo-medina-del-c-it1","fila":31,"datos":{"Local Vacío":"0","Nombre del negocio":"Tienda ficticia \t","Dirección":"Plaza Imaginaria","Num":"7"}}'),
 ('reg-dig-vacio','{"id":"reg-dig-vacio","importacionId":"imp-sintetica-it1","itinerarioId":"real-it-medina-2026-censo-medina-del-c-it1","fila":32,"datos":{"Local Vacío":"1","Nombre del negocio":"","Dirección":"Calle Inventada","Num":"6"}}')
) x(id,valor);

do $prueba$
declare
  e constant text := 'real-medina-del-campo-2026';
  ident constant jsonb := '{"nombre":"Comercio digital ficticio","direccion":"Calle Inventada","numero":"4"}';
  v jsonb; ver bigint; antes jsonb; n_copias integer; cat jsonb; fran jsonb; malo jsonb;
begin
  ver := (select version from ulit_censo.espacio where id=e);
  antes := (select valor from ulit_censo.entidad where espacio_id=e and coleccion='registros' and id='reg-dig-a');
  cat := (select pg_catalog.jsonb_agg(valor order by id) from ulit_censo.entidad where espacio_id=e and coleccion='revisionesCategoriaRegistros');
  fran := (select pg_catalog.jsonb_agg(valor order by id) from ulit_censo.entidad where espacio_id=e and coleccion='revisionesFranquiciaRegistros');
  n_copias := (select count(*) from ulit_censo.copia where espacio_id=e);

  v := public.ulit_censo_revision_digital_2026(e,'estado',0,'',null,null);
  if v->>'alcance'<>'digital-registros-2026' then raise exception 'Capacidad digital no expuesta'; end if;

  -- Conflicto de versión: nunca se escribe con una versión antigua.
  begin
    perform public.ulit_censo_revision_digital_2026(e,'guardar',ver-1,'reg-dig-a',ident,
      '{"web":{"valor":"si","url":"https://comercio-ficticio.es/"}}');
    raise exception 'Se aceptó una versión antigua';
  exception when sqlstate 'PT409' then null;
  end;
  -- La identidad enviada debe coincidir con la fila (corrección incluida).
  begin
    perform public.ulit_censo_revision_digital_2026(e,'guardar',ver,'reg-dig-a',
      ident || '{"numero":"5"}', '{"web":{"valor":"si","url":"https://comercio-ficticio.es/"}}');
    raise exception 'Se aceptó otra identidad';
  exception when sqlstate 'PT409' then null;
  end;
  -- Entradas inválidas: campo ajeno, ausencia con enlace, http, credenciales, puerto, IP, vacío.
  foreach malo in array array[
    '{"franquicia":{"valor":"si","url":"https://a.es/"}}',
    '{"web":{"valor":"no","url":"https://a.es/"}}',
    '{"web":{"valor":"si"}}',
    '{"web":{"valor":"si","url":"http://a.es/"}}',
    '{"web":{"valor":"si","url":"https://usuario:clave@a.es/"}}',
    '{"web":{"valor":"si","url":"https://a.es:8443/"}}',
    '{"web":{"valor":"si","url":"https://192.168.1.1/"}}',
    '{"web":{"valor":"pendiente"}}',
    '{"web":{"valor":"si","url":"https://a.es/","extra":1}}',
    '{}'
  ]::jsonb[] loop
    begin
      perform public.ulit_censo_revision_digital_2026(e,'guardar',ver,'reg-dig-a',ident,malo);
      raise exception 'Se aceptó una decisión inválida: %', malo;
    exception when sqlstate '22023' then null;
    end;
  end loop;

  -- Confirmación parcial: solo el campo decidido; el resto sigue pendiente (nunca «no»).
  v := public.ulit_censo_revision_digital_2026(e,'guardar',ver,'reg-dig-a',ident,
    '{"web":{"valor":"si","url":"https://comercio-ficticio.es/"}}');
  if (v->>'version')::bigint<>ver+1 or v->'revision'->'decisiones' <> '{"web":{"valor":"si","url":"https://comercio-ficticio.es/"}}'::jsonb
    or v->'revision'->>'porId' is null then
    raise exception 'Confirmación parcial incorrecta: %', v;
  end if;
  ver := ver+1;
  -- Una decisión oficial distinta nunca se sobrescribe.
  begin
    perform public.ulit_censo_revision_digital_2026(e,'guardar',ver,'reg-dig-a',ident,
      '{"web":{"valor":"no"}}');
    raise exception 'Se sobrescribió una confirmación oficial';
  exception when sqlstate 'PT409' then null;
  end;
  -- Añadir campos conserva los ya confirmados.
  v := public.ulit_censo_revision_digital_2026(e,'guardar',ver,'reg-dig-a',ident,
    '{"web":{"valor":"si","url":"https://comercio-ficticio.es/"},"instagram":{"valor":"no"}}');
  if (v->>'version')::bigint<>ver+1 or v->'revision'->'decisiones' <> '{"web":{"valor":"si","url":"https://comercio-ficticio.es/"},"instagram":{"valor":"no"}}'::jsonb then
    raise exception 'No se conservaron las decisiones previas: %', v;
  end if;
  ver := ver+1;
  -- Repetir lo mismo no crea versión nueva.
  v := public.ulit_censo_revision_digital_2026(e,'guardar',ver,'reg-dig-a',ident,'{"instagram":{"valor":"no"}}');
  if v->>'sinCambios'<>'true' or (v->>'version')::bigint<>ver then raise exception 'Repetición no idempotente: %', v; end if;

  -- Espacios del Excel: la identidad se recorta igual que en el cliente (trim de JavaScript).
  v := public.ulit_censo_revision_digital_2026(e,'guardar',ver,'reg-dig-nbsp',
    '{"nombre":"Tienda ficticia","direccion":"Plaza Imaginaria","numero":"7"}',
    '{"facebook":{"valor":"si","url":"https://www.facebook.com/tiendaficticia"}}');
  if (v->>'version')::bigint<>ver+1 then raise exception 'Identidad con espacio duro rechazada'; end if;
  ver := ver+1;

  begin
    perform public.ulit_censo_revision_digital_2026(e,'guardar',ver,'reg-dig-vacio',
      '{"nombre":"","direccion":"Calle Inventada","numero":"6"}','{"web":{"valor":"no"}}');
    raise exception 'Se revisó un local vacío';
  exception when sqlstate '42501' then null;
  end;

  -- Integridad: Excel original, categorías y franquicias intactos; copia previa; escritura cerrada.
  if (select valor from ulit_censo.entidad where espacio_id=e and coleccion='registros' and id='reg-dig-a') is distinct from antes then
    raise exception 'Se modificó el Excel original';
  end if;
  if (select pg_catalog.jsonb_agg(valor order by id) from ulit_censo.entidad where espacio_id=e and coleccion='revisionesCategoriaRegistros') is distinct from cat
    or (select pg_catalog.jsonb_agg(valor order by id) from ulit_censo.entidad where espacio_id=e and coleccion='revisionesFranquiciaRegistros') is distinct from fran then
    raise exception 'Se alteraron categorizaciones o franquicias validadas';
  end if;
  if (select count(*) from ulit_censo.entidad where espacio_id=e and coleccion='revisionesDigitalRegistros')<>2 then
    raise exception 'Número incorrecto de revisiones digitales';
  end if;
  if (select count(*) from ulit_censo.copia where espacio_id=e)<>n_copias+1 then
    raise exception 'La primera revisión digital no generó copia previa';
  end if;
  if (select escritura_habilitada from ulit_censo.espacio where id=e) then
    raise exception 'Se quedó abierta la escritura general';
  end if;

  perform pg_catalog.set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000d',false);
  begin
    perform public.ulit_censo_revision_digital_2026(e,'estado',0,'',null,null);
    raise exception 'Usuario externo vio la capacidad';
  exception when sqlstate '42501' then null;
  end;
end $prueba$;
select 'OK: revisión digital parcial, sin sobrescrituras, versión, identidad, URL seguras y datos validados intactos' as resultado;
