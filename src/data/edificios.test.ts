import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { baseReal, MUN } from '../domain/cargaExcelReal.fixture';
import { leerEdificios, piezas3D } from '../domain/edificios3d';
import type { UnidadPanel } from '../domain/panel';
import { leerPortales } from '../domain/portales';
import { posicionesEstablecimientos } from '../domain/posiciones';
import { MEDINA } from './callejero';
import { hayEdificios } from './edificios';

describe('Vista 3D · municipios con edificios', () => {
  it('Medina se reconoce en la demostración, en el ensayo y en el espacio REAL', () => {
    expect([MEDINA.id, 'ensayo-mun-medina', 'real-mun-medina'].map(hayEdificios)).toEqual([true, true, true]);
    expect(MUN).toBe('real-mun-medina');
    expect(hayEdificios('real-municipio-47186')).toBe(false);
  });

  it('en el espacio real, un local sin coordenadas se sitúa en su portal y se pinta en un edificio', () => {
    const { db } = baseReal();
    const json = (f: string) => JSON.parse(readFileSync(`public/data/${f}`, 'utf8'));
    const portales = leerPortales(json('medina-portales.json'));
    const calle = Object.values(db.calles).find((c) => c.municipioId === MUN && c.nombre === 'Calle de Padilla')!;
    const localId = 'real-loc-prueba';
    db.locales[localId] = { id: localId, municipioId: MUN, direcciones: [], estado: 'activo', procedencia: 'importado' };
    const u = { clave: 'u1', localId, calleId: calle.id, calle: calle.nombre, numero: 10, vacio: true, procedencia: 'importado' } as unknown as UnidadPanel;
    const r = posicionesEstablecimientos(db, db.municipios[MUN], [u], portales);
    expect(r.porTipo.portal).toBe(1);
    expect(piezas3D(leerEdificios(json('medina-edificios.json')).lista, r.posiciones)).toHaveLength(1);
  });
});
