import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef } from 'react';
import { num } from './labels';
import { lines, localConsumption, SCALES, type Mode, type Point, type Stop, type Trip } from './trip';

export interface Picked { point: Point; use: number | null }
interface Props { trips: Trip[]; mode: Mode; onPick: (p: Picked | null) => void }

const time = (t: number) => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
export const stopText = (s: Stop) => [
  `${time(s.t)} bis ${time(s.end)} Uhr`,
  `${num(s.from, 0)} auf ${num(s.to, 0)} %${s.kwh ? `, ${num(s.kwh, 1)} kWh` : ''}`,
  ...(s.kw ? [`bis zu ${num(s.kw, 0)} kW`] : []),
  ...(s.approx ? ['Ort ungefähr'] : []),
];
const BOLT = '<svg width="14" height="18" viewBox="0 0 14 18" aria-hidden="true"><path fill="currentColor" d="M8.5 0 1 10h5l-1 8 8-11H8z"/></svg>';

export default function TripMap({ trips, mode, onPick }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  const shown = trips.map((t) => t.id).join();
  const fitted = useRef('');
  /** Wer die Karte selbst bewegt, will nicht, dass sie zurückspringt. */
  const touched = useRef(false);

  useEffect(() => {
    const m = L.map(box.current!, { renderer: L.canvas({ padding: 0.3 }), zoomSnap: 0.5 });
    m.attributionControl.setPrefix(false);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>',
    }).addTo(m);
    const el = box.current!;
    const touch = () => { touched.current = true; };
    el.addEventListener('pointerdown', touch);
    el.addEventListener('wheel', touch, { passive: true });
    map.current = m;
    return () => {
      el.removeEventListener('pointerdown', touch);
      el.removeEventListener('wheel', touch);
      m.remove();
      map.current = null;
      fitted.current = '';
    };
  }, []);

  useEffect(() => {
    const m = map.current!;
    const layer = L.layerGroup();
    const css = getComputedStyle(document.documentElement);
    const ink = css.getPropertyValue('--ink').trim();
    const line = css.getPropertyValue('--soft').trim();
    const drawn = trips.map((t) => lines(t.points, mode));
    // Erst alle Ränder, dann die Farben, sonst schneiden sich die Abschnitte gegenseitig an.
    for (const l of drawn.flat()) L.polyline(l.path, { color: ink, weight: 8, interactive: false }).addTo(layer);
    for (const l of drawn.flat()) {
      L.polyline(l.path, { color: l.bin === null ? line : SCALES[mode].colors[l.bin], weight: 5, interactive: false }).addTo(layer);
    }
    for (const t of trips) {
      const path = t.points.filter((p) => p.lat !== null);
      for (const [p, fill] of [[path[0], css.getPropertyValue('--panel').trim()], [path.at(-1), ink]] as const) {
        if (p) L.circleMarker([p.lat!, p.lon!], { radius: 6, color: ink, weight: 3, fillColor: fill, fillOpacity: 1, interactive: false }).addTo(layer);
      }
      for (const s of t.stops) {
        if (s.lat === null || s.lon === null) continue;
        L.marker([s.lat, s.lon], {
          icon: L.divIcon({ className: '', html: `<span class="stop">${BOLT}</span>`, iconSize: [30, 30] }),
          title: 'Ladestopp', alt: 'Ladestopp',
        }).bindPopup(`<strong>Ladestopp</strong><br>${stopText(s).join('<br>')}`).addTo(layer);
      }
    }
    layer.addTo(m);

    const all = trips.flatMap((t) => t.points.filter((p) => p.lat !== null));
    if (all.length) {
      const bounds = L.latLngBounds(all.map((p) => [p.lat!, p.lon!]));
      const other = fitted.current !== shown;
      if (other) touched.current = false;
      // Während der Fahrt wächst die Strecke aus dem Bild.
      if (other || (!touched.current && !m.getBounds().contains(bounds))) {
        fitted.current = shown;
        m.fitBounds(bounds, { padding: [28, 28], maxZoom: 16, animate: false });
      }
    }
    const click = (e: L.LeafletMouseEvent) => {
      let best: Picked | null = null;
      let near = 30;
      for (const t of trips) {
        const use = localConsumption(t.points);
        t.points.forEach((p, i) => {
          if (p.lat === null || p.lon === null) return;
          const d = m.latLngToContainerPoint([p.lat, p.lon]).distanceTo(e.containerPoint);
          if (d < near) [near, best] = [d, { point: p, use: use[i] }];
        });
      }
      pick.current(best);
    };
    m.on('click', click);
    return () => {
      m.off('click', click);
      layer.remove();
    };
  }, [trips, mode, shown]);

  return <div className="map" role="region" aria-label="Karte der Fahrt"><div ref={box} /></div>;
}
