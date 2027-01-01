/**
 * «A pie de calle»: lo que el equipo anota en la calle sobre la lista de la profase (precenso).
 *
 * Es una sesión autónoma por campaña e itinerario que se guarda en el propio móvil y se envía a la oficina
 * como archivo. Lleva una copia de la lista de la profase, así que no necesita conexión ni las fuentes abiertas.
 * Funciones puras: no escriben en el censo.
 */
import type { Id } from './types';
import { celdaCsv, textoNumero, type Precenso, type Situacion } from './precenso';
import { NODOS_2026 } from './taxonomy';
import { normalizar } from './text';

export const FORMATO_SESION = 'ulit-censo/a-pie-de-calle';
export type Lado = 'impar' | 'par' | 'sin-numero';

/** Un negocio o local de la lista de la profase. */
export interface ItemCalle {
  id: string;
  calleId: Id;
  lado: Lado;
  numero: number | null;
  /** «B» en el portal «6B». */
  sufijo?: string;
  nombre: string;
  categoria?: string;
  marca?: string;
  telefono?: string;
  situacion: Situacion;
  /** Del censo anterior: estaba vacío y su fachada. */
  previoVacio?: boolean;
  metrosPrevios?: number;
  dudoso?: boolean;
}

export interface Categoria { id: Id; nombre: string }

export type Resultado =
  | { tipo: 'esta' }
  | { tipo: 'otro'; nombre: string; categoria?: Categoria; telefono?: string }
  | { tipo: 'vacio'; fachadaM?: number; superficieM2?: number; refCatastral?: string }
  | { tipo: 'no-existe' };

export interface Correccion { nombre?: string; numero?: number | null; categoria?: Categoria }

export interface Marca { resultado: Resultado; correccion?: Correccion; nota?: string; fecha: string }

export interface DatosNuevo {
  calleId: Id;
  numero: number | null;
  tipo: 'negocio' | 'vacio';
  nombre?: string;
  categoria?: Categoria;
  telefono?: string;
  fachadaM?: number;
  superficieM2?: number;
  refCatastral?: string;
  nota?: string;
}
export interface Nuevo extends DatosNuevo { id: string; lado: Lado; fecha: string }

export interface CalleSesion { calleId: Id; nombre: string; acera: 'ambas' | 'par' | 'impar'; orden: number }

export interface SesionCalle {
  formato: typeof FORMATO_SESION;
  version: 1;
  campanaId: Id;
  itinerarioId: Id;
  codigo: string;
  municipio: string;
  campana: string;
  creado: string;
  actualizado: string;
  calles: CalleSesion[];
  items: ItemCalle[];
  marcas: Record<string, Marca>;
  nuevos: Nuevo[];
  callesTerminadas: Id[];
  /** Notas de la lista, por negocio. Aparte de las marcas, para que cambiar una marca no las borre. */
  notas?: Record<string, string>;
  /** Última vez que se envió o descargó el archivo para la oficina. */
  exportado?: string;
}

export const ladoDe = (n: number | null): Lado => (n === null ? 'sin-numero' : n % 2 === 0 ? 'par' : 'impar');

/** Crea la sesión de calle a partir de la lista de la profase. */
export function crearSesion(p: Precenso, campana: string, ahora: string): SesionCalle {
  return {
    formato: FORMATO_SESION, version: 1,
    campanaId: p.campanaId, itinerarioId: p.itinerarioId, codigo: p.codigo, municipio: p.municipio, campana,
    creado: ahora, actualizado: ahora,
    calles: p.ambito.calles.map((c, i) => ({ calleId: c.calleId, nombre: c.nombre, acera: c.acera, orden: i + 1 })),
    items: p.partidas.map((x) => ({
      id: x.id, calleId: x.calleId, lado: x.lado, numero: x.numero, ...(x.sufijo ? { sufijo: x.sufijo } : {}), nombre: x.nombre,
      ...(x.categoria ? { categoria: x.categoria } : {}),
      ...(x.marca ? { marca: x.marca } : {}),
      ...(x.telefono ? { telefono: x.telefono } : {}),
      situacion: x.situacion,
      ...(x.previo?.vacio ? { previoVacio: true } : {}),
      ...(x.previo?.metrosFachada ? { metrosPrevios: x.previo.metrosFachada } : {}),
      ...(x.confianza === 'baja' ? { dudoso: true } : {}),
    })),
    marcas: {}, nuevos: [], callesTerminadas: [],
  };
}

// ── Validación de lo que se escribe a mano ───────────────────────────────────────────────────────────

const texto = (s: string | undefined, max: number) => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  return t || undefined;
};
/** Número de portal: entero de 0 a 9999, o sin número. */
export function numeroValido(n: number | null | undefined): number | null {
  if (n === null || n === undefined || !Number.isFinite(n)) return null;
  const e = Math.round(n);
  return e >= 0 && e <= 9999 ? e : null;
}
/** Medidas: positivas y con un tope razonable; se redondean a décimas. */
const medida = (v: number | undefined, max: number) => (v !== undefined && Number.isFinite(v) && v > 0 && v <= max ? Math.round(v * 10) / 10 : undefined);
/** Teléfono: solo cifras, espacios, «+» y guiones. */
export function telefonoValido(t: string | undefined): string | undefined {
  const s = (t ?? '').replace(/[^\d+\s-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20);
  return /\d{6,}/.test(s.replace(/[\s-]/g, '')) ? s : undefined;
}
const refCatastralValida = (r: string | undefined) => {
  const s = (r ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 20);
  return s.length >= 7 ? s : undefined;
};
const categoriaValida = (c: Categoria | undefined) => (c && CATEGORIAS_POR_ID.has(c.id) ? { id: c.id, nombre: CATEGORIAS_POR_ID.get(c.id)! } : undefined);

function limpiarResultado(r: Resultado): Resultado | null {
  switch (r.tipo) {
    case 'esta': case 'no-existe': return { tipo: r.tipo };
    case 'otro': {
      const nombre = texto(r.nombre, 120);
      if (!nombre) return null;
      const categoria = categoriaValida(r.categoria);
      const telefono = telefonoValido(r.telefono);
      return { tipo: 'otro', nombre, ...(categoria ? { categoria } : {}), ...(telefono ? { telefono } : {}) };
    }
    case 'vacio': {
      const fachadaM = medida(r.fachadaM, 500);
      const superficieM2 = medida(r.superficieM2, 100000);
      const refCatastral = refCatastralValida(r.refCatastral);
      return { tipo: 'vacio', ...(fachadaM ? { fachadaM } : {}), ...(superficieM2 ? { superficieM2 } : {}), ...(refCatastral ? { refCatastral } : {}) };
    }
    default: return null;
  }
}

const tocar = (s: SesionCalle, ahora: string, cambio: Partial<SesionCalle>): SesionCalle => ({ ...s, ...cambio, actualizado: ahora });

// ── Operaciones ──────────────────────────────────────────────────────────────────────────────────────

/** Anota qué hay en la calle para un negocio de la lista. Conserva la corrección y la nota previas. */
export function marcar(s: SesionCalle, itemId: string, r: Resultado, ahora: string): SesionCalle {
  if (!s.items.some((x) => x.id === itemId)) return s;
  const resultado = limpiarResultado(r);
  if (!resultado) return s;
  const previa = s.marcas[itemId];
  const correccion = resultado.tipo === 'esta' ? previa?.correccion : undefined;
  return tocar(s, ahora, { marcas: { ...s.marcas, [itemId]: { resultado, ...(correccion ? { correccion } : {}), ...(previa?.nota ? { nota: previa.nota } : {}), fecha: ahora } } });
}

export const notaDe = (s: SesionCalle, itemId: string): string | undefined => s.notas?.[itemId] ?? s.marcas[itemId]?.nota;

/** Guarda (o borra, si queda vacía) la nota de un negocio de la lista, esté o no revisado. */
export function anotar(s: SesionCalle, itemId: string, nota: string, ahora: string): SesionCalle {
  if (!s.items.some((x) => x.id === itemId) || (notaDe(s, itemId) ?? '') === (texto(nota, 300) ?? '')) return s;
  return tocar(s, ahora, { notas: { ...s.notas, [itemId]: texto(nota, 300) ?? '' } });
}

/** Vuelve a dejar un negocio como pendiente. */
export function desmarcar(s: SesionCalle, itemId: string, ahora: string): SesionCalle {
  if (!s.marcas[itemId]) return s;
  const { [itemId]: _quitada, ...resto } = s.marcas;
  return tocar(s, ahora, { marcas: resto });
}

/** Corrige los datos de un negocio que sí está (nombre, número o categoría). */
export function corregir(s: SesionCalle, itemId: string, c: Correccion, ahora: string, nota?: string): SesionCalle {
  const it = s.items.find((x) => x.id === itemId);
  if (!it) return s;
  const nombre = texto(c.nombre, 120);
  const numero = c.numero === undefined ? undefined : numeroValido(c.numero);
  const categoria = categoriaValida(c.categoria);
  const correccion: Correccion = {
    ...(nombre && nombre !== it.nombre ? { nombre } : {}),
    ...(numero !== undefined && numero !== it.numero ? { numero } : {}),
    ...(categoria ? { categoria } : {}),
  };
  const n = texto(nota, 300) ?? s.marcas[itemId]?.nota;
  const vacia = Object.keys(correccion).length === 0;
  return tocar(s, ahora, { marcas: { ...s.marcas, [itemId]: { resultado: { tipo: 'esta' }, ...(vacia ? {} : { correccion }), ...(n ? { nota: n } : {}), fecha: ahora } } });
}

let contador = 0;
const nuevoId = (ahora: string) => `n-${ahora.replace(/\D/g, '').slice(0, 14)}-${(++contador).toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/** Limpia los datos de un negocio o local nuevo. Devuelve null si falta algo imprescindible. */
export function limpiarNuevo(s: SesionCalle, d: DatosNuevo): DatosNuevo | null {
  if (!s.calles.some((c) => c.calleId === d.calleId)) return null;
  const numero = numeroValido(d.numero);
  const nombre = texto(d.nombre, 120);
  if (d.tipo === 'negocio' && !nombre) return null;
  const categoria = categoriaValida(d.categoria);
  const telefono = telefonoValido(d.telefono);
  const fachadaM = medida(d.fachadaM, 500);
  const superficieM2 = medida(d.superficieM2, 100000);
  const refCatastral = refCatastralValida(d.refCatastral);
  const nota = texto(d.nota, 300);
  return {
    calleId: d.calleId, numero, tipo: d.tipo,
    ...(nombre ? { nombre } : {}),
    ...(categoria && d.tipo === 'negocio' ? { categoria } : {}),
    ...(telefono && d.tipo === 'negocio' ? { telefono } : {}),
    ...(fachadaM ? { fachadaM } : {}),
    ...(superficieM2 ? { superficieM2 } : {}),
    ...(refCatastral ? { refCatastral } : {}),
    ...(nota ? { nota } : {}),
  };
}

export function anadirNuevo(s: SesionCalle, d: DatosNuevo, ahora: string): { sesion: SesionCalle; id?: string } {
  const limpio = limpiarNuevo(s, d);
  if (!limpio) return { sesion: s };
  const id = nuevoId(ahora);
  return { sesion: tocar(s, ahora, { nuevos: [...s.nuevos, { ...limpio, id, lado: ladoDe(limpio.numero), fecha: ahora }] }), id };
}

export function editarNuevo(s: SesionCalle, id: string, d: DatosNuevo, ahora: string): SesionCalle {
  const i = s.nuevos.findIndex((x) => x.id === id);
  const limpio = i >= 0 ? limpiarNuevo(s, d) : null;
  if (!limpio) return s;
  const nuevos = [...s.nuevos];
  nuevos[i] = { ...limpio, id, lado: ladoDe(limpio.numero), fecha: ahora };
  return tocar(s, ahora, { nuevos });
}

export function borrarNuevo(s: SesionCalle, id: string, ahora: string): SesionCalle {
  return s.nuevos.some((x) => x.id === id) ? tocar(s, ahora, { nuevos: s.nuevos.filter((x) => x.id !== id) }) : s;
}

export function terminarCalle(s: SesionCalle, calleId: Id, terminada: boolean, ahora: string): SesionCalle {
  const ya = s.callesTerminadas.includes(calleId);
  if (ya === terminada) return s;
  return tocar(s, ahora, { callesTerminadas: terminada ? [...s.callesTerminadas, calleId] : s.callesTerminadas.filter((c) => c !== calleId) });
}

export const marcarExportado = (s: SesionCalle, ahora: string): SesionCalle => ({ ...s, exportado: ahora });

// ── Consultas ────────────────────────────────────────────────────────────────────────────────────────

export function progreso(s: SesionCalle, calleId?: Id) {
  const items = calleId ? s.items.filter((x) => x.calleId === calleId) : s.items;
  const revisados = items.filter((x) => s.marcas[x.id]).length;
  const nuevos = (calleId ? s.nuevos.filter((x) => x.calleId === calleId) : s.nuevos).length;
  const cuenta = { esta: 0, otro: 0, vacio: 0, 'no-existe': 0 } as Record<Resultado['tipo'], number>;
  for (const x of items) { const m = s.marcas[x.id]; if (m) cuenta[m.resultado.tipo]++; }
  return { total: items.length, revisados, pendientes: items.length - revisados, nuevos, ...cuenta };
}

/** Lados que tiene una calle según su acera planificada (y «sin número» si hay alguno). */
export function ladosDe(s: SesionCalle, calleId: Id): Lado[] {
  const c = s.calles.find((x) => x.calleId === calleId);
  const base: Lado[] = c?.acera === 'par' ? ['par'] : c?.acera === 'impar' ? ['impar'] : ['impar', 'par'];
  // También la acera de cualquier anotación: un nº par apuntado en una calle «solo impares» debe verse.
  const presentes = new Set<Lado>(s.nuevos.filter((x) => x.calleId === calleId).map((x) => x.lado));
  for (const it of s.items) {
    if (it.calleId !== calleId) continue;
    const c2 = s.marcas[it.id]?.correccion;
    presentes.add(c2?.numero !== undefined ? ladoDe(c2.numero) : it.lado);
  }
  return (['impar', 'par', 'sin-numero'] as Lado[]).filter((l) => base.includes(l) || presentes.has(l));
}

export type Fila = { clase: 'item'; item: ItemCalle; marca?: Marca; numero: number | null } | { clase: 'nuevo'; nuevo: Nuevo; numero: number | null };

/** Lista ordenada por número de una acera: negocios de la profase y nuevos anotados, juntos. */
export function filasDe(s: SesionCalle, calleId: Id, lado: Lado): Fila[] {
  const filas: Fila[] = [];
  for (const item of s.items) {
    if (item.calleId !== calleId) continue;
    const marca = s.marcas[item.id];
    const numero = marca?.correccion?.numero !== undefined ? marca.correccion.numero : item.numero;
    if (ladoDe(numero) !== lado) continue;
    filas.push({ clase: 'item', item, ...(marca ? { marca } : {}), numero });
  }
  for (const nuevo of s.nuevos) if (nuevo.calleId === calleId && nuevo.lado === lado) filas.push({ clase: 'nuevo', nuevo, numero: nuevo.numero });
  return filas.sort(ORDEN_FILAS);
}

const ORDEN_FILAS = (a: Fila, b: Fila) => (a.numero ?? 1e6) - (b.numero ?? 1e6) || (a.clase === b.clase ? 0 : a.clase === 'item' ? -1 : 1);

/** Listado completo de la calle (impares, pares y sin número mezclados), ordenado por número. */
export function filasCalle(s: SesionCalle, calleId: Id): Fila[] {
  return (['impar', 'par', 'sin-numero'] as Lado[]).flatMap((l) => filasDe(s, calleId, l)).sort(ORDEN_FILAS);
}

/**
 * Número propuesto para lo siguiente que se anote: el último anotado o marcado + 2, en esa acera
 * (o, con «todos», en cualquiera de las dos).
 */
export function numeroSugerido(s: SesionCalle, calleId: Id, lado: Lado | 'todos'): number | null {
  if (lado === 'sin-numero') return null;
  const ultimo = [
    ...s.nuevos.filter((x) => x.calleId === calleId).map((x) => ({ f: x.fecha, n: x.numero })),
    ...s.items.filter((x) => x.calleId === calleId && s.marcas[x.id]).map((x) => ({ f: s.marcas[x.id].fecha, n: s.marcas[x.id].correccion?.numero ?? x.numero })),
  ].filter((x) => x.n !== null && (lado === 'todos' || ladoDe(x.n) === lado)).sort((a, b) => b.f.localeCompare(a.f))[0];
  if (ultimo?.n !== undefined && ultimo.n !== null) return ultimo.n + 2;
  return lado === 'par' ? 2 : 1;
}

export interface Encontrado {
  /** Identificador de la tarjeta (partida o anotación nueva). */
  clave: string;
  calleId: Id;
  calle: string;
  numero: number | null;
  nombre: string;
  estado: 'pendiente' | Resultado['tipo'] | 'nuevo' | 'nuevo-vacio';
}

const sinTildes = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Busca en todo el itinerario por nombre (actual, anterior, marca o categoría) o por número exacto.
 * Ordena por calle (en el orden del recorrido) y número.
 */
export function buscarEnSesion(s: SesionCalle, consulta: string, limite = 40): Encontrado[] {
  const q = sinTildes(consulta).trim();
  if (!q) return [];
  const numero = /^\d+$/.test(q) ? Number(q) : null;
  const palabras = q.split(/\s+/);
  const encaja = (num: number | null, textos: (string | undefined)[]) => numero !== null
    ? num === numero
    : palabras.every((p) => textos.some((t) => t && sinTildes(t).includes(p)));
  const orden = new Map(s.calles.map((c) => [c.calleId, c.orden]));
  const nombreCalle = new Map(s.calles.map((c) => [c.calleId, c.nombre]));
  const res: (Encontrado & { o: number })[] = [];
  for (const it of s.items) {
    const m = s.marcas[it.id];
    const num = m?.correccion?.numero !== undefined ? m.correccion.numero : it.numero;
    const otro = m?.resultado.tipo === 'otro' ? m.resultado : undefined;
    const nombre = otro?.nombre || m?.correccion?.nombre || it.nombre;
    if (!encaja(num, [nombre, it.nombre, it.marca, it.categoria, m?.correccion?.categoria?.nombre, otro?.categoria?.nombre])) continue;
    res.push({ clave: it.id, calleId: it.calleId, calle: nombreCalle.get(it.calleId) ?? '', numero: num, nombre, estado: m ? m.resultado.tipo : 'pendiente', o: orden.get(it.calleId) ?? 0 });
  }
  for (const n of s.nuevos) {
    const nombre = n.tipo === 'vacio' ? 'Local vacío' : n.nombre ?? '';
    if (!encaja(n.numero, [nombre, n.categoria?.nombre, n.refCatastral])) continue;
    res.push({ clave: n.id, calleId: n.calleId, calle: nombreCalle.get(n.calleId) ?? '', numero: n.numero, nombre, estado: n.tipo === 'vacio' ? 'nuevo-vacio' : 'nuevo', o: orden.get(n.calleId) ?? 0 });
  }
  return res.sort((a, b) => a.o - b.o || (a.numero ?? 1e6) - (b.numero ?? 1e6)).slice(0, limite).map(({ o: _o, ...e }) => e);
}

// ── Categorías (clasificación 2026) ──────────────────────────────────────────────────────────────────

export interface GrupoCategoria { id: Id; nombre: string; subgrupos: Categoria[] }
const NODOS = NODOS_2026;
const CATEGORIAS_POR_ID = new Map<Id, string>(NODOS.filter((n) => n.nivel >= 2).map((n) => [n.id, n.nombre]));

/** Grupos grandes para elegir con un toque: los de comercio (nivel 2) y Hostelería y Servicios (nivel 1). */
export const GRUPOS_CATEGORIA: GrupoCategoria[] = (() => {
  const hijos = (id: Id) => NODOS.filter((n) => n.padreId === id);
  const grupos: GrupoCategoria[] = [];
  for (const g1 of NODOS.filter((n) => n.nivel === 1)) {
    const n2 = hijos(g1.id).filter((n) => n.nivel === 2);
    if (n2.length) for (const g2 of n2) grupos.push({ id: g2.id, nombre: g2.nombre, subgrupos: hijos(g2.id).filter((n) => n.nivel === 3).map((n) => ({ id: n.id, nombre: n.nombre })) });
    else grupos.push({ id: g1.id, nombre: g1.nombre, subgrupos: hijos(g1.id).filter((n) => n.nivel === 3).map((n) => ({ id: n.id, nombre: n.nombre })) });
  }
  return grupos;
})();
for (const g of GRUPOS_CATEGORIA) if (!CATEGORIAS_POR_ID.has(g.id)) CATEGORIAS_POR_ID.set(g.id, g.nombre);

/** Busca categorías (subgrupos y actividades) por texto, sin tildes. */
export function buscarCategorias(q: string, max = 12): Categoria[] {
  const t = normalizar(q);
  if (t.length < 2) return [];
  return NODOS.filter((n) => n.nivel >= 3 && normalizar(n.nombre).includes(t)).slice(0, max).map((n) => ({ id: n.id, nombre: n.nombre }));
}

// ── Archivo para la oficina ──────────────────────────────────────────────────────────────────────────

export const RESULTADO_TXT: Record<Resultado['tipo'], string> = { esta: 'Está', otro: 'Ahora es otro negocio', vacio: 'Local vacío', 'no-existe': 'No existe' };

export function csvSesion(s: SesionCalle): string {
  const calles = new Map(s.calles.map((c) => [c.calleId, c.nombre]));
  const cab = ['Calle', 'Acera', 'Nº', 'Origen', 'Nombre previsto', 'Resultado', 'Nombre en calle', 'Categoría', 'Teléfono', 'Fachada (m)', 'Superficie (m²)', 'Ref. catastral', 'Nota', 'Anotado'];
  const lado = (l: Lado) => (l === 'sin-numero' ? 'Sin número' : l === 'par' ? 'Par' : 'Impar');
  const filas: (string | number | undefined)[][] = [];
  for (const x of s.items) {
    const m = s.marcas[x.id];
    const r = m?.resultado;
    const numero = m?.correccion?.numero !== undefined ? m.correccion.numero : x.numero;
    filas.push([
      calles.get(x.calleId), lado(ladoDe(numero)), textoNumero({ numero, sufijo: m?.correccion?.numero !== undefined ? undefined : x.sufijo }), 'Profase', x.nombre, r ? RESULTADO_TXT[r.tipo] : 'Sin revisar',
      r?.tipo === 'otro' ? r.nombre : r?.tipo === 'esta' ? (m?.correccion?.nombre ?? x.nombre) : '',
      r?.tipo === 'otro' ? r.categoria?.nombre : r?.tipo === 'esta' ? (m?.correccion?.categoria?.nombre ?? x.categoria) : '',
      r?.tipo === 'otro' ? r.telefono : '',
      r?.tipo === 'vacio' ? r.fachadaM : undefined, r?.tipo === 'vacio' ? r.superficieM2 : undefined, r?.tipo === 'vacio' ? r.refCatastral : '',
      notaDe(s, x.id), m?.fecha,
    ]);
  }
  for (const n of s.nuevos) {
    filas.push([
      calles.get(n.calleId), lado(n.lado), textoNumero({ numero: n.numero }), 'Nuevo en calle', '', n.tipo === 'vacio' ? 'Local vacío' : 'Negocio nuevo',
      n.nombre, n.categoria?.nombre, n.telefono, n.fachadaM, n.superficieM2, n.refCatastral, n.nota, n.fecha,
    ]);
  }
  return '\uFEFF' + [cab, ...filas].map((f) => f.map((v) => celdaCsv(v ?? undefined)).join(';')).join('\r\n') + '\r\n';
}

/** Lee un archivo de sesión (copia de seguridad). Comprueba la forma y que sea de esa campaña e itinerario. */
export function leerSesion(textoArchivo: string, esperado?: { campanaId: Id; itinerarioId: Id }): { ok: true; sesion: SesionCalle } | { ok: false; error: string } {
  let j: unknown;
  try { j = JSON.parse(textoArchivo); } catch { return { ok: false, error: 'El archivo no es un JSON válido.' }; }
  const s = j as Partial<SesionCalle>;
  if (!s || typeof s !== 'object' || s.formato !== FORMATO_SESION || s.version !== 1) return { ok: false, error: 'El archivo no es una sesión «A pie de calle» de ULIT.' };
  if (typeof s.campanaId !== 'string' || typeof s.itinerarioId !== 'string' || !Array.isArray(s.items) || !Array.isArray(s.calles) || !Array.isArray(s.nuevos) || typeof s.marcas !== 'object' || !s.marcas) {
    return { ok: false, error: 'Al archivo le faltan datos.' };
  }
  if (esperado && (s.campanaId !== esperado.campanaId || s.itinerarioId !== esperado.itinerarioId)) return { ok: false, error: 'El archivo es de otra campaña o de otro itinerario.' };
  if (s.notas !== undefined && (typeof s.notas !== 'object' || !s.notas || Object.values(s.notas).some((n) => typeof n !== 'string'))) return { ok: false, error: 'Al archivo le faltan datos.' };
  if (s.items.length > 20000 || s.nuevos.length > 20000) return { ok: false, error: 'El archivo es demasiado grande.' };
  return { ok: true, sesion: { ...(s as SesionCalle), callesTerminadas: Array.isArray(s.callesTerminadas) ? s.callesTerminadas : [] } };
}
