import { beforeEach, describe, expect, it, vi } from 'vitest';

let respuesta: { data: unknown; error: unknown } = { data: null, error: null };
vi.mock('./clienteSupabase', () => ({
  clienteServidor: () => ({ rpc: async () => respuesta }),
}));

import { capacidadCategoriaIT1 } from './categoriaIT1Real';
import { capacidadFranquiciaIT1 } from './franquiciaIT1Real';

/** Otros itinerarios se abren SOLO si el servidor lo anuncia de forma explícita (0020). */
describe('Capacidad de categorías y franquicias por itinerario', () => {
  beforeEach(() => { respuesta = { data: null, error: null }; });

  it('servidor sin 0020: habilitada, pero solo IT1', async () => {
    respuesta = { data: { habilitada: true, alcance: 'it1-categorias-supervisadas', version: 30 }, error: null };
    expect(await capacidadCategoriaIT1()).toMatchObject({ habilitada: true, todosItinerarios: false });
    respuesta = { data: { habilitada: true, alcance: 'it1-franquicias-supervisadas' }, error: null };
    expect(await capacidadFranquiciaIT1()).toEqual({ habilitada: true, todosItinerarios: false });
  });

  it('servidor con 0020: todos los itinerarios', async () => {
    respuesta = { data: { habilitada: true, alcance: 'it1-categorias-supervisadas', todosItinerarios: true }, error: null };
    expect(await capacidadCategoriaIT1()).toMatchObject({ habilitada: true, todosItinerarios: true });
    respuesta = { data: { habilitada: true, alcance: 'it1-franquicias-supervisadas', todosItinerarios: true }, error: null };
    expect(await capacidadFranquiciaIT1()).toEqual({ habilitada: true, todosItinerarios: true });
  });

  it('un valor que no es exactamente true no abre nada', async () => {
    respuesta = { data: { habilitada: true, alcance: 'it1-franquicias-supervisadas', todosItinerarios: 'true' }, error: null };
    expect(await capacidadFranquiciaIT1()).toEqual({ habilitada: true, todosItinerarios: false });
    respuesta = { data: { habilitada: true, alcance: 'otro', todosItinerarios: true }, error: null };
    expect((await capacidadCategoriaIT1()).habilitada).toBe(false);
  });
});
