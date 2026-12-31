import { useState } from 'react';
import { CheckCircle2, Upload } from 'lucide-react';
import { leerSesion, type SesionCalle } from '../../domain/aPieDeCalle';
import { itinerarioEnOficina, motivoNoEntregable } from '../../domain/calleAOficina';
import { censoDeCalle } from '../../domain/cicloCenso';
import type { FuenteOficina } from '../../store/fuenteOficina';
import { useContexto } from '../../store/contexto';
import { guardarCensos, prepararCalle, type PasoExcel } from '../../store/censosReal';
import { fmt } from '../../components/ui';
import { leerTexto } from '../espacios/leerArchivo';
import { Fallo, texto, useOperacion } from '../campaigns/operacionCenso';

/** ¿Puede esta cuenta pasar a Oficina lo anotado en la calle de esta campaña? */
export function puedePasarCalle(fuente: FuenteOficina | null, campanaId: string): boolean {
  return !!fuente?.soloLectura && !!(fuente.gestionCensos || fuente.censos?.cierre) && censoDeCalle(fuente.db, campanaId)
    && fuente.roles.some((r) => r === 'administrador' || r === 'coordinador');
}

/** Lo anotado en la calle entra en Oficina en dos toques: comprobar (sin guardar nada) y guardar. */
export function PasarAOficina({ sesion, alGuardar }: { sesion: SesionCalle; alGuardar?: () => void }) {
  const { fuente, ocupado, error, hacer } = useOperacion();
  const [plan, setPlan] = useState<{ sesion: SesionCalle; paso: PasoExcel; version: number } | null>(null);
  const [aviso, setAviso] = useState('');
  const listo = plan?.sesion === sesion ? plan : null; // si se anota algo más, hay que volver a comprobar
  const motivo = motivoNoEntregable(fuente.db, sesion);
  const inf = listo?.paso.analisis?.lote.archivos[0];

  const comprobar = () => hacer(async (_c, fresco) => {
    setPlan({ sesion, paso: await prepararCalle(fresco.db, fuente.personaId, sesion), version: fresco.info.version });
  });
  const guardar = async () => {
    const ok = await hacer(async (c, fresco) => {
      if (!listo || fresco.info.version !== listo.version) { setPlan(null); throw new Error('Otra persona ha guardado mientras tanto. Vuelve a comprobarlo.'); }
      await guardarCensos(c, fresco.info.espacioId, 'excel', listo.paso.antes, listo.paso.analisis!.lote.dbResultado!, listo.version);
    });
    if (!ok) return;
    alGuardar?.();
    await fuente.recargarReal?.().catch(() => setAviso('Ya está guardado en Oficina, pero la pantalla no se ha podido actualizar. Recarga la página.'));
  };
  if (itinerarioEnOficina(fuente.db, sesion.campanaId, sesion.itinerarioId)) {
    return <div className="t-info ok" role="status"><CheckCircle2 size={15} /> {sesion.codigo} ya está en Oficina.</div>;
  }
  return (
    <div className="col" style={{ gap: 8 }}>
      {motivo ? <p className="muted" style={{ margin: 0 }}>Para pasarlo a Oficina: {motivo.charAt(0).toLowerCase() + motivo.slice(1)}</p> : listo && inf ? <>
        <p style={{ margin: 0 }} role="status"><b>{fmt(inf.filas)} filas de {sesion.codigo}</b>{inf.pendientes ? ` · ${fmt(inf.pendientes)} sin local, para revisar` : ''}. Al guardar, este itinerario queda entregado: lo que se anote después en la calle no llegará a Oficina.</p>
        <button className="btn primario ap-grande" disabled={ocupado} onClick={() => void guardar()}>{ocupado ? 'Guardando…' : `Guardar ${sesion.codigo} en Oficina`}</button>
      </> : <button className="btn primario ap-grande" disabled={ocupado} onClick={() => void comprobar()}><Upload size={18} /> {ocupado ? 'Comprobando…' : `Pasar ${sesion.codigo} a Oficina`}</button>}
      <Fallo error={error} />
      {aviso && <div className="t-info aviso" role="status">{aviso}</div>}
    </div>
  );
}

/** Archivos que ha enviado el equipo desde otros móviles. Uno por itinerario. */
export function SubirDeLaCalle() {
  const { db, campana } = useContexto();
  const [sesiones, setSesiones] = useState<SesionCalle[]>([]);
  const [errores, setErrores] = useState<string[]>([]);
  const elegir = async (lista: FileList | null) => {
    const mal: string[] = [];
    const leidas: SesionCalle[] = [];
    for (const f of [...(lista ?? [])]) {
      try {
        const r = leerSesion(await leerTexto(f));
        if (!r.ok) mal.push(`${f.name}: ${r.error}`);
        else if (r.sesion.campanaId !== campana!.id || !db.itinerarios[r.sesion.itinerarioId]) mal.push(`${f.name}: es de otro censo o de otro municipio.`);
        else if ([...leidas, ...sesiones].some((s) => s.itinerarioId === r.sesion.itinerarioId)) mal.push(`${f.name}: ya hay un archivo de ${r.sesion.codigo}. Los de dos móviles no se juntan: quita uno para usar el otro.`);
        else leidas.push(r.sesion);
      } catch (e) { mal.push(`${f.name}: ${texto(e)}`); }
    }
    setErrores(mal);
    setSesiones((xs) => [...xs, ...leidas].sort((a, b) => a.codigo.localeCompare(b.codigo, 'es', { numeric: true })));
  };
  return (
    <div className="col" style={{ gap: 10 }}>
      <div><label className="btn"><Upload size={16} /> Subir archivos de la calle
        <input type="file" multiple hidden accept=".json,application/json" aria-label="Archivos de la calle"
          onChange={(e) => { void elegir(e.target.files); e.target.value = ''; }} /></label></div>
      {errores.map((e) => <Fallo key={e} error={e} />)}
      {sesiones.length > 0 && <ul className="lista-excel">{sesiones.map((s) => <li key={s.itinerarioId}>
        <div className="fila" style={{ flexWrap: 'wrap', marginBottom: 6 }}><b>{s.codigo}</b><span className="muted esp">anotado hasta el {new Date(s.actualizado).toLocaleString('es-ES')}</span>
          <button className="btn s fantasma" onClick={() => setSesiones((xs) => xs.filter((x) => x !== s))}>Quitar</button></div>
        <PasarAOficina sesion={s} />
      </li>)}</ul>}
    </div>
  );
}
