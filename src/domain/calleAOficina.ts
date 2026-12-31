import type { BaseDatos } from './db';
import type { DecisionesIncorporacion } from './incorporacion';
import type { Id, RegistroOrigen } from './types';
import { importacionesDeCampana } from './campanaOperativa';
import { censoTerminado, claseCampana } from './municipios';
import { ladoDe, notaDe, progreso, type ItemCalle, type SesionCalle } from './aPieDeCalle';
import { datoRevisionGeneral } from './revisionGeneral';
import { nivelesDe } from './taxonomy';
import { PERFIL_ITINERARIO_28 } from './xlsx/perfilesImportacion';
import type { HojaXlsx } from './xlsx/escribir';

/**
 * DE LA CALLE A OFICINA: lo anotado en el móvil se convierte en el mismo Excel de itinerario que ya entiende
 * la aplicación y entra por el mismo camino (mismas comprobaciones, mismo guardado, mismo formato final).
 *
 * Nada se inventa ni se hereda de otro año: la categoría solo consta si se eligió en la calle. Lo que el Excel
 * no tiene (nota, teléfono, superficie, catastro…) va en columnas adicionales, que se conservan en la fila.
 * Lo que «no existe» también se guarda, como fila excluida con su motivo.
 */
export const COLUMNAS_CALLE = ['Nota de la calle', 'Teléfono', 'Superficie (m²)', 'Ref. catastral', 'Nombre en la lista', 'Categoría en la lista'] as const;

/** Anotaciones de la calle que conserva una fila, para enseñarlas en Oficina. */
export function anotacionesDeCalle(r: RegistroOrigen | undefined): { titulo: string; valor: string }[] {
  return COLUMNAS_CALLE.flatMap((titulo) => {
    const valor = r?.adicionales?.[titulo] ? (r.datos[titulo] ?? '').trim() : '';
    return valor ? [{ titulo, valor }] : [];
  });
}

export function itinerarioEnOficina(db: BaseDatos, campanaId: Id, itinerarioId: Id): boolean {
  return importacionesDeCampana(db, campanaId).some((i) => i.c1!.itinerario!.id === itinerarioId);
}

/** Por qué no se puede pasar todavía a Oficina (o `null`). */
export function motivoNoEntregable(db: BaseDatos, s: SesionCalle): string | null {
  const c = db.campanas[s.campanaId];
  const it = db.itinerarios[s.itinerarioId];
  if (!c || !it || it.campanaId !== c.id) return 'Este trabajo de calle es de otro censo o de otro municipio.';
  if (claseCampana(c) !== 'operativa' || censoTerminado(c)) return `«${c.nombre}» está terminado: ya no admite trabajo de calle.`;
  if (itinerarioEnOficina(db, c.id, it.id)) return `${it.codigo} ya está en Oficina.`;
  const p = progreso(s);
  if (p.pendientes) return `Quedan ${p.pendientes} por revisar en la calle.`;
  if (!p.revisados && !p.nuevos) return 'No hay nada anotado.';
  return null;
}

/** CP de cada calle en el censo anterior, solo si es el mismo en todas sus filas. */
function cpPorCalle(db: BaseDatos, referenciaId?: Id): Map<Id, string> {
  const vistos = new Map<Id, Set<string>>();
  if (referenciaId) for (const o of Object.values(db.observaciones)) {
    const r = o.campanaId === referenciaId && o.registroId ? db.registros[o.registroId] : undefined;
    const cp = r ? datoRevisionGeneral(r, 'cp') : '';
    if (/^\d{5}$/.test(cp)) vistos.set(o.calleId, (vistos.get(o.calleId) ?? new Set()).add(cp));
  }
  return new Map([...vistos].flatMap(([id, cps]) => (cps.size === 1 ? [[id, [...cps][0]] as const] : [])));
}

const estabaVacio = (x: ItemCalle) => x.previoVacio || x.situacion === 'vacio-anterior' || x.situacion === 'posible-vacio';

type Celda = string | number | undefined;
interface FilaCalle { calleId: Id; orden: number; numero: number | null; celdas: Record<string, Celda>; noExiste?: boolean }

export interface CalleEnExcel { nombre: string; hoja: HojaXlsx; exclusiones: NonNullable<DecisionesIncorporacion['exclusiones']> }

export function excelDeCalle(db: BaseDatos, s: SesionCalle, porId: Id): CalleEnExcel {
  const calles = new Map(s.calles.map((c) => [c.calleId, c]));
  const cps = cpPorCalle(db, db.campanas[s.campanaId]?.campanaReferenciaId);
  const municipio = db.municipios[db.campanas[s.campanaId].municipioId]?.nombre ?? s.municipio;
  const base = (calleId: Id, numero: number | null, sufijo: string | undefined, fecha: string): Record<string, Celda> => ({
    fecha: fecha.slice(0, 10), municipio, itinerario: Number(s.codigo.replace(/\D/g, '')) || undefined, cp: cps.get(calleId),
    direccion: db.calles[calleId]?.nombre ?? calles.get(calleId)?.nombre, numero: numero === null ? 'S/N' : `${numero}${sufijo ?? ''}`,
  });
  const negocio = (nombre: string | undefined, categoriaId?: Id): Record<string, Celda> => {
    const n = nivelesDe(categoriaId);
    return { vacio: 0, nombre, grupoActividad: n.grupo?.nombre, grupoComercio: n.grupoComercio?.nombre, subgrupo: n.subgrupo?.nombre, actividad: n.actividad?.nombre };
  };
  const filas: FilaCalle[] = [];
  for (const x of s.items) {
    const m = s.marcas[x.id];
    if (!m) continue;
    const r = m.resultado;
    const c = m.correccion;
    const corregido = c?.numero !== undefined;
    const numero = corregido ? c!.numero! : x.numero;
    const sigueVacio = r.tipo === 'esta' && estabaVacio(x) && !c?.nombre;
    const nombre = r.tipo === 'otro' ? r.nombre : c?.nombre ?? x.nombre;
    filas.push({
      calleId: x.calleId, orden: calles.get(x.calleId)?.orden ?? 0, numero, ...(r.tipo === 'no-existe' ? { noExiste: true } : {}),
      celdas: {
        ...base(x.calleId, numero, corregido ? undefined : x.sufijo, m.fecha),
        ...(r.tipo === 'vacio' ? { vacio: 1, fachada: r.fachadaM }
          : sigueVacio || (r.tipo === 'no-existe' && estabaVacio(x)) ? { vacio: 1, fachada: x.metrosPrevios }
            : negocio(nombre, r.tipo === 'otro' ? r.categoria?.id : c?.categoria?.id)),
        'Nota de la calle': notaDe(s, x.id),
        'Teléfono': r.tipo === 'otro' ? r.telefono : undefined,
        'Superficie (m²)': r.tipo === 'vacio' ? r.superficieM2 : undefined,
        'Ref. catastral': r.tipo === 'vacio' ? r.refCatastral : undefined,
        'Nombre en la lista': !estabaVacio(x) && (r.tipo === 'vacio' || nombre !== x.nombre) ? x.nombre : undefined,
        'Categoría en la lista': r.tipo === 'esta' && !estabaVacio(x) ? x.categoria : undefined,
      },
    });
  }
  for (const n of s.nuevos) filas.push({
    calleId: n.calleId, orden: calles.get(n.calleId)?.orden ?? 0, numero: n.numero,
    celdas: {
      ...base(n.calleId, n.numero, undefined, n.fecha),
      ...(n.tipo === 'vacio' ? { vacio: 1, fachada: n.fachadaM } : negocio(n.nombre, n.categoria?.id)),
      'Nota de la calle': n.nota, 'Teléfono': n.telefono, 'Superficie (m²)': n.superficieM2, 'Ref. catastral': n.refCatastral,
    },
  });
  const lado = (n: number | null) => ['impar', 'par', 'sin-numero'].indexOf(ladoDe(n));
  filas.sort((a, b) => a.orden - b.orden || lado(a.numero) - lado(b.numero) || (a.numero ?? 0) - (b.numero ?? 0));

  const TIPOS: Record<string, HojaXlsx['columnas'][number]['tipo']> = { fecha: 'fecha', itinerario: 'entero', vacio: 'entero', fachada: 'decimal' };
  const columnas = [...PERFIL_ITINERARIO_28.columnas.map((c) => ({ clave: c.clave, cabecera: c.cabecera })), ...COLUMNAS_CALLE.map((c) => ({ clave: c, cabecera: c }))];
  return {
    nombre: `${s.codigo} en la calle ${s.actualizado.slice(0, 10)}.xlsx`,
    hoja: {
      nombre: 'Datos',
      columnas: columnas.map((c) => ({ cabecera: c.cabecera, tipo: TIPOS[c.clave] ?? 'texto', ...(c.clave === 'fecha' ? { formato: 'dd/mm/yyyy' } : {}) })),
      filas: filas.map((f) => columnas.map((c) => f.celdas[c.clave])),
    },
    // La cabecera ocupa la fila 1 del Excel.
    exclusiones: filas.flatMap((f, i) => (f.noExiste ? [{ fila: i + 2, porId, fecha: String(f.celdas.fecha), motivo: 'Comprobado en la calle: no existe' }] : [])),
  };
}
