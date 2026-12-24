import type { BaseDatos } from './db';
import { callesConObservaciones } from './campanaOperativa';
import { direccionVigente, localesPrevios, ocupacionEn } from './consultas';
import { distanciaPuntoLinea } from './geo';
import { nombresEquivalentes } from './radarInvestigacion';
import type { CapaOverture } from './radarOverture';
import { claveCalle, normalizar, similitud } from './text';
import type { Acera, Calle, Id, LngLat } from './types';

/**
 * PRECENSO · preparación de la salida a calle de un itinerario.
 *
 * Antes de pisar la calle se reúne lo que ya se sabe de cada calle del itinerario:
 *  - el **censo anterior** de la campaña de referencia (si la hay: censo de renovación);
 *  - los **negocios publicados en fuentes abiertas**: OpenStreetMap (archivo exportado de Overpass) y
 *    Overture Maps (instantánea estática del municipio, si existe).
 *
 * El resultado es una LISTA DE TRABAJO para el equipo de campo: nunca se escribe en el censo, nunca crea
 * locales, negocios ni observaciones, y la ausencia en las fuentes abiertas nunca significa «cerrado».
 * Todo es puro y determinista (mismas entradas → mismo resultado), para poder probarlo y repetirlo.
 */

export type FuenteExterna = 'osm' | 'overture';
export type FuentePrecenso = FuenteExterna | 'censo-anterior';
export const FUENTE_PRECENSO_TXT: Record<FuentePrecenso, string> = {
  osm: 'OpenStreetMap',
  overture: 'Overture Maps',
  'censo-anterior': 'Censo anterior',
};

/** Un establecimiento tal como lo publica una fuente abierta (ya validado). */
export interface PuntoNegocio {
  fuente: FuenteExterna;
  /** «node/123», «way/45» (OSM) o identificador GERS (Overture). */
  ref: string;
  nombre: string;
  categoria?: string;
  marca?: string;
  calle?: string;
  numero?: string;
  coord?: LngLat;
  web?: string;
  telefono?: string;
  /** La fuente lo marca como local sin actividad (OSM `shop=vacant`, `disused:*`). */
  vacio?: boolean;
  /** La fuente lo marca como cerrado definitivamente (Overture `permanently_closed`). */
  cerrado?: boolean;
}

export interface LoteFuente {
  fuente: FuenteExterna;
  /** Descripción legible: archivo, versión, fecha de extracción… */
  descripcion: string;
  archivo?: string;
  sha256?: string;
  puntos: PuntoNegocio[];
}

// ───────────────────────── Ámbito del itinerario ─────────────────────────

export interface CalleAmbito {
  calleId: Id;
  nombre: string;
  acera: Acera;
  orden: number;
  /** Geometría considerada (solo los segmentos planificados). Vacía si la calle no está dibujada. */
  lineas: LngLat[][];
  /** Contornos de áreas (plazas): un punto dentro cuenta como en la calle. */
  areas: LngLat[][];
  longitudM: number;
  etiqueta?: string;
}

export interface AmbitoPrecenso {
  /**
   * `tramos`: calles planificadas en el itinerario (mapa). `observaciones`: el itinerario no está
   * planificado; se usan las calles en las que su Excel tiene locales (aproximación: no confirma que la
   * calle se recorriera entera). `vacio`: no hay de dónde sacar el ámbito.
   */
  origen: 'tramos' | 'observaciones' | 'vacio';
  calles: CalleAmbito[];
}

function geometria(c: Calle | undefined, segmentoIds?: Id[]) {
  const segs = (c?.segmentos ?? []).filter((s) => !segmentoIds?.length || segmentoIds.includes(s.id));
  return {
    lineas: segs.filter((s) => (s.tipo ?? 'linea') !== 'area' && s.coords.length > 0).map((s) => s.coords),
    areas: segs.filter((s) => s.tipo === 'area' && s.coords.length > 2).map((s) => s.coords),
    longitudM: segs.reduce((n, s) => n + (s.longitudM || 0), 0),
  };
}

export function ambitoPrecenso(db: BaseDatos, itinerarioId: Id): AmbitoPrecenso {
  const it = db.itinerarios[itinerarioId];
  if (!it) return { origen: 'vacio', calles: [] };
  if (it.tramos.length) {
    const calles = [...it.tramos].sort((a, b) => a.orden - b.orden).flatMap((t, i): CalleAmbito[] => {
      const c = db.calles[t.calleId];
      if (!c) return [];
      return [{ calleId: c.id, nombre: c.nombre, acera: t.acera, orden: i + 1, ...geometria(c, t.segmentoIds), ...(t.etiqueta ? { etiqueta: t.etiqueta } : {}) }];
    });
    return { origen: 'tramos', calles };
  }
  const obs = callesConObservaciones(db, itinerarioId);
  if (!obs.length) return { origen: 'vacio', calles: [] };
  return {
    origen: 'observaciones',
    calles: obs.flatMap((o, i): CalleAmbito[] => {
      const c = db.calles[o.calleId];
      return c ? [{ calleId: c.id, nombre: c.nombre, acera: 'ambas', orden: i + 1, ...geometria(c) }] : [];
    }),
  };
}

/** Rectángulo [oeste, sur, este, norte] de las calles del ámbito con un margen en metros. */
export function rectanguloAmbito(a: AmbitoPrecenso, margenM = 60): [number, number, number, number] | null {
  const pts = a.calles.flatMap((c) => [...c.lineas, ...c.areas].flat());
  if (!pts.length) return null;
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of pts) { w = Math.min(w, lon); e = Math.max(e, lon); s = Math.min(s, lat); n = Math.max(n, lat); }
  const dLat = margenM / 110540;
  const dLon = margenM / (111320 * Math.cos(((s + n) / 2) * Math.PI / 180));
  const r = (x: number) => Math.round(x * 1e6) / 1e6;
  return [r(w - dLon), r(s - dLat), r(e + dLon), r(n + dLat)];
}

// ───────────────────────── OpenStreetMap (Overpass) ─────────────────────────

const AMENITY_COMERCIAL = [
  'bar', 'cafe', 'restaurant', 'fast_food', 'pub', 'ice_cream', 'biergarten', 'food_court', 'pharmacy', 'bank',
  'bureau_de_change', 'money_transfer', 'payment_centre', 'clinic', 'dentist', 'doctors', 'veterinary', 'post_office',
  'fuel', 'car_wash', 'car_rental', 'vehicle_inspection', 'driving_school', 'language_school', 'music_school',
  'dancing_school', 'prep_school', 'kindergarten', 'childcare', 'nightclub', 'casino', 'gambling', 'cinema', 'theatre',
  'coworking_space', 'internet_cafe', 'studio', 'funeral_hall', 'marketplace',
];

/**
 * Consulta de Overpass para los establecimientos del rectángulo del itinerario. ULIT no se conecta a
 * servicios externos: la consulta se ejecuta en overpass-turbo.eu y el archivo exportado se aporta aquí.
 * Incluye locales marcados como vacíos o en desuso (`shop=vacant`, `disused:*`).
 */
export function consultaOverpassNegocios(r: [number, number, number, number]): string {
  const caja = `(${r[1]},${r[0]},${r[3]},${r[2]})`;
  return [
    '[out:json][timeout:90];',
    '(',
    `  nwr["shop"]${caja};`,
    `  nwr["amenity"~"^(${AMENITY_COMERCIAL.join('|')})$"]${caja};`,
    `  nwr["office"]${caja};`,
    `  nwr["craft"]${caja};`,
    `  nwr["healthcare"]${caja};`,
    `  nwr["tourism"~"^(hotel|hostel|guest_house|motel|apartment)$"]${caja};`,
    `  nwr["leisure"~"^(fitness_centre|sports_centre|dance|amusement_arcade|escape_game)$"]${caja};`,
    `  nwr["disused:shop"]${caja};`,
    `  nwr["disused:amenity"]${caja};`,
    ');',
    'out center tags;',
  ].join('\n');
}

const CATEGORIA_OSM: Record<string, string> = {
  'shop=supermarket': 'Supermercado', 'shop=convenience': 'Alimentación', 'shop=bakery': 'Panadería', 'shop=butcher': 'Carnicería',
  'shop=greengrocer': 'Frutería', 'shop=clothes': 'Ropa', 'shop=shoes': 'Calzado', 'shop=hairdresser': 'Peluquería',
  'shop=beauty': 'Estética', 'shop=optician': 'Óptica', 'shop=mobile_phone': 'Telefonía', 'shop=telecommunication': 'Telefonía',
  'shop=florist': 'Floristería', 'shop=jewelry': 'Joyería', 'shop=hardware': 'Ferretería', 'shop=furniture': 'Muebles',
  'shop=books': 'Librería', 'shop=stationery': 'Papelería', 'shop=kiosk': 'Quiosco', 'shop=tobacco': 'Estanco',
  'shop=pet': 'Mascotas', 'shop=car_repair': 'Taller', 'shop=travel_agency': 'Agencia de viajes', 'shop=estate_agent': 'Inmobiliaria',
  'shop=vacant': 'Local vacío', 'shop=dry_cleaning': 'Tintorería', 'shop=laundry': 'Lavandería', 'shop=electronics': 'Electrónica',
  'shop=gift': 'Regalos', 'shop=toys': 'Juguetería', 'shop=sports': 'Deportes', 'shop=bicycle': 'Bicicletas', 'shop=deli': 'Charcutería',
  'shop=confectionery': 'Pastelería', 'shop=pastry': 'Pastelería', 'shop=seafood': 'Pescadería', 'shop=alcohol': 'Bodega',
  'shop=wine': 'Vinoteca', 'shop=chemist': 'Droguería', 'shop=cosmetics': 'Perfumería', 'shop=perfumery': 'Perfumería',
  'shop=lottery': 'Lotería', 'shop=copyshop': 'Copistería', 'shop=photo': 'Fotografía', 'shop=variety_store': 'Bazar',
  'amenity=bar': 'Bar', 'amenity=cafe': 'Cafetería', 'amenity=restaurant': 'Restaurante', 'amenity=fast_food': 'Comida rápida',
  'amenity=pub': 'Bar de copas', 'amenity=ice_cream': 'Heladería', 'amenity=pharmacy': 'Farmacia', 'amenity=bank': 'Banco',
  'amenity=clinic': 'Clínica', 'amenity=dentist': 'Dentista', 'amenity=doctors': 'Consulta médica', 'amenity=veterinary': 'Veterinario',
  'amenity=post_office': 'Correos', 'amenity=fuel': 'Gasolinera', 'amenity=driving_school': 'Autoescuela',
  'amenity=language_school': 'Academia de idiomas', 'amenity=kindergarten': 'Escuela infantil', 'amenity=gambling': 'Apuestas',
  'amenity=nightclub': 'Discoteca', 'office=insurance': 'Seguros', 'office=lawyer': 'Abogados', 'office=estate_agent': 'Inmobiliaria',
  'office=accountant': 'Asesoría', 'office=tax_advisor': 'Asesoría fiscal', 'office=architect': 'Arquitectura',
  'tourism=hotel': 'Hotel', 'tourism=hostel': 'Albergue', 'tourism=guest_house': 'Casa de huéspedes', 'leisure=fitness_centre': 'Gimnasio',
};
const CLAVES_CATEGORIA = ['shop', 'amenity', 'office', 'craft', 'healthcare', 'tourism', 'leisure'];

function etiquetaOsm(t: Record<string, string>): { categoria?: string; vacio: boolean } {
  const desuso = Object.keys(t).find((k) => /^(disused|vacant|abandoned|was):(shop|amenity|office|craft)$/.test(k));
  for (const k of CLAVES_CATEGORIA) {
    const v = t[k];
    if (!v) continue;
    if (k === 'shop' && v === 'vacant') return { categoria: 'Local vacío', vacio: true };
    return { categoria: CATEGORIA_OSM[`${k}=${v}`] ?? `${k}: ${v.replace(/_/g, ' ')}`, vacio: false };
  }
  if (desuso) return { categoria: `Local vacío (antes ${t[desuso].replace(/_/g, ' ')})`, vacio: true };
  return { vacio: false };
}

const txt = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const coordValida = (lon: unknown, lat: unknown): LngLat | undefined =>
  typeof lon === 'number' && typeof lat === 'number' && Number.isFinite(lon) && Number.isFinite(lat)
  && Math.abs(lon) <= 180 && Math.abs(lat) <= 90 ? [lon, lat] : undefined;

export type LecturaPuntos = { ok: true; puntos: PuntoNegocio[]; leidos: number; omitidos: number } | { ok: false; motivo: string };

/** Lee una exportación «datos sin procesar» de Overpass (JSON). Se trata como dato externo: se valida todo. */
export function leerOverpassNegocios(entrada: string | unknown): LecturaPuntos {
  let json: unknown = entrada;
  if (typeof entrada === 'string') {
    if (entrada.length > 30_000_000) return { ok: false, motivo: 'El archivo es demasiado grande (máximo 30 MB).' };
    try { json = JSON.parse(entrada); } catch { return { ok: false, motivo: 'El archivo no es JSON. En overpass-turbo use «Exportar» → «datos sin procesar» (raw data).' }; }
  }
  const els = (json as { elements?: unknown })?.elements;
  if (!Array.isArray(els)) return { ok: false, motivo: 'No es una exportación de Overpass: falta la lista «elements».' };
  const puntos: PuntoNegocio[] = [];
  let omitidos = 0;
  for (const e of els.slice(0, 50_000) as Record<string, unknown>[]) {
    const tipo = e?.type;
    const id = e?.id;
    const tags = (e?.tags && typeof e.tags === 'object' && !Array.isArray(e.tags) ? e.tags : null) as Record<string, unknown> | null;
    if ((tipo !== 'node' && tipo !== 'way' && tipo !== 'relation') || typeof id !== 'number' || !tags) { omitidos++; continue; }
    const t: Record<string, string> = {};
    for (const [k, v] of Object.entries(tags)) if (typeof v === 'string' && k.length <= 60) t[k] = v.slice(0, 300);
    const { categoria, vacio } = etiquetaOsm(t);
    if (!categoria) { omitidos++; continue; }
    const nombre = txt(t.name) || txt(t.brand) || (vacio ? 'Local vacío' : '');
    if (!nombre) { omitidos++; continue; }
    const centro = (e.center && typeof e.center === 'object' ? e.center : e) as Record<string, unknown>;
    const coord = coordValida(centro.lon, centro.lat);
    const web = txt(t.website || t['contact:website'], 300);
    const telefono = txt(t.phone || t['contact:phone'], 40);
    puntos.push({
      fuente: 'osm', ref: `${tipo}/${id}`, nombre, categoria,
      ...(txt(t.brand) ? { marca: txt(t.brand) } : {}),
      ...(txt(t['addr:street']) ? { calle: txt(t['addr:street']) } : {}),
      ...(txt(t['addr:housenumber'], 20) ? { numero: txt(t['addr:housenumber'], 20) } : {}),
      ...(coord ? { coord } : {}),
      ...(/^https?:\/\//i.test(web) ? { web } : {}),
      ...(telefono ? { telefono } : {}),
      ...(vacio ? { vacio: true } : {}),
    });
  }
  return { ok: true, puntos, leidos: els.length, omitidos };
}

// ───────────────────────── Overture Maps ─────────────────────────

/** «Calle Labradores, 3» → { calle: «Calle Labradores», numero: «3» }. */
export function partirDireccion(d: string): { calle?: string; numero?: string } {
  const s = d.trim().replace(/\s+/g, ' ').replace(/[\s,]+n[º°o]\.?$/i, '');
  if (!s) return {};
  const sn = s.match(/^(.+?)[\s,]+s\/?n\b/i);
  if (sn) return { calle: sn[1].trim(), numero: 's/n' };
  // El PRIMER número tras el nombre de la vía es el del portal: lo que sigue (piso, «Bajo», «1º Izq») se ignora.
  const sufijo = '\\s?([a-zA-Z](?![a-zA-Zºª.]))?';
  const m = s.match(new RegExp(`^(.+?),\\s*(?:n[º°o]\\.?\\s*)?(\\d{1,4})${sufijo}`))
    ?? s.match(new RegExp(`^(.+?[\\p{L}.])\\s+(?:n[º°o]\\.?\\s*)?(\\d{1,4})${sufijo}(?:[\\s,].*)?$`, 'u'));
  if (m && /\p{L}/u.test(m[1])) return { calle: m[1].trim(), numero: m[2] + (m[3] ? m[3].toUpperCase() : '') };
  return { calle: s };
}

const CATEGORIA_OVERTURE: Record<string, string> = {
  restaurant: 'Restaurante', bar: 'Bar', cafe: 'Cafetería', coffee_shop: 'Cafetería', pharmacy: 'Farmacia', bank: 'Banco',
  supermarket: 'Supermercado', grocery_store: 'Alimentación', bakery: 'Panadería', butcher_shop: 'Carnicería', clothing_store: 'Ropa',
  shoe_store: 'Calzado', hair_salon: 'Peluquería', beauty_salon: 'Estética', optician: 'Óptica', mobile_phone_store: 'Telefonía',
  florist: 'Floristería', jewelry_store: 'Joyería', hardware_store: 'Ferretería', furniture_store: 'Muebles', bookstore: 'Librería',
  real_estate_agent: 'Inmobiliaria', insurance_agency: 'Seguros', lawyer: 'Abogados', dentist: 'Dentista', hotel: 'Hotel',
  gym: 'Gimnasio', automotive_repair: 'Taller', gas_station: 'Gasolinera', pet_store: 'Mascotas', travel_agents: 'Agencia de viajes',
  hardware_home_and_garden_store: 'Ferretería, hogar y jardín', fashion_and_apparel_store: 'Moda', home_service: 'Servicios para el hogar',
  personal_or_beauty_service: 'Peluquería y estética', food_and_beverage_store: 'Alimentación y bebidas', automotive_service: 'Taller y servicios del automóvil',
  casual_eatery: 'Cafetería o comida informal', manufacturer: 'Fabricante', professional_service: 'Servicios profesionales', financial_service: 'Servicios financieros',
  real_estate_service: 'Inmobiliaria', b2b_service: 'Servicios a empresas', dental_clinic: 'Clínica dental', b2b_transportation_and_storage_service: 'Transporte y almacenaje',
  building_or_construction_service: 'Construcción', electronics_store: 'Electrónica y telefonía', specialty_school: 'Academia', shopping: 'Comercio',
  social_or_community_service: 'Servicios sociales', animal_or_pet_service: 'Mascotas y veterinaria', wellness_service: 'Bienestar', travel_service: 'Viajes',
  place_of_learning: 'Centro educativo', pharmacy_and_drug_store: 'Farmacia y droguería', design_service: 'Diseño', technical_service: 'Servicio técnico',
  taxi_or_ride_share_service: 'Taxi', bank_or_credit_union: 'Banco', attorney_or_law_firm: 'Abogados', personal_care_and_beauty_store: 'Perfumería y cosmética',
  sport_or_fitness_facility: 'Instalación deportiva', fitness_studio: 'Estudio de fitness o yoga', physical_medicine_and_rehabilitation: 'Fisioterapia', wholesaler: 'Mayorista', family_service: 'Servicios familiares',
  flowers_and_gifts_store: 'Flores y regalos', corporate_or_business_office: 'Oficina de empresa', vehicle_parts_store: 'Recambios', arts_crafts_and_hobby_store: 'Manualidades',
  sporting_goods_store: 'Deportes', specialized_health_care: 'Salud especializada', agricultural_service: 'Servicios agrícolas', shipping_or_delivery_service: 'Mensajería',
  books_music_and_video_store: 'Librería y papelería', media_service: 'Medios de comunicación', supplier_or_distributor: 'Distribuidor', event_or_party_service: 'Eventos',
  gaming_venue: 'Juego y apuestas', printing_service: 'Imprenta', auto_dealer: 'Concesionario', legal_service: 'Servicios jurídicos', laundry_service: 'Lavandería',
  arts_and_entertainment: 'Ocio y espectáculos', second_hand_store: 'Segunda mano', toys_and_games_store: 'Juguetería', diagnostics_imaging_or_lab_service: 'Análisis clínicos',
  private_lodging: 'Alojamiento', rental_service: 'Alquiler', specialty_store: 'Tienda especializada', telecommunications_service: 'Telecomunicaciones', atm: 'Cajero automático',
};

/** Lugares de una instantánea de Overture (validada con `capaDesdeJSON`). */
export function puntosOverture(capa: CapaOverture): PuntoNegocio[] {
  return capa.lugares.map((l): PuntoNegocio => {
    const { calle, numero } = partirDireccion(l.direccion);
    const coord = l.lon !== undefined && l.lat !== undefined ? coordValida(l.lon, l.lat) : undefined;
    return {
      fuente: 'overture', ref: l.id, nombre: l.nombre,
      ...(l.categoria ? { categoria: CATEGORIA_OVERTURE[l.categoria] ?? l.categoria.replace(/_/g, ' ') } : {}),
      ...(l.marca ? { marca: l.marca } : {}),
      ...(calle ? { calle } : {}), ...(numero ? { numero } : {}),
      ...(coord ? { coord } : {}),
      ...(l.webs[0] ? { web: l.webs[0] } : {}),
      ...(l.estado === 'permanently_closed' ? { cerrado: true } : {}),
    };
  });
}

// ───────────────────────── Generación ─────────────────────────

export type Confianza = 'alta' | 'media' | 'baja';
export type Situacion =
  /** Estaba en el censo anterior y una fuente abierta lo sigue publicando. */
  | 'sigue-probable'
  /** Estaba en el censo anterior; ninguna fuente abierta lo publica (NO significa cerrado). */
  | 'sin-rastro'
  /** Estaba vacío en el censo anterior. */
  | 'vacio-anterior'
  /** Publicado por una fuente abierta y no estaba en el censo anterior (o no hay censo anterior). */
  | 'posible-nuevo'
  /** La fuente abierta lo marca como local vacío o en desuso. */
  | 'posible-vacio';

export const SITUACION_TXT: Record<Situacion, string> = {
  'sigue-probable': 'En el censo anterior y en fuentes abiertas',
  'sin-rastro': 'En el censo anterior, sin rastro en fuentes abiertas (comprobar)',
  'vacio-anterior': 'Vacío en el censo anterior',
  'posible-nuevo': 'Posible negocio no censado',
  'posible-vacio': 'Posible local vacío',
};

export interface OrigenPartida { fuente: FuentePrecenso; ref: string; nombre: string; detalle?: string }

export interface PartidaPrecenso {
  id: string;
  calleId: Id;
  numero: number | null;
  sufijo?: string;
  lado: 'par' | 'impar' | 'sin-numero';
  nombre: string;
  categoria?: string;
  marca?: string;
  web?: string;
  telefono?: string;
  situacion: Situacion;
  /** Cómo se ha situado en la calle: por la dirección publicada, por la posición o por el censo anterior. */
  ubicacion: 'direccion' | 'posicion' | 'censo';
  confianza: Confianza;
  distanciaM?: number;
  coord?: LngLat;
  previo?: { localId: Id; vacio: boolean; negocio?: string; metrosFachada?: number };
  origenes: OrigenPartida[];
  notas: string[];
}

export interface Descartes {
  /** Puntos situados en otra calle del municipio (por dirección o por posición). */
  otraCalle: number;
  /** En una calle del itinerario, pero en la acera que no le corresponde. */
  otraAcera: number;
  /** Sin dirección reconocible y lejos de cualquier calle del itinerario. */
  sinUbicar: number;
  /** Cerrados definitivamente según la fuente. */
  cerrados: number;
}

export interface Precenso {
  formato: 'ulit-censo/precenso';
  version: 1;
  campanaId: Id;
  itinerarioId: Id;
  codigo: string;
  municipio: string;
  generado: string;
  ambito: { origen: AmbitoPrecenso['origen']; calles: { calleId: Id; nombre: string; acera: Acera; longitudM: number; etiqueta?: string }[] };
  censoAnterior: { campanaId: Id; nombre: string } | null;
  fuentes: { fuente: FuentePrecenso; descripcion: string; archivo?: string; sha256?: string; leidos: number; usados: number }[];
  partidas: PartidaPrecenso[];
  descartes: Descartes;
  /**
   * Vías que las fuentes abiertas citan junto a las calles del itinerario y que no están en el callejero
   * (candidatas a darse de alta). Solo informativo: no se crea ninguna calle.
   */
  viasDesconocidas: { nombre: string; veces: number }[];
}

/** Distancia máxima a la calle para situar un punto SIN dirección por su posición. */
export const DIST_POSICION_M = 30;
/** Distancia a partir de la cual una dirección publicada no casa con la posición publicada. */
export const DIST_INCOHERENTE_M = 90;

function numeroDe(s: string | undefined): { numero: number | null; sufijo?: string } {
  const m = s?.trim().match(/^(\d{1,4})\s*([a-zA-Z])?(?![\d])/);
  if (!m) return { numero: null };
  const n = Number(m[1]);
  return n > 0 ? { numero: n, ...(m[2] ? { sufijo: m[2].toUpperCase() } : {}) } : { numero: null };
}
const ladoDe = (n: number | null): PartidaPrecenso['lado'] => (n === null ? 'sin-numero' : n % 2 === 0 ? 'par' : 'impar');

function dentroDe(p: LngLat, anillo: LngLat[]): boolean {
  let dentro = false;
  for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    const [xi, yi] = anillo[i];
    const [xj, yj] = anillo[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}
function distanciaACalle(p: LngLat, lineas: LngLat[][], areas: LngLat[][]): number {
  let d = Infinity;
  for (const a of areas) d = Math.min(d, dentroDe(p, a) ? 0 : distanciaPuntoLinea(p, a));
  for (const l of lineas) d = Math.min(d, distanciaPuntoLinea(p, l));
  return d;
}

/** Índice nombre → calles del municipio (nombre vigente y alias no retirados). */
function indiceNombres(calles: Calle[]): Map<string, Set<Id>> {
  const m = new Map<string, Set<Id>>();
  const poner = (k: string, id: Id) => m.set(k, (m.get(k) ?? new Set<Id>()).add(id));
  for (const c of calles) {
    poner(claveCalle(c.nombre), c.id);
    for (const a of c.alias ?? []) if (!(a as { retirado?: unknown }).retirado) poner(claveCalle(a.nombre), c.id);
  }
  return m;
}

/** ¿Una dirección no reconocida es, por el texto, la misma vía (mal escrita o abreviada)? */
function pareceLaMisma(publicada: string, calle: string): boolean {
  const a = claveCalle(publicada);
  const b = claveCalle(calle);
  const tipo = (k: string) => k.split(' ')[0];
  const resto = (k: string) => k.split(' ').slice(1).join(' ');
  if (tipo(a) !== tipo(b) && !['calle'].includes(tipo(a))) return false;
  return nombresEquivalentes(resto(a), resto(b)) || similitud(resto(a), resto(b)) >= 0.75;
}

interface Asignado { p: PuntoNegocio; calleId: Id; ubicacion: 'direccion' | 'posicion'; confianza: Confianza; distanciaM?: number; notas: string[]; numero: number | null; sufijo?: string }

/**
 * Sitúa cada punto en una calle del itinerario o lo descarta (con el motivo contado).
 *  - Con dirección que casa con una calle del municipio: esa calle manda. Si no es del itinerario, se descarta.
 *  - Sin dirección reconocible: se sitúa por su posición si la calle más cercana del municipio es del
 *    itinerario y está a menos de `DIST_POSICION_M`; si otra calle está casi igual de cerca (esquina), la
 *    confianza es baja.
 *  - Acera: si el tramo es solo pares o solo impares y el número es de la otra acera, se descarta.
 */
function asignar(db: BaseDatos, municipioId: Id, ambito: AmbitoPrecenso, puntos: PuntoNegocio[], d: Descartes, viasDesconocidas: Map<string, { nombre: string; veces: number }>): Asignado[] {
  const delMunicipio = Object.values(db.calles).filter((c) => c.municipioId === municipioId);
  const nombres = indiceNombres(delMunicipio);
  const enAmbito = new Map(ambito.calles.map((c) => [c.calleId, c]));
  const geoMunicipio = delMunicipio.map((c) => ({ id: c.id, ...geometria(c) })).filter((g) => g.lineas.length || g.areas.length);
  const out: Asignado[] = [];
  for (const p of puntos) {
    if (p.cerrado) { d.cerrados++; continue; }
    const notas: string[] = [];
    let calleId: Id | null = null;
    let ubicacion: Asignado['ubicacion'] = 'direccion';
    let confianza: Confianza = 'media';
    let distanciaM: number | undefined;
    let sinNumeroPublicado = false;
    const porNombre = p.calle ? [...(nombres.get(claveCalle(p.calle)) ?? [])] : [];
    if (porNombre.length) {
      const propias = porNombre.filter((id) => enAmbito.has(id));
      if (!propias.length) { d.otraCalle++; continue; }
      calleId = propias[0];
      const c = enAmbito.get(calleId)!;
      if (p.coord && (c.lineas.length || c.areas.length)) {
        distanciaM = distanciaACalle(p.coord, c.lineas, c.areas);
        if (distanciaM <= DIST_INCOHERENTE_M) confianza = 'alta';
        else { confianza = 'baja'; notas.push(`La posición publicada está a ${Math.round(distanciaM)} m de la calle: comprobar la dirección.`); }
      }
    } else if (p.coord) {
      if (p.calle && ambito.calles.some((c) => distanciaACalle(p.coord!, c.lineas, c.areas) <= 60)) {
        const k = claveCalle(p.calle);
        const v = viasDesconocidas.get(k);
        viasDesconocidas.set(k, { nombre: v?.nombre ?? p.calle, veces: (v?.veces ?? 0) + 1 });
      }
      let mejor: { id: Id; d: number } | null = null;
      let segunda = Infinity;
      for (const g of geoMunicipio) {
        const dist = distanciaACalle(p.coord, g.lineas, g.areas);
        if (!mejor || dist < mejor.d) { if (mejor) segunda = Math.min(segunda, mejor.d); mejor = { id: g.id, d: dist }; }
        else segunda = Math.min(segunda, dist);
      }
      if (!mejor || mejor.d > DIST_POSICION_M) { d.sinUbicar++; continue; }
      const c = enAmbito.get(mejor.id);
      if (!c) { d.otraCalle++; continue; }
      // La calle más cercana es del itinerario, pero solo cuentan sus segmentos planificados.
      const dTramo = distanciaACalle(p.coord, c.lineas, c.areas);
      if (dTramo > DIST_POSICION_M) { d.otraCalle++; continue; }
      calleId = c.calleId;
      ubicacion = 'posicion';
      distanciaM = dTramo;
      confianza = segunda - mejor.d < 8 ? 'baja' : 'media';
      if (p.calle && !pareceLaMisma(p.calle, c.nombre)) {
        // Publicado en una vía que no está en el callejero (p. ej. una plaza sin dar de alta): su número es
        // de esa otra vía y no se traslada a esta calle.
        confianza = 'baja';
        notas.push(`Publicado en «${p.calle}»${p.numero ? `, nº ${p.numero}` : ''}, vía que no está en el callejero; situado por su posición junto a esta calle.`);
        sinNumeroPublicado = true;
      } else {
        notas.push(p.calle ? `Dirección publicada «${p.calle}» asimilada a esta calle por su posición.` : 'Sin dirección publicada; situado por su posición.');
      }
      if (segunda - mejor.d < 8) notas.push('Cerca de otra calle (posible esquina).');
    } else { d.sinUbicar++; continue; }
    const { numero, sufijo } = sinNumeroPublicado ? { numero: null, sufijo: undefined } : numeroDe(p.numero);
    const acera = enAmbito.get(calleId)!.acera;
    if (numero !== null && acera !== 'ambas' && ladoDe(numero) !== acera) { d.otraAcera++; continue; }
    out.push({ p, calleId, ubicacion, confianza, ...(distanciaM !== undefined ? { distanciaM: Math.round(distanciaM) } : {}), notas, numero, ...(sufijo ? { sufijo } : {}) });
  }
  return out;
}

/** ¿Dos nombres de establecimiento se refieren probablemente al mismo? */
export function mismoEstablecimiento(a: { nombre: string; marca?: string }, b: { nombre: string; marca?: string }): boolean {
  if (a.marca && b.marca && normalizar(a.marca) === normalizar(b.marca)) return true;
  const na = a.marca && !b.marca ? b.nombre : a.nombre;
  const nb = a.marca && !b.marca ? a.marca : b.marca && !a.marca ? b.marca : b.nombre;
  return nombresEquivalentes(a.nombre, b.nombre) || nombresEquivalentes(na, nb) || similitud(a.nombre, b.nombre) >= 0.8;
}

const RANGO_CONFIANZA: Record<Confianza, number> = { alta: 3, media: 2, baja: 1 };
const ORDEN_LADO: Record<PartidaPrecenso['lado'], number> = { impar: 0, par: 1, 'sin-numero': 2 };

export interface OpcionesPrecenso {
  ahora: string;
  /** Instantáneas y archivos de fuentes abiertas ya leídos. */
  lotes: LoteFuente[];
}

/**
 * Genera la lista de trabajo del itinerario. Nunca modifica `db`.
 * Las partidas se ordenan como se recorre la calle: por el orden del itinerario, primero la acera impar y
 * después la par, por número; al final, lo que no tiene número.
 */
export function generarPrecenso(db: BaseDatos, campanaId: Id, itinerarioId: Id, o: OpcionesPrecenso): Precenso {
  const campana = db.campanas[campanaId];
  const it = db.itinerarios[itinerarioId];
  if (!campana || !it || it.campanaId !== campanaId) throw new Error('El itinerario no pertenece a esta campaña.');
  const ambito = ambitoPrecenso(db, itinerarioId);
  const ref = campana.campanaReferenciaId ? db.campanas[campana.campanaReferenciaId] : undefined;
  const descartes: Descartes = { otraCalle: 0, otraAcera: 0, sinUbicar: 0, cerrados: 0 };
  const partidas: PartidaPrecenso[] = [];
  const viasDesconocidas = new Map<string, { nombre: string; veces: number }>();

  // 1 · Censo anterior: cada local de la campaña de referencia en las calles (y aceras) del itinerario.
  // Si el itinerario continúa uno del censo anterior, solo los locales que censó aquel: una calle repartida
  // entre dos itinerarios no aparece dos veces.
  let usadosCenso = 0;
  if (ref) {
    const propios = it.itinerarioReferenciaId
      ? new Set(Object.values(db.observaciones).filter((x) => x.itinerarioId === it.itinerarioReferenciaId && x.campanaId === ref.id && x.localId).map((x) => x.localId!))
      : null;
    for (const c of ambito.calles) {
      for (const l of localesPrevios(db, ref.id, c.calleId)) {
        if (propios && !propios.has(l.id)) continue;
        const dir = direccionVigente(l);
        const numero = dir.numero ?? null;
        if (numero !== null && c.acera !== 'ambas' && ladoDe(numero) !== c.acera) continue;
        const oc = ocupacionEn(db, l.id, ref.id);
        const negocio = oc?.negocioId ? db.negocios[oc.negocioId]?.nombre : undefined;
        const vacio = !oc?.negocioId;
        usadosCenso++;
        partidas.push({
          id: `pre-${l.id}`, calleId: c.calleId, numero, ...(dir.sufijo ? { sufijo: dir.sufijo } : {}), lado: ladoDe(numero),
          nombre: negocio ?? 'Local vacío', situacion: vacio ? 'vacio-anterior' : 'sin-rastro', ubicacion: 'censo', confianza: 'alta',
          previo: { localId: l.id, vacio, ...(negocio ? { negocio } : {}), ...(oc?.metrosFachada !== undefined ? { metrosFachada: oc.metrosFachada } : {}) },
          origenes: [{ fuente: 'censo-anterior', ref: l.id, nombre: negocio ?? 'vacío', detalle: ref.nombre }], notas: [],
        });
      }
    }
  }

  // 2 · Fuentes abiertas: situar, fusionar entre sí y cruzar con el censo anterior.
  const fuentes: Precenso['fuentes'] = [];
  for (const lote of o.lotes) {
    const asignados = asignar(db, campana.municipioId, ambito, lote.puntos, descartes, viasDesconocidas);
    fuentes.push({ fuente: lote.fuente, descripcion: lote.descripcion, ...(lote.archivo ? { archivo: lote.archivo } : {}), ...(lote.sha256 ? { sha256: lote.sha256 } : {}), leidos: lote.puntos.length, usados: asignados.length });
    for (const a of asignados) {
      const origen: OrigenPartida = { fuente: a.p.fuente, ref: a.p.ref, nombre: a.p.nombre, ...(a.p.categoria ? { detalle: a.p.categoria } : {}) };
      const mismoNumero = (x: PartidaPrecenso) => x.numero === null || a.numero === null || x.numero === a.numero;
      const cercano = (x: PartidaPrecenso) => !!x.coord && !!a.p.coord && distanciaPuntoLinea(a.p.coord, [x.coord]) <= 20;
      const esVacia = (x: PartidaPrecenso) => x.situacion === 'vacio-anterior' || x.situacion === 'posible-vacio';
      const candidata = partidas.find((x) => {
        if (x.calleId !== a.calleId || x.origenes.some((y) => y.fuente === a.p.fuente)) return false;
        if (a.p.vacio) return esVacia(x) && ((x.numero !== null && x.numero === a.numero) || cercano(x));
        return !esVacia(x) && (mismoNumero(x) || cercano(x)) && mismoEstablecimiento({ nombre: x.previo?.negocio ?? x.nombre, marca: x.marca }, a.p);
      });
      if (candidata) {
        candidata.origenes.push(origen);
        if (candidata.situacion === 'sin-rastro') candidata.situacion = 'sigue-probable';
        if (candidata.numero === null && a.numero !== null) { candidata.numero = a.numero; candidata.lado = ladoDe(a.numero); if (a.sufijo) candidata.sufijo = a.sufijo; }
        candidata.categoria ??= a.p.categoria;
        candidata.marca ??= a.p.marca;
        candidata.web ??= a.p.web;
        candidata.telefono ??= a.p.telefono;
        candidata.coord ??= a.p.coord;
        if (candidata.ubicacion !== 'censo' && RANGO_CONFIANZA[a.confianza] > RANGO_CONFIANZA[candidata.confianza]) candidata.confianza = a.confianza;
        if (candidata.numero !== null && a.numero !== null && candidata.numero !== a.numero) candidata.notas.push(`${FUENTE_PRECENSO_TXT[a.p.fuente]} lo sitúa en el nº ${a.numero}.`);
        for (const n of a.notas) if (!candidata.notas.includes(n) && candidata.ubicacion !== 'censo') candidata.notas.push(n);
        continue;
      }
      partidas.push({
        id: `pre-${a.p.fuente}-${a.p.ref.replace(/[^a-zA-Z0-9-]/g, '-')}`, calleId: a.calleId, numero: a.numero, ...(a.sufijo ? { sufijo: a.sufijo } : {}),
        lado: ladoDe(a.numero), nombre: a.p.nombre, ...(a.p.categoria ? { categoria: a.p.categoria } : {}), ...(a.p.marca ? { marca: a.p.marca } : {}),
        ...(a.p.web ? { web: a.p.web } : {}), ...(a.p.telefono ? { telefono: a.p.telefono } : {}),
        situacion: a.p.vacio ? 'posible-vacio' : 'posible-nuevo', ubicacion: a.ubicacion, confianza: a.confianza,
        ...(a.distanciaM !== undefined ? { distanciaM: a.distanciaM } : {}), ...(a.p.coord ? { coord: a.p.coord } : {}),
        origenes: [origen], notas: [...a.notas],
      });
    }
  }

  // Un negocio publicado en el número de un local que estaba vacío: probablemente se ha ocupado.
  for (const x of partidas) {
    if (x.situacion !== 'posible-nuevo' || x.numero === null) continue;
    const antes = partidas.find((y) => y.situacion === 'vacio-anterior' && y.calleId === x.calleId && y.numero === x.numero);
    if (antes) x.notas.push(`En el censo anterior el nº ${textoNumero(antes)} estaba vacío: ¿se ha ocupado?`);
  }

  const ordenCalle = new Map(ambito.calles.map((c) => [c.calleId, c.orden]));
  partidas.sort((a, b) => (ordenCalle.get(a.calleId)! - ordenCalle.get(b.calleId)!)
    || ORDEN_LADO[a.lado] - ORDEN_LADO[b.lado]
    || (a.numero ?? 0) - (b.numero ?? 0)
    || (a.sufijo ?? '').localeCompare(b.sufijo ?? '')
    || a.nombre.localeCompare(b.nombre, 'es')
    || a.id.localeCompare(b.id));

  return {
    formato: 'ulit-censo/precenso', version: 1, campanaId, itinerarioId, codigo: it.codigo,
    municipio: db.municipios[campana.municipioId]?.nombre ?? '', generado: o.ahora,
    ambito: { origen: ambito.origen, calles: ambito.calles.map((c) => ({ calleId: c.calleId, nombre: c.nombre, acera: c.acera, longitudM: Math.round(c.longitudM), ...(c.etiqueta ? { etiqueta: c.etiqueta } : {}) })) },
    censoAnterior: ref ? { campanaId: ref.id, nombre: ref.nombre } : null,
    fuentes: [...(ref ? [{ fuente: 'censo-anterior' as const, descripcion: ref.nombre, leidos: usadosCenso, usados: usadosCenso }] : []), ...fuentes],
    partidas, descartes,
    viasDesconocidas: [...viasDesconocidas.values()].sort((a, b) => b.veces - a.veces || a.nombre.localeCompare(b.nombre, 'es')),
  };
}

// ───────────────────────── Resúmenes y exportación ─────────────────────────

export interface ResumenPrecenso {
  partidas: number;
  porSituacion: Record<Situacion, number>;
  conMarca: number;
  sinNumero: number;
  confianzaBaja: number;
  porCalle: { calleId: Id; nombre: string; acera: Acera; partidas: number }[];
}

export function resumenPrecenso(p: Precenso): ResumenPrecenso {
  const porSituacion = { 'sigue-probable': 0, 'sin-rastro': 0, 'vacio-anterior': 0, 'posible-nuevo': 0, 'posible-vacio': 0 } as Record<Situacion, number>;
  for (const x of p.partidas) porSituacion[x.situacion]++;
  return {
    partidas: p.partidas.length, porSituacion,
    conMarca: p.partidas.filter((x) => x.marca).length,
    sinNumero: p.partidas.filter((x) => x.numero === null).length,
    confianzaBaja: p.partidas.filter((x) => x.confianza === 'baja').length,
    porCalle: p.ambito.calles.map((c) => ({ ...c, partidas: p.partidas.filter((x) => x.calleId === c.calleId).length })),
  };
}

const LADO_TXT: Record<PartidaPrecenso['lado'], string> = { impar: 'Impar', par: 'Par', 'sin-numero': 'Sin número' };
export const textoNumero = (x: Pick<PartidaPrecenso, 'numero' | 'sufijo'>) => (x.numero === null ? 's/n' : `${x.numero}${x.sufijo ?? ''}`);

/** Evita que una celda se interprete como fórmula al abrir el CSV en una hoja de cálculo. */
export const celdaCsv = (v: string | number | undefined) => {
  const s = v === undefined ? '' : String(v);
  const seguro = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[";\n\r]/.test(seguro) ? `"${seguro.replace(/"/g, '""')}"` : seguro;
};

/** CSV «;» con BOM para hojas de cálculo en español. Una fila por partida, con columnas para anotar en calle. */
export function csvPrecenso(p: Precenso): string {
  const calles = new Map(p.ambito.calles.map((c) => [c.calleId, c.nombre]));
  const cab = ['Itinerario', 'Calle', 'Acera', 'Número', 'Nombre', 'Actividad', 'Marca', 'Situación', 'Confianza', 'Fuentes', 'Censo anterior', 'Fachada anterior (m)', 'Notas', 'En calle: estado', 'En calle: nombre', 'En calle: fachada (m)'];
  const filas = p.partidas.map((x) => [
    p.codigo, calles.get(x.calleId) ?? x.calleId, LADO_TXT[x.lado], textoNumero(x), x.nombre, x.categoria, x.marca,
    SITUACION_TXT[x.situacion], x.confianza, x.origenes.map((o) => FUENTE_PRECENSO_TXT[o.fuente]).join(' + '),
    x.previo ? (x.previo.vacio ? 'vacío' : x.previo.negocio ?? 'ocupado') : '', x.previo?.metrosFachada, x.notas.join(' '), '', '', '',
  ]);
  return '\uFEFF' + [cab, ...filas].map((f) => f.map(celdaCsv).join(';')).join('\r\n') + '\r\n';
}
