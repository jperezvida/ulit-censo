import { describe, expect, it } from 'vitest';
import { estadoMetrica, interpretarMetrica, redesOficiales } from './metricasDigitalesRegistro';
import { digitalRegistroCompleta, progresoDigitalRegistro } from './revisionDigitalRegistros';
import type { RevisionDigitalRegistro } from './types';

describe('métricas oficiales del Radar', () => {
  it('conserva cero y distingue cifras abreviadas de recuentos exactos', () => {
    expect(interpretarMetrica('numResenas', '0')).toEqual({ valor: 0 });
    expect(interpretarMetrica('numResenas', '42,9 mil')).toEqual({ valor: 42900, aproximado: true });
    expect(interpretarMetrica('numResenas', '1,2 M')).toEqual({ valor: 1200000, aproximado: true });
    expect(interpretarMetrica('seguidoresTwitter', '1,2 M')).toEqual({ valor: 1200000, aproximado: true });
    expect(interpretarMetrica('respondeResenas', 'No')).toEqual({ valor: 'no' });
    expect(interpretarMetrica('numResenas', 'sin-info')).toEqual({ valor: 'sin-info' });
    for (const mal of ['', '-1', '2,5', 'Infinity', '1e3', '9007199254740992']) {
      expect(interpretarMetrica('numResenas', mal)).toBeUndefined();
    }
  });

  it('usa solo presencias oficiales y exige las métricas aplicables', () => {
    const no = { valor: 'no' } as const;
    const si = { valor: 'si' } as const;
    const r: RevisionDigitalRegistro = {
      id: 'r', registroId: 'r', campanaId: 'c', identidad: { nombre: 'Ficticio', direccion: 'Inventada', numero: '5' },
      porId: 'p', fecha: '2026-12-03', decisiones: { web: no, ventaOnline: no, facebook: no, instagram: si, googleBusiness: si },
    };
    expect(redesOficiales(r.decisiones)).toBeNull();
    expect(estadoMetrica(r.decisiones, 'seguidoresTwitter')).toBe('pendiente');
    expect(estadoMetrica(r.decisiones, 'seguidoresFacebook')).toBe('no-aplica');
    r.decisiones.twitter = no;
    expect(redesOficiales(r.decisiones)).toBe(1);
    expect(progresoDigitalRegistro(r)).toMatchObject({ guardados: 6, exigibles: 9, completa: false });
    expect(digitalRegistroCompleta(r)).toBe(false);
    r.decisiones.numResenas = { valor: 0 };
    r.decisiones.seguidoresInstagram = { valor: 'sin-info' };
    expect(estadoMetrica(r.decisiones, 'respondeResenas')).toBe('no-aplica');
    expect(estadoMetrica(r.decisiones, 'seguidoresInstagram')).toBe('sin-info');
    expect(digitalRegistroCompleta(r)).toBe(true);
  });
});
