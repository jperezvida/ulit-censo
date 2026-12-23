import type { BaseDatos } from './db';
import type { Id } from './types';
import { auditarRevisionGeneral, type FilaRevisionGeneral } from './revisionGeneral';
import { revisionesVigentes, valoresVigentesRegistro } from './exportacionRevisionGeneral';
import { decisionesDigitalValidas, digitalRegistroCompleta } from './revisionDigitalRegistros';
import { PERFIL_CENSO_27, type TipoEsperado } from './xlsx/perfilesImportacion';

/**
 * EXCEL FINAL de una campaña, para la aplicación y para Power BI: la hoja «Datos» lleva EXACTAMENTE
 * las 27 columnas del censo municipal (Medina 2025), en el mismo orden y con las mismas cabeceras
 * (incluidos los espacios finales de «Gr Comercio»). Sin Municipio, itinerario ni Orden Par.
 *
 * Una fila por cada fila censada de la campaña, con los valores vigentes (correcciones y revisiones de
 * Oficina de ESA campaña; nunca de otro año). No se inventa nada: lo que no consta queda en blanco.
 * Lo pendiente de revisar se lista en una hoja aparte, sin ensuciar «Datos».
 */
export const COLUMNAS_CENSO_FINAL: readonly string[] = PERFIL_CENSO_27.columnas.map((c) => c.cabecera);
const CLAVES_CENSO_FINAL: readonly string[] = PERFIL_CENSO_27.columnas.map((c) => c.clave);
export const TIPOS_CENSO_FINAL: readonly TipoEsperado[] = PERFIL_CENSO_27.columnas.map((c) => c.tipo);

export interface PendienteCensoFinal {
  /** Posición (desde 1) de la fila en la hoja «Datos», sin contar la cabecera. */
  filaDatos: number;
  itinerario: string;
  direccion: string;
  numero: string;
  nombre: string;
  motivos: string[];
}

export interface ExportacionCensoFinal {
  municipio: string;
  campana: string;
  anio: number;
  /** Valores por fila, en el orden de COLUMNAS_CENSO_FINAL. */
  filas: string[][];
  pendientes: PendienteCensoFinal[];
  resumen: {
    filas: number;
    vacios: number;
    ocupados: number;
    sinEstado: number;
    conPendientes: number;
    /** Filas sin local físico identificado: están en el Excel pero no se dibujan en el mapa. */
    sinLocal: number;
  };
}

const vacia = (municipio: string, campana: string, anio: number): ExportacionCensoFinal => ({
  municipio, campana, anio, filas: [], pendientes: [],
  resumen: { filas: 0, vacios: 0, ocupados: 0, sinEstado: 0, conPendientes: 0, sinLocal: 0 },
});

/** «Nº redes» es un dato calculado: se recalcula si Instagram, Facebook y Twitter constan como 0/1. */
function redes(v: Record<string, string>): string {
  const r = ['instagram', 'facebook', 'twitter'].map((k) => v[k]);
  return r.every((x) => x === '0' || x === '1') ? String(r.filter((x) => x === '1').length) : v.numRedes ?? '';
}

export function exportarCensoFinal(db: BaseDatos, campanaId: Id): ExportacionCensoFinal {
  const campana = db.campanas[campanaId];
  if (!campana) return vacia('', '', 0);
  const municipio = db.municipios[campana.municipioId]?.nombre ?? '';
  const operativa = campana.tipo !== 'historico-importado';
  const filas = auditarRevisionGeneral(db, campanaId, { todasLasImportaciones: true }).filas;
  if (!filas.length) return vacia(municipio, campana.nombre, campana.anio);

  // Registro → local (correspondencia de ESTA campaña), para avisar de duplicados y de filas sin mapa.
  const ids = new Set(filas.map((f) => f.id));
  const localDe = new Map<Id, Id>();
  const filasPorLocal = new Map<Id, number>();
  for (const v of Object.values(db.vinculos)) {
    if (v.origen.tipo !== 'registro' || !ids.has(v.origen.id) || !v.localId) continue;
    localDe.set(v.origen.id, v.localId);
    filasPorLocal.set(v.localId, (filasPorLocal.get(v.localId) ?? 0) + 1);
  }

  const salida = vacia(municipio, campana.nombre, campana.anio);
  filas.forEach((f: FilaRevisionGeneral, i) => {
    const rev = revisionesVigentes(db, f, campanaId);
    const v = valoresVigentesRegistro(f, CLAVES_CENSO_FINAL, rev.categoria, rev.franquicia, rev.digital);
    v.numRedes = redes(v);
    salida.filas.push(CLAVES_CENSO_FINAL.map((k) => v[k] ?? ''));

    const motivos = f.incidencias.map((x) => x.titulo);
    const local = localDe.get(f.id);
    if (local && (filasPorLocal.get(local) ?? 0) > 1) motivos.push('El mismo local aparece en varias filas');
    if (operativa && f.estado === 'ocupado') {
      if (rev.categoria?.estado !== 'aceptada' && rev.categoria?.estado !== 'corregida') motivos.push('Categoría sin revisar');
      if (rev.franquicia?.estado !== 'aceptada' && rev.franquicia?.estado !== 'corregida') motivos.push('Franquicia sin revisar');
      if (!digitalRegistroCompleta(rev.digital)) {
        motivos.push(`Redes y Google sin revisar (${Object.keys(decisionesDigitalValidas(rev.digital?.decisiones)).length} de 6)`);
      }
    }
    if (motivos.length) {
      salida.pendientes.push({ filaDatos: i + 1, itinerario: f.itinerario, direccion: f.direccion, numero: f.numero, nombre: f.nombre, motivos });
    }
    if (f.estado === 'vacio') salida.resumen.vacios++;
    else if (f.estado === 'ocupado') salida.resumen.ocupados++;
    else salida.resumen.sinEstado++;
    if (!local) salida.resumen.sinLocal++;
  });
  salida.resumen.filas = salida.filas.length;
  salida.resumen.conPendientes = salida.pendientes.length;
  return salida;
}
