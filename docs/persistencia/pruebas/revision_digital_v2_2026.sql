-- Solo PostgreSQL desechable con datos SINTÉTICOS. Se ejecuta después de revision_digital_2026.sql (0018).
select pg_catalog.set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000c',false);

do $prueba$
declare
  e constant text := 'real-medina-del-campo-2026';
  ident constant jsonb := '{"nombre":"Comercio digital ficticio","direccion":"Calle Inventada","numero":"4"}';
  maps constant text := 'https://www.google.com/maps/search/?api=1&query=Comercio%20digital%20ficticio%20Calle%20Inventada%204';
  v jsonb; ver bigint; antes jsonb; n_copias integer; n_hist bigint; malo jsonb;
begin
  ver := (select version from ulit_censo.espacio where id=e);
  antes := (select valor from ulit_censo.entidad where espacio_id=e and coleccion='registros' and id='reg-dig-a');
  n_copias := (select count(*) from ulit_censo.copia where espacio_id=e);
  n_hist := (select count(*) from ulit_censo.entidad_historial where espacio_id=e and coleccion='revisionesDigitalRegistros');

  v := public.ulit_censo_revision_digital_2026(e,'estado',0,'',null,null);
  if not (v->'capacidades' ? 'sin-enlace' and v->'capacidades' ? 'rectificar') then raise exception 'Capacidades v2 no expuestas: %', v; end if;

  -- Las decisiones de la 0018 siguen vigentes tal cual.
  if (select valor->'decisiones' from ulit_censo.entidad where espacio_id=e and coleccion='revisionesDigitalRegistros' and id='reg-dig-a')
     <> '{"web":{"valor":"si","url":"https://comercio-ficticio.es/"},"instagram":{"valor":"no"}}'::jsonb then
    raise exception 'La 0019 alteró revisiones existentes';
  end if;

  foreach malo in array array[
    '{"web":{"valor":"si","url":"https://a.es/","tipo":"busqueda"}}',
    '{"googleBusiness":{"valor":"si","url":"https://a.es/","tipo":"busqueda"}}',
    '{"googleBusiness":{"valor":"si","url":"https://www.google.com/maps/search/?q=x","tipo":"ficha"}}',
    '{"googleBusiness":{"valor":"si","tipo":"busqueda"}}',
    '{"web":{"valor":"si","url":"http://a.es/"}}',
    '{"web":{"valor":"si","url":"https://10.0.0.1/"}}',
    '{"web":{"valor":"no","url":"https://a.es/"}}',
    '{"web":{"valor":"si","nota":"x"}}',
    '{"web":{"valor":"quizas"}}',
    '{"telefono":{"valor":"si"}}'
  ]::jsonb[] loop
    begin
      perform public.ulit_censo_revision_digital_2026(e,'guardar',ver,'reg-dig-a',ident,malo);
      raise exception 'Se aceptó una decisión inválida: %', malo;
    exception when sqlstate '22023' then null;
    end;
  end loop;

  -- «Sí» sin enlace y búsqueda de Maps confirmada: se guardan distinguibles.
  v := public.ulit_censo_revision_digital_2026(e,'guardar',ver,'reg-dig-a',ident,
    pg_catalog.jsonb_build_object('twitter','{"valor":"si"}'::jsonb,
      'googleBusiness',pg_catalog.jsonb_build_object('valor','si','url',maps,'tipo','busqueda')));
  if (v->>'version')::bigint<>ver+1 or v->'revision'->'decisiones'->'twitter'<>'{"valor":"si"}'::jsonb
     or v->'revision'->'decisiones'->'googleBusiness'->>'tipo'<>'busqueda'
     or v->'revision'->'decisiones'->'web'->>'url'<>'https://comercio-ficticio.es/' then
    raise exception 'Guardado v2 incorrecto: %', v;
  end if;
  ver := ver+1;

  -- Sigue sin sobrescribirse en silencio.
  begin
    perform public.ulit_censo_revision_digital_2026(e,'guardar',ver,'reg-dig-a',ident,'{"web":{"valor":"no"}}');
    raise exception 'Se sobrescribió una confirmación oficial';
  exception when sqlstate 'PT409' then null;
  end;

  -- Rectificación: validaciones.
  begin perform public.ulit_censo_rectificar_digital_2026(e,ver,'reg-dig-a',ident,'web','{"valor":"no"}','ok');
    raise exception 'Rectificación sin motivo suficiente'; exception when sqlstate '22023' then null; end;
  begin perform public.ulit_censo_rectificar_digital_2026(e,ver,'reg-dig-a',ident,'facebook','{"valor":"no"}','Campo nunca guardado');
    raise exception 'Rectificó un campo sin decisión oficial'; exception when sqlstate 'PT409' then null; end;
  begin perform public.ulit_censo_rectificar_digital_2026(e,ver,'reg-dig-a',ident,'instagram','{"valor":"no"}','Misma decisión');
    raise exception 'Rectificación sin cambios aceptada'; exception when sqlstate '22023' then null; end;
  begin perform public.ulit_censo_rectificar_digital_2026(e,ver-1,'reg-dig-a',ident,'web','{"valor":"no"}','Versión antigua');
    raise exception 'Rectificó con versión antigua'; exception when sqlstate 'PT409' then null; end;
  begin perform public.ulit_censo_rectificar_digital_2026(e,ver,'reg-dig-a',ident || '{"numero":"5"}','web','{"valor":"no"}','Otra identidad');
    raise exception 'Rectificó con otra identidad'; exception when sqlstate 'PT409' then null; end;
  begin perform public.ulit_censo_rectificar_digital_2026(e,ver,'reg-dig-a',ident,'web','{"valor":"si","url":"http://a.es/"}','Enlace inseguro');
    raise exception 'Rectificó con enlace inválido'; exception when sqlstate '22023' then null; end;

  -- Rectificar web (era Sí con enlace) a No, con motivo; queda rastro.
  v := public.ulit_censo_rectificar_digital_2026(e,ver,'reg-dig-a',ident,'web','{"valor":"no"}','La web era de otro comercio homónimo');
  if (v->>'version')::bigint<>ver+1 or v->'revision'->'decisiones'->'web'<>'{"valor":"no"}'::jsonb
     or pg_catalog.jsonb_array_length(v->'revision'->'rectificaciones')<>1
     or v->'revision'->'rectificaciones'->0->'anterior'->>'url'<>'https://comercio-ficticio.es/'
     or v->'revision'->'rectificaciones'->0->>'motivo'<>'La web era de otro comercio homónimo' then
    raise exception 'Rectificación incorrecta: %', v;
  end if;
  ver := ver+1;
  -- Retirar una decisión: vuelve a pendiente, nunca se convierte en «no».
  v := public.ulit_censo_rectificar_digital_2026(e,ver,'reg-dig-a',ident,'instagram',null,'Se marcó por error; pendiente de comprobar');
  if v->'revision'->'decisiones' ? 'instagram' or pg_catalog.jsonb_array_length(v->'revision'->'rectificaciones')<>2
     or v->'revision'->'rectificaciones'->1->'nueva'<>'null'::jsonb then
    raise exception 'Retirada incorrecta: %', v;
  end if;
  ver := ver+1;
  -- Un guardado posterior conserva el rastro de rectificaciones.
  v := public.ulit_censo_revision_digital_2026(e,'guardar',ver,'reg-dig-a',ident,'{"instagram":{"valor":"si","url":"https://www.instagram.com/ficticio"}}');
  if pg_catalog.jsonb_array_length(v->'revision'->'rectificaciones')<>2 then raise exception 'Se perdió el rastro: %', v; end if;
  ver := ver+1;

  -- Cambio de ocupante (corrección del nombre): la revisión anterior se conserva y no se reutiliza.
  insert into ulit_censo.entidad(espacio_id,coleccion,id,valor,version)
  values (e,'correccionesRegistros','reg-dig-nbsp',
    '{"id":"reg-dig-nbsp","registroId":"reg-dig-nbsp","campanaId":"real-camp-medina-2026-censo-medina-del-campo-2026","valores":{"nombre":"Nuevo ocupante ficticio"}}',ver);
  begin
    perform public.ulit_censo_revision_digital_2026(e,'guardar',ver,'reg-dig-nbsp',
      '{"nombre":"Tienda ficticia","direccion":"Plaza Imaginaria","numero":"7"}','{"web":{"valor":"no"}}');
    raise exception 'Aceptó la identidad del ocupante anterior';
  exception when sqlstate 'PT409' then null;
  end;
  v := public.ulit_censo_revision_digital_2026(e,'guardar',ver,'reg-dig-nbsp',
    '{"nombre":"Nuevo ocupante ficticio","direccion":"Plaza Imaginaria","numero":"7"}','{"web":{"valor":"no"}}');
  if v->'revision'->'decisiones'<>'{"web":{"valor":"no"}}'::jsonb
     or pg_catalog.jsonb_array_length(v->'revision'->'anteriores')<>1
     or v->'revision'->'anteriores'->0->'identidad'->>'nombre'<>'Tienda ficticia'
     or v->'revision'->'anteriores'->0->'decisiones'->'facebook'->>'valor'<>'si' then
    raise exception 'Cambio de ocupante incorrecto: %', v;
  end if;
  ver := ver+1;
  -- La rectificación tampoco sirve para la revisión de otro ocupante.
  begin perform public.ulit_censo_rectificar_digital_2026(e,ver,'reg-dig-nbsp',
      '{"nombre":"Nuevo ocupante ficticio","direccion":"Plaza Imaginaria","numero":"7"}','facebook','{"valor":"no"}','Del ocupante anterior');
    raise exception 'Rectificó una decisión del ocupante anterior'; exception when sqlstate 'PT409' then null; end;

  -- Integridad.
  if (select valor from ulit_censo.entidad where espacio_id=e and coleccion='registros' and id='reg-dig-a') is distinct from antes then
    raise exception 'Se modificó el Excel original';
  end if;
  if (select count(*) from ulit_censo.copia where espacio_id=e)<>n_copias then raise exception 'Copias inesperadas'; end if;
  if (select count(*) from ulit_censo.entidad_historial where espacio_id=e and coleccion='revisionesDigitalRegistros')<>n_hist+5 then
    raise exception 'El historial inmutable no registró cada cambio';
  end if;
  if (select escritura_habilitada from ulit_censo.espacio where id=e) then raise exception 'Escritura general abierta'; end if;

  -- Permisos.
  if pg_catalog.has_function_privilege('anon','public.ulit_censo_rectificar_digital_2026(text,bigint,text,jsonb,text,jsonb,text)','execute')
     or not pg_catalog.has_function_privilege('authenticated','public.ulit_censo_rectificar_digital_2026(text,bigint,text,jsonb,text,jsonb,text)','execute')
     or pg_catalog.has_function_privilege('authenticated','ulit_censo.escribir_digital_2026(ulit_censo.miembro,text,bigint,text,text,jsonb)','execute')
     or pg_catalog.has_function_privilege('authenticated','ulit_censo.identidad_digital_2026(text,text)','execute') then
    raise exception 'Permisos incorrectos';
  end if;
  perform pg_catalog.set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000d',false);
  begin perform public.ulit_censo_rectificar_digital_2026(e,ver,'reg-dig-a',ident,'web','{"valor":"si"}','Usuario externo');
    raise exception 'Usuario externo rectificó'; exception when sqlstate '42501' then null; end;
end $prueba$;
select 'OK: revisión digital v2 — sí sin enlace, búsqueda Maps, rectificación trazable, ocupante anterior conservado' as resultado;
