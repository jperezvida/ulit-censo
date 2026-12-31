-- Solo PostgreSQL desechable con datos SINTÉTICOS. Se ejecuta tras 0020 y sus pruebas, con 0023 y 0024 aplicadas.
select pg_catalog.set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', false);

do $prueba$
declare
  esp constant text := 'real-medina-del-campo-2026';
  c26 constant text := 'real-camp-medina-2026-censo-medina-del-campo-2026';
  terminado constant jsonb := '{"planificacion":"terminado","campo":"terminado","revision":"terminado","validacion":"terminado"}';
  reabierto constant jsonb := '{"planificacion":"terminado","campo":"terminado","revision":"en-curso","validacion":"pendiente"}';
  m ulit_censo.miembro; ver bigint; v_camp jsonb; v_rol text; x jsonb; r26 text;
begin
  select * into m from ulit_censo.miembro where espacio_id = esp and usuario_id = auth.uid();
  v_rol := m.rol;
  update ulit_censo.miembro set rol = 'administrador' where espacio_id = esp and usuario_id = auth.uid();
  update ulit_censo.espacio set escritura_habilitada = false, preparacion_habilitada = false where id = esp;
  select id into r26 from ulit_censo.entidad where espacio_id = esp and coleccion = 'registros' and id = 'reg-it2-a';
  if r26 is null then raise exception 'Falta la fila de prueba'; end if;
  if (public.ulit_censo_capacidad_censos() ->> 'reglas')::int <> 24 then raise exception 'La capacidad no anuncia la 0024'; end if;

  -- Cierre directo del censo (la comprobación de sus Excel es de 0023); aquí se prueba la protección.
  update ulit_censo.entidad set valor = valor || jsonb_build_object('estados', terminado, 'tipo', 'actualizacion', 'anio', 2026, 'nombre', 'Censo 2026')
   where espacio_id = esp and coleccion = 'campanas' and id = c26;
  if not found then
    insert into ulit_censo.entidad(espacio_id, coleccion, id, valor, version)
    select esp, 'campanas', c26, jsonb_build_object('id', c26, 'municipioId', 'mun', 'anio', 2026, 'nombre', 'Censo 2026', 'tipo', 'actualizacion', 'estados', terminado), version
      from ulit_censo.espacio where id = esp;
  end if;
  if not exists (select 1 from ulit_censo.entidad where espacio_id = esp and coleccion = 'municipios') then
    insert into ulit_censo.entidad(espacio_id, coleccion, id, valor, version) select esp, 'municipios', 'mun', '{"id":"mun"}', version from ulit_censo.espacio where id = esp;
  end if;
  select version into ver from ulit_censo.espacio where id = esp;

  -- Terminado: ninguna revisión lo cambia, ni directamente ni siguiendo la fila hasta su Excel.
  begin
    perform public.ulit_censo_franquicias_it1_2026(esp, 'resolver', ver, array[r26], 'no');
    raise exception 'FALLO: una revisión ha cambiado un censo terminado';
  exception when sqlstate '55000' then null;
  end;
  update ulit_censo.espacio set escritura_habilitada = true where id = esp;
  for x in select * from jsonb_array_elements(jsonb_build_array(
    jsonb_build_object('c', 'registros', 'id', r26, 'v', null),
    jsonb_build_object('c', 'revisionesCategoriaRegistros', 'id', 'nueva', 'v', jsonb_build_object('registroId', r26)),
    jsonb_build_object('c', 'ocupaciones', 'id', 'nueva', 'v', jsonb_build_object('id', 'nueva', 'desdeCampanaId', c26)),
    jsonb_build_object('c', 'oficinaItinerarios', 'id', 'it-sint-2026-it2', 'v', '{"itinerarioId":"it-sint-2026-it2"}'::jsonb))) loop
    begin
      perform ulit_censo.aplicar_interno(m, esp, ver, 'prueba', jsonb_build_array(x));
      raise exception 'FALLO: se ha podido cambiar %', x;
    exception when sqlstate '55000' then null;
    end;
  end loop;
  update ulit_censo.espacio set escritura_habilitada = false where id = esp;

  -- Reabrir: administración, con motivo y sin tocar nada más.
  select valor into v_camp from ulit_censo.entidad where espacio_id = esp and coleccion = 'campanas' and id = c26;
  x := v_camp || jsonb_build_object('estados', reabierto, 'reaperturas', jsonb_build_array(jsonb_build_object('porId', m.persona_id, 'fecha', '2026-12-31', 'motivo', 'Corregir un número')));
  perform public.ulit_censo_lote_subir(esp, '00000000-0000-0000-0000-0000000000a1', 0, jsonb_build_array(jsonb_build_object('c', 'campanas', 'id', c26, 'v', x || '{"nombre":"Otro"}')));
  begin
    perform public.ulit_censo_guardar_censos(esp, 'reabrir', ver, '00000000-0000-0000-0000-0000000000a1', 1);
    raise exception 'FALLO: reabrir ha cambiado otra cosa';
  exception when sqlstate '22023' then null;
  end;
  perform public.ulit_censo_lote_subir(esp, '00000000-0000-0000-0000-0000000000a2', 0, jsonb_build_array(jsonb_build_object('c', 'campanas', 'id', c26, 'v', x)));
  update ulit_censo.miembro set rol = 'coordinador' where espacio_id = esp and usuario_id = auth.uid();
  begin
    perform public.ulit_censo_guardar_censos(esp, 'reabrir', ver, '00000000-0000-0000-0000-0000000000a2', 1);
    raise exception 'FALLO: coordinación ha reabierto un censo';
  exception when sqlstate '42501' then null;
  end;
  update ulit_censo.miembro set rol = 'administrador' where espacio_id = esp and usuario_id = auth.uid();
  if public.ulit_censo_guardar_censos(esp, 'reabrir', ver, '00000000-0000-0000-0000-0000000000a2', 1) <> ver + 1 then raise exception 'FALLO: no se ha reabierto'; end if;
  if (select valor <> x from ulit_censo.entidad where espacio_id = esp and coleccion = 'campanas' and id = c26) then raise exception 'FALLO: la reapertura no ha quedado escrita'; end if;
  if (select escritura_habilitada from ulit_censo.espacio where id = esp) then raise exception 'FALLO: el espacio ha quedado abierto a escritura'; end if;
  perform public.ulit_censo_franquicias_it1_2026(esp, 'resolver', ver + 1, array[r26], 'no'); -- reabierto, la misma revisión se guarda
  update ulit_censo.miembro set rol = v_rol where espacio_id = esp and usuario_id = auth.uid();

  if has_function_privilege('authenticated', 'ulit_censo.aplicar_sin_cierre(ulit_censo.miembro,text,bigint,text,jsonb)', 'execute')
     or has_function_privilege('authenticated', 'ulit_censo.aplicar_interno(ulit_censo.miembro,text,bigint,text,jsonb)', 'execute')
     or has_function_privilege('anon', 'public.ulit_censo_guardar_censos(text,text,bigint,uuid,integer)', 'execute') then
    raise exception 'FALLO: permisos de más';
  end if;
end $prueba$;
