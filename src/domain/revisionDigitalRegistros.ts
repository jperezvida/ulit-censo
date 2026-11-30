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

export function decisionesDigitalValidas(dato: unknown): DecisionesDigitalRegistro {
  if (!dato || typeof dato !== 'object' || Array.isArray(dato)) return {};
  const out: DecisionesDigitalRegistro = {};
  for (const campo of CAMPOS_DIGITAL_REGISTRO) {
    const d = (dato as Record<string, unknown>)[campo] as Partial<DecisionDigitalRegistro> | undefined;
    if (!d || (d.valor !== 'si' && d.valor !== 'no')) continue;
    if (d.valor === 'no') { out[campo] = { valor: 'no' }; continue; }
    if (typeof d.url !== 'string' || d.url.length > 2000) continue;
    try {
      const u = new URL(d.url);
      if (u.protocol !== 'https:' || u.username || u.password || u.port || !u.hostname.includes('.')
        || /^[\d.]+$/.test(u.hostname) || u.hostname.includes(':')) continue; // nunca IP: solo dominios públicos
      out[campo] = { valor: 'si', url: u.toString() };
    } catch { /* sin enlace válido, no se oficializa */ }
  }
  return out;
}

export function digitalRegistroCompleta(r?: RevisionDigitalRegistro): boolean {
  const d = decisionesDigitalValidas(r?.decisiones);
  return CAMPOS_DIGITAL_REGISTRO.every(c => !!d[c]);
}

/** Revisión por fila: jamás deduce ausencia de un fallo ni incrementa el contador físico. */
export function prepararDigitalRegistros(db: BaseDatos, campanaId: string) {
  if (db.campanas[campanaId]?.anio !== 2026) return [];
  return auditarRevisionGeneral(db, campanaId).filas
    .filter(f => f.estado === 'ocupado' && !!f.nombre.trim())
    .map(f => {
      const revision = revisionDigitalRegistroVigente(db, f, campanaId);
      return { fila: f, revision, completa: digitalRegistroCompleta(revision) };
    });
}
