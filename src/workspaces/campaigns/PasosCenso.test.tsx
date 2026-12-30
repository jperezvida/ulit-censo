import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { baseVacia } from '../../domain/db';
import type { Campana } from '../../domain/types';
import type { Rol } from '../../domain/types';
import { FuenteOficinaContext, type FuenteOficina } from '../../store/fuenteOficina';
import { Shell } from '../../components/Shell';
import OficinaPage from '../office/OficinaPage';
import CampanasPage from './CampanasPage';

/** Datos sintéticos: municipio nuevo con el censo 2026 terminado o abierto. */
function fuente(o: { terminado?: boolean; con2027?: boolean; rol?: Rol; gestion?: boolean; crear?: boolean } = {}): FuenteOficina {
  const db = baseVacia();
  db.meta = { espacio: 'real', espacioId: 'real-municipio-47186' };
  db.municipios.m = { id: 'm', nombre: 'Villa de Prueba', provincia: 'X', fuenteCallejero: 'osm' };
  db.personas.p = { id: 'p', nombre: 'Persona Uno', iniciales: 'PU', roles: ['coordinador'], color: '#000' };
  const f = o.terminado ? 'terminado' : 'pendiente';
  const c = { id: 'c26', municipioId: 'm', anio: 2026, nombre: 'Censo 2026', tipo: 'nuevo', periodo: { inicio: '2026-01-01' }, ambitoCalleIds: [], ampliacionCalleIds: [],
    estados: { planificacion: f, campo: f, revision: f, validacion: f }, procedencia: 'manual' } as Campana;
  db.campanas.c26 = c;
  if (o.con2027) db.campanas.c27 = { ...c, id: 'c27', anio: 2027, nombre: 'Censo 2027', tipo: 'actualizacion', campanaReferenciaId: 'c26', estados: { planificacion: 'pendiente', campo: 'pendiente', revision: 'pendiente', validacion: 'pendiente' } };
  return {
    db, campanaId: o.con2027 ? 'c27' : 'c26', personaId: 'p', roles: [o.rol ?? 'coordinador'], aplicar: () => false, soloLectura: true,
    gestionCensos: o.gestion ?? true, elegirCampana: vi.fn(), elegirEspacio: vi.fn(async () => undefined),
    censos: { puedeCrear: o.crear ?? false, espacios: [{ id: 'real-medina-del-campo-2026', nombre: 'Medina', version: 5, rol: 'coordinador', personaId: 'p', gestionCensos: false }] },
  };
}
const ver = (f: FuenteOficina, que = <CampanasPage />) => render(<MemoryRouter><FuenteOficinaContext.Provider value={f}>{que}</FuenteOficinaContext.Provider></MemoryRouter>);

describe('Pasos del censo en un municipio nuevo', () => {
  it('abierto: pide los Excel y no deja terminar sin ellos', () => {
    ver(fuente());
    expect(screen.getByLabelText('Excel de los itinerarios')).toBeInTheDocument();
    expect(screen.getByText('Suba antes los Excel de los itinerarios.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Terminar censo/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Consultar oficina/ })).toBeNull();
  });
  it('terminado: ofrece empezar 2027 y ya no admite Excel', () => {
    ver(fuente({ terminado: true }));
    expect(screen.getByRole('button', { name: /Empezar censo 2027/ })).toBeEnabled();
    expect(screen.queryByLabelText('Excel de los itinerarios')).toBeNull();
  });
  it('2027: lleva a la calle; quien solo hace campo no ve la subida', () => {
    const { unmount } = ver(fuente({ terminado: true, con2027: true }));
    expect(screen.getByRole('link', { name: /Salir a la calle/ })).toHaveAttribute('href', '/salida');
    unmount();
    ver(fuente({ rol: 'investigador' }));
    expect(screen.queryByLabelText('Excel de los itinerarios')).toBeNull();
  });
  it('en Medina no aparecen los pasos; añadir municipio exige permiso', () => {
    const { unmount } = ver(fuente({ gestion: false, crear: true, rol: 'administrador' }));
    expect(screen.queryByLabelText(/Pasos del/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Añadir municipio' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Valladolid');
    unmount();
    ver(fuente({ gestion: false }));
    expect(screen.queryByRole('button', { name: 'Añadir municipio' })).toBeNull();
  });
  it('se cambia de municipio desde la barra y desde la cartera, y Oficina no se ofrece', () => {
    const f = fuente();
    const { unmount } = ver(f, <Shell />);
    expect(screen.queryByRole('link', { name: 'Oficina' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Villa de Prueba/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Medina' }));
    expect(f.elegirEspacio).toHaveBeenCalledWith('real-medina-del-campo-2026');
    unmount();
    ver(f, <OficinaPage />);
    expect(screen.getByText(/todavía no está disponible/)).toBeInTheDocument();
  });
  it('un alta a medias no se ofrece para abrir, pero sí para terminarla', () => {
    const f = fuente({ gestion: false, crear: true, rol: 'administrador' });
    f.db.meta.espacioId = 'real-medina-del-campo-2026';
    f.censos!.espacios.push({ id: 'real-municipio-47186', nombre: 'Valladolid', version: 1, rol: 'administrador', personaId: 'p', gestionCensos: true });
    const { unmount } = ver(f);
    expect(screen.queryByText('Abrir este municipio')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Añadir municipio' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('quedó a medias');
    unmount();
    ver(f, <Shell />);
    fireEvent.click(screen.getByRole('button', { name: /Villa de Prueba/ }));
    expect(screen.queryByRole('button', { name: 'Valladolid' })).toBeNull();
  });
  it('cualquier persona puede cerrar la sesión, confirmándolo antes', () => {
    const f = { ...fuente({ rol: 'investigador' }), salir: vi.fn(async () => undefined) };
    const confirmar = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    ver(f, <Shell />);
    expect(screen.queryByRole('button', { name: /Administración/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
    expect(f.salir).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
    expect(f.salir).toHaveBeenCalledTimes(1);
    confirmar.mockRestore();
  });
});
