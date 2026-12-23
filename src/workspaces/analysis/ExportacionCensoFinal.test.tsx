// Datos SINTÉTICOS: ninguna fila procede de un censo real.
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { baseVacia, type BaseDatos } from '../../domain/db';
import { ExportacionCensoFinal } from './ExportacionCensoFinal';

function prueba(conFilas = true): BaseDatos {
  const db = baseVacia();
  db.municipios.v = { id: 'v', nombre: 'Villa Sintética' } as never;
  db.campanas.c26 = { id: 'c26', municipioId: 'v', anio: 2026, nombre: 'Censo 2026', tipo: 'actualizacion',
    periodo: { inicio: '2026-01-01' }, ambitoCalleIds: [], ampliacionCalleIds: [],
    estados: { planificacion: 'pendiente', campo: 'pendiente', revision: 'pendiente', validacion: 'pendiente' }, procedencia: 'importado' };
  if (!conFilas) return db;
  db.importaciones.i1 = { id: 'i1', campanaId: 'c26', municipioId: 'v', archivo: 'IT1.xlsx', tipo: 'C-excel-itinerario',
    fecha: '2026-11-10', filas: 2, huella: 'abc', estado: 'confirmada', resumen: {}, procedencia: 'importado' };
  db.registros.r1 = { id: 'r1', fila: 2, importacionId: 'i1', datos: { 'Dirección': 'Calle Uno', Num: '1', 'Local Vacío': '1', 'Long fachada': '4' } };
  db.registros.r2 = { id: 'r2', fila: 3, importacionId: 'i1', datos: { 'Dirección': 'Calle Dos', Num: '2', 'Local Vacío': '0', 'Nombre del negocio': 'Tienda' } };
  return db;
}

describe('Tarjeta «Excel final»', () => {
  it('muestra las filas, el desglose y avisa de que es provisional si hay pendientes', () => {
    render(<ExportacionCensoFinal db={prueba()} campanaId="c26" />);
    expect(screen.getByRole('button', { name: /Descargar Excel final \(2 filas\)/ })).toBeEnabled();
    expect(screen.getByText(/1 ocupados · 1 vacíos/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('provisional');
    expect(screen.getByRole('status')).toHaveTextContent('1 fila tiene algo pendiente');
  });

  it('sin filas, el botón queda desactivado y lo explica', () => {
    render(<ExportacionCensoFinal db={prueba(false)} campanaId="c26" />);
    expect(screen.getByRole('button', { name: /Descargar Excel final \(0 filas\)/ })).toBeDisabled();
    expect(screen.getByText('Esta campaña todavía no tiene filas censadas.')).toBeInTheDocument();
  });
});
