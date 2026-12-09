import { LIMITE_ENTRADA_METRICA, METRICAS_DIGITALES, padreMetrica } from './metricasDigitalesRegistro';
import { progresoDigitalRegistro } from './revisionDigitalRegistros';
import type { CampoMetricaDigital, DecisionesOficialesDigitales } from './types';
import { leerBorradoresRadar, REDES_RADAR, type NegocioPiloto } from './radarDigitalIT1';
import {
  CAMPOS_RADAR, esCampo, fechaValida, huellaNegocio, perfilDesdeValor, trabajoVacio, urlCampo, webSegura,
  type CampoRadar, type DecisionCategoria, type DecisionRadar, type TrabajoRadar, type TrabajosRadar,
} from './radarInvestigacion';

const CLAVE_TRABAJO = 'ulit-censo-radar-trabajo-v2';
type BorradoresMetricasRadar = NonNullable<TrabajoRadar['metricas']>;

function decisionesValidas(dato: unknown): Partial<Record<CampoRadar, DecisionRadar>> {
  const res: Partial<Record<CampoRadar, DecisionRadar>> = {};
  if (!dato || typeof dato !== 'object' || Array.isArray(dato)) return res;
  for (const [campo, dec] of Object.entries(dato)) {
    if (!esCampo(campo) || !dec || typeof dec !== 'object') continue;
    const x = dec as DecisionRadar;
    if (x.valor !== 'si' && x.valor !== 'no') continue;
    const url = x.url === undefined ? undefined : urlCampo(campo, x.url);
    if (x.url !== undefined && !url) continue;
    const busqueda = x.tipo === 'busqueda' && campo === 'googleBusiness' && !!url?.startsWith('https://www.google.com/maps/search/');
    res[campo] = { valor: x.valor, ...(url ? { url } : {}), ...(busqueda ? { tipo: 'busqueda' as const } : {}),
      fecha: fechaValida(x.fecha) ? x.fecha : '', ...(x.manual ? { manual: true } : {}) };
  }
  return res;
}

function metricasValidas(dato: unknown): BorradoresMetricasRadar {
  if (!dato || typeof dato !== 'object' || Array.isArray(dato)) return {};
  const res: BorradoresMetricasRadar = {};
  for (const campo of METRICAS_DIGITALES) {
    const d = (dato as BorradoresMetricasRadar)[campo];
    if (typeof d?.entrada !== 'string' || !d.entrada.length || d.entrada.length > LIMITE_ENTRADA_METRICA) continue;
    res[campo] = { entrada: d.entrada, fecha: fechaValida(d.fecha) ? d.fecha : '' };
  }
  return res;
}

function trabajoValido(dato: unknown): TrabajoRadar | null {
  if (!dato || typeof dato !== 'object' || Array.isArray(dato)) return null;
  const d = dato as Partial<TrabajoRadar>;
  const t = trabajoVacio();
  t.decisiones = decisionesValidas(d.decisiones);
  const metricas = metricasValidas(d.metricas);
  const metricasPorReconfirmar = metricasValidas(d.metricasPorReconfirmar);
  if (Object.keys(metricas).length) t.metricas = metricas;
  if (Object.keys(metricasPorReconfirmar).length) t.metricasPorReconfirmar = metricasPorReconfirmar;
  const reconfirmar = decisionesValidas(d.porReconfirmar);
  if (Object.keys(reconfirmar).length) t.porReconfirmar = reconfirmar;
  if (Array.isArray(d.descartadas)) {
    t.descartadas = d.descartadas.filter((k): k is string => typeof k === 'string' && k.length < 600
      && esCampo(k.split('|')[0])).slice(0, 200);
  }
  for (const [campo, url] of Object.entries(d.manuales ?? {})) {
    const limpia = esCampo(campo) ? urlCampo(campo, url) : null;
    if (limpia && esCampo(campo)) t.manuales[campo] = limpia;
  }
  const cat = d.categoria as Partial<DecisionCategoria> | undefined;
  if (cat && (cat.valor === 'si' || cat.valor === 'no') && typeof cat.id === 'string' && typeof cat.etiqueta === 'string') {
    t.categoria = { valor: cat.valor, id: cat.id.slice(0, 120), etiqueta: cat.etiqueta.slice(0, 200), fecha: fechaValida(cat.fecha) ? cat.fecha! : '' };
  }
  t.estado = d.estado === 'revisado' ? 'revisado' : 'pendiente';
  t.actualizado = fechaValida(d.actualizado) ? d.actualizado! : '';
  if (typeof d.huella === 'string' && d.huella.length <= 600) t.huella = d.huella;
  return t;
}

/** Rectificación oficial mínima (campo y fecha del servidor) para detectar borradores superados. */
export interface RectificacionRadar { campo: string; fecha: string }
const msFecha = (f: string | undefined) => (f && fechaValida(f) ? Date.parse(f) : 0);
/** Última rectificación oficial de cada campo (ms). */
function ultimaRectificacion(rects: readonly RectificacionRadar[] | undefined): Map<string, number> {
  const res = new Map<string, number>();
  for (const r of rects ?? []) res.set(r.campo, Math.max(res.get(r.campo) ?? 0, msFecha(r.fecha) || 8.64e15 - 1));
  return res;
}

function ultimaRectificacionMetrica(campo: CampoMetricaDigital, ultima: Map<string, number>): number {
  return Math.max(ultima.get(campo) ?? 0, ultima.get(padreMetrica(campo)) ?? 0,
    campo === 'respondeResenas' ? ultima.get('numResenas') ?? 0 : 0);
}

/**
 * Borrador que se puede usar para el negocio con esta huella, o `undefined` si pertenece a otro ocupante.
 * - Sin huella (anterior a la comprobación de identidad): sus decisiones se CONSERVAN en `porReconfirmar`
 *   y no se pueden oficializar hasta que una persona las reconfirme para este negocio.
 * - Decisiones con fecha igual o anterior a una rectificación oficial de ese campo (p. ej. un borrador de otro
 *   navegador o una copia importada): también pasan a `porReconfirmar`; nunca reaparecen por sí solas.
 * Es una función pura: no modifica el borrador guardado.
 */
export function borradorAplicable(t: TrabajoRadar | undefined, huella: string | undefined,
  rects?: readonly RectificacionRadar[]): TrabajoRadar | undefined {
  if (!t) return undefined;
  if (t.huella && huella && t.huella !== huella) return undefined;
  const legado = !t.huella && !!huella;
  const decisiones: TrabajoRadar['decisiones'] = {};
  const porReconfirmar: TrabajoRadar['decisiones'] = { ...t.porReconfirmar };
  const ultima = ultimaRectificacion(rects);
  for (const [campo, d] of Object.entries(t.decisiones) as [CampoRadar, DecisionRadar][]) {
    const fechaRectificacion = ultima.get(campo);
    const superada = fechaRectificacion !== undefined && msFecha(d.fecha) <= fechaRectificacion;
    if (legado || superada) porReconfirmar[campo] = d; else decisiones[campo] = d;
  }
  const metricas: BorradoresMetricasRadar = {};
  const metricasPorReconfirmar = { ...t.metricasPorReconfirmar };
  for (const campo of METRICAS_DIGITALES) {
    const d = t.metricas?.[campo];
    if (!d) continue;
    const rectificacion = ultimaRectificacionMetrica(campo, ultima);
    if (!t.huella || !huella || (rectificacion && msFecha(d.fecha) <= rectificacion)) metricasPorReconfirmar[campo] = d;
    else metricas[campo] = d;
  }
  const hayMetricas = Object.keys(metricasPorReconfirmar).length > 0;
  const hay = Object.keys(porReconfirmar).length > 0;
  const { porReconfirmar: _omitido, metricas: _metricas, metricasPorReconfirmar: _porReconfirmar, ...resto } = t;
  return { ...resto, decisiones, ...(hay ? { porReconfirmar } : {}),
    ...(Object.keys(metricas).length ? { metricas } : {}), ...(hayMetricas ? { metricasPorReconfirmar } : {}),
    // Un «revisado» heredado sin comprobar identidad no cuenta como revisado.
    estado: legado && (hay || hayMetricas) ? 'pendiente' : t.estado };
}

/** Borrador aplicable a este negocio (misma identidad), con lo dudoso apartado en `porReconfirmar`. */
export function trabajoDe(trabajos: TrabajosRadar, n: NegocioPiloto, rects?: readonly RectificacionRadar[]): TrabajoRadar | undefined {
  return borradorAplicable(trabajos[n.id], huellaNegocio(n), rects);
}

/**
 * Acción humana explícita: pasa lo conservado a decisiones del borrador (sin pisar decisiones actuales).
 * La fecha nueva es posterior a la última rectificación, para que no vuelva a quedar superada.
 */
export function reconfirmarBorrador(t: TrabajoRadar, ahora: string, rects?: readonly RectificacionRadar[]): TrabajoRadar {
  const ultima = ultimaRectificacion(rects);
  const decisiones = { ...t.decisiones };
  for (const [campo, d] of Object.entries(t.porReconfirmar ?? {}) as [CampoRadar, DecisionRadar][]) {
    if (decisiones[campo]) continue;
    const ms = Math.max(msFecha(ahora), (ultima.get(campo) ?? 0) + 1);
    decisiones[campo] = { ...d, fecha: new Date(Math.min(ms, 8.64e15)).toISOString() };
  }
  const metricas = { ...t.metricas };
  for (const campo of METRICAS_DIGITALES) {
    const d = t.metricasPorReconfirmar?.[campo];
    if (!d || metricas[campo]) continue;
    const ms = Math.max(msFecha(ahora), ultimaRectificacionMetrica(campo, ultima) + 1);
    metricas[campo] = { ...d, fecha: new Date(Math.min(ms, 8.64e15)).toISOString() };
  }
  const { porReconfirmar: _omitido, metricasPorReconfirmar: _metricas, ...resto } = t;
  return { ...resto, decisiones, ...(Object.keys(metricas).length ? { metricas } : {}), estado: 'pendiente' };
}
export function trabajosDesdeTexto(raw: string | null): TrabajosRadar {
  if (!raw || raw.length > 1_000_000) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const res: TrabajosRadar = {};
    for (const [id, dato] of Object.entries(parsed).slice(0, 2000)) {
      const t = trabajoValido(dato);
      if (t && id.length < 200) res[id] = t;
    }
    return res;
  } catch { return {}; }
}

/** Convierte el borrador del piloto anterior: lo validado pasa a decisión; lo aportado, a pendiente. */
export function migrarBorradoresV1(campanaId: string): TrabajosRadar {
  const res: TrabajosRadar = {};
  for (const [id, b] of Object.entries(leerBorradoresRadar(campanaId))) {
    const t = trabajoVacio();
    const fecha = b.actualizado || new Date().toISOString();
    const web = webSegura(b.hallazgo?.urlFinal ?? b.sitioWeb);
    if (b.webValidada && web) t.decisiones.web = { valor: 'si', url: web, fecha };
    else if (web) t.manuales.web = web;
    for (const red of REDES_RADAR) {
      const url = perfilDesdeValor(red, b.perfilesManuales?.[red] || b.hallazgo?.redes[red]);
      if (!url) continue;
      if (b.redesValidadas[red]) t.decisiones[red] = { valor: 'si', url, fecha };
      else t.manuales[red] = url;
    }
    if (b.ventaOnline !== 'pendiente') {
      t.decisiones.ventaOnline = { valor: b.ventaOnline, ...(b.ventaOnline === 'si' && web ? { url: web } : {}), fecha };
    }
    t.estado = b.estado;
    t.actualizado = b.actualizado;
    res[id] = t;
  }
  return res;
}

export function leerTrabajos(campanaId: string): TrabajosRadar {
  try {
    const raw = localStorage.getItem(`${CLAVE_TRABAJO}:${campanaId}`);
    return raw ? trabajosDesdeTexto(raw) : migrarBorradoresV1(campanaId);
  } catch { return {}; }
}
export function guardarTrabajos(campanaId: string, t: TrabajosRadar): boolean {
  try {
    const raw = JSON.stringify(t);
    if (raw.length > 1_000_000) return false;
    localStorage.setItem(`${CLAVE_TRABAJO}:${campanaId}`, raw);
    return true;
  } catch { return false; }
}
/** Importación desde otro navegador: por cada negocio prevalece el trabajo más reciente. */
export function fusionarTrabajos(actuales: TrabajosRadar, importados: TrabajosRadar): TrabajosRadar {
  const res = { ...actuales };
  for (const [id, t] of Object.entries(importados)) {
    if (!res[id] || (Date.parse(t.actualizado) || 0) > (Date.parse(res[id].actualizado) || 0)) res[id] = t;
  }
  return res;
}

// ───────────────────────── Exportación ─────────────────────────

const celda = (v: string) => {
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** Decisiones oficiales vigentes por registro. */
export type OficialesRadar = Record<string, DecisionesOficialesDigitales>;
/**
 * CSV para revisar o integrar después: valor del Excel, decisión y evidencia.
 * Lo guardado en el censo prevalece sobre el borrador local; la columna «Guardado en censo» lo distingue.
 * El borrador de otro ocupante (huella distinta) no se exporta.
 */
export function csvRadar(negocios: NegocioPiloto[], trabajos: TrabajosRadar, oficiales: OficialesRadar = {},
  rectificaciones: Record<string, readonly RectificacionRadar[]> = {}): string {
  const cab = ['Fila', 'Nombre', 'Dirección', 'Investigación', 'Guardado en censo',
    ...CAMPOS_RADAR.flatMap((c) => [`${c.etiqueta} · Excel`, `${c.etiqueta} · Radar`, `${c.etiqueta} · Evidencia`]),
    'Categoría propuesta · Radar'];
  const sn = (v: string) => v.trim() === '1' ? 'Sí' : v.trim() === '0' ? 'No' : '';
  const filas = negocios.map((n) => {
    const t = trabajoDe(trabajos, n, rectificaciones[n.id]) ?? trabajoVacio();
    const of = oficiales[n.id] ?? {};
    const { guardados, exigibles, completa } = progresoDigitalRegistro({ decisiones: of });
    return [String(n.fila), n.nombre, `${n.direccion}, ${n.numero}`, t.estado === 'revisado' ? 'Revisada localmente' : 'Pendiente',
      guardados ? `${guardados}/${exigibles} · ${completa ? 'Completa' : 'Incompleta'}` : 'Sin guardar',
      ...CAMPOS_RADAR.flatMap((c) => {
        // Lo conservado sin reconfirmar se exporta como tal: nunca como decisión vigente.
        const reconfirmar = !of[c.clave] && !t.decisiones[c.clave] ? t.porReconfirmar?.[c.clave] : undefined;
        const d = of[c.clave] ?? t.decisiones[c.clave] ?? reconfirmar;
        const evidencia = !d || d.valor === 'no' ? '' : !d.url ? '(sin enlace)'
          : d.tipo === 'busqueda' ? `Búsqueda en Maps: ${d.url}` : d.url;
        const valor = d ? (d.valor === 'si' ? 'Sí' : 'No') : 'Sin comprobar';
        return [sn(n.datosExcel[c.clave]), reconfirmar ? `Por reconfirmar (${valor})` : valor, evidencia];
      }),
      t.categoria?.valor === 'si' ? t.categoria.etiqueta : ''];
  });
  return '\ufeff' + [cab, ...filas].map((f) => f.map(celda).join(';')).join('\r\n');
}
