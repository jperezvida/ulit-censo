import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  aporteOverture, capaDesdeJSON, categoriaOverture, emparejarOverture, evidenciasOverture, idsCatalogoOverture,
} from './radarOverture';
import { OPCIONES_CATEGORIAS_2026 } from './revisionCategoriaIT1';
import {
  compararNombreDireccion, investigarNegocio, nivelCoincidencia, nivelEvidencia, sanearResultado, type PaginaRadar,
} from './radarInvestigacion';
import type { NegocioPiloto } from './radarDigitalIT1';

// Datos ficticios: nunca negocios reales del censo.
const negocio = (nombre: string, direccion: string, numero: string): NegocioPiloto => ({
  id: 'x', nombre, direccion, numero, fila: 2, datosExcel: { web: '', googleBusiness: '', instagram: '', facebook: '', twitter: '', ventaOnline: '' },
});
const lugar = (id: string, n: string, d: string, extra: Record<string, unknown> = {}) => ({
  id: id.padEnd(32, '0'), n, d, c: 0.8, f: [['meta', '2026-11-02']], p: [41.3, -4.9], ...extra,
});
const capa = capaDesdeJSON({ __fuente: { release: '2026-11-18.0' }, lugares: [
  lugar('a1', 'Bar-Restaurante Ficticia', 'Calle Inventada, 3', {
    k: 'bar', h: ['food_and_drink', 'bar'], w: ['http://www.ficticia-bar.es/'], s: ['https://www.facebook.com/100200300400'] }),
  lugar('b2', 'Ficticia Heladería', 'C. Inventada, 7', { k: 'casual_eatery', e: 'permanently_closed' }),
  lugar('c3', 'Antenas Imaginarias', 'Calle Barrio Nuevo, 22', { k: 'home_service' }),
  lugar('d4', 'Cadena Inventada', 'Plaza Mayor, 1', { m: 'Cadena Inventada', mw: 'Q123', s: ['https://www.instagram.com/cadena'] }),
  { id: 'no-es-un-gers', n: 'Rechazado', d: '' },
] })!;

describe('Radar · Overture Maps (instantánea local, esquema 2.0)', () => {
  it('valida la instantánea y descarta registros sin identificador GERS válido', () => {
    expect(capa.release).toBe('2026-11-18.0');
    expect(capa.lugares.map((l) => l.nombre)).toEqual(['Bar-Restaurante Ficticia', 'Ficticia Heladería', 'Antenas Imaginarias', 'Cadena Inventada']);
    expect(capaDesdeJSON({ lugares: 'x' })).toBeNull();
  });

  it('la instantánea publicada es Overture 2.0 de Medina: 1.045 lugares con procedencia y sin el campo antiguo «categories»', () => {
    const json = JSON.parse(readFileSync('public/data/medina-overture.json', 'utf8'));
    expect(json.__fuente).toMatchObject({ release: '2026-11-18.0', esquema: '2.0', tema: 'places' });
    expect(json.lugares.some((l: Record<string, unknown>) => 'categories' in l)).toBe(false);
    const c = capaDesdeJSON(json)!;
    expect(c.lugares).toHaveLength(1045);
    expect(c.lugares.every((l) => l.fuentes.length > 0)).toBe(true);
  });

  it('cruce flexible: tipo de negocio, artículos y tipo de vía no cuentan; fiable / probable / dudosa', () => {
    const otroNumero = compararNombreDireccion(negocio('La bodega de la Ficticia', 'Inventada', '5'), 'Bar-Restaurante Ficticia', ['inventada'], '3')!;
    expect(otroNumero).toEqual(['nombre', 'calle', 'otro-numero']);
    expect(nivelCoincidencia(otroNumero)).toBe('dudosa');
    expect(nivelCoincidencia(compararNombreDireccion(negocio('Ficticia', 'Calle Inventada', '3'), 'Bar Ficticia', ['inventada'], '3')!)).toBe('fiable');
    // «Barrio Nuevo Antiguo» ⊃ «Barrio Nuevo»: calle compatible; sin número en un lado → probable.
    expect(nivelCoincidencia(compararNombreDireccion(negocio('Antenas Imaginarias', 'Barrio Nuevo Antiguo', ''), 'Antenas Imaginarias', ['barrio', 'nuevo'], '22')!)).toBe('probable');
    expect(nivelCoincidencia(compararNombreDireccion(negocio('Ficticia', 'Otra Calle', '1'), 'Ficticia', ['inventada'], '3')!)).toBe('dudosa');
    // Nombres que solo difieren en un número, o parciales en otro portal: no se proponen.
    expect(compararNombreDireccion(negocio('Comercio ficticio 1', 'Inventada', '4'), 'Comercio ficticio 2', ['inventada'], '4')).toBeNull();
    expect(compararNombreDireccion(negocio('Óptica Ficticia Visión', 'Inventada', '4'), 'Ficticia Sport', ['inventada'], '9')).toBeNull();
    expect(compararNombreDireccion(negocio('Óptica Ficticia Visión', 'Inventada', '4'), 'Ficticia Sport', ['inventada'], '4')).toEqual(['parcial', 'calle', 'numero']);
  });

  it('propone web y redes con procedencia, fecha y GERS; nada fiable sin calle', () => {
    const [c] = emparejarOverture(negocio('La bodega de la Ficticia', 'Inventada', '3'), capa.lugares);
    expect(c.nivel).toBe('fiable');
    const ev = evidenciasOverture(c);
    expect(ev.map((e) => [e.campo, e.url])).toEqual([
      ['web', 'https://www.ficticia-bar.es/'], ['facebook', 'https://www.facebook.com/100200300400'],
    ]);
    expect(ev[0].procedencias[0]).toEqual({ fuente: 'overture', origen: 'https://www.openstreetmap.org/?mlat=41.3&mlon=-4.9&zoom=19' });
    expect(ev[0].detalle).toMatch(/Overture 2026-11-18\.0 .*meta 2026-11-02 · GERS a1/);
    expect(nivelEvidencia(ev[0])).toBe('relacionado');
  });

  it('categoría: traduce Overture al catálogo oficial 2026; todas las equivalencias existen en el catálogo', () => {
    const ids = new Set(OPCIONES_CATEGORIAS_2026.map((o) => o.id));
    expect(idsCatalogoOverture().filter((id) => !ids.has(id))).toEqual([]);
    const [c] = emparejarOverture(negocio('Ficticia', 'Inventada', '3'), capa.lugares);
    expect(categoriaOverture(c)).toMatchObject({ id: 'c26.H.bares-y-cafeterias.bar', etiqueta: 'Hostelería y Restauración › Bares y cafeterías › Bar', overture: 'bar', nivel: 'fiable' });
  });

  it('cierre definitivo y marcas: solo avisos y protección de cadena, nunca cambia la ocupación', () => {
    const cerrado = aporteOverture(negocio('Ficticia Heladería', 'Inventada', '7'), capa);
    expect(cerrado.avisos[0]).toMatch(/cerrado definitivamente .*no cambia la ocupación/);
    const cadena = aporteOverture(negocio('Cadena Inventada', 'Mayor', '1'), capa);
    expect(cadena).toMatchObject({ cadena: false, marcasWd: ['Q123'] }); // con marca la coincidencia es «dudosa»
    expect(cadena.evidencias[0].criterios).toContain('marca');
    expect(nivelEvidencia(cadena.evidencias[0])).toBe('encontrado');
  });

  it('investigación: analiza la web de Overture para hallar más redes y conserva la versión y la categoría', async () => {
    const n = negocio('Ficticia', 'Inventada', '3');
    const pedidas: string[][] = [];
    const r = await investigarNegocio(n, 'Medina del Campo', [], new Map(), {
      paginas: async (urls) => {
        pedidas.push(urls);
        const p: PaginaRadar = { url: urls[0], solicitada: urls[0], menciones: ['nombre', 'calle'],
          redes: { instagram: 'https://www.instagram.com/ficticia' }, indiciosVenta: [] };
        return { paginas: [p], fallos: [] };
      },
    }, undefined, [], [], aporteOverture(n, capa));
    expect(pedidas).toEqual([['https://www.ficticia-bar.es/']]); // no deduce dominios si Overture declara web
    const limpio = sanearResultado(r)!;
    expect(limpio.overture).toBe('Overture 2026-11-18.0');
    expect(limpio.categoria?.id).toBe('c26.H.bares-y-cafeterias.bar');
    const web = limpio.evidencias.find((e) => e.campo === 'web')!;
    expect(web.procedencias.map((p) => p.fuente)).toEqual(['overture', 'web']);
    expect(limpio.evidencias.map((e) => e.campo).sort()).toEqual(['facebook', 'instagram', 'web']);
  });
});
