/**
 * Live-Standort im Einsatz: Helfer schalten „Standort teilen“ im Fall ein. Solange die App geöffnet ist,
 * schickt sie den Standort höchstens alle 20 Sekunden (oder bei mehr als 25 m Bewegung) ans Backend.
 * Im Hintergrund oder bei gesperrtem Bildschirm erlauben Browser das nicht – dann bleibt der letzte Punkt stehen.
 */
import { useEffect, useState } from 'react';
import { SPEICHER } from '../config';
import { api, ApiFehler, ladeSitzung } from './api';

const KEY = SPEICHER + 'standort.faelle';
/** Grundfreigabe im Konto: bei allen eigenen Einsätzen automatisch teilen (gilt für dieses Gerät) */
const KEY_AUTO = SPEICHER + 'standort.auto';
/** Fälle, in denen jemand trotz Grundfreigabe von Hand ausgeschaltet hat */
const KEY_AUS = SPEICHER + 'standort.aus';
const ABGLEICH_MS = 120000;
const AKTIV = ['uebernommen', 'vor_ort', 'falle', 'gesichert'];
let abgleichTimer: number | null = null;
const ABSTAND_MS = 20000;
const ABSTAND_M = 25;

let watchId: number | null = null;
let letzter: { lat: number; lon: number; zeit: number } | null = null;
let fehlerText = '';
const hoerer = new Set<() => void>();
const melde = () => hoerer.forEach((f) => f());

function liste(key: string): string[] {
  try { return JSON.parse(localStorage.getItem(key) || '[]') as string[]; } catch { return []; }
}
function listeSchreiben(key: string, ids: string[]) {
  try { localStorage.setItem(key, JSON.stringify([...new Set(ids)])); } catch { /* ignorieren */ }
}
const lesen = () => liste(KEY);
function schreiben(ids: string[]) { listeSchreiben(KEY, ids); melde(); }
export function standortAuto() {
  try { return localStorage.getItem(KEY_AUTO) === '1'; } catch { return false; }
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
  if (standortAuto()) abgleichStarten();
}

/** Grundfreigabe: alle eigenen aktiven Einsätze (übernommen oder mithelfend) automatisch teilen */
export async function standortAbgleichen() {
  const s = ladeSitzung();
  if (!standortAuto() || !s) return;
  try {
    const anfragen = await api<{ id: string; status: string; uebernommenVon: string; helfer: { id: string }[] }[]>('anfragen_liste', { filter: 'aktiv' });
    const aus = liste(KEY_AUS);
    const meine = anfragen.filter((a) => AKTIV.includes(a.status) && (a.uebernommenVon === s.mitgliedId || a.helfer.some((h) => h.id === s.mitgliedId))).map((a) => a.id);
    const neu = meine.filter((id) => !aus.includes(id) && !lesen().includes(id));
    listeSchreiben(KEY_AUS, aus.filter((id) => meine.includes(id))); // erledigte Fälle vergessen
    if (neu.length) { schreiben([...lesen(), ...neu]); letzter = null; beobachten(); }
  } catch { /* offline – beim nächsten Mal */ }
}

function abgleichStarten() {
  void standortAbgleichen();
  if (abgleichTimer === null) abgleichTimer = window.setInterval(() => void standortAbgleichen(), ABGLEICH_MS);
}

/** Position einmal abfragen – löst die Freigabe-Abfrage des Browsers aus */
function position() {
  return new Promise<GeolocationPosition>((ok, fehler) => navigator.geolocation.getCurrentPosition(ok, (e) => fehler(new Error(
    e.code === e.PERMISSION_DENIED ? 'Standortfreigabe abgelehnt. Bitte in den Einstellungen des Telefons oder Browsers erlauben.' : 'Standort nicht verfügbar – bitte draußen noch einmal versuchen.',
  )), { enableHighAccuracy: true, timeout: 20000 }));
}

export async function standortAutoEinschalten() {
  if (!navigator.geolocation) throw new Error('Dieses Gerät kann den Standort nicht bestimmen.');
  await position();
  try { localStorage.setItem(KEY_AUTO, '1'); } catch { /* ignorieren */ }
  listeSchreiben(KEY_AUS, []);
  melde();
  abgleichStarten();
}

export async function standortAutoAusschalten() {
  try { localStorage.removeItem(KEY_AUTO); } catch { /* ignorieren */ }
  if (abgleichTimer !== null) window.clearInterval(abgleichTimer);
  abgleichTimer = null;
  const ids = lesen();
  schreiben([]);
  anhalten();
  await Promise.all(ids.map((id) => api('standort_beenden', { id }).catch(() => undefined)));
}

/** Browser-Erlaubnis für den Standort, soweit abfragbar */
export async function standortErlaubnis(): Promise<'granted' | 'denied' | 'prompt' | 'unbekannt'> {
  try { return (await navigator.permissions.query({ name: 'geolocation' as PermissionName })).state; } catch { return 'unbekannt'; }
}

export async function standortTeilen(id: string) {
  if (!navigator.geolocation) throw new Error('Dieses Gerät kann den Standort nicht bestimmen.');
  // Freigabe einmal abfragen, damit der Browser fragt, bevor wir einschalten
  const p = await position();
  listeSchreiben(KEY_AUS, liste(KEY_AUS).filter((x) => x !== id));
  schreiben([...lesen(), id]);
  letzter = null;
  await senden(p);
  beobachten();
}

export async function standortBeenden(id: string) {
  if (standortAuto()) listeSchreiben(KEY_AUS, [...liste(KEY_AUS), id]); // Grundfreigabe gilt für diesen Fall nicht mehr
  schreiben(lesen().filter((x) => x !== id));
  if (!lesen().length) anhalten();
  await api('standort_beenden', { id }).catch(() => undefined);
}

/** Teile ich gerade meinen Standort für diesen Fall? */
/** Grundfreigabe im Konto */
export function useStandortAuto() {
  const [, neu] = useState(0);
  useEffect(() => {
    const f = () => neu((x) => x + 1);
    hoerer.add(f);
    return () => { hoerer.delete(f); };
  }, []);
  return { auto: standortAuto(), fehler: fehlerText };
}

export function useStandortTeilen(id: string) {
  const [, neu] = useState(0);
  useEffect(() => {
    const f = () => neu((x) => x + 1);
    hoerer.add(f);
    return () => { hoerer.delete(f); };
  }, []);
  return { aktiv: lesen().includes(id), fehler: fehlerText, auto: standortAuto() };
}
