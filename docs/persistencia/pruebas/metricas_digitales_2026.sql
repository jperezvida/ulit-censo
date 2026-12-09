-- Solo PostgreSQL desechable. Continúa la prueba de revisión digital 0019.
select pg_catalog.set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000c',false);
do $prueba$
declare
  e constant text := 'real-medina-del-campo-2026';
  ident constant jsonb := '{"nombre":"Comercio digital ficticio","direccion":"Calle Inventada","numero":"4"}';
  ident_nueva constant jsonb := ident || '{"nombre":"Otro ocupante sintético"}';
  v jsonb; ver bigint; malo jsonb;
begin
  ver := (select version from ulit_censo.espacio where id=e);
  v := public.ulit_censo_revision_digital_2026(e,'estado',0,'',null,null);
  if not (v->'capacidades' ? 'metricas-digitales') then raise exception 'Falta capacidad 0020'; end if;

  foreach malo in array array[
    '{"numResenas":{"valor":-1}}', '{"numResenas":{"valor":2.5}}', '{"numResenas":{"valor":"0"}}',
    '{"numResenas":{"valor":9007199254740992}}', '{"seguidoresInstagram":{"valor":2,"aproximado":false}}',
    '{"numRedes":{"valor":1}}', '{"seguidoresFacebook":{"valor":0}}',
    '{"numResenas":{"valor":0},"respondeResenas":{"valor":"no"}}'
  ]::jsonb[] loop
    begin
      perform public.ulit_censo_revision_digital_2026(e,'guardar',ver,'reg-dig-a',ident,malo);
      raise exception 'Se aceptó una métrica inválida: %', malo;
    exception when sqlstate '22023' then null;
    end;
  end loop;

  v := public.ulit_censo_revision_digital_2026(e,'guardar',ver,'reg-dig-a',ident,
    '{"facebook":{"valor":"si"},"numResenas":{"valor":10},"respondeResenas":{"valor":"no"},
      "seguidoresInstagram":{"valor":42900,"aproximado":true},"seguidoresTwitter":{"valor":0},"seguidoresFacebook":{"valor":"sin-info"}}');
  if (v->>'version')::bigint is distinct from ver+1
     or not coalesce(v->'revision'->'decisiones' @> '{"web":{"valor":"no"},"numResenas":{"valor":10},
       "seguidoresInstagram":{"valor":42900,"aproximado":true},"seguidoresTwitter":{"valor":0},"seguidoresFacebook":{"valor":"sin-info"}}',false)
     or v->'revision'->'decisiones'->'googleBusiness'->>'tipo' is distinct from 'busqueda' then
    raise exception 'Guardado atómico incorrecto: %', v;
  end if;
  ver := ver+1;
  begin
    perform public.ulit_censo_revision_digital_2026(e,'guardar',ver-1,'reg-dig-a',ident,'{"numResenas":{"valor":1}}');
    raise exception 'Se aceptó una versión anterior';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    perform public.ulit_censo_revision_digital_2026(e,'guardar',ver,'reg-dig-a',ident,'{"numResenas":{"valor":1}}');
    raise exception 'Se sobrescribió una métrica oficial';
  exception when sqlstate 'PT409' then null;
  end;

  v := public.ulit_censo_rectificar_digital_2026(e,ver,'reg-dig-a',ident,'numResenas','{"valor":0}','Recuento corregido a cero');
  if v->'revision'->'decisiones' ? 'respondeResenas'
    or not coalesce(v->'revision'->'rectificaciones' @> '[{"campo":"respondeResenas","anterior":{"valor":"no"},"nueva":null}]',false)
    then raise exception 'Respuesta a reseñas sigue vigente o perdió su rastro: %', v; end if;
  ver := ver+1;
  v := public.ulit_censo_rectificar_digital_2026(e,ver,'reg-dig-a',ident,'instagram','{"valor":"no"}','Perfil de Instagram retirado');
  if v->'revision'->'decisiones' ? 'seguidoresInstagram'
    or not coalesce(v->'revision'->'rectificaciones' @> '[{"campo":"seguidoresInstagram","anterior":{"valor":42900,"aproximado":true},"nueva":null}]',false)
    then raise exception 'Seguidores siguen vigentes o perdieron su rastro: %', v; end if;
  ver := ver+1;
  v := public.ulit_censo_rectificar_digital_2026(e,ver,'reg-dig-a',ident,'instagram','{"valor":"si"}','Confirmado el nuevo perfil');
  if v->'revision'->'decisiones' ? 'seguidoresInstagram' then raise exception 'Resucitó la métrica anterior'; end if;
  ver := ver+1;

  insert into ulit_censo.entidad(espacio_id,coleccion,id,valor,version)
  values (e,'correccionesRegistros','reg-dig-a',
    '{"id":"reg-dig-a","registroId":"reg-dig-a","campanaId":"real-camp-medina-2026-censo-medina-del-campo-2026","valores":{"nombre":"Otro ocupante sintético"}}',ver);
  begin
    perform public.ulit_censo_revision_digital_2026(e,'guardar',ver,'reg-dig-a',ident,'{"seguidoresInstagram":{"valor":50}}');
    raise exception 'Se aceptó el borrador de otro ocupante';
  exception when sqlstate 'PT409' then null;
  end;
  v := public.ulit_censo_revision_digital_2026(e,'guardar',ver,'reg-dig-a',ident_nueva,'{"web":{"valor":"no"}}');
  if v->'revision'->'decisiones' is distinct from '{"web":{"valor":"no"}}'::jsonb
    or v->'revision'->'anteriores'->0->'decisiones'->'seguidoresTwitter' is distinct from '{"valor":0}'::jsonb
    then raise exception 'Revisión del ocupante anterior perdida o reutilizada: %', v; end if;
  if pg_catalog.has_function_privilege('authenticated','ulit_censo.confirmacion_digital_valida_2026(text,jsonb)','execute')
    or (select escritura_habilitada from ulit_censo.espacio where id=e)
    then raise exception 'Permisos o bloqueo incorrectos'; end if;
end $prueba$;
select 'OK: métricas digitales 0020, rectificaciones y cambio de ocupante' as resultado;
