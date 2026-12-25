import { useEffect, useRef, useState } from 'react';
import { FullscreenControl, LngLatBounds, type GeoJSONSource, type Map as MLMap, type MapLayerMouseEvent } from 'maplibre-gl';
import { MapaBase } from '../../components/mapa/MapaBase';
import { ALTO_BAJO, altoEdificio, type Edificio, type Pieza } from '../../domain/edificios3d';
import type { Id, LngLat } from '../../domain/types';
import type { CalleMapa, TipMapa } from './mapaGL';

/** Color de los edificios sin locales visibles. */
export const NEUTRO_3D = '#dde2ea';
/** Pieza de un local con sus colores ya calculados: planta baja y resto del edificio. */
export interface PiezaMapa extends Pieza { calleId: Id; bajo: string; alzado: string; visible: boolean }

const VISTA = { pitch: 52, bearing: -20 };
const vacia = { type: 'FeatureCollection' as const, features: [] };
const cerrar = (a: LngLat[]) => [...a, a[0]];
const poligono = (anillos: LngLat[][], properties: Record<string, string | number>) => ({ type: 'Feature' as const, properties, geometry: { type: 'Polygon' as const, coordinates: anillos.map(cerrar) } });

/** Recuadro que contiene el grueso de los puntos (sin el 20 % más alejado por cada lado). */
function nucleo(ps: LngLat[]): LngLatBounds {
  const eje = (i: 0 | 1) => ps.map((p) => p[i]).sort((a, b) => a - b);
  const [xs, ys] = [eje(0), eje(1)];
  const q = (v: number[], t: number) => v[Math.min(v.length - 1, Math.floor(v.length * t))];
  return new LngLatBounds([q(xs, 0.2), q(ys, 0.2)], [q(xs, 0.8), q(ys, 0.8)]);
}

/**
 * Lienzo 3D: edificios levantados sobre el mapa base y, en color, los que tienen locales. Usa la extrusión de
 * MapLibre, la biblioteca de mapas que ya tiene la aplicación. Sin teselas, los edificios se dibujan igual.
 */
export function Lienzo3D({ centro, calles, edificios, piezas, fijada, puntoSel, onSobre, onTip, onPunto }: {
  centro: LngLat; calles: CalleMapa[]; edificios: Edificio[] | null; piezas: PiezaMapa[]; fijada: Id | null; puntoSel: string | null;
  onSobre: (id: Id | null) => void; onTip: (t: TipMapa | null) => void; onPunto: (clave: string | null) => void;
}) {
  const mapa = useRef<MLMap | null>(null);
  const [listo, setListo] = useState(false);
  const cb = useRef({ onSobre, onTip, onPunto });
  cb.current = { onSobre, onTip, onPunto };

  const alListo = (m: MLMap) => {
    mapa.current = m;
    // Con el contenedor de la página, la leyenda y la ficha siguen visibles a pantalla completa.
    const marco = m.getContainer().closest<HTMLElement>('.vz-mapa2-lienzo');
    m.addControl(new FullscreenControl(marco ? { container: marco } : {}), 'top-left');
    m.setLight({ anchor: 'viewport', color: '#ffffff', intensity: 0.22, position: [1.3, 210, 35] });
    if (m.getLayer('edificios')) m.setLayoutProperty('edificios', 'visibility', 'none'); // los del mapa base, planos
    for (const s of ['v3-calles', 'v3-edificios', 'v3-piezas']) m.addSource(s, { type: 'geojson', data: vacia });
    m.addLayer({ id: 'v3-calles', type: 'line', source: 'v3-calles', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['case', ['==', ['get', 'fijada'], 1], '#021e4a', '#ffffff'], 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 13, 1.5, 19, 26] } });
    const volumen = (color: string, base: unknown, alto: unknown) => ({ 'fill-extrusion-color': color.startsWith('#') ? color : ['get', color], 'fill-extrusion-base': base, 'fill-extrusion-height': alto, 'fill-extrusion-vertical-gradient': true }) as never;
    m.addLayer({ id: 'v3-edificios', type: 'fill-extrusion', source: 'v3-edificios', paint: volumen(NEUTRO_3D, 0, ['get', 'alto']) });
    m.addLayer({ id: 'v3-altos', type: 'fill-extrusion', source: 'v3-piezas', filter: ['>', ['get', 'alto'], ALTO_BAJO], paint: volumen('alzado', ALTO_BAJO, ['get', 'alto']) });
    m.addLayer({ id: 'v3-bajos', type: 'fill-extrusion', source: 'v3-piezas', paint: volumen('bajo', 0, ALTO_BAJO) });
    m.addLayer({ id: 'v3-sel', type: 'fill-extrusion', source: 'v3-piezas', filter: ['==', ['get', 'clave'], ''], paint: volumen('#021e4a', ['get', 'alto'], ['+', ['get', 'alto'], 1.5]) });
    const capas = ['v3-altos', 'v3-bajos'];
    const pieza = (e: MapLayerMouseEvent) => m.queryRenderedFeatures(e.point, { layers: capas })[0]?.properties;
    m.on('mousemove', (e) => {
      const p = pieza(e as MapLayerMouseEvent);
      const on = !!p?.calleId;
      m.getCanvas().style.cursor = on ? 'pointer' : '';
      cb.current.onSobre(on ? (p!.calleId as Id) : null);
      cb.current.onTip(on ? { x: e.point.x, y: e.point.y, id: p!.calleId as Id, punto: p!.clave as string } : null);
    });
    m.on('mouseout', () => { cb.current.onSobre(null); cb.current.onTip(null); });
    m.on('click', (e) => { const p = pieza(e as MapLayerMouseEvent); cb.current.onPunto(p?.calleId ? (p.clave as string) : null); });
    setListo(true);
  };

  useEffect(() => {
    const m = mapa.current;
    if (!m || !listo) return;
    (m.getSource('v3-calles') as GeoJSONSource).setData({ type: 'FeatureCollection', features: calles.map((c) => ({ type: 'Feature' as const, properties: { fijada: c.id === fijada ? 1 : 0 }, geometry: { type: 'MultiLineString' as const, coordinates: c.segmentos } })) });
  }, [calles, fijada, listo]);

  // Los edificios que sus locales cubren por completo se dibujan por piezas: aquí van los demás. Solo cambia si cambia el reparto.
  const repartidos = [...new Set(piezas.filter((p) => !p.parcial).map((p) => p.edificio))].join(',');
  useEffect(() => {
    const m = mapa.current;
    if (!m || !listo || !edificios) return;
    const con = new Set(piezas.filter((p) => !p.parcial).map((p) => p.edificio));
    (m.getSource('v3-edificios') as GeoJSONSource).setData({ type: 'FeatureCollection', features: edificios.filter((e) => !con.has(e.id)).map((e) => poligono(e.anillos, { alto: altoEdificio(e.plantas) })) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edificios, repartidos, listo]);

  useEffect(() => {
    const m = mapa.current;
    if (!m || !listo) return;
    (m.getSource('v3-piezas') as GeoJSONSource).setData({ type: 'FeatureCollection', features: piezas.map((p) => poligono(p.anillos, { clave: p.clave, calleId: p.calleId, alto: p.alto, bajo: p.bajo, alzado: p.alzado })) });
  }, [piezas, listo]);

  // Encuadre: la calle fijada o, si no hay, la zona donde se concentran los locales visibles.
  const visibles = piezas.filter((p) => p.visible && (!fijada || p.calleId === fijada));
  const clave = `${fijada ?? ''}|${piezas.length}`;
  useEffect(() => {
    const m = mapa.current;
    if (!m || !listo || !visibles.length) return;
    m.fitBounds(nucleo(visibles.map((p) => p.anillos[0][0])), { padding: 40, maxZoom: 18, pitch: m.getPitch(), bearing: m.getBearing(), duration: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave, listo]);

  useEffect(() => {
    if (listo) mapa.current?.setFilter('v3-sel', ['==', ['get', 'clave'], puntoSel ?? '']);
  }, [puntoSel, listo]);

  return <MapaBase centro={centro} zoom={15.5} onListo={alListo} className="vz-mapa-gl" inclinado={VISTA} />;
}
