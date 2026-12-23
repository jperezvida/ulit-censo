import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import type { BaseDatos } from '../../domain/db';
import type { Id } from '../../domain/types';
import { exportarCensoFinal } from '../../domain/exportacionCensoFinal';
import { fmt } from '../../components/ui';

/** Excel final de la campaña con las 27 columnas del censo municipal (para Power BI). */
export function ExportacionCensoFinal({ db, campanaId }: { db: BaseDatos; campanaId: Id }) {
  const datos = useMemo(() => exportarCensoFinal(db, campanaId), [db, campanaId]);
  const [generando, setGenerando] = useState(false);
  const [error, setError] = useState('');
  const { resumen: r } = datos;
  // Nombre de archivo sin tildes ni símbolos: algunos navegadores descartan el nombre si los lleva.
  const base = datos.municipio.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const nombre = `${base || 'censo'}_${datos.anio}_censo_final.xlsx`;

  const descargar = async () => {
    if (!r.filas || generando) return;
    setError('');
    setGenerando(true);
    try {
      // Se carga solo al pulsar: el generador de Excel no pesa en la carga de la página.
      const { generarXlsxCensoFinal, descargarXlsxCensoFinal } = await import('../../domain/exportacionCensoFinalXlsx');
      descargarXlsxCensoFinal(nombre, await generarXlsxCensoFinal(datos));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo crear el Excel final.');
    } finally {
      setGenerando(false);
    }
  };

  return <section className="tarjeta an-bloque">
    <h3>Excel final · formato del censo (Power BI)</h3>
    <p className="muted">Hoja «Datos» con las <b>27 columnas del censo municipal</b>, en el mismo orden y con los mismos
      nombres que el de 2025 (sin Municipio, itinerario ni Orden Par). Una fila por local censado, con las correcciones y
      revisiones hechas en Oficina para esta campaña.</p>
    <div className="fila" style={{ flexWrap: 'wrap', gap: 10 }}>
      <button className="btn primario" type="button" disabled={!r.filas || generando} onClick={() => void descargar()}>
        <Download size={15} /> {generando ? 'Preparando Excel…' : `Descargar Excel final (${fmt(r.filas)} filas)`}
      </button>
    </div>
    {error && <p role="alert" style={{ color: 'var(--e-error, #b42318)' }}>{error}</p>}
    {!r.filas && <p className="muted" style={{ marginTop: 12 }}>Esta campaña todavía no tiene filas censadas.</p>}
    {r.filas > 0 && <>
      <p className="muted" style={{ marginTop: 12, fontSize: 13 }}>
        {fmt(r.ocupados)} ocupados · {fmt(r.vacios)} vacíos
        {r.sinEstado > 0 && <> · {fmt(r.sinEstado)} sin indicar si están vacíos</>}
        {r.sinLocal > 0 && <> · {fmt(r.sinLocal)} sin situar en el mapa</>}
      </p>
      <p role="status" style={{ fontSize: 13, padding: '8px 12px', borderRadius: 8, border: '1px solid',
        ...(r.conPendientes ? { background: '#fff7e6', borderColor: '#fbd9a0', color: '#8a5300' } : { background: '#eef8f1', borderColor: '#bfe3cb', color: '#1d5e35' }) }}>
        {r.conPendientes
          ? <>Archivo <b>provisional</b>: {r.conPendientes === 1 ? '1 fila tiene' : `${fmt(r.conPendientes)} filas tienen`} algo pendiente (categoría, franquicia, redes o avisos).
            Se listan en la hoja «Pendientes» y no alteran la hoja «Datos».</>
          : <>Sin pendientes: el archivo está completo.</>}
      </p>
    </>}
  </section>;
}
