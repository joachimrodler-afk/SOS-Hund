/**
 * Live-Standort im Einsatz: Helfer schalten „Standort teilen“ im Fall ein. Solange die App geöffnet ist,
 * schickt sie den Standort höchstens alle 20 Sekunden (oder bei mehr als 25 m Bewegung) ans Backend.
 * Im Hintergrund oder bei gesperrtem Bildschirm erlauben Browser das nicht – dann bleibt der letzte Punkt stehen.
 */
import { useEffect, useState } from 'react';
import { SPEICHER } from '../config';
import { api, ApiFehler, ladeSitzung } from './api';

const KEY = SPEICHER + 'standort.faelle';
const ABSTAND_MS = 20000;
const ABSTAND_M = 25;

let watchId: number | null = null;
let letzter: { lat: number; lon: number; zeit: number } | null = null;
let fehlerText = '';
const hoerer = new Set<() => void>();
const melde = () => hoerer.forEach((f) => f());

function lesen(): string[] {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]') as string[]; } catch { return []; }
}
function schreiben(ids: string[]) {
  try { localStorage.setItem(KEY, JSON.stringify([...new Set(ids)])); } catch { /* ignorieren */ }
  melde();
}

function meter(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const r = 6371000, rad = Math.PI / 180;
  const x = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad), y = (b.lat - a.lat) * rad;
  return Math.sqrt(x * x + y * y) * r;
}

async function senden(p: GeolocationPosition) {
  const pos = { lat: p.coords.latitude, lon: p.coords.longitude };
  if (letzter && Date.now() - letzter.zeit < ABSTAND_MS && meter(letzter, pos) < ABSTAND_M) return;
  letzter = { ...pos, zeit: Date.now() };
  if (!ladeSitzung()) return;
  for (const id of lesen()) {
    try {
      await api('standort_senden', { id, lat: pos.lat, lon: pos.lon, genau: Math.round(p.coords.accuracy) });
    } catch (e) {
      // Einsatz beendet oder nicht mehr im Team: für diesen Fall aufhören
      if (e instanceof ApiFehler && (e.status === 403 || e.status === 409)) schreiben(lesen().filter((x) => x !== id));
    }
  }
  fehlerText = '';
  melde();
}

function beobachten() {
  if (watchId !== null || !lesen().length || !navigator.geolocation) return;
  watchId = navigator.geolocation.watchPosition((p) => void senden(p), (e) => {
    fehlerText = e.code === e.PERMISSION_DENIED
      ? 'Standort ist für diese App gesperrt. Bitte in den Einstellungen des Telefons oder Browsers erlauben.'
      : 'Standort gerade nicht verfügbar.';
    melde();
  }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
}

function anhalten() {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  letzter = null;
}

/** Beim Start der App: läuft schon eine Freigabe, weiter senden */
export function standortDienstStarten() {
  if (lesen().length) beobachten();
}

export async function standortTeilen(id: string) {
  if (!navigator.geolocation) throw new Error('Dieses Gerät kann den Standort nicht bestimmen.');
  // Freigabe einmal abfragen, damit der Browser fragt, bevor wir einschalten
  const p = await new Promise<GeolocationPosition>((ok, fehler) => navigator.geolocation.getCurrentPosition(ok, (e) => fehler(new Error(
    e.code === e.PERMISSION_DENIED ? 'Standortfreigabe abgelehnt. Bitte in den Einstellungen des Telefons oder Browsers erlauben.' : 'Standort nicht verfügbar – bitte draußen noch einmal versuchen.',
  )), { enableHighAccuracy: true, timeout: 20000 }));
  schreiben([...lesen(), id]);
  letzter = null;
  await senden(p);
  beobachten();
}

export async function standortBeenden(id: string) {
  schreiben(lesen().filter((x) => x !== id));
  if (!lesen().length) anhalten();
  await api('standort_beenden', { id }).catch(() => undefined);
}

/** Teile ich gerade meinen Standort für diesen Fall? */
export function useStandortTeilen(id: string) {
  const [, neu] = useState(0);
  useEffect(() => {
    const f = () => neu((x) => x + 1);
    hoerer.add(f);
    return () => { hoerer.delete(f); };
  }, []);
  return { aktiv: lesen().includes(id), fehler: fehlerText };
}
