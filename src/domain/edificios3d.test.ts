// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALTO_BAJO, altoEdificio, leerEdificios, MAX_PIEZA, mezclar, piezas3D, type Edificio } from './edificios3d';
import { buscarPortal, claveVia, leerPortales } from './portales';
import type { LngLat } from './types';

/** Geometría sintética en el Atlántico (lat 0): 1e-5° ≈ 1,1 m. No es un lugar real. */
const rect = (id: number, x: number, y: number, w: number, h: number, plantas = 3): Edificio => {
  const g = (a: number, b: number): LngLat => [-30 + a / 111320, b / 110540];
  const anillo = [g(x, y), g(x + w, y), g(x + w, y + h), g(x, y + h)];
  return { id, plantas, estimadas: false, anillos: [anillo], caja: [anillo[0][0], anillo[0][1], anillo[2][0], anillo[2][1]] };
};
const pt = (x: number, y: number): LngLat => [-30 + x / 111320, y / 110540];
const area = (a: LngLat[]) => Math.abs(a.reduce((s, p, i) => { const q = a[(i + 1) % a.length]; return s + (p[0] + 30) * 111320 * q[1] * 110540 - (q[0] + 30) * 111320 * p[1] * 110540; }, 0)) / 2;

describe('Vista 3D · asignación de locales a edificios', () => {
  it('un local pinta su edificio más cercano; los demás no cambian', () => {
    const [p] = piezas3D([rect(0, 0, 0, 12, 10), rect(1, 20, 0, 12, 10)], [{ clave: 'a', coord: pt(26, -5) }]);
    expect(p).toMatchObject({ clave: 'a', edificio: 1, parcial: false, alto: altoEdificio(3) });
    expect(area(p.anillos[0])).toBeCloseTo(120, 0);
  });
  it('varios locales del mismo edificio se lo reparten sin solaparse, también si comparten portal', () => {
    const e = [rect(0, 0, 0, 20, 10)];
    for (const xs of [[4, 10, 16], [10, 10, 10]]) {
      const ps = piezas3D(e, xs.map((x, i) => ({ clave: `l${i}`, coord: pt(x, -4) })));
      expect(ps).toHaveLength(3);
      expect(ps.every((p) => p.edificio === 0 && area(p.anillos[0]) > 1)).toBe(true);
      expect(ps.reduce((s, p) => s + area(p.anillos[0]), 0)).toBeCloseTo(200, 0);
    }
  });
  it('un local no pinta una nave entera: su pieza se limita y el edificio se dibuja debajo', () => {
    const [p] = piezas3D([rect(0, 0, 0, 200, 80, 1)], [{ clave: 'a', coord: pt(100, -3) }]);
    expect(p.parcial).toBe(true);
    expect(area(p.anillos[0])).toBeLessThan((MAX_PIEZA + 2) ** 2);
    expect(area(p.anillos[0])).toBeGreaterThan((MAX_PIEZA - 2) ** 2);
  });
  it('ningún local se pierde: sin edificio cercano, pieza suelta; y el orden de entrada no influye', () => {
    const e = [rect(0, 0, 0, 12, 10)];
    const ls = [{ clave: 'b', coord: pt(6, -3) }, { clave: 'a', coord: pt(300, 300) }];
    const ps = piezas3D(e, ls);
    expect(ps.map((p) => [p.clave, p.edificio])).toEqual([['a', null], ['b', 0]]);
    expect(ps[0].alto).toBe(ALTO_BAJO);
    expect(piezas3D(e, [...ls].reverse())).toEqual(ps);
  });
  it('mezclar', () => {
    expect(mezclar('#000000', '#ffffff', 0)).toBe('#000000');
    expect(mezclar('#000000', '#ffffff', 0.5)).toBe('#808080');
  });
});

describe('Vista 3D · portales oficiales', () => {
  const p = leerPortales({ __fuente: { release: 'x', escala: 1e6, portales: 3, licencia: 'CC', equivalencias: { 'Plaza Nueva del Norte': 'PLAZA NUEVA' } }, calles: { 'CALLE RESPALDO MOTA': ['1', 1000000, 2000000, '5B', 1000010, 2000000], 'PLAZA NUEVA': ['2', 3000000, 4000000] } });
  const calle = (nombre: string, alias?: string) => ({ nombre, alias: alias ? [{ nombre: alias, tipo: 'alias' as const, fuente: '', porId: '', fecha: '' }] : undefined });
  it('la vía se reconoce sin conectores, por alias o por una equivalencia documentada', () => {
    expect(claveVia('Calle del Respaldo de la Mota')).toBe(claveVia('CALLE RESPALDO MOTA'));
    expect(buscarPortal(p, calle('Calle del Respaldo de la Mota'), 1)).toEqual({ coord: [1, 2], exacta: true });
    expect(buscarPortal(p, calle('Otra', 'Respaldo de la Mota'), 1)?.exacta).toBe(true);
    expect(buscarPortal(p, calle('Plaza Nueva del Norte'), 2)?.coord).toEqual([3, 4]);
  });
  it('si falta el número, el más próximo de la misma acera es «no exacto»; lejos, sin número o en otra calle, nada', () => {
    expect(buscarPortal(p, calle('Calle Respaldo Mota'), 3)).toEqual({ coord: [1, 2], exacta: false });
    expect(buscarPortal(p, calle('Calle Respaldo Mota'), 2)).toBeUndefined();
    expect(buscarPortal(p, calle('Calle Respaldo Mota'), 99)).toBeUndefined();
    expect(buscarPortal(p, calle('Calle Respaldo Mota'), null)).toBeUndefined();
    expect(buscarPortal(p, calle('Calle Mota'), 1)).toBeUndefined();
  });
});

describe('Vista 3D · instantáneas del proyecto', () => {
  const leer = (f: string) => JSON.parse(readFileSync(`public/data/${f}`, 'utf8'));
  it('edificios: procedencia, licencia y geometría dentro de la zona', () => {
    const e = leerEdificios(leer('medina-edificios.json'));
    expect(e.lista.length).toBeGreaterThan(5000);
    expect(e.fuente.licencia).toMatch(/ODbL.*CC BY/);
    expect(e.lista.every((x) => x.caja[0] > -4.95 && x.caja[2] < -4.88 && x.caja[1] > 41.29 && x.caja[3] < 41.33)).toBe(true);
  });
  it('portales: cubren la mayoría de las calles del callejero, con la Plaza Mayor', () => {
    const p = leerPortales(leer('medina-portales.json'));
    const calles = [...new Set((leer('medina-callejero.json').elements as { tags: { name: string } }[]).map((v) => v.tags.name))];
    expect(calles.filter((c) => p.porCalle.has(claveVia(c))).length / calles.length).toBeGreaterThan(0.7);
    expect(buscarPortal(p, { nombre: 'Plaza Mayor de la Hispanidad' }, 1)?.exacta).toBe(true);
  });
  it('un archivo sin procedencia se rechaza', () => {
    expect(() => leerEdificios({ edificios: [] })).toThrow();
    expect(() => leerPortales({ calles: {} })).toThrow();
  });
});
