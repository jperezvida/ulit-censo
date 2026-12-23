import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { baseVacia } from '../domain/db';

const paginado = vi.fn();
vi.mock('./lecturaPaginada', async (orig) => ({ ...(await orig<typeof import('./lecturaPaginada')>()), leerEspacioPaginado: (...a: unknown[]) => paginado(...a) }));
const { leerCensoReal, ESPACIO_EXCEL_REAL } = await import('./importacionExcelReal');
const { LecturaPaginadaNoDisponible } = await import('./lecturaPaginada');
const { AlmacenSupabase } = await import('./almacenSupabase');

const info = { espacioId: ESPACIO_EXCEL_REAL, tipo: 'real' as const, version: 7, escrituraHabilitada: false, preparacionHabilitada: false, rol: 'coordinador', personaId: 'p' };
const cliente = {} as SupabaseClient;
afterEach(() => { vi.restoreAllMocks(); paginado.mockReset(); });

describe('leerCensoReal (lectura fresca para importar un Excel)', () => {
  it('lee por bloques, como la carga de la aplicación', async () => {
    const db = baseVacia();
    paginado.mockResolvedValue({ db, info });
    const leerEntero = vi.spyOn(AlmacenSupabase.prototype, 'leer');
    await expect(leerCensoReal(cliente)).resolves.toEqual({ db, info });
    expect(leerEntero).not.toHaveBeenCalled();
  });

  it('solo si la lectura por bloques no está instalada usa la lectura íntegra', async () => {
    const db = baseVacia();
    paginado.mockRejectedValue(new LecturaPaginadaNoDisponible());
    vi.spyOn(AlmacenSupabase.prototype, 'leer').mockResolvedValue({ db, info });
    await expect(leerCensoReal(cliente)).resolves.toEqual({ db, info });
  });

  it('no oculta otros errores ni acepta un espacio distinto o vacío', async () => {
    paginado.mockRejectedValue(new Error('red'));
    await expect(leerCensoReal(cliente)).rejects.toThrow('red');
    paginado.mockResolvedValue({ db: baseVacia(), info: { ...info, espacioId: 'otro' } });
    await expect(leerCensoReal(cliente)).rejects.toThrow(/No se ha podido leer/);
    paginado.mockResolvedValue({ db: null, info });
    await expect(leerCensoReal(cliente)).rejects.toThrow(/No se ha podido leer/);
  });
});
