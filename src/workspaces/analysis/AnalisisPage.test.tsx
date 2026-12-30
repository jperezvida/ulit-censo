import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { baseVacia } from '../../domain/db';
import type { Campana, Itinerario } from '../../domain/types';
import { FuenteOficinaContext } from '../../store/fuenteOficina';
import AnalisisPage from './AnalisisPage';

vi.mock('../../components/mapa/MapaBase', () => ({ MapaBase: () => <div /> }));

/** Datos sintéticos: un itinerario con calles y otro todavía sin ellas. */
function exportar(campanaId: string) {
  const db = baseVacia();
  db.meta = { espacio: 'real', espacioId: 'espacio-prueba' };
  db.municipios.m = { id: 'm', nombre: 'Villa de Prueba', provincia: 'X', fuenteCallejero: 'osm' };
  db.calles.olmo = { id: 'olmo', municipioId: 'm', nombre: 'Calle del Olmo', tipoVia: 'Calle', segmentos: [], longitudM: 100, procedencia: 'osm', refsFuente: [] };
  const estados = { planificacion: 'pendiente', campo: 'pendiente', revision: 'pendiente', validacion: 'pendiente' } as const;
  const c = { municipioId: 'm', ambitoCalleIds: [], ampliacionCalleIds: [], estados, periodo: { inicio: '2027-01-01' }, procedencia: 'importado' } as unknown as Campana;
  db.campanas.c26 = { ...c, id: 'c26', anio: 2025, nombre: 'Censo 2025', tipo: 'historico-importado' };
  db.campanas.c27 = { ...c, id: 'c27', anio: 2027, nombre: 'Censo 2027', tipo: 'actualizacion', campanaReferenciaId: 'c26' };
  const it = (id: string, codigo: string, campana: string, tramos: Itinerario['tramos']): Itinerario => ({ id, campanaId: campana, codigo, nombre: `Itinerario ${codigo}`, color: '#005bff', origen: 'excel', tramos, asignadosIds: [], creado: '2027-01-01' });
  db.itinerarios.a = it('a', 'IT1', 'c27', [{ calleId: 'olmo', acera: 'ambas', orden: 1 }]);
  db.itinerarios.b = it('b', 'IT2', 'c27', []);
  db.itinerarios.v = it('v', 'IT9', 'c26', [{ calleId: 'olmo', acera: 'ambas', orden: 1 }]);
  render(<FuenteOficinaContext.Provider value={{ db, campanaId, personaId: 'p', roles: ['coordinador'], soloLectura: true, aplicar: () => false }}>
    <MemoryRouter><AnalisisPage /></MemoryRouter></FuenteOficinaContext.Provider>);
  fireEvent.click(screen.getByText('Exportar'));
}

describe('Análisis › Exportar › Hojas de campo', () => {
  it('lleva a la hoja imprimible de «Salida a calle» solo de los itinerarios con calles', () => {
    exportar('c27');
    expect(screen.getByRole('link', { name: /IT1/ })).toHaveAttribute('href', '/salida/a');
    expect(screen.queryByRole('link', { name: /IT2/ })).toBeNull();
  });
  it('un censo anterior no ofrece hojas de campo', () => {
    exportar('c26');
    expect(screen.queryByText('Hojas de campo')).toBeNull();
  });
});
