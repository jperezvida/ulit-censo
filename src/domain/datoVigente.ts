import { kNC, kRev, type BaseDatos } from './db';
import { revisionDe } from './consultas';
import { ID_CATALOGO_2026 } from './catalogo2026';
import { revisionesVigentes, valoresVigentesRegistro } from './exportacionRevisionGeneral';
import { claveCategoria2026, CLAVES_CATEGORIA, type ValoresCategoria } from './revisionCategoriaIT1';
import { decisionesDigitalValidas, digitalRegistroCompleta } from './revisionDigitalRegistros';
import { auditarRevisionGeneral, numeroPortalCorregido } from './revisionGeneral';
import { NODOS_2026 } from './taxonomy';
import { normalizar } from './text';
import { PERFIL_ITINERARIO_28 } from './xlsx/perfilesImportacion';
import type { CampoDigitalRegistro, DatoDigital, Id, Observacion, Ocupacion, VariableDigital } from './types';

/**
 * UN SOLO DATO: lo que se corrige y revisa en Oficina se guarda POR FILA del Excel, mientras que los
 * gráficos, Análisis y «Ver registros» leen locales y negocios. Aquí se traslada el valor vigente de
 * cada fila (la MISMA regla que el Excel final, `valoresVigentesRegistro`) a su local y su negocio.
 *
 * Es una vista en memoria: nunca se guarda, no modifica la base recibida y solo toca los datos de la
 * campaña indicada. No usar como origen de una escritura.
 */
export interface VistaVigente {
  db: BaseDatos;
  /** Fila (registro) → valores vigentes, y si su clasificación sale de la fila y no del modelo por local. */
  filas: Map<Id, { valores: Record<string, string>; clasificacionDeFila: boolean; categoriaRevisada: boolean }>;
}

const CLAVES = PERFIL_ITINERARIO_28.columnas.map((c) => c.clave);
const SI_NO: VariableDigital[] = ['web', 'googleBusiness', 'ventaOnline', 'respondeResenas', 'instagram', 'facebook', 'twitter'];
const NUMERICAS: VariableDigital[] = ['numResenas', 'seguidoresInstagram', 'seguidoresFacebook', 'seguidoresTwitter'];
const siNo = (t: string) => (t === '1' ? 'si' : t === '0' ? 'no' : undefined);
const numero = (t: string) => (/^\d+([.,]\d+)?$/.test(t.trim()) ? Number(t.trim().replace(',', '.')) : undefined);
const decidida = (r?: { estado: string }) => r?.estado === 'aceptada' || r?.estado === 'corregida';

/** Nodo del catálogo 2026 que corresponde a los textos; si no encajan del todo, al menos su grupo. */
function nodoDe(v: ValoresCategoria): { actividadId: Id; descripcion?: string } | undefined {
  const exacto = claveCategoria2026(v);
  if (exacto) return { actividadId: exacto, descripcion: v.descripcionActividad.trim() || undefined };
  const g = normalizar(v.grupoActividad);
  if (!g) return undefined;
  const grupo = NODOS_2026.find((n) => n.nivel === 1 && (normalizar(n.nombre) === g || normalizar(n.nombre).startsWith(`${g} `)));
  const detalle = [v.actividad, v.subgrupo, v.grupoComercio].find((t) => t && normalizar(t) !== g);
  return grupo && { actividadId: grupo.id, descripcion: detalle };
}

export function vistaVigente(db0: BaseDatos, campanaId: Id): VistaVigente {
  const filas: VistaVigente['filas'] = new Map();
  const auditadas = auditarRevisionGeneral(db0, campanaId, { todasLasImportaciones: true }).filas;
  if (!auditadas.length) return { db: db0, filas };
  const db: BaseDatos = {
    ...db0, negocios: { ...db0.negocios }, observaciones: { ...db0.observaciones }, ocupaciones: { ...db0.ocupaciones },
    clasificaciones: { ...db0.clasificaciones }, franquicias: { ...db0.franquicias }, digital: { ...db0.digital }, revisiones: { ...db0.revisiones },
  };
  // Los nodos que se asignan abajo son del catálogo 2026: la vista lo declara si la campaña no lo tenía anotado.
  const campana = db0.campanas[campanaId];
  if (!campana.catalogoId) db.campanas = { ...db0.campanas, [campanaId]: { ...campana, catalogoId: ID_CATALOGO_2026 } };
  const obsDe = new Map<Id, Observacion>();
  for (const o of Object.values(db0.observaciones)) {
    // El censo histórico no guarda `registroId`: observación y registro comparten el sufijo del id.
    if (o.campanaId === campanaId) obsDe.set(o.registroId ?? o.id.replace(/^obs-/, 'reg-'), o);
  }
  const ocuDe = new Map<Id, Ocupacion>();
  for (const o of Object.values(db0.ocupaciones)) if (o.desdeObservacionId && o.desdeCampanaId === campanaId) ocuDe.set(o.desdeObservacionId, o);
  const nodos = new Map<string, ReturnType<typeof nodoDe>>();

  for (const f of auditadas) {
    const rev = revisionesVigentes(db0, f, campanaId);
    const v = valoresVigentesRegistro(f, CLAVES, rev.categoria, rev.franquicia, rev.digital);
    const fila = { valores: v, clasificacionDeFila: false, categoriaRevisada: decidida(rev.categoria) };
    filas.set(f.id, fila);
    const obs = obsDe.get(f.id);
    if (!obs) continue;
    const corregido = (k: string) => !!f.correccion && Object.hasOwn(f.correccion.valores, k);
    const vacio = f.estado === 'desconocido' ? obs.datos.vacio : f.estado === 'vacio';
    let negocioId = vacio ? null : obs.datos.negocioId ?? null;
    let nuevo = false;

    // 1. Correcciones de la revisión general: ocupación, nombre, metros y número de portal.
    if (f.correccion) {
      if (!vacio && f.nombre.trim()) {
        nuevo = !negocioId;
        negocioId ??= `vigente-${f.id}`;
        db.negocios[negocioId] = { ...(db0.negocios[negocioId] ?? { id: negocioId, procedencia: 'importado' }), nombre: f.nombre };
      }
      const { metrosFachada: antes, ...datos } = obs.datos;
      const metros = corregido('fachada') ? numero(v.fachada) : antes;
      const portal = corregido('numero') ? /^(\d+)(.*)$/.exec(numeroPortalCorregido(v.numero) ?? '') : null;
      db.observaciones[obs.id] = { ...obs, tipo: vacio ? 'vacio' : obs.tipo === 'vacio' ? 'confirmado' : obs.tipo,
        datos: { ...datos, vacio, negocioId, nombre: vacio ? undefined : f.nombre || datos.nombre, ...(metros !== undefined ? { metrosFachada: metros } : {}),
          ...(portal ? { numero: Number(portal[1]), sufijo: portal[2] || undefined } : {}) } };
      const ocu = ocuDe.get(obs.id);
      if (ocu) db.ocupaciones[ocu.id] = { ...ocu, negocioId, metrosFachada: metros };
      else if (obs.localId && !Object.values(db0.ocupaciones).some((o) => o.localId === obs.localId && o.desdeCampanaId === campanaId)) {
        const id = `vigente-${f.id}`;
        db.ocupaciones[id] = { id, localId: obs.localId, negocioId, metrosFachada: metros, desdeCampanaId: campanaId, hastaCampanaId: campanaId, desdeObservacionId: obs.id, orden: 0 };
      }
    }
    if (!negocioId) continue;
    const k = kNC(negocioId, campanaId);

    // 2. Categoría: la revisada en Oficina o, si el negocio no tiene otra, la propuesta del Excel sin confirmar.
    if (rev.categoria || !db0.clasificaciones[k] || CLAVES_CATEGORIA.some(corregido)) {
      fila.clasificacionDeFila = true;
      const valores = Object.fromEntries(CLAVES_CATEGORIA.map((c) => [c, v[c] ?? ''])) as ValoresCategoria;
      const clave = JSON.stringify(valores);
      if (!nodos.has(clave)) nodos.set(clave, nodoDe(valores));
      const nodo = nodos.get(clave);
      if (nodo) {
        db.clasificaciones[k] = { negocioId, campanaId, ...nodo, catalogoId: ID_CATALOGO_2026, origen: rev.categoria?.estado === 'corregida' ? 'manual' : 'importado',
          confirmada: fila.categoriaRevisada, ...(rev.categoria ? { porId: rev.categoria.porId, fecha: rev.categoria.fecha } : {}) };
      } else delete db.clasificaciones[k];
    }

    // 3. Franquicia.
    if (decidida(rev.franquicia) || nuevo || corregido('franquicia')) {
      const respuesta = siNo(v.franquicia);
      const hecha = decidida(rev.franquicia);
      if (respuesta) db.franquicias[k] = { negocioId, campanaId, respuesta, origen: hecha ? 'manual' : 'importado', historial: db0.franquicias[k]?.historial ?? [],
        ...(hecha ? { porId: rev.franquicia!.porId, fecha: rev.franquicia!.fecha } : {}) };
      else delete db.franquicias[k];
    }

    // 4. Presencia digital: solo los campos decididos o corregidos; el resto conserva el dato importado.
    const decisiones = decisionesDigitalValidas(rev.digital?.decisiones);
    const completa = digitalRegistroCompleta(rev.digital);
    const datos: Partial<Record<VariableDigital, DatoDigital>> = { ...db0.digital[k]?.datos };
    let cambia = false;
    for (const c of [...SI_NO, ...NUMERICAS]) {
      const decision = decisiones[c as CampoDigitalRegistro];
      if (!decision && !nuevo && !corregido(c)) continue;
      cambia = true;
      const n = NUMERICAS.includes(c) ? numero(v[c]) : undefined;
      const respuesta = NUMERICAS.includes(c) ? (n === undefined ? undefined : 'si') : siNo(v[c]);
      if (!respuesta) delete datos[c];
      else datos[c] = { respuesta, ...(n !== undefined ? { valor: n } : {}), origen: decision ? 'manual' : 'importado', ...(decision ? { porId: rev.digital!.porId, fecha: rev.digital!.fecha } : {}) };
    }
    if (cambia && (Object.keys(datos).length || db0.digital[k])) {
      db.digital[k] = { ...(db0.digital[k] ?? { negocioId, campanaId, estado: 'borrador', historial: [] }), datos,
        ...(completa ? { estado: 'verificada' as const, verificadaPor: rev.digital!.porId, verificadaEn: rev.digital!.fecha } : {}) };
    }

    // 5. Estado de revisión del local, para que lo ya revisado no aparezca como pendiente.
    if (obs.localId && (fila.categoriaRevisada || decidida(rev.franquicia) || completa)) {
      db.revisiones[kRev(campanaId, obs.localId)] = { ...(db.revisiones[kRev(campanaId, obs.localId)] ?? revisionDe(db0, campanaId, obs.localId)),
        ...(fila.categoriaRevisada ? { categorizacion: 'revisado' as const } : {}),
        ...(decidida(rev.franquicia) ? { franquicia: 'revisado' as const, franquiciaPor: rev.franquicia!.porId, franquiciaEn: rev.franquicia!.fecha } : {}),
        ...(completa ? { digital: 'revisado' as const } : {}) };
    }
  }
  return { db, filas };
}

/** La base con los valores vigentes de varias campañas (cada una con los suyos: nunca se mezclan años). */
export const dbVigente = (db: BaseDatos, campanaIds: Id[]): BaseDatos => campanaIds.reduce((d, id) => vistaVigente(d, id).db, db);
