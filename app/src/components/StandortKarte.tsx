import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { api } from '../lib/api';
import { vorZeit } from '../lib/helfer';
import type { Adresse, AnfrageDetail, KartenZiel } from '../lib/model';
import { standortBeenden, standortTeilen, useStandortTeilen } from '../lib/standort';
import { plzLage, plzLageLaden } from '../lib/verzeichnis';
import { Icon } from './Icon';
import { TelLink } from './Anfrage';
import { Hinweis, Knopf, Schalter } from './ui';
import { KlappKarte } from './KlappKarte';

interface Standort { mitgliedId: string; name: string; lat: number; lon: number; genau: number; zeit: string; rolle: string; ich: boolean }

const ROLLE_FARBE: Record<string, string> = { P1: '#dc2626', P2: '#eab308', P3: '#16a34a', P4: '#2563eb', P5: '#64748b' };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const AKTIV = ['uebernommen', 'vor_ort', 'falle', 'gesichert'];

/** Google-Maps-Navigation zum Einsatzort (Koordinaten, sonst Adresse) */
export function routeLink(a: AnfrageDetail) {
  const ad: Partial<Adresse> = a.details.adresse ?? {};
  const ziel = ad.lat && ad.lon ? `${ad.lat},${ad.lon}` : [ad.strasse, `${ad.plz ?? ''} ${ad.ort ?? ''}`].filter(Boolean).join(', ');
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(ziel)}`;
}

/** Google-Maps-Navigation zum gewählten Tierheim bzw. zur Pflegestelle */
export function zielRouteLink(t: { strasse?: string; plz?: string; ort?: string }) {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent([t.strasse, `${t.plz ?? ''} ${t.ort ?? ''}`.trim()].filter(Boolean).join(', '))}`;
}

/** Ausschnitt auf alle Punkte – ohne Animation: Neuzeichnen während des Zooms bringt Leaflet sonst durcheinander */
function ausschnitt(k: L.Map, punkte: L.LatLngExpression[]) {
  if (!punkte.length) return;
  if (punkte.length === 1) k.setView(punkte[0], 14, { animate: false }); else k.fitBounds(L.latLngBounds(punkte), { padding: [40, 40], maxZoom: 16, animate: false });
}

/** Wird die Karte „Wer ist wo?“ gezeigt? Dann entfällt die zweite Karte im Abschnitt „Ort“. */
export function standortKarteSichtbar(a: AnfrageDetail) {
  return (!!a.rechte.imTeam || a.rechte.leiten) && AKTIV.includes(a.status) && !a.anonymisiert;
}

const ZIEL_FARBE = { tierheim: '#7c3aed', pflegestelle: '#db2777', gewaehlt: '#15803d' };
const zielIcon = (farbe: string) => L.divIcon({ className: '', html: `<div style="width:28px;height:28px;border-radius:8px;background:${farbe};border:3px solid #fff;box-shadow:0 1px 4px #0006;display:flex;align-items:center;justify-content:center"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/></svg></div>`, iconSize: [28, 28], iconAnchor: [14, 14] });

/** Karte mit Einsatzort, den Live-Standorten des Teams und markierten Transportzielen (für Team, Regionalleitung und Admins) */
export function StandortKarte({ a, setA }: { a: AnfrageDetail; setA?: (a: AnfrageDetail) => void }) {
  const darfSehen = !!a.rechte.imTeam || a.rechte.leiten;
  const aktivFall = AKTIV.includes(a.status) && !a.anonymisiert;
  // Vorauswahl nur, solange noch kein Ziel feststeht
  const ziele = a.details.transport ? [] : (a.details.kartenZiele ?? []);
  const tr = a.details.transport;
  const [trLage, setTrLage] = useState<[number, number] | null>(null);
  // Ziel aus der Vorauswahl direkt auf der Karte wählen (gleiche Rechte wie unter „Transportziel“)
  const darfWaehlen = !!setA && a.rechte.bearbeiten && !a.anonymisiert;
  // angetippter Punkt: 'einsatz', 'ziel' (gewähltes Transportziel) oder Schlüssel eines Vorauswahl-Ziels
  const [auswahl, setAuswahl] = useState<string | null>(null);
  const [waehltGerade, setWaehltGerade] = useState(false);
  const waehlenRef = useRef(setAuswahl);
  waehlenRef.current = setAuswahl;
  const { aktiv: ichTeile, fehler: gpsFehler, auto } = useStandortTeilen(a.id);
  const [liste, setListe] = useState<Standort[]>([]);
  const [fehler, setFehler] = useState('');
  const [laedt, setLaedt] = useState(false);
  const el = useRef<HTMLDivElement>(null);
  const karte = useRef<L.Map | null>(null);
  const ebene = useRef<L.LayerGroup | null>(null);
  const gezeigt = useRef(-1); // Zahl der Personen beim letzten Zoomen
  const gezeigteZiele = useRef(''); // Transportziele beim letzten Zoomen
  const letztePunkte = useRef<L.LatLngExpression[]>([]);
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

  // gewähltes Transportziel: Lage über die Postleitzahl (genähert)
  useEffect(() => {
    let aus = false;
    if (!tr?.plz) { setTrLage(null); return; }
    plzLageLaden().then((l) => { if (!aus) setTrLage(plzLage(tr.plz, l)); }).catch(() => { if (!aus) setTrLage(null); });
    return () => { aus = true; };
  }, [tr?.plz]);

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
        .bindTooltip('<b>Einsatzort</b>', { direction: 'top' }).on('click', () => waehlenRef.current('einsatz')).addTo(g);
    }
    for (const p of liste) {
      punkte.push([p.lat, p.lon]);
      const farbe = ROLLE_FARBE[p.rolle] ?? '#0f172a';
      if (p.genau > 30) L.circle([p.lat, p.lon], { radius: p.genau, color: farbe, weight: 1, fillOpacity: 0.08 }).addTo(g);
      const kuerzel = esc(p.rolle || p.name.split(' ').map((x) => x[0]).join('').slice(0, 2));
      L.marker([p.lat, p.lon], { icon: L.divIcon({ className: '', html: `<div style="min-width:30px;height:30px;padding:0 5px;border-radius:9999px;background:${farbe};border:3px solid #fff;box-shadow:0 1px 4px #0006;display:flex;align-items:center;justify-content:center;color:${p.rolle === 'P2' ? '#111' : '#fff'};font:800 12px sans-serif">${kuerzel}</div>`, iconSize: [30, 30], iconAnchor: [15, 15] }) })
        .bindTooltip(`<b>${esc(p.name)}</b>${p.ich ? ' (du)' : ''}<br>${esc(vorZeit(p.zeit))}${p.genau ? ` · ±${p.genau} m` : ''}`, { direction: 'top' }).addTo(g);
    }
    const zielText = (z: { name: string; strasse?: string; plz?: string; ort?: string; telefon?: string }, art: string) =>
      `<b>${esc(z.name)}</b><br>${esc(art)}${z.strasse || z.ort ? `<br>${esc([z.strasse, `${z.plz ?? ''} ${z.ort ?? ''}`.trim()].filter(Boolean).join(', '))}` : ''}${z.telefon ? `<br>${esc(z.telefon)}` : ''}`;
    if (tr && trLage) {
      punkte.push(trLage);
      L.marker(trLage, { icon: zielIcon(ZIEL_FARBE.gewaehlt), zIndexOffset: 500 }).bindTooltip(zielText(tr, 'Gewähltes Transportziel'), { direction: 'top' })
        .on('click', () => waehlenRef.current('ziel')).addTo(g);
    }
    for (const z of ziele) {
      punkte.push([z.lat, z.lon]);
      L.marker([z.lat, z.lon], { icon: zielIcon(ZIEL_FARBE[z.art] ?? ZIEL_FARBE.tierheim), keyboard: true, title: z.name })
        .bindTooltip(zielText(z, z.art === 'pflegestelle' ? 'Mögliche Pflegestelle' : 'Mögliches Tierheim'), { direction: 'top' })
        .on('click', () => waehlenRef.current(z.schluessel)).addTo(g);
    }
    // Ausschnitt nur anpassen, wenn etwas dazukommt – sonst springt die Karte beim Verschieben zurück
    const zielSchluessel = (tr && trLage ? 'T:' + tr.name : '') + ziele.map((z) => z.schluessel).join('|');
    if (punkte.length && (liste.length > gezeigt.current || zielSchluessel !== gezeigteZiele.current)) {
      gezeigt.current = liste.length; gezeigteZiele.current = zielSchluessel;
      ausschnitt(k, punkte);
    }
    letztePunkte.current = punkte;
  }, [liste, ad.lat, ad.lon, ziele, tr, trLage]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!darfSehen || !aktivFall) return null;

  async function alsZielWaehlen(z: KartenZiel) {
    setWaehltGerade(true); setFehler('');
    try {
      const v = z.schluessel.startsWith('v:') ? { id: z.schluessel.slice(2), name: z.name, strasse: z.strasse, plz: z.plz, ort: z.ort, telefon: z.telefon } : null;
      setA?.(await api<AnfrageDetail>('transport_setzen', v ? { id: a.id, verzeichnis: v } : { id: a.id, tierheimId: z.schluessel }));
      setAuswahl(null);
    } catch (e) { setFehler((e as Error).message); } finally { setWaehltGerade(false); }
  }

  async function schalten(an: boolean) {
    setLaedt(true); setFehler('');
    try { if (an) await standortTeilen(a.id); else await standortBeenden(a.id); } catch (e) { setFehler((e as Error).message); } finally { setLaedt(false); }
  }

  const vorauswahl = ziele.find((z) => z.schluessel === auswahl);
  const adresse = (x: { strasse?: string; plz?: string; ort?: string }) => [x.strasse, `${x.plz ?? ''} ${x.ort ?? ''}`.trim()].filter(Boolean).join(', ');
  const routeKnopf = (href: string, text: string) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className="nicht-drucken flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-himmel-700 px-3 text-center font-semibold text-white">
      <Icon name="route" className="h-5 w-5 shrink-0" /> {text}
    </a>
  );
  // Angaben zum angetippten Punkt mit „Route starten“ (und bei der Vorauswahl „Als Transportziel wählen“)
  function punktinfo() {
    let farbe = '', titel = '', art = '', text = '', tel = '', href = '';
    let wahl: KartenZiel | undefined;
    if (auswahl === 'einsatz') {
      farbe = '#c8102e'; titel = 'Einsatzort'; text = [adresse(ad), ad.hinweis].filter(Boolean).join(' · '); href = routeLink(a);
    } else if (auswahl === 'ziel' && tr) {
      farbe = ZIEL_FARBE.gewaehlt; titel = tr.name; art = 'Transportziel'; text = adresse(tr); tel = tr.telefon; href = zielRouteLink(tr);
    } else if (vorauswahl) {
      wahl = vorauswahl; farbe = ZIEL_FARBE[wahl.art]; titel = wahl.name; art = wahl.art === 'pflegestelle' ? 'mögliche Pflegestelle' : 'mögliches Tierheim';
      text = adresse(wahl); tel = wahl.telefon; href = zielRouteLink(wahl);
    } else return null;
    return (
      <div className="space-y-1 rounded-xl p-3 text-sm ring-2" style={{ ['--tw-ring-color' as string]: farbe }}>
        <p className="font-bold">{titel}{art && <span className="font-normal text-slate-500"> · {art}</span>}</p>
        {text && <p>{text}</p>}
        {tel && <p><TelLink nummer={tel} /></p>}
        <div className="flex flex-wrap gap-2 pt-1">
          {routeKnopf(href, 'Route starten')}
          {wahl && darfWaehlen && <Knopf className="flex-1" laedt={waehltGerade} onClick={() => void alsZielWaehlen(wahl)}>Als Transportziel wählen</Knopf>}
          <Knopf art="leise" onClick={() => setAuswahl(null)}>Schließen</Knopf>
        </div>
      </div>
    );
  }

  // nach dem Aufklappen kennt Leaflet die Größe erst jetzt
  function aufgeklappt() {
    window.setTimeout(() => { const k = karte.current; if (k) { k.invalidateSize(); ausschnitt(k, letztePunkte.current); } }, 30);
  }

  const ohneRolle = a.team.filter((t) => !liste.some((p) => p.mitgliedId === t.id));
  return (
    <KlappKarte id="werIstWo" titel="Wer ist wo?" icon="ort" behalten onAuf={aufgeklappt}
      kurz={liste.length ? `${liste.length} ${liste.length === 1 ? 'Person' : 'Personen'} auf der Karte` : 'Karte'}>
      {a.rechte.imTeam && (
        <div className="-mx-4 border-y border-himmel-100 dark:border-slate-700">
          <Schalter an={ichTeile} onChange={(v) => { if (!laedt) void schalten(v); }} label={ichTeile ? 'Ich teile meinen Standort' : 'Meinen Standort teilen'}
            text={ichTeile ? 'Sichtbar für Team, Regionalleitung und Admins – nur solange die App geöffnet ist. Beim Abschluss wird er gelöscht.'
            : auto ? 'Für diesen Fall ausgeschaltet. Unter „Mein Konto“ ist das automatische Teilen weiter an.' : 'Team, Regionalleitung und Admins sehen dich auf der Karte, bis du ausschaltest oder der Fall endet. Dauerhaft: unter „Mein Konto“.'} />
        </div>
      )}
      {(fehler || (ichTeile && gpsFehler)) && <Hinweis art="fehler">{fehler || gpsFehler}</Hinweis>}
      <div ref={el} className="h-72 w-full overflow-hidden rounded-2xl ring-1 ring-himmel-200 dark:ring-slate-700" role="region" aria-label="Karte mit Einsatzort und Standorten des Teams" />
      {punktinfo()}
      <ul className="space-y-1 text-sm">
        {liste.map((p) => (
          <li key={p.mitgliedId} className="flex flex-wrap items-center gap-2">
            <span className="inline-block h-3 w-3 rounded-full" style={{ background: ROLLE_FARBE[p.rolle] ?? '#0f172a' }} aria-hidden="true" />
            <b>{p.name}{p.ich ? ' (du)' : ''}</b>{p.rolle && <span className="text-slate-500">{p.rolle}</span>}
            <span className="text-slate-500">· {vorZeit(p.zeit)}</span>
          </li>
        ))}
        {ohneRolle.length > 0 && <li className="text-slate-500">Ohne Standort: {ohneRolle.map((t) => t.name.split(' ')[0]).join(', ')}</li>}
        <li className="flex flex-wrap items-center gap-2"><span className="inline-block h-3 w-3 rounded-full" style={{ background: '#c8102e' }} aria-hidden="true" />
          <button type="button" className="font-bold underline decoration-dotted underline-offset-2" onClick={() => setAuswahl('einsatz')}>Einsatzort</button></li>
        {tr && (
          <li className="flex flex-wrap items-center gap-2"><span className="inline-block h-3 w-3 rounded" style={{ background: ZIEL_FARBE.gewaehlt }} aria-hidden="true" />
            <button type="button" className="font-bold underline decoration-dotted underline-offset-2" onClick={() => setAuswahl('ziel')}>{tr.name}</button><span className="text-slate-500">Transportziel</span></li>
        )}
        {ziele.map((z) => (
          <li key={z.schluessel} className="flex flex-wrap items-center gap-2">
            <span className="inline-block h-3 w-3 rounded" style={{ background: ZIEL_FARBE[z.art] ?? ZIEL_FARBE.tierheim }} aria-hidden="true" />
            <button type="button" className="font-bold underline decoration-dotted underline-offset-2" onClick={() => setAuswahl(z.schluessel)}>{z.name}</button><span className="text-slate-500">{z.art === 'pflegestelle' ? 'mögliche Pflegestelle' : 'mögliches Tierheim'}</span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-slate-500">Für die Route auf einen Punkt tippen. Standorte alle 20 s aktuell; Tierheime und Pflegestellen per Häkchen unter „Transportziel“.</p>
    </KlappKarte>
  );
}
