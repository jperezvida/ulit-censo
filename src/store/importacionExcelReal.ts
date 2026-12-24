import type { SupabaseClient } from '@supabase/supabase-js';
import type { BaseDatos } from '../domain/db';
import { AlmacenSupabase, ConflictoRemoto, diferencia, jsonCanonico, reconstruir, type Cambio, type InfoEspacioRemoto } from './almacenSupabase';
import { leerEspacioPaginado, LecturaPaginadaNoDisponible } from './lecturaPaginada';

export const ESPACIO_EXCEL_REAL = 'real-medina-del-campo-2026';
export const MAX_CAMBIOS_EXCEL_REAL = { entidades: 3000, bytes: 3800000, filas: 700 } as const;
/** Versión de las reglas de importación que exige esta aplicación (migración 0021). */
export const REGLAS_EXCEL_REAL = 21;

/** Solo métricas agregadas; nunca transmite ni registra los textos del Excel. */
export interface DiagnosticoTamanoExcel {
  entidades: number;
  bytes: number;
  filas: number;
  limiteEntidades: number;
  limiteBytes: number;
  limiteFilas: number;
  excedeEntidades: boolean;
  excedeBytes: boolean;
  excedeFilas: boolean;
  colecciones: { nombre: string; cantidad: number }[];
}

function medirCambios(cambios: Cambio[]): DiagnosticoTamanoExcel {
  const porColeccion = new Map<string, number>();
  for (const cambio of cambios) porColeccion.set(cambio.c, (porColeccion.get(cambio.c) ?? 0) + 1);
  const bytes = new TextEncoder().encode(JSON.stringify(cambios)).length;
  const filas = porColeccion.get('registros') ?? 0;
  return {
    entidades: cambios.length,
    bytes,
    filas,
    limiteEntidades: MAX_CAMBIOS_EXCEL_REAL.entidades,
    limiteBytes: MAX_CAMBIOS_EXCEL_REAL.bytes,
    limiteFilas: MAX_CAMBIOS_EXCEL_REAL.filas,
    excedeEntidades: cambios.length > MAX_CAMBIOS_EXCEL_REAL.entidades,
    excedeBytes: bytes > MAX_CAMBIOS_EXCEL_REAL.bytes,
    excedeFilas: filas > MAX_CAMBIOS_EXCEL_REAL.filas,
    colecciones: [...porColeccion].map(([nombre, cantidad]) => ({ nombre, cantidad }))
      .sort((a, b) => b.cantidad - a.cantidad),
  };
}

/** Mide el plan en RAM, sin persistencia ni acceso a Supabase. */
export function diagnosticarTamanoExcel(antes: BaseDatos, despues: BaseDatos): DiagnosticoTamanoExcel {
  return medirCambios(diferencia(antes, despues));
}
const CAMPAÑA_2026 = 'real-camp-medina-2026-censo-medina-del-campo-2026';

/**
 * Lectura FRESCA del censo real, por bloques (0011), como la carga de la aplicación. Solo si la
 * lectura por bloques no está instalada se usa la lectura íntegra anterior. La importación se
 * prepara y se compara siempre contra esta lectura, no contra la copia en pantalla (que puede
 * llevar revisiones de Oficina aplicadas localmente).
 */
export async function leerCensoReal(cliente: SupabaseClient, espacioId = ESPACIO_EXCEL_REAL): Promise<{ db: BaseDatos; info: InfoEspacioRemoto }> {
  let r: { db: BaseDatos | null; info: InfoEspacioRemoto };
  try {
    r = await leerEspacioPaginado(cliente, espacioId);
  } catch (e) {
    if (!(e instanceof LecturaPaginadaNoDisponible)) throw e;
    r = await new AlmacenSupabase(cliente, espacioId).leer();
  }
  if (!r.db || r.info.tipo !== 'real' || r.info.espacioId !== espacioId)
    throw new Error('No se ha podido leer el censo real completo. No se ha preparado nada.');
  return { db: r.db, info: r.info };
}

export interface CapacidadExcelReal {
  habilitada: boolean;
  version: number;
  rol: string;
  maxBytesCambios: number;
  maxEntidades: number;
  maxFilas: number;
  /** Versión de reglas que declara el servidor (21 = migración 0021). */
  reglas?: number;
}

export interface GuardadoExcelReal {
  version: number;
  filas: number;
  itinerario: string;
  importacionId: string;
  copia: string;
  /** La escritura recibió confirmación de la RPC, pero su lectura ligera posterior
   * no permitió confirmar la versión; se requiere recarga manual, NUNCA reimportar. */
  verificacionPendiente?: boolean;
}

/** No interpreta un error de red, permisos o RPC ausente como autorización. */
export async function consultarCapacidadExcel(cliente: SupabaseClient): Promise<CapacidadExcelReal | null> {
  const { data, error } = await cliente.rpc('ulit_censo_estado_excel_2026', { p_espacio: ESPACIO_EXCEL_REAL });
  if (error || !data || typeof data !== 'object') return null;
  const x = data as Partial<CapacidadExcelReal>;
  if (x.habilitada !== true || !Number.isSafeInteger(x.version) ||
      !['coordinador', 'administrador'].includes(x.rol ?? '') ||
      x.maxBytesCambios !== MAX_CAMBIOS_EXCEL_REAL.bytes ||
      x.maxEntidades !== MAX_CAMBIOS_EXCEL_REAL.entidades ||
      x.maxFilas !== MAX_CAMBIOS_EXCEL_REAL.filas ||
      // 0021: un local por fila, s/n, sin mezclar años y exclusión de copias. Sin esas reglas en el
      // servidor, el guardado se rechazaría: no se ofrece.
      (x.reglas ?? 0) < REGLAS_EXCEL_REAL) return null;
  return x as CapacidadExcelReal;
}

/**
 * La operación solo puede CREAR entidades del nuevo Excel.
 * No se reutiliza guardar(), no se modifican filas anteriores ni se permiten
 * cambios invisibles a otras campañas o personas.
 */
export function prepararCambiosExcel(
  antes: BaseDatos, despues: BaseDatos, codigo: string, sha: string, parteAdicional: boolean,
): Cambio[] {
  if (!/^IT[1-9]\d{0,2}$/.test(codigo) || !/^[a-f0-9]{64}$/.test(sha))
    throw new Error('Itinerario o huella SHA-256 no válidos.');
  if (jsonCanonico(antes) === jsonCanonico(despues))
    throw new Error('El Excel no genera ninguna incorporación.');
  const cambios = diferencia(antes, despues);
  const permitido = new Set(['itinerarios','importaciones','registros','vinculos',
    'locales','negocios','observaciones','ocupaciones','digital','franquicias','clasificaciones']);
  const raizAntes = { version: antes.version, generado: antes.generado,
    secuencia: antes.secuencia, colaSync: antes.colaSync, meta: antes.meta };
  const raizDespues = { version: despues.version, generado: despues.generado,
    secuencia: despues.secuencia, colaSync: despues.colaSync, meta: despues.meta };
  if (raizDespues.secuencia < raizAntes.secuencia ||
      jsonCanonico({...raizAntes,secuencia:raizDespues.secuencia}) !== jsonCanonico(raizDespues))
    throw new Error('El plan intenta cambiar la configuración real, no solo la secuencia.');
  if (cambios.some((x) => x.c === '_raiz'
    ? x.id !== 'raiz' || !x.v
    : !permitido.has(x.c) || !x.v ||
      Object.hasOwn((antes as unknown as Record<string, Record<string, unknown>>)[x.c] ?? {},x.id))) {
    throw new Error('El plan modifica datos anteriores o colecciones ajenas al nuevo Excel.');
  }
  const nuevas = cambios.filter((x) => x.c === 'importaciones');
  const imp = nuevas[0]?.v as { huella?: string; campanaId?: string; filas?: number;
    c1?: { sha256?: string; itinerario?: { id?: string; codigo?: string } } } | undefined;
  const its = cambios.filter((x) => x.c === 'itinerarios');
  const it = imp?.c1?.itinerario?.id;
  if (nuevas.length !== 1 || its.length > 1 || imp?.huella !== sha ||
      imp.c1?.sha256 !== sha || imp.campanaId !== CAMPAÑA_2026 ||
      imp.c1?.itinerario?.codigo !== codigo || !it ||
      (its.length === 1 && (its[0].v as {id?: string}).id !== it) ||
      (its.length===0 && antes.itinerarios[it]?.codigo !== codigo) ||
      (its.length===0 && !parteAdicional && Object.values(antes.importaciones).some(
        (i)=>i.c1?.itinerario?.id===it && i.campanaId===CAMPAÑA_2026 && i.estado==='confirmada')) ||
      cambios.filter((x)=>x.c==='registros').length !== imp.filas) {
    throw new Error('El plan no corresponde a un único Excel y al itinerario indicado.');
  }
  if (Object.values(antes.importaciones).some((i) => i.campanaId===CAMPAÑA_2026 && i.huella===sha))
    throw new Error('Ese Excel ya se encuentra incorporado.');
  const tamano = medirCambios(cambios);
  const limites = [
    tamano.excedeEntidades ? `${tamano.entidades} entidades (máximo ${tamano.limiteEntidades})` : '',
    tamano.excedeBytes ? `${(tamano.bytes / 1048576).toFixed(2)} MiB de cambios (máximo ${(tamano.limiteBytes / 1048576).toFixed(2)} MiB)` : '',
    tamano.excedeFilas ? `${tamano.filas} filas (máximo ${tamano.limiteFilas})` : '',
  ].filter(Boolean);
  if (limites.length) throw new Error(
    `El análisis de ${codigo} está completo, pero supera el límite de guardado atómico: ${limites.join('; ')}. No se ha enviado nada a Supabase. No divida ni modifique el Excel original.`
  );
  return cambios;
}

export async function descargarCopiaPreviaExcel(
  cliente: SupabaseClient, antes: BaseDatos, versionEsperada: number, codigo: string,
): Promise<{nombre:string;contenido:string;id:string}> {
  const almacen = new AlmacenSupabase(cliente,ESPACIO_EXCEL_REAL);
  const {db,info} = await leerCensoReal(cliente);
  if (!db || info.version !== versionEsperada || info.escrituraHabilitada ||
      jsonCanonico(db)!==jsonCanonico(antes)) throw new ConflictoRemoto();
  const id = await almacen.crearCopia(`Previa a importar Excel ${codigo}: respaldo externo verificado`);
  const copia = await almacen.descargarCopia(id);
  const baseCopia = (copia.contenido as {version?:number;entidades?:Record<string,Record<string,unknown>>}|null);
  const reconstruida = baseCopia?.entidades ? reconstruir(baseCopia.entidades) : null;
  if (!baseCopia || baseCopia.version!==versionEsperada || !reconstruida ||
      jsonCanonico(reconstruida)!==jsonCanonico(antes) ||
      typeof copia.sha256!=='string' || !/^[a-f0-9]{64}$/.test(copia.sha256))
    throw new Error('La copia no coincide con el estado anterior. No debe importarse.');
  return { id, nombre:`ULIT-Censo-ANTES-${codigo}-v${versionEsperada}.json`,
    contenido:JSON.stringify(copia,null,2) };
}

export async function guardarExcelReal(
 cliente:SupabaseClient, antes:BaseDatos, despues:BaseDatos, versionEsperada:number,
 codigo:string, sha:string, parteAdicional:boolean,
):Promise<GuardadoExcelReal>{
  const cambios=prepararCambiosExcel(antes,despues,codigo,sha,parteAdicional);
  const {db,info}=await leerCensoReal(cliente);
  if (!db || info.tipo!=='real' || info.version!==versionEsperada ||
      info.escrituraHabilitada || info.preparacionHabilitada ||
      jsonCanonico(db)!==jsonCanonico(antes))
    throw new ConflictoRemoto();
  const {data,error}=await cliente.rpc('ulit_censo_importar_excel_2026',{
    p_espacio:ESPACIO_EXCEL_REAL, p_version_esperada:versionEsperada,
    p_codigo:codigo, p_sha:sha, p_parte_adicional:parteAdicional, p_cambios:cambios,
  });
  if(error){
    if(error.code==='PT409')throw new ConflictoRemoto();
    throw new Error(error.message.replace(/^ULIT Censo:\s*/,''));
  }
  const r=data as GuardadoExcelReal;
  if (!r || r.version!==versionEsperada+1 || r.itinerario!==codigo ||
      !r.copia || r.filas!==cambios.filter((x)=>x.c==='registros').length)
    throw new Error('El servidor respondió con una confirmación inesperada. No repita la importación.');
  // La RPC responde HTTP 200 únicamente tras confirmar la transacción y
  // devolver versión, filas, identificador de importación y copia.
  // NO volver a leer aquí el censo completo: esa segunda RPC heredaba
  // statement_timeout=8s y presentaba un falso error después del COMMIT.
  // Una comprobación ligera de versión no debe invalidar el éxito de escritura
  // si falla por red, timeout o por latencia de lectura.
  const estado = await consultarCapacidadExcel(cliente).catch(() => null);
  return { ...r, verificacionPendiente: !estado || estado.version !== r.version };
}
