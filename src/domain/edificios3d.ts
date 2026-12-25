import type { LngLat } from './types';

/**
 * Vista 3D del mapa: edificios de la zona (contorno y plantas) y asignación de cada local a su edificio.
 *
 * - Los edificios son cartografía abierta (Overture: OSM e IGN), sin datos del censo. Donde no consta el
 *   número de plantas, la altura es **estimada** y solo sirve para dar volumen.
 * - La asignación es **de dibujo**: el local se pinta en el edificio más cercano a su posición (verificada,
 *   aproximada o simulada, ver `posiciones.ts`). No se guarda, ni crea o corrige coordenadas.
 * - Una pieza por local: si un edificio tiene varios, su planta se reparte entre ellos por cercanía, y ninguna
 *   pieza pasa de `MAX_PIEZA` metros (un local no pinta una nave entera). Es un reparto visual; no representa
 *   los metros reales de cada local.
 * - Ningún local se pierde: sin un edificio a menos de `MAX_M`, se dibuja como una pieza suelta en su posición.
 */

export interface Edificio { id: number; plantas: number; estimadas: boolean; /** Contorno y patios, sin repetir el primer vértice. */ anillos: LngLat[][]; caja: [number, number, number, number] }
export interface FuenteEdificios { release: string; escala: number; edificios: number; conPlantas: number; licencia: string }
export interface Edificios { fuente: FuenteEdificios; lista: Edificio[] }

export interface LocalEn3D { clave: string; coord: LngLat }
export interface Pieza { clave: string; /** Edificio al que se asigna; `null`: sin edificio cercano. */ edificio: number | null;
  /** La pieza no cubre su parte del edificio (es mayor que `MAX_PIEZA`): el edificio se dibuja también, debajo. */ parcial: boolean; alto: number; anillos: LngLat[][] }

/** Distancia máxima (m) entre la posición de un local y su edificio. */
export const MAX_M = 25;
/** Lado máximo (m) de la pieza de un local. */
export const MAX_PIEZA = 26;
/** Alturas de dibujo (m). */
export const ALTO_BAJO = 4;
const ALTO_PLANTA = 3;
export const altoEdificio = (plantas: number) => ALTO_BAJO + Math.max(0, plantas - 1) * ALTO_PLANTA;

const KY = 110540;
const kx = (lat: number) => 111320 * Math.cos((lat * Math.PI) / 180);

const cajaDe = (ps: LngLat[]): [number, number, number, number] => ps.reduce<[number, number, number, number]>(
  (b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity]);

/** Lee la instantánea compacta de `scripts/overture/edificios.py`. Lanza un error si no es utilizable. */
export function leerEdificios(json: unknown): Edificios {
  const j = json as { __fuente?: FuenteEdificios; edificios?: unknown[] };
  const f = j?.__fuente;
  if (!f?.licencia || !(f.escala > 0) || !Array.isArray(j.edificios)) throw new Error('Archivo de edificios sin procedencia o con otro formato.');
  const lista = j.edificios.map((e, id): Edificio => {
    const [plantas, estimadas, ...anillos] = e as [number, number, ...number[][]];
    const decodificados = anillos.map((a) => {
      const ps: LngLat[] = [];
      let [x, y] = [0, 0];
      for (let i = 0; i + 1 < a.length; i += 2) { x += a[i]; y += a[i + 1]; ps.push([x / f.escala, y / f.escala]); }
      return ps;
    });
    if (!(plantas > 0) || !decodificados.length || decodificados[0].length < 3) throw new Error(`Edificio ${id} no válido.`);
    return { id, plantas, estimadas: !!estimadas, anillos: decodificados, caja: cajaDe(decodificados[0]) };
  });
  if (lista.length !== f.edificios) throw new Error('El número de edificios no coincide con su procedencia.');
  return { fuente: f, lista };
}

const dentro = (p: LngLat, a: LngLat[]) => {
  let d = false;
  for (let i = 0, j = a.length - 1; i < a.length; j = i++) {
    if (a[i][1] > p[1] !== a[j][1] > p[1] && p[0] < ((a[j][0] - a[i][0]) * (p[1] - a[i][1])) / (a[j][1] - a[i][1]) + a[i][0]) d = !d;
  }
  return d;
};

/** Lado del contorno más próximo a un punto: distancia (m), dirección unitaria del lado (en metros) y punto en él. */
function fachada(p: LngLat, a: LngLat[]): { d: number; dir: [number, number]; en: LngLat } {
  const k = kx(p[1]);
  let mejor = { d: Infinity, dir: [1, 0] as [number, number], en: p };
  for (let i = 0; i < a.length; i++) {
    const b = a[(i + 1) % a.length];
    const [x1, y1] = [(a[i][0] - p[0]) * k, (a[i][1] - p[1]) * KY];
    const [vx, vy] = [(b[0] - a[i][0]) * k, (b[1] - a[i][1]) * KY];
    const l2 = vx * vx + vy * vy;
    if (!l2) continue;
    const t = Math.max(0, Math.min(1, -(x1 * vx + y1 * vy) / l2));
    const d = Math.hypot(x1 + t * vx, y1 + t * vy);
    if (d < mejor.d) mejor = { d, dir: [vx / Math.sqrt(l2), vy / Math.sqrt(l2)], en: [a[i][0] + t * (b[0] - a[i][0]), a[i][1] + t * (b[1] - a[i][1])] };
  }
  return mejor;
}

/** Recorta un anillo al semiplano más próximo a `p` que a `q` (mediatriz; Sutherland–Hodgman). */
function recortar(anillo: LngLat[], p: LngLat, q: LngLat): LngLat[] {
  const k = kx(p[1]);
  const [nx, ny] = [(q[0] - p[0]) * k, (q[1] - p[1]) * KY];
  const c = ((nx * nx) + (ny * ny)) / 2;
  const s = (v: LngLat) => (v[0] - p[0]) * k * nx + (v[1] - p[1]) * KY * ny - c; // ≤ 0: del lado de p
  const out: LngLat[] = [];
  anillo.forEach((b, i) => {
    const a = anillo[(i + anillo.length - 1) % anillo.length];
    const [sa, sb] = [s(a), s(b)];
    if (sa <= 0 !== sb <= 0) { const t = sa / (sa - sb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
    if (sb <= 0) out.push(b);
  });
  return out;
}

const mover = (p: LngLat, [ux, uy]: [number, number], m: number): LngLat => [p[0] + (ux * m) / kx(p[1]), p[1] + (uy * m) / KY];

/** Limita una pieza a `MAX_PIEZA` metros, a lo largo de la fachada y hacia dentro. */
function acotar(anillos: LngLat[][], p: LngLat): { anillos: LngLat[][]; parcial: boolean } {
  const { dir, en } = fachada(p, anillos[0]);
  let r = anillos;
  let parcial = false;
  for (const u of [dir, [-dir[0], -dir[1]], [-dir[1], dir[0]], [dir[1], -dir[0]]] as [number, number][]) {
    // Semiplano a menos de MAX_PIEZA/2 (a cada lado) o MAX_PIEZA (en fondo): la mediatriz con un punto al doble.
    const tope = u[0] * dir[0] + u[1] * dir[1] ? MAX_PIEZA / 2 : MAX_PIEZA;
    const lejos = mover(en, u, tope * 2);
    const fuera = r[0].some((v) => ((v[0] - en[0]) * kx(en[1]) * u[0] + (v[1] - en[1]) * KY * u[1]) > tope);
    if (!fuera) continue;
    parcial = true;
    r = r.map((a) => recortar(a, en, lejos)).filter((a, i) => i === 0 || a.length > 2);
  }
  return { anillos: r, parcial };
}
/** Agranda una pieza `m` metros desde su centro, para que sobresalga del edificio que tiene debajo. */
function resaltar(anillos: LngLat[][], m: number): LngLat[][] {
  const [x0, y0, x1, y1] = cajaDe(anillos[0]);
  const c: LngLat = [(x0 + x1) / 2, (y0 + y1) / 2];
  return anillos.map((a) => a.map((v) => {
    const d = Math.hypot((v[0] - c[0]) * kx(c[1]), (v[1] - c[1]) * KY) || 1;
    return [c[0] + (v[0] - c[0]) * (1 + m / d), c[1] + (v[1] - c[1]) * (1 + m / d)];
  }));
}

/** Pieza cuadrada de `lado` metros centrada en un punto. */
const cuadro = (p: LngLat, lado = 5): LngLat[] => {
  const [dx, dy] = [lado / 2 / kx(p[1]), lado / 2 / KY];
  return [[p[0] - dx, p[1] - dy], [p[0] + dx, p[1] - dy], [p[0] + dx, p[1] + dy], [p[0] - dx, p[1] + dy]];
};

/** Separa (en metros, a lo largo de `dir`) los puntos que coinciden: varios locales en el mismo portal. */
function separar(ls: LocalEn3D[], dir: (p: LngLat) => [number, number], paso: number): { clave: string; p: LngLat }[] {
  const grupos = new Map<string, LocalEn3D[]>();
  for (const l of ls) {
    const k = `${Math.round(l.coord[0] * 1e5)}:${Math.round(l.coord[1] * 1e5)}`;
    grupos.set(k, [...(grupos.get(k) ?? []), l]);
  }
  return [...grupos.values()].flatMap((g) => [...g].sort((a, b) => a.clave.localeCompare(b.clave)).map((l, i) => {
    const m = (i - (g.length - 1) / 2) * paso;
    const [ux, uy] = g.length > 1 ? dir(l.coord) : [0, 0];
    return { clave: l.clave, p: mover(l.coord, [ux, uy], m) };
  }));
}

/** Una pieza por local, en su edificio más cercano. Determinista: no depende del orden de entrada. */
export function piezas3D(edificios: Edificio[], locales: LocalEn3D[], maxM = MAX_M): Pieza[] {
  // Rejilla de ~111 m para no comparar cada local con todos los edificios.
  const celda = (v: number) => Math.floor(v * 1000);
  const rejilla = new Map<string, Edificio[]>();
  for (const e of edificios) {
    for (let x = celda(e.caja[0]); x <= celda(e.caja[2]); x++) for (let y = celda(e.caja[1]); y <= celda(e.caja[3]); y++) {
      const k = `${x}:${y}`;
      const c = rejilla.get(k);
      if (c) c.push(e); else rejilla.set(k, [e]);
    }
  }
  const porEdificio = new Map<Edificio, LocalEn3D[]>();
  const sueltos: LocalEn3D[] = [];
  for (const l of locales) {
    let mejor: Edificio | undefined;
    let dm = maxM;
    const vistos = new Set<Edificio>();
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (const e of rejilla.get(`${celda(l.coord[0]) + x}:${celda(l.coord[1]) + y}`) ?? []) {
      if (vistos.has(e)) continue;
      vistos.add(e);
      const d = dentro(l.coord, e.anillos[0]) ? 0 : fachada(l.coord, e.anillos[0]).d;
      if (d < dm || (mejor && d === dm && e.id < mejor.id)) { dm = d; mejor = e; }
    }
    if (mejor) porEdificio.set(mejor, [...(porEdificio.get(mejor) ?? []), l]); else sueltos.push(l);
  }
  const out: Pieza[] = [];
  for (const [e, ls] of porEdificio) {
    const ps = separar(ls, (p) => fachada(p, e.anillos[0]).dir, 3);
    const partes = ps.map(({ clave, p }) => {
      let anillos = e.anillos;
      for (const o of ps) if (o.clave !== clave) anillos = anillos.map((a) => recortar(a, p, o.p)).filter((a, i) => i === 0 || a.length > 2);
      // Si el reparto deja a un local sin superficie, conserva una pieza propia junto a la fachada.
      if (anillos[0].length < 3) return { clave, alto: ALTO_BAJO, anillos: [cuadro(p, 3)], parcial: false };
      return { clave, alto: altoEdificio(e.plantas), ...acotar(anillos, p) };
    });
    const parcial = partes.some((x) => x.parcial);
    for (const x of partes) out.push({ ...x, edificio: e.id, parcial, ...(parcial && { alto: x.alto + 0.5, anillos: resaltar(x.anillos, 0.5) }) });
  }
  for (const { clave, p } of separar(sueltos, () => [1, 0], 6)) out.push({ clave, edificio: null, parcial: false, alto: ALTO_BAJO, anillos: [cuadro(p)] });
  return out.sort((a, b) => a.clave.localeCompare(b.clave));
}

/** Mezcla un color con otro (0: el propio; 1: el destino). */
export function mezclar(color: string, destino: string, t: number): string {
  const c = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [a, b] = [c(color), c(destino)];
  return `#${a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
}
