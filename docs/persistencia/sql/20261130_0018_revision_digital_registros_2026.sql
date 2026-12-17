-- Revisión digital supervisada de seis campos por registro 2026.
-- Preparada para revisión y pruebas aisladas. No aplicar al espacio real sin autorización.
begin;
create or replace function ulit_censo.coleccion_valida(c text)
returns boolean language sql immutable set search_path = ''
as $lista$
  select c = any(array[
    '_raiz','municipios','calles','campanas','itinerarios','coberturas','situacionesPrevias',
    'callesRevisadasPlan','locales','negocios','ocupaciones','observaciones','registros','vinculos',
    'importaciones','revisiones','digital','clasificaciones','franquicias',
    'oficinaItinerarios','personas','correccionesRegistros',
    'revisionesCategoriaRegistros','revisionesFranquiciaRegistros','revisionesDigitalRegistros'
  ]);
$lista$;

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
  v_reg jsonb; v_imp jsonb; v_corr jsonb; v_prev jsonb; v_nuevo jsonb;
  v_identidad jsonb := '{}'::jsonb;
  v_decisiones jsonb := '{}'::jsonb;
  v_clave text; v_cabecera text; v_texto text; v_celda jsonb; v_d jsonb;
  v_copia uuid; v_version bigint;
  -- Mismos espacios que String.prototype.trim() del cliente (incluye espacio duro, BOM y Zs).
  v_espacios constant text := E' \t\n\r\f\v' || pg_catalog.chr(160) || pg_catalog.chr(5760)
    || pg_catalog.chr(8192) || pg_catalog.chr(8193) || pg_catalog.chr(8194) || pg_catalog.chr(8195)
    || pg_catalog.chr(8196) || pg_catalog.chr(8197) || pg_catalog.chr(8198) || pg_catalog.chr(8199)
    || pg_catalog.chr(8200) || pg_catalog.chr(8201) || pg_catalog.chr(8202) || pg_catalog.chr(8232)
    || pg_catalog.chr(8233) || pg_catalog.chr(8239) || pg_catalog.chr(8287) || pg_catalog.chr(12288)
    || pg_catalog.chr(65279);
begin
  if auth.uid() is null or p_espacio is distinct from 'real-medina-del-campo-2026'
    or p_accion is null or p_accion not in ('estado','guardar') then
    raise exception 'ULIT Censo: revisión digital fuera de alcance' using errcode='42501';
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
    raise exception 'ULIT Censo: datos reales no verificables' using errcode='42501';
  end if;
  if p_accion='estado' then
    return pg_catalog.jsonb_build_object('habilitada',true,'version',v_e.version,
      'alcance','digital-registros-2026');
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
  -- Misma semántica que datoRevisionGeneral: la corrección prevalece sobre la celda original.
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
  if v_identidad->>'nombre'='' or v_identidad->>'nombre' ~* '^(lv|l[.]? *v[.]?|local vac[ií]o|vac[ií]o|sin ocupante|sin actividad)$'
    or v_identidad is distinct from p_identidad then
    raise exception 'ULIT Censo: la identidad del negocio no coincide; vuelve a revisar' using errcode='PT409';
  end if;
  for v_clave,v_d in select key,value from pg_catalog.jsonb_each(p_decisiones) loop
    if v_clave not in ('web','googleBusiness','instagram','facebook','twitter','ventaOnline')
       or pg_catalog.jsonb_typeof(v_d) is distinct from 'object'
       or coalesce(v_d->>'valor','') not in ('si','no') then
      raise exception 'ULIT Censo: campo o decisión no permitidos' using errcode='22023';
    end if;
    if v_d->>'valor'='no' then
      if v_d is distinct from '{"valor":"no"}'::jsonb then
        raise exception 'ULIT Censo: una ausencia no lleva enlace' using errcode='22023';
      end if;
    elsif pg_catalog.jsonb_typeof(v_d->'url') is distinct from 'string'
      or length(v_d->>'url')>2000
      or (v_d->>'url') !~ '^https://[a-zA-Z0-9][a-zA-Z0-9.-]*[.][a-zA-Z0-9-]+([/?#]|$)'
      or (v_d->>'url') ~ '[[:space:][:cntrl:]]'
      -- Nunca direcciones IP (red interna): solo dominios públicos.
      or (v_d->>'url') ~ '^https://[0-9.]+([/?#]|$)'
      or v_d is distinct from pg_catalog.jsonb_build_object('valor','si','url',v_d->>'url') then
      raise exception 'ULIT Censo: una presencia requiere enlace HTTPS válido' using errcode='22023';
    end if;
  end loop;
  select valor into v_prev from ulit_censo.entidad where espacio_id=p_espacio
    and coleccion='revisionesDigitalRegistros' and id=p_registro_id;
  if v_prev is not null and (v_prev->>'registroId' is distinct from p_registro_id
    or v_prev->>'campanaId' is distinct from v_camp) then
    raise exception 'ULIT Censo: revisión anterior inválida' using errcode='42501';
  end if;
  if v_prev->'identidad'=v_identidad then
    v_decisiones := coalesce(v_prev->'decisiones','{}'::jsonb);
  end if;
  -- No sustituir silenciosamente una confirmación oficial previa; la rectificación será otra operación supervisada.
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
    'fecha',pg_catalog.to_char(pg_catalog.clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  update ulit_censo.espacio set escritura_habilitada=true where id=p_espacio;
  v_version := ulit_censo.aplicar_interno(v_m,p_espacio,p_version_esperada,
    'Oficina 2026 · revisión digital por registro',
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('c','revisionesDigitalRegistros','id',p_registro_id,'v',v_nuevo)));
  update ulit_censo.espacio set escritura_habilitada=false where id=p_espacio;
  return pg_catalog.jsonb_build_object('version',v_version,'registroId',p_registro_id,'revision',v_nuevo);
end;
$func$;
revoke all on function public.ulit_censo_revision_digital_2026(text,text,bigint,text,jsonb,jsonb) from public,anon,service_role;
grant execute on function public.ulit_censo_revision_digital_2026(text,text,bigint,text,jsonb,jsonb) to authenticated;
commit;
