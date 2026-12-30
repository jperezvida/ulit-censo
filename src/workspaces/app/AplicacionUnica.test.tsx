import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { baseVacia } from '../../domain/db';
import { useFuenteOficina } from '../../store/fuenteOficina';

const servidor = vi.hoisted(() => ({
  sesion: true,
  denegar: false,
  logins: 0,
  lecturas: 0,
  censos: null as unknown,
  salidas: [] as unknown[],
  falloSalida: null as { message: string } | null,
  leidos: [] as string[],
}));

vi.mock('../../store/clienteSupabase', () => {
  const cliente = { auth: {
    getSession: async () => ({ data: { session: servidor.sesion ? { user: { id: 'usuario-institucional' } } : null }, error: null }),
    signInWithPassword: async () => { servidor.logins++; servidor.sesion = true; return { error: null }; },
    signOut: async (opciones?: unknown) => { servidor.salidas.push(opciones); return { error: servidor.falloSalida }; },
  },
    rpc: (_nombre: string) => {
      // La infraestructura de prueba representa un servidor anterior sin RPC
      // paginada: la aplicación debe caer a la lectura existente de forma segura.
      if (_nombre === 'ulit_censo_capacidad_censos') return Promise.resolve({ data: servidor.censos, error: null });
      const esAcceso = _nombre === 'ulit_censo_mis_espacios';
      const p = Promise.resolve({
        data: esAcceso ? ['real-medina-del-campo-2026', 'real-municipio-47186'].map((espacio_id) => ({ espacio_id, tipo: 'real', version: 4,
          rol: 'administrador', persona_id: 'coordinacion', escritura_habilitada: false })) : null,
        error: esAcceso ? null : { code: 'PGRST202', message: 'No instalada' },
      });
      return Object.assign(p, { abortSignal: () => p });
    },
  };
  return { clienteServidor: () => cliente };
});
vi.mock('../../store/almacenSupabase', () => ({
  AlmacenSupabase: class {
    constructor(_c: unknown, private espacio: string) {}
    async leer() {
      servidor.leidos.push(this.espacio);
      servidor.lecturas++;
      if (servidor.denegar) throw Error('Supabase deniega el acceso');
      const db = baseVacia();
      db.meta = { ...db.meta, espacio: 'real', espacioId: 'real-medina-del-campo-2026' };
      db.campanas = {
        'camp-real-2025': { id: 'camp-real-2025', municipioId: 'real-mun-medina', anio: 2025, nombre: 'Histórico real 2025' },
        'camp-real-2026': { id: 'camp-real-2026', municipioId: 'real-mun-medina', anio: 2026, nombre: 'Censo real 2026' },
      } as unknown as typeof db.campanas;
      return { db, info: { tipo: 'real', espacioId: 'real-medina-del-campo-2026', personaId: 'coordinacion', rol: 'administrador', version: 4 } };
    }
  },
}));
vi.mock('../../domain/espacios', () => ({
  verificarEspacio: () => [],
  personaEspacio: () => ({ id: 'coordinacion' }),
}));

import AplicacionUnica from './AplicacionUnica';

function PantallaAutentica() {
  const fuente = useFuenteOficina();
  return <div>
    <h1>Interfaz original completa</h1>
    <p>{fuente?.db.campanas['camp-real-2025']?.nombre}</p>
    <p>{fuente?.db.campanas['camp-real-2026']?.nombre}</p>
    <span>{fuente?.versionReal}</span>
    <span>{fuente?.soloLectura ? 'Sin escritura genérica' : 'Error de permisos'}</span>
    <button onClick={() => fuente?.elegirCampana?.('camp-real-2025')}>Elegir histórico</button>
    <p>Elegida: {fuente?.campanaId}</p>
  </div>;
}
const montar = () => render(<MemoryRouter initialEntries={['/campanas']}>
  <Routes><Route element={<AplicacionUnica />}><Route path="/campanas" element={<PantallaAutentica/>}/></Route></Routes>
</MemoryRouter>);

beforeEach(() => { localStorage.clear(); servidor.censos=null; servidor.salidas=[]; servidor.falloSalida=null; servidor.leidos=[]; servidor.sesion=true; servidor.denegar=false; servidor.logins=0; servidor.lecturas=0; });

describe('Una sola aplicación completa, nunca demo ni pantalla auxiliar', () => {
  it('muestra campañas auténticas en las rutas originales y permite elegir campaña en consulta', async () => {
    montar();
    await waitFor(() => expect(screen.getByText('Histórico real 2025')).toBeInTheDocument());
    expect(screen.getByText('Censo real 2026')).toBeInTheDocument();
    expect(screen.getByText('Sin escritura genérica')).toBeInTheDocument();
    expect(screen.queryByText('Datos simulados')).toBeNull();
    expect(screen.getByText('Elegida: camp-real-2026')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Elegir histórico'));
    expect(screen.getByText('Elegida: camp-real-2025')).toBeInTheDocument();
    expect(servidor.lecturas).toBe(1);
  });
  it('requiere iniciar sesión sin redirigir al viejo espacio auxiliar', async () => {
    servidor.sesion=false;
    montar();
    await waitFor(() => expect(screen.getByRole('button',{name:'Entrar en ULIT Censo'})).toBeInTheDocument());
    expect(screen.queryByText('Interfaz original completa')).toBeNull();
    fireEvent.change(screen.getByLabelText('Correo de la cuenta autorizada'), { target: { value: 'persona@example.invalid' } });
    fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'clave-test' } });
    fireEvent.click(screen.getByRole('button',{name:'Entrar en ULIT Censo'}));
    await waitFor(() => expect(screen.getByText('Histórico real 2025')).toBeInTheDocument());
    expect(servidor.logins).toBe(1);
  });
  it('presenta acceso institucional sin error rojo al pedir inicio de sesión', async () => {
    servidor.sesion=false;
    montar();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Bienvenido de nuevo' })).toBeInTheDocument());
    expect(screen.getByText('CÁTEDRA DE INNOVACIÓN PARA EL COMERCIO')).toBeInTheDocument();
    expect(screen.getByText('El comercio,', { exact: false })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Entrar en ULIT Censo' })).toBeEnabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Contraseña')).toHaveAttribute('type', 'password');
  });

  it('permite mostrar y ocultar la clave sin modificar la sesión ni enviar el formulario', async () => {
    servidor.sesion=false;
    montar();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mostrar contraseña' })).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'clave-solo-prueba' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar contraseña' }));
    expect(screen.getByLabelText('Contraseña')).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'Ocultar contraseña' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Ocultar contraseña' }));
    expect(screen.getByLabelText('Contraseña')).toHaveAttribute('type', 'password');
    expect(servidor.logins).toBe(0);
  });

  it('si Supabase falla, nunca sustituye reales por datos ficticios', async () => {
    servidor.denegar=true;
    montar();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Supabase deniega el acceso'));
    expect(screen.queryByText('Histórico real 2025')).toBeNull();
    expect(screen.queryByText('Censo real 2026')).toBeNull();
  });

  const MEDINA = { id: 'real-medina-del-campo-2026', nombre: 'Medina del Campo', version: 4, rol: 'administrador', personaId: 'coordinacion', gestionCensos: false };
  const VALLADOLID = { id: 'real-municipio-47186', nombre: 'Valladolid', version: 1, rol: 'administrador', personaId: 'coordinacion', gestionCensos: true };

  it('un municipio con el alta a medias no bloquea la entrada aunque fuera el último abierto', async () => {
    localStorage.setItem('ulit-censo:espacio', VALLADOLID.id);
    servidor.censos = { reglas: 23, puedeCrear: true, espacios: [MEDINA, VALLADOLID] };
    montar();
    await waitFor(() => expect(screen.getByText('Censo real 2026')).toBeInTheDocument());
    expect(servidor.leidos).toEqual([MEDINA.id]);
  });

  it('si el censo no se puede leer, ofrece otro municipio y cerrar sesión', async () => {
    servidor.denegar = true;
    servidor.censos = { reglas: 23, puedeCrear: true, espacios: [MEDINA, { ...VALLADOLID, version: 3 }] };
    montar();
    fireEvent.click(await screen.findByRole('button', { name: 'Abrir Valladolid' }));
    await waitFor(() => expect(servidor.leidos).toEqual([MEDINA.id, VALLADOLID.id]));
    servidor.falloSalida = { message: 'sin red' };
    fireEvent.click(await screen.findByRole('button', { name: 'Cerrar sesión' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('No se ha podido cerrar la sesión'));
    expect(servidor.salidas).toEqual([{ scope: 'local' }]); // no expulsa al móvil que está en la calle
  });
});
