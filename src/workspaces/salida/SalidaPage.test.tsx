import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { baseVacia, type BaseDatos } from '../../domain/db';
import { FuenteOficinaContext } from '../../store/fuenteOficina';
import { CARGA_OVERTURE, capaDesdeJSON } from '../../domain/radarOverture';
import type { Calle, Campana, Itinerario } from '../../domain/types';
import SalidaPage from './SalidaPage';
import APieDeCalle from './APieDeCalle';
import { claveSesion } from '../../store/sesionCalle';

vi.mock('../../components/mapa/MapaBase', () => ({ MapaBase: () => <div data-testid="mapa" /> }));

/**
 * «Salida a calle» en la aplicación principal, con una fuente real SINTÉTICA en consulta: el censo
 * anterior, la instantánea de Overture y una exportación de Overpass se cruzan sin escribir nada.
 */
const V = 10.0;
const L = -30.0;
function escenario(): BaseDatos {
  const db = baseVacia();
  const mun = 'mun-s';
  db.meta = { espacio: 'real', espacioId: 'espacio-prueba' };
  // Se llama «Medina del Campo» para que la instantánea de Overture se cargue sola (datos sintéticos).
  db.municipios[mun] = { id: mun, nombre: 'Medina del Campo', provincia: 'Prueba', fuenteCallejero: 'osm', centro: [L, V] };
  const calle = (id: string, nombre: string, coords: [number, number][]): Calle => ({ id, municipioId: mun, nombre, tipoVia: 'Calle', segmentos: [{ id: `${id}-s`, coords, longitudM: 400 }], longitudM: 400, procedencia: 'osm', refsFuente: [] });
  db.calles.olmo = calle('olmo', 'Calle del Olmo', [[L + 0.002, V + 0.002], [L + 0.009, V + 0.002]]);
  db.calles.real = calle('real', 'Calle Real', [[L + 0.002, V + 0.004], [L + 0.002, V + 0.012]]);
  const est = { planificacion: 'pendiente', campo: 'pendiente', revision: 'pendiente', validacion: 'pendiente' } as const;
  const hist: Campana = { id: 'h25', municipioId: mun, anio: 2025, nombre: 'Censo 2025', tipo: 'historico-importado', periodo: { inicio: '2025-01-01', fin: '2025-12-31' }, ambitoCalleIds: [], ampliacionCalleIds: [], estados: est, procedencia: 'importado' };
  db.campanas.h25 = hist;
  db.campanas.o26 = { ...hist, id: 'o26', anio: 2026, nombre: 'Censo 2026', tipo: 'actualizacion', periodo: { inicio: '2026-01-01' }, campanaReferenciaId: 'h25' };
  const it = (id: string, codigo: string, tramos: Itinerario['tramos']): Itinerario => ({ id, campanaId: 'o26', codigo, nombre: `Itinerario ${codigo}`, color: '#005bff', origen: 'app', tramos, asignadosIds: [], creado: '2026-12-01' });
  db.itinerarios.it1 = it('it1', 'IT1', [{ calleId: 'olmo', acera: 'ambas', orden: 1 }, { calleId: 'real', acera: 'par', orden: 2 }]);
  db.itinerarios.it2 = it('it2', 'IT2', []);
  db.locales.l1 = { id: 'l1', municipioId: mun, direcciones: [{ calleId: 'olmo', numero: 1, desdeCampanaId: 'h25' }], estado: 'activo', procedencia: 'importado' };
  db.negocios.n1 = { id: 'n1', nombre: 'Bar El Olmo', procedencia: 'importado' } as BaseDatos['negocios'][string];
  db.ocupaciones.o1 = { id: 'o1', localId: 'l1', negocioId: 'n1', desdeCampanaId: 'h25', hastaCampanaId: 'h25', orden: 1, metrosFachada: 6 };
  db.observaciones.ob1 = { id: 'ob1', campanaId: 'h25', localId: 'l1', calleId: 'olmo', fuente: 'importacion', tipo: 'confirmado', datos: { numero: 1, vacio: false, negocioId: 'n1' } } as BaseDatos['observaciones'][string];
  return db;
}

const OVERTURE = { __fuente: { release: '2026-11-18.0' }, lugares: [
  { id: '0123456789abcdef0003', n: 'Movistar Villa', d: '', c: 0.7, e: 'open', k: 'mobile_phone_store', h: [], w: [], s: [], f: [], p: [V + 0.00203, L + 0.00402], m: 'Movistar' },
] };
const OVERPASS = { elements: [
  { type: 'node', id: 1, lat: V + 0.0021, lon: L + 0.0025, tags: { amenity: 'bar', name: 'Bar el Olmo', 'addr:street': 'Calle del Olmo', 'addr:housenumber': '1' } },
  { type: 'node', id: 2, lat: V + 0.008, lon: L + 0.00195, tags: { shop: 'vacant', 'addr:street': 'Calle Real', 'addr:housenumber': '6' } },
] };

let db: BaseDatos;
beforeEach(() => {
  db = escenario();
  vi.spyOn(CARGA_OVERTURE, 'descargar').mockResolvedValue(capaDesdeJSON(OVERTURE)!);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.localStorage.clear(); });

function montar(ruta = '/salida') {
  const aplicar = vi.fn(() => false);
  render(
    <FuenteOficinaContext.Provider value={{ db, campanaId: 'o26', personaId: 'p', roles: ['coordinador'], soloLectura: true, aplicar }}>
      <MemoryRouter initialEntries={[ruta]}>
        <Routes>
          <Route path="/salida" element={<SalidaPage />} />
          <Route path="/salida/:itId" element={<SalidaPage />} />
          <Route path="/salida/:itId/calle" element={<APieDeCalle />} />
          <Route path="/territorio" element={<p>Territorio</p>} />
        </Routes>
      </MemoryRouter>
    </FuenteOficinaContext.Provider>,
  );
  return { aplicar };
}

describe('Salida a calle (aplicación principal, consulta)', () => {
  it('lista los itinerarios con su ámbito y lleva a preparar el que tiene calles', () => {
    montar();
    const lista = screen.getByRole('list', { name: 'Itinerarios para preparar' });
    expect(within(lista).getByText('2 calles planificadas')).toBeTruthy();
    expect(within(lista).getByText('Sin calles')).toBeTruthy();
    expect(within(lista).getByText('Tendrá calles cuando se suba su Excel.')).toBeTruthy();
    expect(within(lista).queryByRole('link', { name: /Asignar calles/ })).toBeNull();
    expect(screen.getByText(/censo anterior:/)).toBeTruthy();
    fireEvent.click(within(lista).getByRole('link', { name: /Preparar salida/ }));
    expect(screen.getByRole('heading', { name: /Preparar la salida · Medina del Campo · Censo 2026 · IT1/ })).toBeTruthy();
  });

  it('cruza censo anterior, Overture (automático) y Overpass (archivo) sin escribir nada', async () => {
    const antes = JSON.stringify(db);
    const { aplicar } = montar('/salida/it1');
    expect(screen.getByLabelText('Calles del itinerario').textContent).toBe('Calle del Olmo · Calle Real (solo pares)');
    // Overture se carga solo en Medina.
    await waitFor(() => expect(screen.getByText(/Instantánea de Overture Maps del proyecto/)).toBeTruthy());
    expect(screen.getByText('Movistar Villa')).toBeTruthy();
    // OpenStreetMap: consulta con el rectángulo y archivo aportado por la persona.
    expect((screen.getByLabelText('Consulta de Overpass para los negocios') as HTMLTextAreaElement).value).toContain('nwr["shop"]');
    const archivo = new File([JSON.stringify(OVERPASS)], 'export.json', { type: 'application/json' });
    fireEvent.change(screen.getByLabelText('Exportación de Overpass'), { target: { files: [archivo] } });
    await waitFor(() => expect(screen.getByText(/Exportación de Overpass «export.json» · 2 establecimientos/)).toBeTruthy());
    const tabla = screen.getByRole('table');
    expect(within(tabla).getByText('Calle del Olmo · Acera impar')).toBeTruthy();
    expect(within(tabla).getByText('Bar El Olmo')).toBeTruthy();
    expect(within(tabla).getByText('Censo anterior + OpenStreetMap')).toBeTruthy();
    expect(within(tabla).getByText('Calle Real · Acera par')).toBeTruthy();
    expect(within(tabla).getAllByText('Posible local vacío').length).toBeGreaterThan(0);
    // Filtrar por situación desde las cifras.
    fireEvent.click(screen.getByRole('button', { name: /Posible negocio no censado/ }));
    expect(within(screen.getByRole('table')).queryByText('Bar El Olmo')).toBeNull();
    expect(within(screen.getByRole('table')).getByText('Movistar Villa')).toBeTruthy();
    expect(aplicar).not.toHaveBeenCalled();
    expect(JSON.stringify(db)).toBe(antes);
  });

  it('rechaza un archivo que no es una exportación de Overpass', async () => {
    montar('/salida/it1');
    fireEvent.change(screen.getByLabelText('Exportación de Overpass'), { target: { files: [new File(['hola'], 'x.json')] } });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/no es JSON/));
  });

  it('campaña histórica activa: pide elegir una en curso', () => {
    render(
      <FuenteOficinaContext.Provider value={{ db, campanaId: 'h25', personaId: 'p', roles: ['coordinador'], soloLectura: true, aplicar: () => false }}>
        <MemoryRouter initialEntries={['/salida']}><Routes><Route path="/salida" element={<SalidaPage />} /></Routes></MemoryRouter>
      </FuenteOficinaContext.Provider>,
    );
    expect(screen.getByText(/es un censo anterior/)).toBeTruthy();
  });
});

describe('A pie de calle (móvil, guardado en el dispositivo)', () => {
  const guardada = () => JSON.parse(window.localStorage.getItem(claveSesion('o26', 'it1'))!);

  it('empieza desde la profase, marca, anota nuevos, deshace y lo guarda todo en el móvil', async () => {
    const { aplicar } = montar('/salida/it1');
    await screen.findAllByText(/Movistar Villa/, undefined, { timeout: 3000 });
    fireEvent.click(screen.getByRole('button', { name: /Empezar en la calle/ }));

    // Pantalla de calle: primera calle, impares.
    await screen.findByRole('tablist', { name: 'Acera' });
    expect(screen.getByText('Calle del Olmo')).toBeTruthy();
    expect(screen.getByText("Guardado en este móvil")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Está: Bar El Olmo' }));
    expect(guardada().marcas).toHaveProperty(Object.keys(guardada().marcas)[0]);
    expect(Object.values(guardada().marcas)[0]).toMatchObject({ resultado: { tipo: 'esta' } });

    // Sin número (Overture no da portal): Movistar no está → local vacío con metros.
    fireEvent.click(screen.getByRole('tab', { name: /Sin número/ }));
    fireEvent.click(screen.getByRole('button', { name: 'No está: Movistar Villa' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Local vacío/ }));
    fireEvent.change(screen.getByLabelText('Metros de fachada'), { target: { value: '6,5' } });
    fireEvent.change(screen.getByLabelText('Superficie en metros cuadrados'), { target: { value: '90' } });
    fireEvent.click(screen.getByRole('button', { name: /Guardar local vacío/ }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Vacío · 6,5 m de fachada · 90 m²')).toBeTruthy();

    // Negocio nuevo con categoría y móvil.
    fireEvent.click(screen.getByRole('button', { name: /Negocio nuevo/ }));
    const hoja = screen.getByRole('dialog', { name: 'Negocio nuevo' });
    fireEvent.change(within(hoja).getByLabelText('Número'), { target: { value: '8' } });
    fireEvent.change(within(hoja).getByLabelText('Nombre del negocio'), { target: { value: 'Frutería Sintética' } });
    fireEvent.click(within(hoja).getAllByRole('button', { name: /Alimentación/ })[0]);
    const cats = within(hoja).getByLabelText(/^Categorías de/);
    fireEvent.click(within(cats).getAllByRole('button')[1]);
    fireEvent.change(within(hoja).getByLabelText('Móvil o teléfono'), { target: { value: '600 111 222' } });
    fireEvent.click(within(hoja).getByRole('button', { name: /Guardar negocio/ }));
    fireEvent.click(screen.getByRole('tab', { name: /Pares/ }));
    expect(screen.getByText('Frutería Sintética')).toBeTruthy();
    expect(guardada().nuevos[0]).toMatchObject({ calleId: 'olmo', numero: 8, lado: 'par', tipo: 'negocio', nombre: 'Frutería Sintética', telefono: '600 111 222' });
    expect(guardada().nuevos[0].categoria.id).toBeTruthy();

    // Deshacer quita la última anotación, también del móvil.
    fireEvent.click(screen.getAllByRole('button', { name: 'Deshacer' })[0]);
    expect(screen.queryByText('Frutería Sintética')).toBeNull();
    expect(guardada().nuevos).toHaveLength(0);

    // Volver a la preparación: ofrece continuar con lo anotado. Nada se ha escrito en el censo.
    cleanup();
    montar('/salida/it1');
    expect(await screen.findByRole('button', { name: /Continuar en la calle/ })).toBeTruthy();
    expect(screen.getByText(/2 de \d+ revisados/)).toBeTruthy();
    expect(aplicar).not.toHaveBeenCalled();
  });

  it('guarda notas, y el cursor no salta mientras se escriben aunque la pantalla se redibuje', async () => {
    montar('/salida/it1');
    await screen.findAllByText(/Movistar Villa/, undefined, { timeout: 3000 });
    fireEvent.click(screen.getByRole('button', { name: /Empezar en la calle/ }));
    await screen.findByRole('tablist', { name: 'Acera' });
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Está: Bar El Olmo' }));
      fireEvent.click(screen.getByRole('button', { name: /Negocio nuevo/ }));
      const nota = within(screen.getByRole('dialog', { name: 'Negocio nuevo' })).getByLabelText('Nota');
      act(() => { vi.advanceTimersByTime(100); });
      nota.focus();
      act(() => { vi.advanceTimersByTime(6000); }); // el aviso «está» desaparece y redibuja la pantalla
      expect(screen.queryByText(/«Bar El Olmo»: está/)).toBeNull();
      expect(document.activeElement).toBe(nota);
      fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
    } finally { vi.useRealTimers(); }
    fireEvent.click(screen.getByRole('button', { name: 'Nota de Bar El Olmo' }));
    fireEvent.change(screen.getByLabelText('Nota'), { target: { value: 'Cierra en enero' } });
    fireEvent.click(screen.getByRole('button', { name: /Guardar nota/ }));
    expect(screen.getByText('Cierra en enero')).toBeTruthy();
    expect(Object.values(guardada().notas)).toEqual(['Cierra en enero']);
    // Sin permiso para guardar en Oficina, solo se envía el archivo.
    fireEvent.click(screen.getByRole('button', { name: 'Enviar a la oficina' }));
    expect(screen.queryByRole('button', { name: /Pasar IT1 a Oficina/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Descargar el archivo/ })).toBeTruthy();
  });

  it('cambia entre aceras y el listado completo, y busca un local en todo el itinerario', async () => {
    montar('/salida/it1');
    await screen.findAllByText(/Movistar Villa/, undefined, { timeout: 3000 });
    fireEvent.click(screen.getByRole('button', { name: /Empezar en la calle/ }));
    await screen.findByRole('tablist', { name: 'Acera' });
    const lista = () => screen.getByRole('list', { name: /^Calle del Olmo/ });

    // Impares: solo el Bar El Olmo (nº 1). «Todos»: también lo que no tiene número.
    expect(within(lista()).queryByText('Movistar Villa')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: /^Todos/ }));
    expect(screen.getByRole('tab', { name: /^Todos/ })).toHaveAttribute('aria-selected', 'true');
    expect(within(lista()).getByText('Bar El Olmo')).toBeTruthy();
    expect(within(lista()).getByText('Movistar Villa')).toBeTruthy();
    expect(window.localStorage.getItem('ulit:a-pie-de-calle:modo')).toBe('todos');
    fireEvent.click(screen.getByRole('tab', { name: /^Impares/ }));
    expect(within(lista()).queryByText('Movistar Villa')).toBeNull();

    // La lupa abre la búsqueda en la cabecera; elegir un resultado lleva a su acera.
    fireEvent.click(screen.getByRole('button', { name: 'Buscar un local' }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar un local' }), { target: { value: 'movistar' } });
    const res = screen.getByRole('list', { name: 'Resultados de la búsqueda' });
    fireEvent.click(within(res).getByRole('button', { name: /Movistar Villa/ }));
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.getByRole('tab', { name: /Sin número/ })).toHaveAttribute('aria-selected', 'true');
    expect(within(lista()).getByText('Movistar Villa')).toBeTruthy();
  });

  it('si lo guardado no se puede abrir, avisa y descarga una copia antes de empezar', async () => {
    const clave = claveSesion('o26', 'it1');
    window.localStorage.setItem(clave, '{"formato":"dañado');
    const copias: Blob[] = [];
    const url = { crear: URL.createObjectURL, soltar: URL.revokeObjectURL };
    URL.createObjectURL = (b) => { copias.push(b as Blob); return 'blob:copia'; };
    URL.revokeObjectURL = () => undefined;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    try {
      montar('/salida/it1');
      await screen.findAllByText(/Movistar Villa/, undefined, { timeout: 3000 });
      expect(screen.getByRole('alert')).toHaveTextContent('no se puede abrir');
      expect(window.localStorage.getItem(clave)).toBe('{"formato":"dañado');
      fireEvent.click(screen.getByRole('button', { name: /Empezar en la calle/ }));
      await screen.findByRole('tablist', { name: 'Acera' });
      expect(copias).toHaveLength(1);
      expect(copias[0].size).toBe(new Blob(['{"formato":"dañado']).size);
      expect(guardada().itinerarioId).toBe('it1');
    } finally { URL.createObjectURL = url.crear; URL.revokeObjectURL = url.soltar; }
  });

  it('sin sesión en el móvil, lleva a preparar la salida', () => {
    montar('/salida/it1/calle');
    expect(screen.getByText(/Todavía no se ha empezado este itinerario en este móvil/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Preparar la salida' })).toBeTruthy();
  });
});
