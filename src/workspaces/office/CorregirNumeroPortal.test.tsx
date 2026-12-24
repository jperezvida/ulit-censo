import { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { baseVacia, type BaseDatos } from '../../domain/db';
import { FuenteOficinaContext } from '../../store/fuenteOficina';
import { aplicarCambios } from '../../store/almacenSupabase';
import { capacidadNumeroPortal, guardarNumeroPortal, type CambioRevisionGeneralReal } from '../../store/revisionGeneralReal';
import RevisionGeneral from './RevisionGeneral';

vi.mock('../../store/revisionGeneralReal', () => ({
  capacidadRevisionGeneral: vi.fn(async () => ({ habilitada: true })),
  guardarCorreccionRevisionGeneral: vi.fn(),
  capacidadNumeroPortal: vi.fn(),
  guardarNumeroPortal: vi.fn(),
}));

/** Dos filas inventadas sin número ni local: una solo falla por eso; la otra es además un vacío sin metros. */
function datos(): BaseDatos {
  const db = baseVacia();
  db.municipios.m = { id: 'm', nombre: 'Villa Sintética', provincia: 'Prueba', fuenteCallejero: 'osm' };
  db.campanas.c26 = { id: 'c26', municipioId: 'm', anio: 2026, nombre: 'Censo 2026', tipo: 'actualizacion',
    periodo: { inicio: '2026-01-01' }, ambitoCalleIds: [], ampliacionCalleIds: [],
    estados: { planificacion: 'pendiente', campo: 'pendiente', revision: 'pendiente', validacion: 'pendiente' }, procedencia: 'simulado' };
  db.importaciones.imp = { id: 'imp', municipioId: 'm', campanaId: 'c26', tipo: 'C-excel-itinerario', archivo: 'IT2.xlsx',
    huella: 'x', fecha: '2026-11-10', filas: 2, estado: 'confirmada', resumen: {}, procedencia: 'simulado' };
  db.itinerarios.it2 = { id: 'it2', campanaId: 'c26', codigo: 'IT2', nombre: 'Segundo', origen: 'excel', color: '#009', tramos: [], asignadosIds: [], creado: '2026-11-10' };
  for (const [id, vacio, nombre] of [['r1', '0', 'Bar Inventado'], ['r2', '1', '']]) {
    db.registros[id] = { id, importacionId: 'imp', itinerarioId: 'it2', fila: Number(id[1]),
      datos: { Dirección: 'Calle Ficticia', Num: '', 'Local Vacío': vacio, 'Nombre del negocio': nombre, 'Long fachada': '' } };
    db.vinculos['v-' + id] = { id: 'v-' + id, origen: { tipo: 'registro', id }, localId: null, confianza: 'sin-vinculo', criterio: 'x' };
  }
  return db;
}
let actual: BaseDatos;
function Vista() {
  const [db, setDb] = useState(datos);
  const [version, setVersion] = useState(9);
  actual = db;
  return <FuenteOficinaContext.Provider value={{ db, campanaId: 'c26', personaId: 'admin', roles: ['administrador'], soloLectura: true,
    aplicar: () => false, versionReal: version, aplicarCorreccionReal: (c: CambioRevisionGeneralReal) => { setDb((d) => aplicarCambios(d, c.entidades!)); setVersion(c.version); } }}>
    <MemoryRouter><RevisionGeneral /></MemoryRouter>
  </FuenteOficinaContext.Provider>;
}
const editor = () => screen.getByRole('form', { name: 'Corregir número de portal' });

describe('Revisión general · corregir el número de portal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(capacidadNumeroPortal).mockResolvedValue({ habilitada: true, alcance: 'numero-portal' });
    vi.mocked(guardarNumeroPortal).mockImplementation(async (registroId, version, numero) => {
      const correccion = { id: registroId, registroId, campanaId: 'c26', valores: { numero }, porId: 'admin', fecha: '2026-12-24T10:00:00Z', motivo: 'x', historial: [] };
      return { registroId, version: version + 1, accion: 'numero', correccion, entidades: [
        { c: '_raiz', id: 'raiz', v: { secuencia: 77 } }, { c: 'correccionesRegistros', id: registroId, v: correccion },
        { c: 'locales', id: 'loc-' + registroId, v: { id: 'loc-' + registroId } },
        { c: 'vinculos', id: 'v-' + registroId, v: { ...actual.vinculos['v-' + registroId], localId: 'loc-' + registroId, confianza: 'confirmada' } }] };
    });
  });

  it('guarda el número, crea el local en pantalla y pasa a la siguiente; no pide vacío/ocupado si solo falla el número', async () => {
    render(<Vista />);
    expect(screen.queryByText('Confirmar ocupado')).not.toBeInTheDocument();
    fireEvent.change(within(editor()).getByLabelText('Número de portal'), { target: { value: '12b' } });
    const guardar = within(editor()).getByRole('button', { name: /Guardar número/ });
    await waitFor(() => expect(guardar).toBeEnabled());
    fireEvent.click(guardar);
    await waitFor(() => expect(guardarNumeroPortal).toHaveBeenCalledWith('r1', 9, '12B'));
    await screen.findByText('Guardado correctamente. Siguiente incidencia preparada.');
    expect(actual.vinculos['v-r1'].localId).toBe('loc-r1');
    expect(actual.secuencia).toBe(77);
    expect(actual.registros.r1.datos.Num).toBe('');
  });

  it('«s/n» en un vacío sin metros: guarda y sigue en la fila, porque le falta otra corrección', async () => {
    render(<Vista />);
    fireEvent.click(screen.getByRole('button', { name: 'Registro siguiente' }));
    await waitFor(() => expect(within(editor()).getByRole('button', { name: /No tiene número/ })).toBeEnabled());
    fireEvent.click(within(editor()).getByRole('button', { name: /No tiene número/ }));
    fireEvent.click(within(editor()).getByRole('button', { name: /Guardar número/ }));
    await screen.findByText('Número guardado. Esta fila tiene además otra incidencia por revisar.');
    expect(guardarNumeroPortal).toHaveBeenCalledWith('r2', 9, 's/n');
    expect(screen.getByLabelText('Metros de fachada (solo vacíos)')).toBeInTheDocument();
  });

  it('no deja guardar «0» ni nada si el servidor aún no lo admite', async () => {
    vi.mocked(capacidadNumeroPortal).mockResolvedValue({ habilitada: false, motivo: 'Falta la migración 0022.' });
    render(<Vista />);
    expect(await screen.findByText('Falta la migración 0022.')).toBeInTheDocument();
    expect(within(editor()).getByRole('button', { name: /Guardar número/ })).toBeDisabled();
    expect(within(editor()).getByLabelText('Número de portal')).toBeDisabled();
  });
});
