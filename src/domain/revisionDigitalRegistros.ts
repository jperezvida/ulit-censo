import { estadoMetrica, METRICAS_DIGITALES, padreMetrica } from './metricasDigitalesRegistro';
import type { CampoDigitalRegistro, DecisionDigitalRegistro, RevisionDigitalRegistro } from './types';
import type { BaseDatos } from './db';
import { auditarRevisionGeneral, datoRevisionGeneral, type FilaRevisionGeneral } from './revisionGeneral';

export const CAMPOS_DIGITAL_REGISTRO = ['web','googleBusiness','instagram','facebook','twitter','ventaOnline'] as const;
export type DecisionesDigitalRegistro = Partial<Record<CampoDigitalRegistro, DecisionDigitalRegistro>>;

export function identidadDigital(f: FilaRevisionGeneral): RevisionDigitalRegistro['identidad'] {
  const dato = (clave: string) => datoRevisionGeneral(f.registro, clave, f.correccion?.valores).trim();
  return { nombre: dato('nombre'), direccion: dato('direccion'), numero: dato('numero') };
}

/** Una revisión anterior de otro ocupante/dirección no se reutiliza. */
export function revisionDigitalRegistroVigente(db: BaseDatos, f: FilaRevisionGeneral, campanaId: string): RevisionDigitalRegistro | undefined {
  const r = db.revisionesDigitalRegistros?.[f.id];
  if (!r || r.id !== f.id || r.registroId !== f.id || r.campanaId !== campanaId || f.estado !== 'ocupado' || !f.nombre.trim()) return;
  const i = identidadDigital(f);
  return r.identidad?.nombre === i.nombre && r.identidad?.direccion === i.direccion && r.identidad?.numero === i.numero ? r : undefined;
}

/** URL pública de búsqueda de Google Maps (sin API): https://www.google.com/maps/search/… */
export const PREFIJO_BUSQUEDA_MAPS = 'https://www.google.com/maps/search/';
export const esBusquedaMaps = (d?: Pick<DecisionDigitalRegistro, 'url' | 'tipo'>): boolean => !!d?.url && (d.tipo === 'busqueda'
  // Guardadas con la 0018, antes de existir «tipo»: misma URL de búsqueda y sin identificador de ficha.
  || (d.url.startsWith(PREFIJO_BUSQUEDA_MAPS) && !/[?&]query_place_id=/.test(d.url)));

/** Enlace HTTPS de dominio público (nunca IP, puerto ni credenciales), normalizado; o null. */
export function urlPublicaSegura(url: unknown): string | null {
  if (typeof url !== 'string' || url.length > 2000) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password || u.port || !u.hostname.includes('.')
      || /^[\d.]+$/.test(u.hostname) || u.hostname.includes(':')) return null;
    return u.toString();
  } catch { return null; }
}

/**
 * Decisiones válidas (mismas reglas que el servidor, 0018/0019):
 * - {valor:'no'}: ausencia comprobada expresamente.
 * - {valor:'si', url}: enlace directo comprobado.
 * - {valor:'si', url, tipo:'busqueda'}: búsqueda pública de Maps confirmada (solo Google Business).
 * - {valor:'si'}: presencia confirmada sin copiar el enlace.
 * Un «sí» con un enlace inválido se descarta (nunca se rebaja a «sí sin enlace»).
 */
export function decisionesDigitalValidas(dato: unknown): DecisionesDigitalRegistro {
  if (!dato || typeof dato !== 'object' || Array.isArray(dato)) return {};
  const out: DecisionesDigitalRegistro = {};
  for (const campo of CAMPOS_DIGITAL_REGISTRO) {
    const d = (dato as Record<string, unknown>)[campo] as Partial<DecisionDigitalRegistro> | undefined;
    if (!d || (d.valor !== 'si' && d.valor !== 'no')) continue;
    if (d.valor === 'no') { out[campo] = { valor: 'no' }; continue; }
    if (d.url === undefined) { out[campo] = { valor: 'si' }; continue; }
    const url = urlPublicaSegura(d.url);
    if (!url) continue;
    if (d.tipo === 'busqueda') {
      if (campo === 'googleBusiness' && url.startsWith(PREFIJO_BUSQUEDA_MAPS)) out[campo] = { valor: 'si', url, tipo: 'busqueda' };
      continue;
    }
    out[campo] = { valor: 'si', url };
  }
  return out;
}

/** Texto legible de una decisión oficial (pantalla y exportaciones). */
export function textoDecisionDigital(d?: DecisionDigitalRegistro): string {
  if (!d) return '';
  if (d.valor === 'no') return 'No tiene';
  if (!d.url) return 'Sí (sin enlace)';
  return esBusquedaMaps(d) ? `Sí · búsqueda en Maps confirmada: ${d.url}` : d.url;
}

/** Decisiones que exigen la 0019 en el servidor («sí» sin enlace o búsqueda marcada). */
export const requiereV2 = (d: DecisionDigitalRegistro) => d.valor === 'si' && (!d.url || d.tipo === 'busqueda');

export function progresoDigitalRegistro(r?: Pick<RevisionDigitalRegistro, 'decisiones'>) {
  const d = decisionesDigitalValidas(r?.decisiones);
  const presenciasCompletas = Object.keys(d).length === CAMPOS_DIGITAL_REGISTRO.length;
  let guardados = Object.keys(d).length;
  let exigibles: number = CAMPOS_DIGITAL_REGISTRO.length;
  for (const campo of METRICAS_DIGITALES) {
    const padre = padreMetrica(campo);
    if (d[padre]?.valor !== 'si') continue;
    const estado = estadoMetrica(r?.decisiones ?? {}, campo);
    if (estado === 'no-aplica') continue;
    exigibles++;
    if (estado !== 'pendiente') guardados++;
  }
  return { guardados, exigibles, presenciasCompletas, completa: guardados === exigibles };
}

export const digitalRegistroCompleta = (r?: RevisionDigitalRegistro) => progresoDigitalRegistro(r).completa;

/** Revisión por fila: jamás deduce ausencia de un fallo ni incrementa el contador físico. */
export function prepararDigitalRegistros(db: BaseDatos, campanaId: string) {
  if (db.campanas[campanaId]?.anio !== 2026) return [];
  return auditarRevisionGeneral(db, campanaId).filas
    .filter(f => f.estado === 'ocupado' && !!f.nombre.trim())
    .map(f => {
      const revision = revisionDigitalRegistroVigente(db, f, campanaId);
      return { fila: f, revision, ...progresoDigitalRegistro(revision) };
    });
}
