import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExportacionTrabajo2026 } from './ExportacionTrabajo2026';
import { ExportacionCensoFinal } from './ExportacionCensoFinal';
import { AlertTriangle, Download, MapPinned, Printer } from 'lucide-react';
import { useContexto } from '../../store/contexto';
import { useFuenteOficina } from '../../store/fuenteOficina';
import { vigenteDe } from '../../store/FuenteVigente';
import { ambitoEfectivo, compararCampanas, resumenCampana } from '../../domain/estadisticas';
import { coberturaCalle, esCompletada, itinerariosDe } from '../../domain/consultas';
import { claseCampana } from '../../domain/municipios';
import { ambitoPrecenso } from '../../domain/precenso';
import { aCSV, COLUMNAS_TRADICIONALES, descargar, filasExport } from '../../domain/exportacion';
import { exportarRevisionGeneral } from '../../domain/exportacionRevisionGeneral';
import { GRUPOS_CANONICOS } from '../../domain/taxonomy';
import { Segmentado, Sim, fmt } from '../../components/ui';
import type { Id } from '../../domain/types';
import '../../styles/analisis.css';

type Tab = 'evolucion' | 'exportar';

export default function AnalisisPage() {
  const { campana, municipio } = useContexto();
  const [tab, setTab] = useState<Tab>('evolucion');
  if (!campana) return null;
  return (
    <div className="pagina">
      <div className="pagina-cab">
        <div className="esp">
          <div className="rotulo sin-linea">06 · Histórico y análisis · {municipio.nombre}</div>
          <h1>Evolución del comercio</h1>
          <p>Las comparaciones separan la evolución real (mismo ámbito) de lo incorporado por ampliación. Aperturas y cierres solo con correspondencia confirmada.</p>
        </div>
        <Link className="btn s" to="/visualizacion" title="El mapa de establecimientos está en el resumen de Visualización"><MapPinned size={14} /> Ver en el mapa</Link>
        <Segmentado valor={tab} onCambio={setTab} opciones={[{ v: 'evolucion', t: 'Evolución' }, { v: 'exportar', t: 'Exportar' }]} />
      </div>
      {tab === 'evolucion' && <Evolucion />}
      {tab === 'exportar' && <Exportar />}
    </div>
  );
}

function Evolucion() {
  const enReal = useFuenteOficina()?.soloLectura === true;
  const { db: guardada, campanas, campana } = useContexto();
  // Los mismos valores que Visualización y el Excel final: con las correcciones y revisiones de cada campaña.
  const db = useMemo(() => vigenteDe(guardada), [guardada]);
  const [aId, setA] = useState<Id>(campana?.campanaReferenciaId ?? campanas[Math.max(0, campanas.length - 2)]?.id);
  const [bId, setB] = useState<Id>(campana?.campanaReferenciaId ? campana.id : campanas[campanas.length - 1]?.id);
  const cmp = useMemo(() => (aId && bId && aId !== bId ? compararCampanas(db, aId, bId) : null), [db, aId, bId]);
  const trabajo2026 = useMemo(() =>
    enReal && bId && db.campanas[bId]?.anio === 2026
      ? exportarRevisionGeneral(db, bId).resumen
      : null, [db, bId, enReal]);
  const serie = useMemo(
    () =>
      campanas.map((c, i) => {
        const prev = campanas[i - 1];
        const ambPrev = prev ? ambitoEfectivo(db, prev) : new Set<Id>();
        const amb = [...ambitoEfectivo(db, c)];
        const comun = new Set(amb.filter((id) => !prev || ambPrev.has(id)));
        const ampl = new Set(amb.filter((id) => prev && !ambPrev.has(id)));
        const rC = resumenCampana(db, c.id, comun);
        const rA = resumenCampana(db, c.id, ampl);
        const cob = c.ambitoCalleIds.length ? c.ambitoCalleIds.filter((id) => esCompletada(coberturaCalle(db, c.id, id).estado)).length / c.ambitoCalleIds.length : 0;
        const r = resumenCampana(db, c.id);
        return { c, comun: rC.locales, ampl: rA.locales, cob, enCurso: c.estados.campo !== 'terminado', dig: r.digital, ocupados: r.ocupados };
      }),
    [db, campanas],
  );
  if (campanas.length < 2) return <div className="vacio-estado tarjeta">Se necesitan al menos dos campañas para comparar.</div>;
  const B = bId ? db.campanas[bId] : undefined;
  const maxSerie = Math.max(1, ...serie.map((s) => s.comun + s.ampl));
  const enCursoB = B && B.estados.campo !== 'terminado';
  const cobB = serie.find((s) => s.c.id === bId)?.cob ?? 0;

  return (
    <div className="an-rejilla">
      <div className="an-selector tarjeta">
        <span>Comparar</span>
        <select className="input" value={aId} onChange={(e) => setA(e.target.value)}>{campanas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select>
        <span>→</span>
        <select className="input" value={bId} onChange={(e) => setB(e.target.value)}>{campanas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select>
        <span className="esp" />
        {!enReal && <Sim texto="Cifras sobre datos ficticios" />}
      </div>
      {trabajo2026 && (
        <div className="t-info aviso an-ancho" style={{ margin: 0 }}>
          <AlertTriangle size={15} />
          <span>La campaña 2026 tiene <b>{fmt(trabajo2026.filas)} filas de Excel</b>:
            {' '}{fmt(trabajo2026.conIncidencias)} con incoherencias automáticas pendientes.
            Estos registros todavía no equivalen necesariamente a locales físicos conciliados.
            Las estadísticas de evolución cuentan los locales vinculados, con las correcciones y revisiones ya guardadas.
            {' '}<Link to="/oficina/revision-general">Abrir revisión general</Link>.
          </span>
        </div>
      )}
      {enCursoB && (
        <div className="t-info aviso an-ancho" style={{ margin: 0 }}>
          <AlertTriangle size={15} /> {B!.nombre} está en curso{cobB > 0 ? `: el campo cubre el ${Math.round(cobB * 100)} % de las calles del ámbito` : ''}. Los locales aún no visitados aparecen como «no observados» (indeterminados), nunca como cierres.
        </div>
      )}
      {cmp && (
        <>
          <div className="an-kpis an-ancho">
            <Kpi etq="Locales · ámbito comparable" a={cmp.anterior.locales} b={cmp.posteriorComparable.locales} sub={`${cmp.comparables.length} calles censadas en ambas campañas`} />
            <Kpi etq="Incorporados por ampliación" b={cmp.posteriorAmpliacion.locales} soloB sub={`${cmp.ampliacion.length} calles nuevas: no es crecimiento del comercio`} tono="ampl" />
            <Kpi etq="Vacíos · ámbito comparable" a={cmp.anterior.vacios} b={cmp.posteriorComparable.vacios} sub={`${pct(cmp.anterior.vacios, cmp.anterior.locales)} → ${pct(cmp.posteriorComparable.vacios, cmp.posteriorComparable.locales)} de los locales`} invertir />
            <Kpi etq="Indeterminados" b={cmp.indeterminados.noObservados + cmp.indeterminados.altasSinCorrespondencia + cmp.indeterminados.posiblesDesapariciones} soloB sub="sin correspondencia confirmada" tono="gris" />
          </div>

          <section className="tarjeta an-bloque">
            <h3>Cambios confirmados en el ámbito comparable</h3>
            <p className="muted">Solo locales con correspondencia confirmada entre {db.campanas[aId].anio} y {B!.anio}.</p>
            <BarrasFlujo
              filas={[
                { t: 'Sin cambios de ocupación', v: cmp.sinCambios, c: '#7d8ea8' },
                { t: 'Aperturas (vacío → ocupado o alta confirmada)', v: cmp.aperturas, c: '#0b7a53' },
                { t: 'Cierres (ocupado → vacío)', v: cmp.cierres, c: '#b42318' },
                { t: 'Cambio de negocio en el local', v: cmp.cambiosActividad, c: '#0065fe' },
              ]}
            />
            <h4>Indeterminados (no se interpretan)</h4>
            <BarrasFlujo
              rayado
              filas={[
                { t: 'Locales anteriores aún no observados', v: cmp.indeterminados.noObservados, c: '#97a3b5' },
                { t: 'Altas sin correspondencia confirmada', v: cmp.indeterminados.altasSinCorrespondencia, c: '#97a3b5' },
                { t: 'Posibles desapariciones físicas', v: cmp.indeterminados.posiblesDesapariciones, c: '#97a3b5' },
              ]}
            />
          </section>

          <section className="tarjeta an-bloque">
            <h3>Ocupados por grupo de actividad</h3>
            <p className="muted">Ámbito comparable. Gris: {db.campanas[aId].anio}; color: {B!.anio}.</p>
            <GruposComparados a={cmp.anterior.porGrupo} b={cmp.posteriorComparable.porGrupo} anioA={db.campanas[aId].anio} anioB={B!.anio} />
          </section>
        </>
      )}

      <section className="tarjeta an-bloque an-ancho">
        <h3>Locales por campaña: ámbito anterior y ampliación</h3>
        <p className="muted">La parte rayada son locales de calles incorporadas en esa campaña. Compararla con la anterior inflaría el crecimiento.</p>
        <div className="an-serie">
          {serie.map((s) => (
            <div key={s.c.id} className="an-serie-fila">
              <span className="mono an-serie-anio">{s.c.anio}</span>
              <div className="an-serie-barra">
                <span className="seg comun" style={{ width: `${(s.comun / maxSerie) * 100}%` }} title={`${s.c.nombre}: ${fmt(s.comun)} locales en calles ya censadas`} />
                {s.ampl > 0 && <span className="seg ampl" style={{ width: `${(s.ampl / maxSerie) * 100}%` }} title={`${fmt(s.ampl)} locales en calles de ampliación`} />}
              </div>
              <span className="an-serie-v num">
                <b>{fmt(s.comun + s.ampl)}</b>
                {s.ampl > 0 && <span className="muted"> · +{fmt(s.ampl)} ampl.</span>}
                {s.enCurso && <span className="chip aviso" style={{ marginLeft: 6 }}>en curso · {Math.round(s.cob * 100)} % calles</span>}
              </span>
            </div>
          ))}
        </div>
        <div className="an-leyenda">
          <span><i className="seg comun" /> Calles ya censadas en la campaña anterior</span>
          <span><i className="seg ampl" /> Ampliación territorial</span>
        </div>
      </section>

      <section className="tarjeta an-bloque an-ancho">
        <h3>Digitalización (solo mediciones verificadas en cada campaña)</h3>
        <table className="tabla an-dig">
          <thead><tr><th>Campaña</th><th>Verificados</th><th>Página web</th><th>Google Business</th><th>Instagram</th><th>Sin verificar</th></tr></thead>
          <tbody>
            {serie.map((s) => (
              <tr key={s.c.id}>
                <td><b>{s.c.nombre}</b></td>
                <td className="num">{fmt(s.dig.verificados)} / {fmt(s.ocupados)}</td>
                <td><MiniPct v={s.dig.conWeb} n={s.dig.verificados} /></td>
                <td><MiniPct v={s.dig.conGoogle} n={s.dig.verificados} /></td>
                <td><MiniPct v={s.dig.conInstagram} n={s.dig.verificados} /></td>
                <td className="num muted">{fmt(s.dig.sinVerificar)}{s.dig.sinVerificar > 0 && s.dig.verificados === 0 ? ' · pendiente de revisar' : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted" style={{ fontSize: 12 }}>Un dato de una campaña anterior no cuenta como verificado en la siguiente.</p>
      </section>
    </div>
  );
}

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)} %` : '—');

function Kpi({ etq, a, b, sub, soloB, tono, invertir }: { etq: string; a?: number; b: number; sub: string; soloB?: boolean; tono?: 'ampl' | 'gris'; invertir?: boolean }) {
  const d = a !== undefined ? b - a : 0;
  const bueno = invertir ? d < 0 : d > 0;
  return (
    <div className={`an-kpi tarjeta ${tono ?? ''}`}>
      <div className="an-kpi-etq">{etq}</div>
      <div className="an-kpi-v num">
        {!soloB && a !== undefined && <span className="an-kpi-a">{fmt(a)} →</span>}
        {soloB && tono === 'ampl' ? '+' : ''}{fmt(b)}
        {!soloB && a !== undefined && d !== 0 && <span className={`an-delta ${bueno ? 'up' : 'down'}`}>{d > 0 ? '+' : ''}{fmt(d)}</span>}
      </div>
      <div className="an-kpi-sub">{sub}</div>
    </div>
  );
}

function BarrasFlujo({ filas, rayado }: { filas: { t: string; v: number; c: string }[]; rayado?: boolean }) {
  const max = Math.max(1, ...filas.map((f) => f.v));
  return (
    <div className="an-flujo">
      {filas.map((f) => (
        <div key={f.t} className="an-flujo-fila" title={`${f.t}: ${fmt(f.v)}`}>
          <span className="an-flujo-t">{f.t}</span>
          <div className="an-flujo-barra">
            <span className={rayado ? 'rayado' : ''} style={{ width: `${(f.v / max) * 100}%`, background: rayado ? undefined : f.c }} />
          </div>
          <b className="num">{fmt(f.v)}</b>
        </div>
      ))}
    </div>
  );
}

function GruposComparados({ a, b, anioA, anioB }: { a: Record<string, number>; b: Record<string, number>; anioA: number; anioB: number }) {
  const sin = 'Sin clasificar';
  const grupos = [...GRUPOS_CANONICOS, ...(a[sin] || b[sin] ? [{ codigo: '-', nombre: sin, color: '#97a3b5' }] : [])];
  const max = Math.max(1, ...Object.values(a), ...Object.values(b));
  return (
    <div className="an-grupos">
      {grupos.map((g) => (
        <div key={g.codigo} className="an-grupo">
          <span className="an-grupo-t">{g.nombre}</span>
          <div className="an-grupo-barras">
            <div className="an-gb" title={`${g.nombre} ${anioA}: ${a[g.nombre] ?? 0}`}><span style={{ width: `${((a[g.nombre] ?? 0) / max) * 100}%`, background: '#b9c2cf' }} /><em className="num">{fmt(a[g.nombre] ?? 0)}</em></div>
            <div className="an-gb" title={`${g.nombre} ${anioB}: ${b[g.nombre] ?? 0}`}><span style={{ width: `${((b[g.nombre] ?? 0) / max) * 100}%`, background: g.color }} /><em className="num">{fmt(b[g.nombre] ?? 0)}</em></div>
          </div>
        </div>
      ))}
    </div>
  );
}

function MiniPct({ v, n }: { v: number; n: number }) {
  const p = n ? v / n : 0;
  return (
    <span className="an-minipct" title={`${v} de ${n}`}>
      <span className="an-minipct-b"><span style={{ width: `${p * 100}%` }} /></span>
      <span className="num">{n ? `${Math.round(p * 100)} %` : '—'}</span>
    </span>
  );
}

function Exportar() {
  const enReal = useFuenteOficina()?.soloLectura === true;
  const { db, campana, municipio } = useContexto();
  const its = useMemo(() => (campana ? itinerariosDe(db, campana.id) : []), [db, campana]);
  const [ambito, setAmbito] = useState<string>('todo');
  const filas = useMemo(() => {
    if (!campana) return [];
    if (ambito === 'todo') return filasExport(db, campana.id);
    if (ambito.startsWith('it:')) return filasExport(db, campana.id, { itinerarioId: ambito.slice(3) });
    return filasExport(db, campana.id, { calleIds: new Set([ambito.slice(2)]) });
  }, [db, campana, ambito]);
  const conCalles = useMemo(() => its.filter((i) => ambitoPrecenso(db, i.id).origen !== 'vacio'), [db, its]);
  if (!campana) return null;
  const callesCampana = campana.ambitoCalleIds.map((id) => db.calles[id]).filter(Boolean).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  const nombre = `${municipio.nombre.replace(/\s+/g, '_')}_${campana.anio}_${ambito === 'todo' ? 'completo' : ambito.replace(':', '-')}.csv`;
  return (
    <div className="an-export">
      <ExportacionCensoFinal db={db} campanaId={campana.id} />
      {campana.anio === 2026 && <ExportacionTrabajo2026 db={db} campanaId={campana.id} its={its} municipio={municipio.nombre} />}
      {campana.anio !== 2026 ? (
      <div className="tarjeta an-bloque">
        <h3>{campana.anio === 2026 ? 'Exportación de locales conciliados · provisional' : 'Excel compatible con el censo tradicional'}</h3>
        <div className="fila" style={{ flexWrap: 'wrap' }}>
          <select className="input" style={{ width: 280 }} value={ambito} onChange={(e) => setAmbito(e.target.value)}>
            <option value="todo">{municipio.nombre} · {campana.nombre} completo</option>
            <optgroup label="Por itinerario">{its.map((i) => <option key={i.id} value={`it:${i.id}`}>{i.codigo} · {i.nombre}</option>)}</optgroup>
            <optgroup label="Por calle">{callesCampana.map((c) => <option key={c.id} value={`c:${c.id}`}>{c.nombre}</option>)}</optgroup>
          </select>
          <button className="btn primario" onClick={() => descargar(nombre, aCSV(filas))} disabled={!filas.length}><Download size={15} /> Descargar CSV ({fmt(filas.length)} filas)</button>
          {!enReal && <Sim texto="Contenido ficticio" />}
        </div>
        <p className="muted" style={{ fontSize: 12 }}>
          {campana.anio === 2026 && 'Esta exportación se construye solo con los locales físicos vinculados. No incluye automáticamente todas las filas de itinerarios ni incorpora la capa de correcciones de Fase 1. Para el trabajo de campo completo utiliza el archivo de trabajo anterior. '}
          CSV con separador «;» y UTF-8, se abre directamente en Excel. Columnas provisionales hasta recibir la estructura real; las métricas digitales indican si están verificadas en esta campaña.
        </p>
        <div className="dat-tabla scroll-fino" style={{ maxHeight: 360 }}>
          <table className="tabla">
            <thead><tr>{COLUMNAS_TRADICIONALES.slice(0, 12).map((c) => <th key={c}>{c}</th>)}</tr></thead>
            <tbody>{filas.slice(0, 25).map((f, i) => <tr key={i}>{COLUMNAS_TRADICIONALES.slice(0, 12).map((c) => <td key={c} style={{ whiteSpace: 'nowrap' }}>{f[c]}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </div>
      ) : (
        <p className="muted" style={{ fontSize: 12 }}>
          Para Power BI usa el «Excel final». El Excel de trabajo conserva además el origen y las correcciones de cada fila.
        </p>
      )}
      {claseCampana(campana) === 'operativa' && <div className="tarjeta an-bloque">
        <h3>Hojas de campo</h3>
        <p className="muted">Una hoja por itinerario, calle a calle y por acera, con los locales del censo anterior y espacio para anotar. Se imprime desde «Salida a calle».</p>
        <div className="an-its">
          {conCalles.length === 0 && <span className="muted">Esta campaña no tiene itinerarios con calles.</span>}
          {conCalles.map((i) => (
            <Link key={i.id} className="btn" to={`/salida/${i.id}`} style={{ borderLeft: `4px solid ${i.color}` }}>
              <Printer size={14} /> {i.codigo}{i.nombre !== `Itinerario ${i.codigo}` && ` · ${i.nombre}`}
            </Link>
          ))}
        </div>
      </div>}
    </div>
  );
}
