import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { api } from '../lib/api';
import { vorZeit } from '../lib/helfer';
import type { Adresse, AnfrageDetail } from '../lib/model';
import { standortBeenden, standortTeilen, useStandortTeilen } from '../lib/standort';
import { Icon } from './Icon';
import { Hinweis, Schalter } from './ui';

interface Standort { mitgliedId: string; name: string; lat: number; lon: number; genau: number; zeit: string; rolle: string; ich: boolean }

const ROLLE_FARBE: Record<string, string> = { P1: '#dc2626', P2: '#eab308', P3: '#16a34a', P4: '#2563eb', P5: '#64748b' };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const AKTIV = ['uebernommen', 'vor_ort', 'gesichert'];

/** Google-Maps-Navigation zum Einsatzort (Koordinaten, sonst Adresse) */
export function routeLink(a: AnfrageDetail) {
  const ad: Partial<Adresse> = a.details.adresse ?? {};
  const ziel = ad.lat && ad.lon ? `${ad.lat},${ad.lon}` : [ad.strasse, `${ad.plz ?? ''} ${ad.ort ?? ''}`].filter(Boolean).join(', ');
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(ziel)}`;
}

/** Karte mit Einsatzort und den Live-Standorten des Teams (für Team, Regionalleitung und Admins) */
export function StandortKarte({ a }: { a: AnfrageDetail }) {
  const darfSehen = !!a.rechte.imTeam || a.rechte.leiten;
  const aktivFall = AKTIV.includes(a.status) && !a.anonymisiert;
  const { aktiv: ichTeile, fehler: gpsFehler, auto } = useStandortTeilen(a.id);
  const [liste, setListe] = useState<Standort[]>([]);
  const [fehler, setFehler] = useState('');
  const [laedt, setLaedt] = useState(false);
  const el = useRef<HTMLDivElement>(null);
  const karte = useRef<L.Map | null>(null);
  const ebene = useRef<L.LayerGroup | null>(null);
  const gezeigt = useRef(-1); // Zahl der Personen beim letzten Zoomen
  const ad: Partial<Adresse> = a.details.adresse ?? {};

  // alle 20 Sekunden neu laden, solange der Fall offen ist
  useEffect(() => {
    if (!darfSehen || !aktivFall) return;
    let aus = false;
    const holen = () => api<Standort[]>('standorte', { id: a.id }).then((l) => { if (!aus) { setListe(l); setFehler(''); } }).catch((e) => !aus && setFehler((e as Error).message));
    void holen();
    const t = window.setInterval(holen, 20000);
    return () => { aus = true; window.clearInterval(t); };
  }, [a.id, darfSehen, aktivFall, ichTeile]);

  useEffect(() => {
    if (!el.current || karte.current) return;
    const k = L.map(el.current).setView([ad.lat ?? 48.2, ad.lon ?? 11.6], 13);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(k);
    ebene.current = L.layerGroup().addTo(k);
    karte.current = k;
    return () => { k.remove(); karte.current = null; };
  }, [darfSehen, aktivFall]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const k = karte.current, g = ebene.current;
    if (!k || !g) return;
    g.clearLayers();
    const punkte: L.LatLngExpression[] = [];
    if (ad.lat && ad.lon) {
      punkte.push([ad.lat, ad.lon]);
      L.marker([ad.lat, ad.lon], { icon: L.divIcon({ className: '', html: '<div style="width:30px;height:30px;border-radius:9999px;background:#c8102e;border:3px solid #fff;box-shadow:0 1px 4px #0006;display:flex;align-items:center;justify-content:center;color:#fff;font:700 15px sans-serif">!</div>', iconSize: [30, 30], iconAnchor: [15, 15] }) })
        .bindTooltip('<b>Einsatzort</b>', { direction: 'top' }).addTo(g);
    }
    for (const p of liste) {
      punkte.push([p.lat, p.lon]);
      const farbe = ROLLE_FARBE[p.rolle] ?? '#0f172a';
      if (p.genau > 30) L.circle([p.lat, p.lon], { radius: p.genau, color: farbe, weight: 1, fillOpacity: 0.08 }).addTo(g);
      const kuerzel = esc(p.rolle || p.name.split(' ').map((x) => x[0]).join('').slice(0, 2));
      L.marker([p.lat, p.lon], { icon: L.divIcon({ className: '', html: `<div style="min-width:30px;height:30px;padding:0 5px;border-radius:9999px;background:${farbe};border:3px solid #fff;box-shadow:0 1px 4px #0006;display:flex;align-items:center;justify-content:center;color:${p.rolle === 'P2' ? '#111' : '#fff'};font:800 12px sans-serif">${kuerzel}</div>`, iconSize: [30, 30], iconAnchor: [15, 15] }) })
        .bindTooltip(`<b>${esc(p.name)}</b>${p.ich ? ' (du)' : ''}<br>${esc(vorZeit(p.zeit))}${p.genau ? ` · ±${p.genau} m` : ''}`, { direction: 'top' }).addTo(g);
    }
    // Ausschnitt nur anpassen, wenn jemand dazukommt – sonst springt die Karte beim Verschieben zurück
    if (punkte.length && liste.length > gezeigt.current) {
      gezeigt.current = liste.length;
      if (punkte.length === 1) k.setView(punkte[0], 14); else k.fitBounds(L.latLngBounds(punkte), { padding: [40, 40], maxZoom: 16 });
    }
  }, [liste, ad.lat, ad.lon]);

  if (!darfSehen || !aktivFall) return null;

  async function schalten(an: boolean) {
    setLaedt(true); setFehler('');
    try { if (an) await standortTeilen(a.id); else await standortBeenden(a.id); } catch (e) { setFehler((e as Error).message); } finally { setLaedt(false); }
  }

  const ohneRolle = a.team.filter((t) => !liste.some((p) => p.mitgliedId === t.id));
  return (
    <section className="karte space-y-3 p-4">
      <h3 className="flex items-center gap-2 font-bold"><Icon name="ort" className="h-5 w-5 text-sos-rot" /> Wer ist wo?</h3>
      {a.rechte.imTeam && (
        <div className="-mx-4 border-y border-himmel-100 dark:border-slate-700">
          <Schalter an={ichTeile} onChange={(v) => { if (!laedt) void schalten(v); }} label={ichTeile ? 'Ich teile meinen Standort' : 'Meinen Standort teilen'}
            text={ichTeile ? 'Sichtbar für Team, Regionalleitung und Admins – nur solange die App geöffnet ist. Beim Abschluss wird er gelöscht.'
            : auto ? 'Für diesen Fall ausgeschaltet. Unter „Mein Konto“ ist das automatische Teilen weiter an.' : 'Team, Regionalleitung und Admins sehen dich auf der Karte, bis du ausschaltest oder der Fall endet. Dauerhaft: unter „Mein Konto“.'} />
        </div>
      )}
      {(fehler || (ichTeile && gpsFehler)) && <Hinweis art="fehler">{fehler || gpsFehler}</Hinweis>}
      <div ref={el} className="h-72 w-full overflow-hidden rounded-2xl ring-1 ring-himmel-200 dark:ring-slate-700" role="region" aria-label="Karte mit Einsatzort und Standorten des Teams" />
      <a href={routeLink(a)} target="_blank" rel="noopener noreferrer" className="nicht-drucken flex min-h-12 items-center justify-center gap-2 rounded-xl bg-himmel-700 font-semibold text-white">
        <Icon name="route" className="h-5 w-5" /> Route starten
      </a>
      <ul className="space-y-1 text-sm">
        {liste.map((p) => (
          <li key={p.mitgliedId} className="flex flex-wrap items-center gap-2">
            <span className="inline-block h-3 w-3 rounded-full" style={{ background: ROLLE_FARBE[p.rolle] ?? '#0f172a' }} aria-hidden="true" />
            <b>{p.name}{p.ich ? ' (du)' : ''}</b>{p.rolle && <span className="text-slate-500">{p.rolle}</span>}
            <span className="text-slate-500">· {vorZeit(p.zeit)}</span>
          </li>
        ))}
        {ohneRolle.length > 0 && <li className="text-slate-500">Ohne Standort: {ohneRolle.map((t) => t.name.split(' ')[0]).join(', ')}</li>}
      </ul>
      <p className="text-xs text-slate-500">Aktualisiert alle 20 Sekunden. Steht ein Standort lange still, hat die Person die App vermutlich geschlossen.</p>
    </section>
  );
}
