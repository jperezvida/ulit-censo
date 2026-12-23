import type { BaseDatos } from './db';
import type { CampoDigitalRegistro, RevisionCategoriaRegistro, RevisionFranquiciaRegistro, RevisionDigitalRegistro } from './types';
import { decisionesDigitalValidas, digitalRegistroCompleta, revisionDigitalRegistroVigente, textoDecisionDigital } from './revisionDigitalRegistros';
import { CLAVES_CATEGORIA } from './revisionCategoriaIT1';
import { auditarRevisionGeneral, datoRevisionGeneral, nombreEsMarcaDeVacio, type FilaRevisionGeneral } from './revisionGeneral';
import { PERFIL_ITINERARIO_28 } from './xlsx/perfilesImportacion';

/**
 * Salida de TRABAJO de los Excel 2026: una fila de salida por fila de importación confirmada.
 * NO representa locales únicos ni sustituye el censo consolidado tras conciliación.
 * El histórico, las celdas originales y las entidades vigentes no se reescriben.
 */
export const COLUMNAS_REVISION_GENERAL_2026 = [
  ...PERFIL_ITINERARIO_28.columnas.map((col) => col.cabecera),
  'ULIT · Registro origen',
  'ULIT · Archivo de origen',
  'ULIT · Fila del Excel',
  'ULIT · Itinerario',
  'ULIT · Estado de revisión',
  'ULIT · Incidencias pendientes',
  'ULIT · Campos corregidos',
  'ULIT · Fecha corrección',
  'ULIT · Responsable corrección',
  'ULIT · Motivo corrección',
  'ULIT · Revisión categoría',
  'ULIT · Fecha revisión categoría',
  'ULIT · Revisión franquicia',
  'ULIT · Fecha revisión franquicia',
  'ULIT · Revisión digital (6 campos)',
  'ULIT · Fecha revisión digital',
  'ULIT · Web confirmada',
  'ULIT · Ficha Google confirmada',
  'ULIT · Instagram confirmado',
  'ULIT · Facebook confirmado',
  'ULIT · X confirmado',
  'ULIT · Venta online confirmada',
] as const;

export interface ExportacionRevisionGeneral {
  columnas: readonly string[];
  filas: Record<string, string>[];
  resumen: {
    filas: number;
    vacios: number;
    ocupados: number;
    desconocidos: number;
    conIncidencias: number;
    conCorreccion: number;
    incidencias: number;
  };
}

/**
 * Valor vigente de cada campo de la fila (clave del perfil → texto), con la misma regla que el
 * Excel de trabajo: corrección supervisada, después revisiones de categoría, franquicia y digital
 * (solo para ocupados). Lo comparten el Excel de trabajo y el Excel final, para que no difieran.
 */
export function valoresVigentesRegistro(f: FilaRevisionGeneral, claves: readonly string[], categoria?: RevisionCategoriaRegistro, franquicia?: RevisionFranquiciaRegistro, digital?: RevisionDigitalRegistro): Record<string, string> {
  const valores = f.correccion?.valores;
  const digitales = decisionesDigitalValidas(digital?.decisiones);
  const salida: Record<string, string> = {};
  for (const clave of claves) {
    const efectivo = datoRevisionGeneral(f.registro, clave, valores);
    const decisionDigital = digitales[clave as CampoDigitalRegistro];
    const corregido = f.estado === 'ocupado' && decisionDigital ? (decisionDigital.valor === 'si' ? '1' : '0')
      : f.estado === 'ocupado' && clave === 'franquicia'
      && (franquicia?.estado === 'aceptada' || franquicia?.estado === 'corregida')
      ? (franquicia.respuesta === 'si' ? '1' : '0')
      : f.estado === 'ocupado' && !!categoria
        && (CLAVES_CATEGORIA as readonly string[]).includes(clave)
        ? categoria.valores[clave] ?? efectivo : efectivo;
    // «LV»/«VACÍO» no es un nombre de negocio. Su valor de origen permanece
    // disponible únicamente en el Excel importado, no en el censo de trabajo.
    salida[clave] = clave === 'nombre' && f.estado === 'vacio' && nombreEsMarcaDeVacio(corregido) ? '' : corregido;
  }
  return salida;
}

/** Revisiones de Oficina vigentes para una fila en ESTA campaña (nunca de otro año). */
export function revisionesVigentes(db: BaseDatos, fila: FilaRevisionGeneral, campanaId: string) {
  return {
    categoria: db.revisionesCategoriaRegistros?.[fila.id]?.campanaId === campanaId ? db.revisionesCategoriaRegistros[fila.id] : undefined,
    franquicia: db.revisionesFranquiciaRegistros?.[fila.id]?.campanaId === campanaId ? db.revisionesFranquiciaRegistros[fila.id] : undefined,
    digital: revisionDigitalRegistroVigente(db, fila, campanaId),
  };
}

function filaDeTrabajo(f: FilaRevisionGeneral, categoria?: RevisionCategoriaRegistro, franquicia?: RevisionFranquiciaRegistro, digital?: RevisionDigitalRegistro): Record<string, string> {
  const salida: Record<string, string> = {};
  const cambiados: string[] = [];
  const digitales = decisionesDigitalValidas(digital?.decisiones);
  const vigentes = valoresVigentesRegistro(f, PERFIL_ITINERARIO_28.columnas.map((c) => c.clave), categoria, franquicia, digital);
  for (const col of PERFIL_ITINERARIO_28.columnas) {
    const original = datoRevisionGeneral(f.registro, col.clave);
    const corregido = vigentes[col.clave];
    salida[col.cabecera] = corregido;
    if (corregido !== original) cambiados.push(col.cabecera);
  }
  salida['ULIT · Registro origen'] = f.id;
  salida['ULIT · Archivo de origen'] = f.archivo;
  salida['ULIT · Fila del Excel'] = String(f.registro.fila);
  salida['ULIT · Itinerario'] = f.itinerario;
  salida['ULIT · Estado de revisión'] =
    f.incidencias.length ? 'Con incidencias' : f.correccion ? 'Corregido; sin avisos automáticos' : 'Sin avisos automáticos';
  salida['ULIT · Incidencias pendientes'] = f.incidencias.map((i) => i.titulo).join(' | ');
  salida['ULIT · Campos corregidos'] = cambiados.join(' | ');
  salida['ULIT · Fecha corrección'] = f.correccion?.fecha ?? '';
  salida['ULIT · Responsable corrección'] = f.correccion?.porId ?? '';
  salida['ULIT · Motivo corrección'] = f.correccion?.motivo ?? '';
  salida['ULIT · Revisión categoría'] = f.estado !== 'ocupado' ? 'No aplica'
    : categoria?.estado === 'aceptada' ? 'Aceptada'
    : categoria?.estado === 'corregida' ? 'Corregida'
    : categoria?.estado === 'rechazada' ? 'Rechazada (pendiente)' : 'Pendiente de revisión';
  salida['ULIT · Fecha revisión categoría'] = categoria?.fecha ?? '';
  salida['ULIT · Revisión franquicia'] = f.estado !== 'ocupado' ? 'No aplica'
    : franquicia?.estado === 'aceptada' ? (franquicia.masiva ? 'Aceptada (confirmación masiva)' : 'Aceptada')
    : franquicia?.estado === 'corregida' ? 'Corregida'
    : franquicia?.estado === 'rechazada' ? 'Rechazada (pendiente)'
    : 'Pendiente de revisión';
  salida['ULIT · Fecha revisión franquicia'] = franquicia?.fecha ?? '';
  salida['ULIT · Revisión digital (6 campos)'] = f.estado !== 'ocupado' ? 'No aplica' : digitalRegistroCompleta(digital) ? '6 de 6 confirmados' : Object.keys(digitales).length + ' de 6 confirmados';
  salida['ULIT · Fecha revisión digital'] = digital?.fecha ?? '';
  const etiquetas = { web:'Web confirmada', googleBusiness:'Ficha Google confirmada', instagram:'Instagram confirmado', facebook:'Facebook confirmado', twitter:'X confirmado', ventaOnline:'Venta online confirmada' } as const;
  for (const campo of Object.keys(etiquetas) as CampoDigitalRegistro[]) {
    const d = digitales[campo];
    // Pendiente ≠ «No tiene» ≠ no aplica (local vacío): nunca una celda vacía ambigua.
    salida['ULIT · ' + etiquetas[campo]] = f.estado !== 'ocupado' ? 'No aplica' : d ? textoDecisionDigital(d) : 'Pendiente de comprobar';
  }
  return salida;
}

export function exportarRevisionGeneral(
  db: BaseDatos,
  campanaId: string,
  itinerarioId?: string,
): ExportacionRevisionGeneral {
  // Guardar el perímetro: la función no admite exportar otro año como si fuera 2026.
  if (db.campanas[campanaId]?.anio !== 2026) {
    return { columnas: COLUMNAS_REVISION_GENERAL_2026, filas: [],
      resumen: { filas: 0, vacios: 0, ocupados: 0, desconocidos: 0,
        conIncidencias: 0, conCorreccion: 0, incidencias: 0 } };
  }
  const auditadas = auditarRevisionGeneral(db, campanaId).filas
    .filter((f) => !itinerarioId || f.registro.itinerarioId === itinerarioId);
  return {
    columnas: COLUMNAS_REVISION_GENERAL_2026,
    filas: auditadas.map((fila) => {
      const r = revisionesVigentes(db, fila, campanaId);
      return filaDeTrabajo(fila, r.categoria, r.franquicia, r.digital);
    }),
    resumen: {
      filas: auditadas.length,
      vacios: auditadas.filter((f) => f.estado === 'vacio').length,
      ocupados: auditadas.filter((f) => f.estado === 'ocupado').length,
      desconocidos: auditadas.filter((f) => f.estado === 'desconocido').length,
      conIncidencias: auditadas.filter((f) => f.incidencias.length > 0).length,
      conCorreccion: auditadas.filter((f) => !!f.correccion).length,
      incidencias: auditadas.reduce((n, f) => n + f.incidencias.length, 0),
    },
  };
}

/**
 * CSV seguro para Excel: evita ejecutar fórmulas contenidas en campos importados
 * o en motivos de revisión. Añadir comilla simple solo a valores que comienzan
 * por caracteres de fórmula, tras espacios/control; los números normales se preservan.
 */
export function csvRevisionGeneral(exportacion: ExportacionRevisionGeneral): string {
  const campo = (valor: string): string => {
    const texto = /^[\s\u0000-\u001f]*[=+@\-\t\r\n]/.test(valor) ? `'${valor}` : valor;
    return `"${texto.replace(/"/g, '""')}"`;
  };
  return '\ufeff' + [
    exportacion.columnas.map(campo).join(';'),
    ...exportacion.filas.map((f) => exportacion.columnas.map((c) => campo(f[c] ?? '')).join(';')),
  ].join('\r\n');
}
