import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FuenteOficinaContext } from '../../store/fuenteOficina';
import { diferencia } from '../../store/almacenSupabase';
import { CAMP, baseReal, excel } from '../../domain/cargaExcelReal.fixture';
import type { BaseDatos } from '../../domain/db';

/**
 * Pantalla «Subir Excel de itinerario» del espacio real, con el servidor SIMULADO: análisis sobre una
 * lectura fresca, respaldo previo, doble confirmación y una sola llamada a la función de Supabase.
 */
const rpc = vi.fn();
const leerCensoReal = vi.fn();
const descargar = vi.fn();
vi.mock('../../store/clienteSupabase', () => ({ clienteServidor: () => ({ rpc }) }));
vi.mock('../../domain/exportacion', async (orig) => ({ ...(await orig<typeof import('../../domain/exportacion')>()), descargar: (...a: unknown[]) => descargar(...a) }));
// Lectura por bloques del censo (la que usa la importación antes de analizar, respaldar y guardar).
vi.mock('../../store/lecturaPaginada', async (orig) => ({ ...(await orig<typeof import('../../store/lecturaPaginada')>()), leerEspacioPaginado: (...a: unknown[]) => leerCensoReal(...a) }));
const { default: ExcelItinerariosReal } = await import('./ExcelItinerariosReal');
const { default: DatosPage } = await import('../imports/DatosPage');

const VERSION = 175;
let base: BaseDatos;
let personaId: string;
let calles: string[];
const info = { espacioId: 'real-medina-del-campo-2026', tipo: 'real', version: VERSION, escrituraHabilitada: false, preparacionHabilitada: false, rol: 'coordinador', personaId: 'p' };
const entidades = (db: BaseDatos) => {
  const e: Record<string, Record<string, unknown>> = {};
  for (const x of diferencia(null, db)) (e[x.c] ??= {})[x.id] = x.v;
  return e;
};

beforeEach(() => {
  ({ db: base, personaId, calles } = baseReal());
  leerCensoReal.mockImplementation(async () => ({ db: structuredClone(base), info }));
  rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
    if (fn === 'ulit_censo_estado_excel_2026') return { data: { habilitada: true, version: VERSION, rol: 'coordinador', maxBytesCambios: 3800000, maxEntidades: 3000, maxFilas: 700, reglas: 21 }, error: null };
    if (fn === 'ulit_censo_crear_copia') return { data: 'copia-1', error: null };
    if (fn === 'ulit_censo_descargar_copia') return { data: { copia: 'copia-1', sha256: 'b'.repeat(64), creadaEn: '', motivo: '', contenido: { version: VERSION, entidades: entidades(base) } }, error: null };
    if (fn === 'ulit_censo_importar_excel_2026') {
      const filas = (args.p_cambios as { c: string }[]).filter((x) => x.c === 'registros').length;
      return { data: { version: VERSION + 1, filas, itinerario: args.p_codigo, importacionId: 'imp', copia: 'copia-srv' }, error: null };
    }
    return { data: null, error: { code: 'X', message: `RPC inesperada ${fn}` } };
  });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function montar(recargarReal = vi.fn(async () => {}), pagina = false) {
  render(
    <FuenteOficinaContext.Provider value={{ db: base, campanaId: CAMP, personaId, roles: ['coordinador'], soloLectura: true, aplicar: () => false, versionReal: VERSION, recargarReal }}>
      <MemoryRouter>{pagina ? <DatosPage /> : <ExcelItinerariosReal />}</MemoryRouter>
    </FuenteOficinaContext.Provider>,
  );
  return { recargarReal };
}

describe('Subir Excel de itinerario (espacio real, servidor simulado)', () => {
  it('aparece en «Datos» del espacio real con la campaña 2026', () => {
    montar(undefined, true);
    expect(screen.getByRole('heading', { name: /Subir Excel de itinerario/ })).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('analiza IT6 nuevo, exige respaldo y confirmación y guarda con una sola llamada', async () => {
    const { recargarReal } = montar();
    const bytes = await excel([{ calle: calles[2], num: 7, nombre: 'LIBRERÍA INVENTADA' }, { calle: calles[2], num: 9, vacio: true }]);
    fireEvent.change(screen.getByLabelText('Seleccionar Excel de itinerario'), { target: { files: [new File([bytes as BlobPart], 'IT6 Medina.xlsx')] } });
    expect(screen.getByLabelText<HTMLInputElement>('Código del itinerario').value).toBe('IT6');
    expect(screen.getByText(/como itinerario nuevo/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Analizar Excel de IT6/ }));
    expect(await screen.findByText(/preparado para revisión\. Todavía NO está guardado/, undefined, { timeout: 8000 })).toBeTruthy();
    expect(leerCensoReal).toHaveBeenCalledTimes(1); // análisis sobre una lectura fresca
    expect(rpc).not.toHaveBeenCalledWith('ulit_censo_importar_excel_2026', expect.anything());

    fireEvent.click(screen.getByRole('button', { name: /Descargar respaldo previo/ }));
    await waitFor(() => { const e = screen.queryAllByRole("alert").map((x) => x.textContent).join(" · "); if (e) throw new Error("ALERTA: " + e); expect(descargar).toHaveBeenCalledWith(`ULIT-Censo-ANTES-IT6-v${VERSION}.json`, expect.any(String), 'application/json'); });
    const guardar = screen.getByRole('button', { name: /Guardar Excel IT6 en Supabase/ });
    expect(guardar).toBeDisabled();
    fireEvent.click(screen.getByLabelText('He guardado el respaldo externo'));
    expect(guardar).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Autorizo incorporación del Excel'));
    fireEvent.click(guardar);

    expect(await screen.findByText(/IT6 guardado y confirmado por el servidor/)).toBeTruthy();
    const llamadas = rpc.mock.calls.filter(([fn]) => fn === 'ulit_censo_importar_excel_2026');
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0][1]).toMatchObject({ p_espacio: 'real-medina-del-campo-2026', p_version_esperada: VERSION, p_codigo: 'IT6', p_parte_adicional: false });
    expect(recargarReal).toHaveBeenCalled();
    // Tras guardar no queda ningún botón que permita repetir el envío.
    expect(screen.queryByRole('button', { name: /Guardar Excel/ })).toBeNull();
  });

  it('si el censo cambia entre el análisis y el guardado, no envía nada', async () => {
    montar();
    const bytes = await excel([{ calle: calles[2], num: 11, nombre: 'KIOSCO INVENTADO' }]);
    fireEvent.change(screen.getByLabelText('Seleccionar Excel de itinerario'), { target: { files: [new File([bytes as BlobPart], 'IT6.xlsx')] } });
    fireEvent.click(screen.getByRole('button', { name: /Analizar Excel de IT6/ }));
    await screen.findByText(/preparado para revisión/, undefined, { timeout: 8000 });
    fireEvent.click(screen.getByRole('button', { name: /Descargar respaldo previo/ }));
    await waitFor(() => expect(descargar).toHaveBeenCalled());
    // Otra persona guarda algo en Oficina: la lectura fresca ya no coincide.
    leerCensoReal.mockImplementation(async () => { const db = structuredClone(base); db.secuencia += 1; return { db, info: { ...info, version: VERSION + 1 } }; });
    fireEvent.click(screen.getByLabelText('He guardado el respaldo externo'));
    fireEvent.click(screen.getByLabelText('Autorizo incorporación del Excel'));
    fireEvent.click(screen.getByRole('button', { name: /Guardar Excel IT6 en Supabase/ }));
    expect(await screen.findByText(/No repita la importación/)).toBeTruthy();
    expect(rpc).not.toHaveBeenCalledWith('ulit_censo_importar_excel_2026', expect.anything());
  });
});
