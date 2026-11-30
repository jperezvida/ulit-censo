import { normalizar } from './text.js';
import { OPCIONES_CATEGORIAS_2026 } from './revisionCategoriaIT1.js';
import type { NegocioPiloto } from './radarDigitalIT1.js';
import {
  calleYNumero, compararNombreDireccion, nivelCoincidencia, perfilDesdeValor, webSegura,
  type AporteExterno, type CategoriaRadar, type CriterioRadar, type EvidenciaRadar, type NivelCoincidencia,
} from './radarInvestigacion.js';

/**
 * Radar Digital · Overture Maps (tema `places`, esquema 2.0) como fuente consultable sin red:
 * instantánea estática `public/data/medina-overture.json` (scripts/overture/cruzar.py exportar).
 * Nunca decide: propone evidencias con procedencia (GERS, dataset y fecha). `operating_status`
 * es informativo y JAMÁS cambia la ocupación del local.
 */

export const RELEASE_OVERTURE = '2026-11-18.0';
export const MUNICIPIO_OVERTURE = 'medina del campo';
export const URL_OVERTURE = '/data/medina-overture.json';

export interface LugarOverture {
  id: string; nombre: string; direccion: string; confianza: number;
  estado?: string; categoria?: string; jerarquia: string[];
  webs: string[]; redes: string[]; marca?: string; marcaWd?: string;
  fuentes: { dataset: string; fecha: string }[];
  lat?: number; lon?: number;
  /** Calle y número precalculados al cargar: el cruce de 10 negocios × 1.045 lugares es instantáneo. */
  tCalle: string[]; num: string;
}
export interface CapaOverture { release: string; lugares: LugarOverture[] }

const texto = (v: unknown, max = 300) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const lista = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 8) : [];

/** Valida la instantánea (es un archivo, pero se trata como dato externo). */
export function capaDesdeJSON(json: unknown): CapaOverture | null {
  const d = json as { __fuente?: { release?: unknown }; lugares?: unknown };
  if (!d || !Array.isArray(d.lugares)) return null;
  const lugares: LugarOverture[] = [];
  for (const x of d.lugares.slice(0, 20000) as Record<string, unknown>[]) {
    const id = texto(x?.id, 64);
    const nombre = texto(x?.n);
    if (!/^[0-9a-f-]{16,64}$/i.test(id) || !nombre) continue;
    const direccion = texto(x.d);
    const { calle, num } = calleYNumero(direccion);
    const p = Array.isArray(x.p) && x.p.length === 2 && x.p.every((v) => typeof v === 'number') ? x.p as number[] : null;
    const marcaWd = texto(x.mw, 12);
    lugares.push({
      id, nombre, direccion, confianza: typeof x.c === 'number' ? x.c : 0,
      ...(texto(x.e) ? { estado: texto(x.e, 40) } : {}),
      ...(texto(x.k) ? { categoria: texto(x.k, 80) } : {}),
      jerarquia: lista(x.h), webs: lista(x.w), redes: lista(x.s),
      ...(texto(x.m) ? { marca: texto(x.m, 120) } : {}),
      ...(/^Q\d{1,10}$/.test(marcaWd) ? { marcaWd } : {}),
      fuentes: (Array.isArray(x.f) ? x.f : []).flatMap((f) => Array.isArray(f) && typeof f[0] === 'string'
        ? [{ dataset: f[0].slice(0, 40), fecha: typeof f[1] === 'string' ? f[1].slice(0, 10) : '' }] : []).slice(0, 6),
      ...(p ? { lat: p[0], lon: p[1] } : {}),
      tCalle: calle, num,
    });
  }
  return { release: texto(d.__fuente?.release, 20) || RELEASE_OVERTURE, lugares };
}

// ───────────────────────── Cruce (reglas compartidas con OpenStreetMap) ─────────────────────────

export interface CoincidenciaOverture { lugar: LugarOverture; criterios: CriterioRadar[]; nivel: NivelCoincidencia }
const ORDEN: Record<NivelCoincidencia, number> = { fiable: 0, probable: 1, dudosa: 2 };
export function emparejarOverture(n: Pick<NegocioPiloto, 'nombre' | 'direccion' | 'numero'>, lugares: LugarOverture[]): CoincidenciaOverture[] {
  const res: CoincidenciaOverture[] = [];
  for (const lugar of lugares) {
    const criterios = compararNombreDireccion(n, lugar.nombre, lugar.tCalle, lugar.num);
    if (!criterios) continue;
    if (lugar.marca || lugar.marcaWd) criterios.push('marca');
    res.push({ lugar, criterios, nivel: nivelCoincidencia(criterios) });
  }
  return res.sort((x, y) => ORDEN[x.nivel] - ORDEN[y.nivel] || y.criterios.length - x.criterios.length
    || y.lugar.confianza - x.lugar.confianza).slice(0, 2);
}

// ───────────────────────── Evidencias ─────────────────────────

/** Ubicación del lugar para comprobarlo (el GERS, el dataset y la fecha van en el detalle). */
export function origenOverture(l: LugarOverture): string {
  return l.lat !== undefined && l.lon !== undefined
    ? `https://www.openstreetmap.org/?mlat=${l.lat}&mlon=${l.lon}&zoom=19`
    : `https://overturemaps.org/?gers=${l.id}`;
}
export function detalleOverture(c: CoincidenciaOverture, release = RELEASE_OVERTURE): string {
  const f = c.lugar.fuentes.map((x) => `${x.dataset} ${x.fecha}`.trim()).join(', ');
  return `Overture ${release} · «${c.lugar.nombre}»${c.lugar.direccion ? `, ${c.lugar.direccion}` : ''} · ${f || 'sin fuente'} · GERS ${c.lugar.id}`.slice(0, 200);
}
export function evidenciasOverture(c: CoincidenciaOverture, release = RELEASE_OVERTURE): EvidenciaRadar[] {
  const procedencias = [{ fuente: 'overture' as const, origen: origenOverture(c.lugar) }];
  const detalle = detalleOverture(c, release);
  const ev: EvidenciaRadar[] = [];
  for (const w of c.lugar.webs) {
    const url = webSegura(w);
    // Una URL de red social en «websites» se trata como perfil, no como web.
    if (url && !/(^|\.)(facebook|instagram|twitter|x)\.com$/i.test(new URL(url).hostname)) {
      ev.push({ campo: 'web', url, procedencias, criterios: [...c.criterios], detalle });
    }
  }
  for (const s of [...c.lugar.redes, ...c.lugar.webs]) {
    for (const red of ['facebook', 'instagram', 'twitter'] as const) {
      const url = perfilDesdeValor(red, s);
      if (url && !ev.some((e) => e.url === url)) ev.push({ campo: red, url, procedencias, criterios: [...c.criterios], detalle });
    }
  }
  return ev;
}

// ───────────────────────── Categoría propuesta ─────────────────────────

/** Overture (cualquier nivel de su jerarquía) → actividad del catálogo oficial 2026. */
const CATALOGO: Record<string, string> = {
  bar: 'c26.H.bares-y-cafeterias.bar', pub: 'c26.H.bares-y-cafeterias.pub', cocktail_bar: 'c26.H.bares-y-cafeterias.pub',
  wine_bar: 'c26.H.bares-y-cafeterias.bodega', coffee_shop: 'c26.H.bares-y-cafeterias.cafeteria', cafe: 'c26.H.bares-y-cafeterias.cafeteria',
  tapas_bar: 'c26.H.bares-y-cafeterias.bar', ice_cream_shop: 'c26.C.A.pan-y-lacteos.heladeria', bakery: 'c26.C.A.pan-y-lacteos.panaderia',
  pastry_shop: 'c26.C.A.pan-y-lacteos.pasteleria', fast_food_restaurant: 'c26.H.restaurantes.comida-rapida', pizza_restaurant: 'c26.H.restaurantes.comida-rapida',
  burger_restaurant: 'c26.H.restaurantes.comida-rapida', chinese_restaurant: 'c26.H.restaurantes.internacional', italian_restaurant: 'c26.H.restaurantes.internacional',
  japanese_restaurant: 'c26.H.restaurantes.internacional', spanish_restaurant: 'c26.H.restaurantes.tradicional', restaurant: 'c26.H.restaurantes',
  caterer: 'c26.H.restaurantes.catering', hotel: 'c26.H.hoteles-y-hospedaje.hotel', hostel: 'c26.H.hoteles-y-hospedaje.albergue',
  bed_and_breakfast: 'c26.H.hoteles-y-hospedaje.b-b', night_club: 'c26.H.discotecas',
  butcher_shop: 'c26.C.A.carnes.carniceria', fishmonger: 'c26.C.A.pescados-y-mariscos.pescaderia', fruits_and_vegetables_store: 'c26.C.A.fruta-y-verdura.fruteria',
  supermarket: 'c26.C.A.gran-establecimiento.supermercados', grocery_store: 'c26.C.A.alimentacion-seca.ultramarinos', convenience_store: 'c26.C.A.alimentacion-seca.ultramarinos',
  liquor_store: 'c26.C.A.alimentacion-seca.bebidas', candy_store: 'c26.C.A.alimentacion-seca.golosinas', health_food_store: 'c26.C.A.alimentacion-seca.dietetica',
  cheese_shop: 'c26.C.A.pan-y-lacteos.queseria', food_and_beverage_store: 'c26.C.A.alimentacion-seca',
  hardware_store: 'c26.C.EH.bricolaje-y-ferreterias.bricolaje-y-ferreterias', furniture_store: 'c26.C.EH.mobiliario.mobiliario',
  appliance_store: 'c26.C.EH.electrodomesticos.electrodomesticos', home_decor_store: 'c26.C.EH.decoracion-y-enmarcacion.decoracion-y-enmarcacion',
  lighting_store: 'c26.C.EH.iluminacion-y-electricidad.iluminacion-y-electricidad', building_supply_store: 'c26.C.EH.materiales-de-construccion.materiales-de-obra',
  shoe_store: 'c26.C.EP.calzado.calzado', jewelry_store: 'c26.C.EP.complementos.joyerias', clothing_store: 'c26.C.EP.ropa.moda',
  fashion_and_apparel_store: 'c26.C.EP.ropa', second_hand_store: 'c26.C.EP.ropa.segunda-mano', lingerie_store: 'c26.C.EP.ropa.merceria-y-lenceria',
  tobacco_shop: 'c26.C.OE.estancos.estancos', florist: 'c26.C.OE.ocio.floristeria-y-jardineria', flowers_and_gifts_store: 'c26.C.OE.ocio.floristeria-y-jardineria',
  toy_store: 'c26.C.OE.ocio.jugueterias', bookstore: 'c26.C.OE.ocio.papeleria-prensa-y-libreria', books_music_and_video_store: 'c26.C.OE.ocio.papeleria-prensa-y-libreria',
  computer_store: 'c26.C.OE.ocio.informatica', electronics_store: 'c26.C.OE.ocio.informatica', photography_store: 'c26.C.OE.ocio.fotografia-y-audiovisual',
  gift_shop: 'c26.C.OE.otros-bienes.regalos', pet_store: 'c26.C.OE.otros-bienes.mascotas', cosmetics_store: 'c26.C.OE.perfumeria-y-drogueria.perfumeria-y-cosmetica',
  personal_care_and_beauty_store: 'c26.C.OE.perfumeria-y-drogueria.perfumeria-y-cosmetica', pharmacy: 'c26.C.OE.salud.farmacias',
  pharmacy_and_drug_store: 'c26.C.OE.salud.farmacias', optician: 'c26.C.OE.salud.opticas', eyewear_store: 'c26.C.OE.salud.opticas',
  hearing_aid_provider: 'c26.C.OE.salud.audifonos', orthopedic_store: 'c26.C.OE.salud.ortopedias', bicycle_store: 'c26.C.OE.vehiculos-y-maquinaria.bicis-y-patinetes',
  auto_dealer: 'c26.C.OE.vehiculos-y-maquinaria.concesionarios', vehicle_parts_store: 'c26.C.OE.vehiculos-y-maquinaria.repuestos',
  bank_or_credit_union: 'c26.S.banca-y-finanzas', financial_service: 'c26.S.banca-y-finanzas', insurance_agency: 'c26.S.otros-servicios-profesionales',
  attorney_or_law_firm: 'c26.S.otros-servicios-profesionales', legal_service: 'c26.S.otros-servicios-profesionales', professional_service: 'c26.S.otros-servicios-profesionales',
  dental_clinic: 'c26.S.servicios-medicos', physical_medicine_and_rehabilitation: 'c26.S.servicios-medicos', specialized_health_care: 'c26.S.servicios-medicos',
  senior_living_facility: 'c26.S.servicios-medicos', specialty_school: 'c26.S.educacion', place_of_learning: 'c26.S.educacion', driving_school: 'c26.S.educacion',
  gym: 'c26.S.practica-deportiva', sport_or_fitness_facility: 'c26.S.practica-deportiva', shipping_or_delivery_service: 'c26.S.correos-y-mensajeria',
  post_office: 'c26.S.correos-y-mensajeria', lottery_ticket_seller: 'c26.S.loterias-y-apuestas', gaming_venue: 'c26.S.loterias-y-apuestas',
  travel_service: 'c26.S.agencias-de-viajes', travel_agency: 'c26.S.agencias-de-viajes', real_estate_service: 'c26.S.inmobiliarias',
  building_or_construction_service: 'c26.S.construccion', laundry_service: 'c26.S.limpiezas', dry_cleaner: 'c26.S.tintorerias',
  hair_salon: 'c26.S.peluquerias', barber_shop: 'c26.S.peluquerias', beauty_salon: 'c26.S.estetica-y-belleza', nail_salon: 'c26.S.estetica-y-belleza',
  personal_or_beauty_service: 'c26.S.estetica-y-belleza', mobile_phone_store: 'c26.S.telefonia', automotive_service: 'c26.S.automovil',
  gas_station: 'c26.S.automovil', car_wash: 'c26.S.automovil', auto_repair_shop: 'c26.S.automovil', movie_theater: 'c26.S.ocio-y-cines',
  arts_and_entertainment: 'c26.S.ocio-y-cines', christian_place_of_worship: 'c26.S.religiosos', historic_site: 'c26.S.patrimonio-historico',
  monument: 'c26.S.patrimonio-historico', museum: 'c26.S.patrimonio-historico', animal_or_pet_service: 'c26.S.mascotas', veterinarian: 'c26.S.mascotas',
  storage_facility: 'c26.S.almacenaje-y-guardamuebles', social_or_community_service: 'c26.S.asociaciones', media_service: 'c26.S.comunicaciones',
  electric_utility_provider: 'c26.S.instalaciones-y-suministros', home_service: 'c26.S.instalaciones-y-suministros',
};
const ETIQUETA = new Map(OPCIONES_CATEGORIAS_2026.map((o) => [o.id, o.etiqueta]));
export const idsCatalogoOverture = () => [...new Set(Object.values(CATALOGO))];

export function categoriaOverture(c: CoincidenciaOverture, release = RELEASE_OVERTURE): CategoriaRadar | null {
  const ruta = [...c.lugar.jerarquia].reverse();
  if (c.lugar.categoria && !ruta.includes(c.lugar.categoria)) ruta.push(c.lugar.categoria);
  if (!ruta.length) return null;
  const clave = ruta.find((k) => CATALOGO[k] && ETIQUETA.has(CATALOGO[k]));
  const id = clave ? CATALOGO[clave] : '';
  return {
    id, etiqueta: id ? ETIQUETA.get(id)! : '', overture: (c.lugar.categoria ?? ruta[0]).replace(/_/g, ' '),
    nivel: c.nivel, origen: origenOverture(c.lugar), detalle: detalleOverture(c, release),
  };
}

/**
 * Lo que Overture aporta a la investigación de un negocio: evidencias directas, webs que conviene
 * analizar (sus redes aparecen así), marcas Wikidata, categoría y avisos informativos.
 */
export function aporteOverture(n: Pick<NegocioPiloto, 'nombre' | 'direccion' | 'numero'>, capa: CapaOverture): AporteExterno {
  const cs = emparejarOverture(n, capa.lugares);
  const evidencias = cs.flatMap((c) => evidenciasOverture(c, capa.release));
  const avisos = cs.filter((c) => c.lugar.estado === 'permanently_closed' && c.nivel !== 'dudosa').map((c) =>
    `Overture marca «${c.lugar.nombre}» como cerrado definitivamente (dato informativo: no cambia la ocupación).`);
  const mejor = cs[0];
  return {
    fuente: `Overture ${capa.release}`,
    evidencias,
    webs: evidencias.filter((e) => e.campo === 'web').map((e) => ({ url: e.url, origen: e.procedencias[0].origen })),
    marcasWd: [...new Set(cs.flatMap((c) => c.lugar.marcaWd ? [c.lugar.marcaWd] : []))],
    cadena: cs.some((c) => c.nivel !== 'dudosa' && !!(c.lugar.marca || c.lugar.marcaWd)),
    avisos,
    ...(mejor ? { categoria: categoriaOverture(mejor, capa.release) ?? undefined } : {}),
  };
}

/** Descarga de la instantánea (sustituible en pruebas, como RITMO_RADAR). */
export const CARGA_OVERTURE = {
  async descargar(): Promise<CapaOverture> {
    const r = await fetch(URL_OVERTURE);
    if (!r.ok) throw Error(`no disponible (${r.status})`);
    const capa = capaDesdeJSON(await r.json());
    if (!capa) throw Error('archivo no válido');
    return capa;
  },
};

export function aplicaOverture(municipio: string): boolean {
  return normalizar(municipio) === MUNICIPIO_OVERTURE;
}
