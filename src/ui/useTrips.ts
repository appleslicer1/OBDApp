import { useCallback, useEffect, useRef, useState } from 'react';
import type { Values } from '../obd/decode';
import { deleteTrip, demoTrips, loadTrips, saveTrip, step, type Position, type Trip } from './trip';

export type Gps = 'aus' | 'sucht' | 'an' | 'verboten' | 'fehlt';

const KEY = 'standort';
const SAVE_MS = 15_000;
const MAX_AGE_MS = 10_000;
const MAX_ERROR_M = 60;

function wanted(): boolean {
  try {
    return localStorage.getItem(KEY) === 'an';
  } catch {
    return false;
  }
}

/** Fragt den Standort nur ab, solange das Auto verbunden ist. */
function usePosition(connected: boolean) {
  const [on, setOn] = useState(wanted);
  const [gps, setGps] = useState<Gps>('aus');
  const position = useRef<{ at: number; pos: Position } | null>(null);

  useEffect(() => {
    position.current = null;
    if (!on) {
      setGps('aus');
      return;
    }
    if (!('geolocation' in navigator)) {
      setGps('fehlt');
      return;
    }
    setGps('sucht');
    if (!connected) return;
    const id = navigator.geolocation.watchPosition(
      ({ coords }) => {
        if (coords.accuracy > MAX_ERROR_M) return;
        position.current = { at: Date.now(), pos: { lat: coords.latitude, lon: coords.longitude } };
        setGps('an');
      },
      (e) => setGps(e.code === e.PERMISSION_DENIED ? 'verboten' : 'sucht'),
      { enableHighAccuracy: true, maximumAge: 2000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [on, connected]);

  const change = (next: boolean) => {
    try {
      localStorage.setItem(KEY, next ? 'an' : 'aus');
    } catch {
      // Speicher gesperrt: Dann gilt die Wahl bis zum Neuladen.
    }
    setOn(next);
  };
  return { gps, position, change };
}

export function useTrips(connected: boolean, demo: boolean) {
  const [trips, setTrips] = useState<Trip[]>([]);
  const [saved, setSaved] = useState(true);
  const { gps, position, change } = usePosition(connected && !demo);
  /** Die laufende oder letzte Fahrt. step() verändert sie, die Anzeige bekommt Kopien. */
  const current = useRef<Trip | null>(null);
  const savedAt = useRef(0);

  useEffect(() => {
    const all = demo ? demoTrips(Date.now()) : loadTrips();
    // Eine eigene Kopie, damit die Liste nicht mitverändert wird.
    current.current = !demo && all[0] ? { ...all[0], points: [...all[0].points], stops: all[0].stops.map((s) => ({ ...s })) } : null;
    setTrips(all);
    setSaved(true);
  }, [connected, demo]);

  const store = useCallback(() => {
    if (!current.current) return;
    savedAt.current = Date.now();
    setSaved(saveTrip(current.current));
  }, []);

  // iOS beendet Seiten im Hintergrund ohne Vorwarnung.
  useEffect(() => {
    if (!connected || demo) return;
    const hide = () => document.visibilityState === 'hidden' && store();
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', store);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', store);
      store();
    };
  }, [connected, demo, store]);

  const shown = useRef(0);
  function sample(v: Values, now: number) {
    const before = current.current;
    const p = position.current;
    const next = step(before, v, now, p && now - p.at < MAX_AGE_MS ? p.pos : null);
    if (!next) return;
    if (before && next !== before) saveTrip(before);
    current.current = next;
    if (next !== before || now - shown.current >= (v.I4_VSS ? 3000 : 30_000)) {
      shown.current = now;
      const copy = { ...next, points: [...next.points], stops: next.stops.map((s) => ({ ...s })) };
      setTrips((all) => [copy, ...all.filter((t) => t.id !== copy.id)]);
    }
    if (next !== before || now - savedAt.current >= SAVE_MS) store();
  }

  function remove(id: number) {
    if (current.current?.id === id) current.current = null;
    setTrips((all) => all.filter((t) => t.id !== id));
    if (!demo) deleteTrip(id);
    setSaved(true);
  }

  return { trips, saved, gps, setGps: change, sample, remove };
}
