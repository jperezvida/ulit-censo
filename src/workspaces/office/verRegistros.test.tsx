// Datos SINTÉTICOS: «Ver registros» del censo real es una consulta con los valores vigentes.
import { beforeAll, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { libroConFilas } from '../../data/xlsxItinerarios';
import { escenario, importar } from '../../domain/censo2026.fixture';
import type { BaseDatos } from '../../domain/db';
import { FuenteOficinaContext } from '../../store/fuenteOficina';
import EspacioOficina from './EspacioOficina';

let db: BaseDatos;
let campanaId: string;
beforeAll(async () => {
  const e = await escenario();
  const p = await importar(e.db, e, 'IT1', await libroConFilas('IT1', [{ calle: 'Calle Real', num: 20, nombre: 'NOMBRE ANTIGUO', fecha: '2026-05-02' }]), 'IT1_SINTETICO.xlsx');
  db = p.aplicar().db; campanaId = e.campanaId;
  const id = Object.values(db.registros).find((r) => r.itinerarioId)!.id;
  db = { ...db, correccionesRegistros: { [id]: { id, registroId: id, campanaId, valores: { nombre: 'NOMBRE CORREGIDO' }, porId: 'p', fecha: '2026-11-20', motivo: 'prueba' } as never } };
});

describe('Oficina › Ver registros (censo real)', () => {
  it('enseña el dato corregido, sin pistas de edición ni «Guardado»', () => {
    render(<FuenteOficinaContext.Provider value={{ db, campanaId, personaId: 'p', roles: ['coordinador'], soloLectura: true, aplicar: () => false }}>
      <MemoryRouter initialEntries={['/oficina/municipal?tarea=todos&filtro=todos']}><Routes><Route path="/oficina/municipal" element={<EspacioOficina municipal />} /></Routes></MemoryRouter>
    </FuenteOficinaContext.Provider>);
    expect(screen.getAllByText('NOMBRE CORREGIDO').length).toBeGreaterThan(0);
    expect(screen.queryByText('NOMBRE ANTIGUO')).toBeNull();
    expect(screen.getByText(/Vista de consulta/)).toBeInTheDocument();
    expect(screen.queryByText('Guardado')).toBeNull();
    expect(screen.queryByText(/F2 edita/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Deshacer' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Abrir ficha de NOMBRE CORREGIDO' }));
    expect(screen.getByLabelText('Nombre comercial')).toHaveValue('NOMBRE CORREGIDO');
    expect(screen.queryByText(/catálogo de demostración|otro catálogo/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /Aprobar registro/ })).toBeNull();
  });
});
