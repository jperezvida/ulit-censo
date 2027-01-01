import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { clienteServidor } from '../../store/clienteSupabase';
import { useFuenteOficina } from '../../store/fuenteOficina';
import { leerCensoReal } from '../../store/importacionExcelReal';

export const texto = (e: unknown) => {
  const t = e instanceof Error ? e.message : String(e);
  return /failed to fetch|networkerror|load failed/i.test(t) ? 'Se ha cortado la conexión. Inténtalo de nuevo.' : t;
};
export const cliente = () => {
  const c = clienteServidor();
  if (!c) throw new Error('No hay conexión con el servidor.');
  return c;
};

/** Operación con lectura fresca del servidor: nunca parte de lo que hay en pantalla. */
export function useOperacion() {
  const fuente = useFuenteOficina()!;
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState('');
  const hacer = async (fn: (c: ReturnType<typeof cliente>, fresco: Awaited<ReturnType<typeof leerCensoReal>>) => Promise<void>) => {
    setOcupado(true); setError('');
    try {
      const c = cliente();
      await fn(c, await leerCensoReal(c, fuente.db.meta.espacioId!));
      return true;
    } catch (e) { setError(texto(e)); return false; } finally { setOcupado(false); }
  };
  return { fuente, ocupado, error, hacer };
}

export const Fallo = ({ error }: { error: string }) => (error ? <div className="t-info error" role="alert"><AlertTriangle size={15} />{error}</div> : null);
