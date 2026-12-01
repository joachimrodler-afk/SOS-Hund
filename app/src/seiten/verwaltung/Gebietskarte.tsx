import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import 'leaflet/dist/leaflet.css';
import { NurAngemeldet } from '../../components/Anmelden';
import { Fehler, Hinweis, Laden, Seite, useLaden } from '../../components/ui';
import { api } from '../../lib/api';
import type { Region, Tierheim } from '../../lib/model';
import { pflegeHtml } from '../../lib/kartenHtml';
import { zuordnen } from '../../lib/plz';
import { useSitzung } from '../../lib/sitzung';
import { TierheimZeile } from '../../components/Tierheime';
import Regionskarte from './Regionskarte';
import { istRegistriert, plzLage, plzLageLaden, registriertesKonto, verzeichnisLaden, type VerzeichnisTierheim } from '../../lib/verzeichnis';

interface Bereich {
  type: 'Feature';
  properties: { bereich: string; plz: string[]; lat: number; lon: number };
  geometry: { type: 'MultiPolygon'; coordinates: number[][][][] };
}

interface Auswertung {
  bereich: string;
  gesamt: number;
  /** PLZ je Region-ID ('' = nicht vergeben) */
  anteile: Map<string, number>;
  konflikte: number;
  haupt: string;
  /** Helfer (eindeutig), die für PLZ in diesem Bereich zuständig sind */
  helfer: Set<string>;
  bereit: Set<string>;
  /** mindestens eine Region im Bereich ohne Regionalleitung */
  ohneLeitung: boolean;
  /** mindestens eine Region im Bereich mit Regionalleitung */
  mitLeitung: boolean;
  /** niemand vor Ort: keine Region, oder weder Regionalleitung noch Helfer */
  leer: boolean;
}

type Modus = 'leiter' | 'helfer' | 'tierheime' | 'pflegestellen';

/** Farbstufen der Helfer-Karte: 0 (Lücke), 1–2, 3–5, 6–10, mehr als 10 */
const HELFER_STUFEN = [
  { ab: 11, farbe: '#172554', text: 'mehr als 10' },
  { ab: 6, farbe: '#1d4ed8', text: '6–10' },
  { ab: 3, farbe: '#3b82f6', text: '3–5' },
  { ab: 1, farbe: '#93c5fd', text: '1–2' },
];
const KEINE_HELFER = '#ef4444';
const MIT_LEITUNG = '#16a34a';
const OHNE_LEITUNG = '#f59e0b';
const helferFarbe = (n: number) => HELFER_STUFEN.find((x) => n >= x.ab)?.farbe ?? KEINE_HELFER;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const prozent = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
const FREI = '#94a3b8';
const TIERHEIM = '#0d9488';
const REGISTRIERT = '#1d4ed8';
const PFLEGE = '#7c3aed';


const adresse = (t: VerzeichnisTierheim) => [t.strasse, `${t.plz} ${t.ort}`].filter(Boolean).join(', ');
const tierheimHtml = (t: VerzeichnisTierheim) =>
  `<div style="padding:3px 0"><b>${esc(t.name)}</b>${t.registriert ? ' <span style="color:#1d4ed8;font-size:12px">· App-Zugang</span>' : ''}<br>${esc(adresse(t))}${t.telefon ? `<br><a href="tel:${esc(t.telefon.replace(/\s/g, ''))}" style="color:#1d4ed8;text-decoration:underline">${esc(t.telefon)}</a>` : ''}</div>`;

async function bereicheLaden(): Promise<Bereich[]> {
  const r = await fetch(`${import.meta.env.BASE_URL}karten/plz2.json`);
  if (!r.ok) throw new Error('Kartendaten konnten nicht geladen werden');
  return (await r.json()).features;
}

function Inhalt() {
  const regionen = useLaden(() => api<Region[]>('regionen_verwaltung'));
  const flaechen = useLaden(bereicheLaden);
  const el = useRef<HTMLDivElement>(null);
  const karteRef = useRef<L.Map | null>(null);
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const modusParam = params.get('modus');
  const modus: Modus = modusParam === 'helfer' || modusParam === 'tierheime' || modusParam === 'pflegestellen' ? modusParam : 'leiter';
  const setModus = (m: Modus) => setParams(m === 'leiter' ? {} : { modus: m }, { replace: true });
  const verzeichnis = useLaden(verzeichnisLaden);
  const registriertAlle = useLaden(() => api<Tierheim[]>('tierheime_liste'));
  // Tierheime und Pflegestellen kommen aus derselben Liste
  const heimDaten = useMemo(() => registriertAlle.daten?.filter((t) => t.art !== 'pflegestelle'), [registriertAlle.daten]);
  const registriert = { daten: heimDaten, fehler: registriertAlle.fehler };
  const lagen = useLaden(plzLageLaden);
  const pflege = useMemo(() => (registriertAlle.daten ?? []).filter((t) => t.art === 'pflegestelle').map((t) => ({ t, lage: lagen.daten ? plzLage(t.plz, lagen.daten) : null })), [registriertAlle.daten, lagen.daten]);
  const pflegeNachBereich = useMemo(() => {
    const m = new Map<string, Tierheim[]>();
    for (const { t } of pflege) { const b = t.plz.slice(0, 2) || '–'; m.set(b, [...(m.get(b) ?? []), t]); }
    return m;
  }, [pflege]);
  const nachBereich = useMemo(() => {
    const konten = registriert.daten ?? [];
    const m = new Map<string, VerzeichnisTierheim[]>();
    for (const v of verzeichnis.daten?.tierheime ?? []) {
      // registrierte Tierheime ersetzen ihren Verzeichnis-Eintrag
      const k = registriertesKonto(v, konten);
      const t: VerzeichnisTierheim = k ? { ...v, name: k.name || v.name, telefon: k.telefon || v.telefon, strasse: k.strasse || v.strasse, ort: k.ort || v.ort, registriert: true } : v;
      m.set(t.plz.slice(0, 2), [...(m.get(t.plz.slice(0, 2)) ?? []), t]);
    }
    for (const l of m.values()) l.sort((x, y) => x.plz.localeCompare(y.plz) || x.name.localeCompare(y.name, 'de'));
    return m;
  }, [verzeichnis.daten, registriert.daten]);

  const alle = useMemo(() => regionen.daten ?? [], [regionen.daten]);
  const name = (id: string) => (id ? alle.find((r) => r.id === id)?.name ?? '?' : 'nicht vergeben');

  const auswertung = useMemo(() => {
    const bereiche = flaechen.daten ?? [];
    const zu = zuordnen(bereiche.flatMap((b) => b.properties.plz), alle);
    const proRegion = new Map<string, number>();
    const konfliktPlz: { plz: string; regionen: string[] }[] = [];
    const proBereich = new Map<string, Auswertung>();
    for (const b of bereiche) {
      const anteile = new Map<string, number>();
      let konflikte = 0;
      for (const plz of b.properties.plz) {
        const z = zu.get(plz)!;
        anteile.set(z.region, (anteile.get(z.region) ?? 0) + 1);
        if (z.region) proRegion.set(z.region, (proRegion.get(z.region) ?? 0) + 1);
        if (z.konflikt.length) { konflikte++; konfliktPlz.push({ plz, regionen: [z.region, ...z.konflikt] }); }
      }
      const vergeben = [...anteile.entries()].filter(([id]) => id).sort((x, y) => y[1] - x[1]);
      const regs = vergeben.map(([id]) => alle.find((x) => x.id === id)).filter(Boolean) as Region[];
      proBereich.set(b.properties.bereich, {
        bereich: b.properties.bereich, gesamt: b.properties.plz.length, anteile, konflikte, haupt: vergeben[0]?.[0] ?? '',
        helfer: new Set(regs.flatMap((x) => x.helferIds ?? [])),
        bereit: new Set(regs.flatMap((x) => x.bereitIds ?? [])),
        ohneLeitung: regs.some((x) => !x.leiter?.length),
        mitLeitung: regs.some((x) => !!x.leiter?.length),
        leer: !regs.length || (!regs.some((x) => !!x.leiter?.length) && !regs.some((x) => x.helferIds?.length)),
      });
    }
    const gesamt = bereiche.reduce((n, b) => n + b.properties.plz.length, 0);
    const vergeben = [...proRegion.values()].reduce((n, x) => n + x, 0);
    const werte = [...proBereich.values()];
    const aktive = alle.filter((x) => x.aktiv !== false);
    return {
      proBereich, proRegion, konfliktPlz, gesamt, vergeben,
      helferGesamt: new Set(aktive.flatMap((x) => x.helferIds ?? [])).size,
      bereitGesamt: new Set(aktive.flatMap((x) => x.bereitIds ?? [])).size,
      ohneHelfer: werte.filter((w) => !w.leer && !w.helfer.size).length, // nur Regionalleitung
      ohneNetzwerk: werte.filter((w) => w.leer).length, // niemand vor Ort
      ohneLeitungGebiete: werte.filter((w) => !w.leer && !w.mitLeitung).length, // nur Helfer
      voll: werte.filter((w) => !w.anteile.get('')).length,
      teil: werte.filter((w) => w.anteile.get('') && w.anteile.get('')! < w.gesamt).length,
      frei: werte.filter((w) => w.anteile.get('') === w.gesamt).length,
    };
  }, [flaechen.daten, alle]);

  // Karte einmal anlegen; beim Umschalten wird nur die Flächen-Ebene ausgetauscht (Ausschnitt bleibt)
  useEffect(() => {
    if (!el.current || !flaechen.daten || !regionen.daten) return;
    const karte = L.map(el.current, { zoomSnap: 0.25 });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 12,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · PLZ-Bereiche genähert',
    }).addTo(karte);
    karte.fitBounds(L.geoJSON(flaechen.daten as unknown as GeoJSON.FeatureCollection).getBounds(), { padding: [8, 8] });
    karteRef.current = karte;
    return () => { karte.remove(); karteRef.current = null; };
  }, [flaechen.daten, regionen.daten]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const karte = karteRef.current;
    if (!karte || !flaechen.daten) return;
    if (modus === 'pflegestellen') {
      const flaeche = L.geoJSON(flaechen.daten as unknown as GeoJSON.FeatureCollection, {
        style: (f) => {
          const n = pflegeNachBereich.get(f!.properties.bereich)?.length ?? 0;
          return { color: '#ffffff', weight: 1, fillColor: n ? PFLEGE : FREI, fillOpacity: n ? 0.3 : 0.12 };
        },
        onEachFeature: (f, layer) => {
          const b = f.properties.bereich as string;
          const liste = pflegeNachBereich.get(b) ?? [];
          const inhalt = `<div style="min-width:220px"><b style="font-size:15px">PLZ-Bereich ${b}xxx</b><br><span style="color:#64748b">${liste.length ? `${liste.length} Pflegestelle${liste.length > 1 ? 'n' : ''}` : 'keine Pflegestelle'}</span>${liste.length ? `<div style="margin-top:6px;max-height:240px;overflow:auto;border-top:1px solid #e2e8f0;padding-top:4px">${liste.map(pflegeHtml).join('')}</div>` : ''}</div>`;
          layer.on('click', (e: L.LeafletMouseEvent) => { L.popup({ maxWidth: 320 }).setLatLng(e.latlng).setContent(inhalt).openOn(karte); });
          layer.bindTooltip(liste.length ? `${b}<br>${liste.length}` : b, { permanent: true, direction: 'center', className: 'plz-marke' });
        },
      }).addTo(karte);
      const punkte = L.layerGroup(pflege.filter((x) => x.lage).map(({ t, lage }) =>
        L.circleMarker(lage!, { radius: 8, color: '#ffffff', weight: 2, fillColor: PFLEGE, fillOpacity: 1 })
          .bindPopup(`<div style="min-width:200px">${pflegeHtml(t)}</div>`, { maxWidth: 300 }))).addTo(karte);
      return () => { flaeche.remove(); punkte.remove(); karte.closePopup(); };
    }
    if (modus === 'tierheime') {
      if (!verzeichnis.daten) return;
      const erfasst = new Set(verzeichnis.daten.bereiche);
      const flaeche = L.geoJSON(flaechen.daten as unknown as GeoJSON.FeatureCollection, {
        style: (f) => {
          const n = nachBereich.get(f!.properties.bereich)?.length ?? 0;
          return { color: '#ffffff', weight: 1, fillColor: n ? TIERHEIM : FREI, fillOpacity: n ? 0.35 : erfasst.has(f!.properties.bereich) ? 0.3 : 0.12 };
        },
        onEachFeature: (f, layer) => {
          const b = f.properties.bereich as string;
          const liste = nachBereich.get(b) ?? [];
          const inhalt = `<div style="min-width:220px"><b style="font-size:15px">PLZ-Bereich ${b}xxx</b><br><span style="color:#64748b">${liste.length ? `${liste.length} Tierheim${liste.length > 1 ? 'e' : ''}` : erfasst.has(b) ? 'kein Tierheim eingetragen' : 'noch nicht erfasst'}</span>${liste.length ? `<div style="margin-top:6px;max-height:240px;overflow:auto;border-top:1px solid #e2e8f0;padding-top:4px">${liste.map(tierheimHtml).join('')}</div>` : ''}</div>`;
          layer.on('click', (e: L.LeafletMouseEvent) => { L.popup({ maxWidth: 320 }).setLatLng(e.latlng).setContent(inhalt).openOn(karte); });
          layer.bindTooltip(liste.length ? `${b}<br>${liste.length}` : b, { permanent: true, direction: 'center', className: 'plz-marke' });
        },
      }).addTo(karte);
      const punkte = L.layerGroup([...nachBereich.values()].flat().map((t) =>
        L.circleMarker([t.lat, t.lon], { radius: t.registriert ? 8 : 7, color: '#ffffff', weight: 2, fillColor: t.registriert ? REGISTRIERT : TIERHEIM, fillOpacity: 1 })
          .bindPopup(`<div style="min-width:200px">${tierheimHtml(t)}</div>`, { maxWidth: 300 }))).addTo(karte);
      // auf die erfassten Tierheime zoomen
      if (verzeichnis.daten.tierheime.length) karte.fitBounds(L.latLngBounds(verzeichnis.daten.tierheime.map((t) => [t.lat, t.lon] as [number, number])), { padding: [30, 30], maxZoom: 9 });
      return () => { flaeche.remove(); punkte.remove(); karte.closePopup(); };
    }
    const leiterLink = (r: Region) => r.leiter?.length
      ? r.leiter.map((n, i) => r.leiterIds?.[i]
        ? `<a href="#/verwaltung/mitglieder?id=${encodeURIComponent(r.leiterIds[i])}" style="color:#1d4ed8;text-decoration:underline">${esc(n)}</a>`
        : esc(n)).join(', ')
      : '<span style="color:#b91c1c">keine Regionalleitung</span>';
    const ebene = L.geoJSON(flaechen.daten as unknown as GeoJSON.FeatureCollection, {
      style: (f) => {
        const w = auswertung.proBereich.get(f!.properties.bereich)!;
        if (modus === 'helfer') {
          return {
            color: '#ffffff', weight: 1,
            fillColor: w.leer ? FREI : helferFarbe(w.helfer.size),
            fillOpacity: w.leer ? 0.25 : w.helfer.size ? 0.7 : 0.45,
          };
        }
        const anteil = 1 - (w.anteile.get('') ?? 0) / w.gesamt;
        const hauptMitLeitung = w.mitLeitung;
        // Region mit Regionalleitung = ihre Farbe; ohne Leitung = hell-orange; teils/teils = orange gestrichelter Rand
        const gemischt = hauptMitLeitung && w.ohneLeitung;
        return {
          color: w.konflikte ? '#b91c1c' : gemischt ? '#d97706' : '#ffffff',
          weight: w.konflikte || gemischt ? 2.5 : 1,
          dashArray: w.konflikte || gemischt ? '4 3' : undefined,
          fillColor: w.leer ? FREI : hauptMitLeitung ? MIT_LEITUNG : OHNE_LEITUNG,
          fillOpacity: w.leer ? 0.25 : 0.3 + 0.3 * anteil,
        };
      },
      onEachFeature: (f, layer) => {
        const w = auswertung.proBereich.get(f.properties.bereich)!;
        const kopf = `<b style="font-size:15px">PLZ-Bereich ${f.properties.bereich}xxx</b><br><span style="color:#64748b">${w.gesamt} Postleitzahlen</span>`;
        const eintraege = [...w.anteile.entries()].sort((x, y) => y[1] - x[1]);
        if (modus === 'helfer') {
          const zeilen = eintraege.map(([id, n]) => {
            if (!id) return `<div style="margin-top:4px;color:#64748b">nicht vergeben: ${n} PLZ</div>`;
            const r = alle.find((x) => x.id === id)!;
            const h = r.helferIds?.length ?? 0, bereit = r.bereitIds?.length ?? 0;
            return `<div style="margin-top:4px"><b>${esc(r.name)}</b> (${n} PLZ): ${h ? `${h} Helfer, ${bereit} einsatzbereit` : '<span style="color:#b91c1c">nur Regionalleitung, keine Helfer</span>'}<br><span style="color:#64748b">Leitung: ${leiterLink(r)}</span></div>`;
          }).join('');
          const summe = w.haupt ? `<div style="margin-top:6px;font-size:14px"><b>${w.helfer.size} Helfer</b>, davon ${w.bereit.size} einsatzbereit</div>` : '';
          // Alle Helfer im Bereich (jeder einmal), antippbar → Profil unter Zugänge
          const personen = new Map<string, { id: string; name: string; bereit: boolean; leiter: boolean }>();
          eintraege.forEach(([id]) => (alle.find((x) => x.id === id)?.helferListe ?? []).forEach((h) => personen.set(h.id, h)));
          const liste = [...personen.values()].sort((x, y) => x.name.localeCompare(y.name, 'de'));
          const namen = liste.length ? `<div style="margin-top:8px;max-height:220px;overflow:auto;border-top:1px solid #e2e8f0;padding-top:6px">${liste.map((h) =>
            `<div style="padding:3px 0"><span title="${h.bereit ? 'einsatzbereit' : 'nicht einsatzbereit'}" style="display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;background:${h.bereit ? '#16a34a' : '#cbd5e1'}"></span><a href="#/verwaltung/mitglieder?id=${encodeURIComponent(h.id)}" style="color:#1d4ed8;text-decoration:underline">${esc(h.name)}</a>${h.leiter ? ' <span style="color:#64748b">(Regionalleitung)</span>' : ''}</div>`).join('')}</div>` : '';
          const inhalt = `<div style="min-width:220px">${kopf}${summe}${zeilen}${namen}</div>`;
          // Genau ein Helfer → direkt zu seinem Profil, sonst Auswahl im Fenster
          layer.on('click', (e: L.LeafletMouseEvent) => {
            if (liste.length === 1) nav(`/verwaltung/mitglieder?id=${encodeURIComponent(liste[0].id)}`);
            else L.popup({ maxWidth: 320 }).setLatLng(e.latlng).setContent(inhalt).openOn(karte);
          });
          layer.bindTooltip(w.haupt ? `${f.properties.bereich}<br>${w.helfer.size}` : f.properties.bereich, { permanent: true, direction: 'center', className: 'plz-marke' });
          return;
        }
        const zeilen = eintraege.map(([id, n]) => {
          const r = alle.find((x) => x.id === id);
          const punkt = `<span style="display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;background:${!id || (!r?.leiter?.length && !r?.helferIds?.length) ? FREI : r?.leiter?.length ? MIT_LEITUNG : OHNE_LEITUNG}"></span>`;
          return `<div style="margin-top:4px">${punkt}<b>${esc(name(id))}</b>: ${n} PLZ (${prozent(n, w.gesamt)} %)${r ? `<br><span style="color:#64748b">Leitung: ${leiterLink(r)}</span>` : ''}</div>`;
        }).join('');
        const konflikt = w.konflikte ? `<div style="margin-top:6px;color:#b91c1c">⚠ ${w.konflikte} PLZ passen gleich genau zu mehreren Regionen</div>` : '';
        const inhalt = `<div style="min-width:200px">${kopf}${zeilen}${konflikt}</div>`;
        // Genau ein Regionalleiter im Bereich → direkt zu seinem Profil, sonst Auswahl im Fenster
        const leiterIds = [...new Set([...w.anteile.keys()].filter(Boolean)
          .flatMap((id) => alle.find((x) => x.id === id)?.leiterIds ?? []))];
        layer.on('click', (e: L.LeafletMouseEvent) => {
          if (leiterIds.length === 1) nav(`/verwaltung/mitglieder?id=${encodeURIComponent(leiterIds[0])}`);
          else L.popup().setLatLng(e.latlng).setContent(inhalt).openOn(karte);
        });
        layer.bindTooltip(f.properties.bereich, { permanent: true, direction: 'center', className: 'plz-marke' });
      },
    }).addTo(karte);
    return () => { ebene.remove(); karte.closePopup(); };
  }, [modus, flaechen.daten, auswertung, alle, nav, verzeichnis.daten, nachBereich, pflege, pflegeNachBereich]); // eslint-disable-line react-hooks/exhaustive-deps

  if (regionen.fehler || flaechen.fehler) return <Fehler fehler={regionen.fehler || flaechen.fehler} nochmal={() => { void regionen.neu(); void flaechen.neu(); }} />;
  if (!regionen.daten || !flaechen.daten) return <Laden text="Karte laden …" />;
  const a = auswertung;

  const umschalter = (
    <div className="grid grid-cols-4 gap-1 rounded-2xl bg-himmel-100 p-1 dark:bg-slate-800" role="tablist" aria-label="Kartenansicht">
      {([['leiter', 'Regional\u00adleiter'], ['helfer', 'Helfer'], ['tierheime', 'Tierheime'], ['pflegestellen', 'Pflege\u00adstellen']] as const).map(([m, t]) => (
        <button key={m} type="button" role="tab" aria-selected={modus === m} onClick={() => setModus(m)}
          className={`hyphens-manual rounded-xl px-1 py-2 text-xs font-semibold sm:text-sm ${modus === m ? 'bg-white text-himmel-800 shadow dark:bg-slate-700 dark:text-white' : 'text-slate-600 dark:text-slate-300'}`}>{t}</button>
      ))}
    </div>
  );
  const kachel = (zahl: React.ReactNode, text: string, rot = false) => (
    <div className="karte p-3"><p className={`text-2xl font-bold ${rot ? 'text-sos-rot' : 'text-himmel-800 dark:text-himmel-200'}`}>{zahl}</p><p className="text-xs text-slate-500">{text}</p></div>
  );
  const nachHelfern = [...alle].sort((x, y) => (y.helferIds?.length ?? 0) - (x.helferIds?.length ?? 0));

  return (
    <div className="space-y-4">
      {umschalter}
      {modus === 'pflegestellen' ? (
        <div className="grid grid-cols-3 gap-2 text-center">
          {kachel(registriertAlle.daten ? pflege.length : '…', 'Notfall-Pflegestellen')}
          {kachel(pflege.reduce((n, x) => n + (x.t.plaetze || 0), 0), 'freie Plätze')}
          {kachel(pflegeNachBereich.size, 'PLZ-Bereiche mit Pflegestelle')}
        </div>
      ) : modus === 'tierheime' ? (
        <div className="grid grid-cols-3 gap-2 text-center">
          {kachel(verzeichnis.daten?.tierheime.length ?? '…', 'Tierheime im Verzeichnis')}
          {kachel(registriert.daten?.length ?? (registriert.fehler ? '–' : '…'), 'mit App-Zugang (registriert)')}
          {kachel(verzeichnis.daten && registriert.daten ? verzeichnis.daten.tierheime.filter((t) => !istRegistriert(t, registriert.daten!)).length : '…', 'noch nicht registriert')}
        </div>
      ) : modus === 'leiter' ? (
        <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
          {kachel(alle.filter((r) => r.aktiv !== false).length, 'Regionen')}
          {kachel(new Set(alle.filter((r) => r.aktiv !== false).flatMap((r) => r.leiterIds ?? [])).size, 'Regionalleiter')}
          <div className="karte p-3"><p className={`text-2xl font-bold ${a.ohneLeitungGebiete ? 'text-amber-600' : 'text-himmel-800 dark:text-himmel-200'}`}>{a.ohneLeitungGebiete}</p><p className="text-xs text-slate-500">Gebiete nur mit Helfern (ohne Regionalleitung)</p></div>
          <div className="karte p-3"><p className="text-2xl font-bold text-slate-500">{a.ohneNetzwerk}</p><p className="text-xs text-slate-500">Gebiete ohne Netzwerk (niemand vor Ort)</p></div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
          {kachel(a.helferGesamt, 'Helfer')}
          {kachel(a.bereitGesamt, 'einsatzbereit')}
          {kachel(a.ohneHelfer, 'Gebiete nur mit Regionalleitung (ohne Helfer)', a.ohneHelfer > 0)}
          <div className="karte p-3"><p className="text-2xl font-bold text-slate-500">{a.ohneNetzwerk}</p><p className="text-xs text-slate-500">Gebiete ohne Netzwerk (niemand vor Ort)</p></div>
        </div>
      )}

      <div ref={el} className="h-[70vh] w-full overflow-hidden rounded-2xl ring-1 ring-himmel-200 dark:ring-slate-700" role="region" aria-label={modus === 'pflegestellen' ? 'Deutschlandkarte der Pflegestellen' : modus === 'helfer' ? 'Deutschlandkarte der Helfer' : modus === 'tierheime' ? 'Deutschlandkarte der Tierheime' : 'Deutschlandkarte der Regionalleiter'} />

      {modus === 'pflegestellen' ? (
        <PflegeListe nachBereich={pflegeNachBereich} />
      ) : modus === 'tierheime' ? (
        <TierheimListe bereiche={verzeichnis.daten?.bereiche ?? []} nachBereich={nachBereich} fehler={verzeichnis.fehler} nochmal={verzeichnis.neu} />
      ) : modus === 'leiter' ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
            <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded" style={{ background: MIT_LEITUNG }} />mit Regionalleitung</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded" style={{ background: OHNE_LEITUNG }} />nur Helfer, ohne Regionalleitung</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded" style={{ background: FREI }} />ohne Netzwerk (niemand vor Ort)</span>
          </div>
          <p className="text-xs text-slate-500">
            Grün = Gebiet mit Regionalleitung. Orange = dort gibt es Helfer, aber keine Regionalleitung – öffentliche Meldungen prüfen die Admins. Grau = niemand vor Ort, weder Regionalleitung noch Helfer.
            Grün mit orange gestricheltem Rand = Gebiet teils mit, teils ohne Regionalleitung. Rot gestrichelt = Überschneidung (eine PLZ passt zu mehreren Regionen).
            Insgesamt haben {prozent(a.vergeben, a.gesamt)} % aller Postleitzahlen ein Netzwerk.
            Gebiet antippen: mit einem Regionalleiter geht es direkt zu seinem Profil, sonst erscheinen die Details. Die Grenzen der 2-stelligen PLZ-Bereiche sind genähert.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
            {[...HELFER_STUFEN].reverse().map((x) => (
              <span key={x.ab} className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded" style={{ background: x.farbe }} />{x.text}</span>
            ))}
            <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded" style={{ background: KEINE_HELFER }} />keine Helfer</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded" style={{ background: FREI }} />ohne Netzwerk (niemand vor Ort)</span>
          </div>
          <p className="text-xs text-slate-500">
            Rot = dort gibt es eine Regionalleitung, aber noch keine Helfer. Grau = niemand vor Ort, weder Regionalleitung noch Helfer – eine Anfrage von dort erreicht erst über die Eskalation die Nachbarn.
            Zahl = Helfer, die für PLZ im Bereich zuständig sind (nur Mitglieder, jeder nur einmal gezählt – Regionalleiter zeigt die andere Ansicht). Gebiet antippen: mit genau einem Helfer geht es direkt zu seinem Profil, sonst erscheint eine Auswahl aller Helfer (grüner Punkt = einsatzbereit).
          </p>
        </div>
      )}

      {modus === 'leiter' && a.konfliktPlz.length > 0 && (
        <Hinweis art="warnung">
          {a.konfliktPlz.length} PLZ passen gleich genau zu mehreren Regionen, z. B.{' '}
          {a.konfliktPlz.slice(0, 3).map((k) => `${k.plz} (${k.regionen.map(name).join(' / ')})`).join(', ')}.
          Unter Regionen die PLZ-Angaben anpassen.
        </Hinweis>
      )}

      {(modus === 'leiter' || modus === 'helfer') && <section className="karte divide-y divide-himmel-100 overflow-hidden dark:divide-slate-700">
        <h3 className="px-4 py-3 font-bold">{modus === 'helfer' ? 'Regionen nach Helfern' : 'Regionen'}</h3>
        {!alle.length && <p className="px-4 py-3 text-sm text-slate-500">Noch keine Regionen angelegt.</p>}
        {(modus === 'helfer' ? nachHelfern : alle).map((r) => {
          const h = r.helferIds?.length ?? 0;
          return (
            <div key={r.id} className={`flex items-start gap-3 px-4 py-3 ${r.aktiv === false ? 'opacity-60' : ''}`}>
              <span className="mt-1 h-4 w-4 shrink-0 rounded" style={{ background: !r.leiter?.length && !h ? FREI : modus === 'helfer' ? helferFarbe(h) : r.leiter?.length ? MIT_LEITUNG : OHNE_LEITUNG }} />
              <div className="flex-1">
                <p className="font-semibold">{r.name}{r.aktiv === false && ' (inaktiv, nicht auf der Karte)'}</p>
                {modus === 'helfer' && (
                  <p className="text-sm">{h ? <><b>{h}</b> Helfer, davon {r.bereitIds?.length ?? 0} einsatzbereit</> : <span className="text-sos-rot">keine Helfer</span>}</p>
                )}
                <p className="text-sm">{r.leiter?.length ? (
                  <>Leitung: {r.leiter.map((n, i) => (
                    <span key={n + i}>{i > 0 && ', '}{r.leiterIds?.[i]
                      ? <Link to={`/verwaltung/mitglieder?id=${encodeURIComponent(r.leiterIds[i])}`} className="font-medium text-himmel-700 underline dark:text-himmel-300">{n}</Link>
                      : n}</span>
                  ))}</>
                ) : <span className="text-sos-rot">keine Regionalleitung</span>}</p>
                <p className="text-xs text-slate-500">{a.proRegion.get(r.id) ?? 0} PLZ{modus === 'leiter' && <> · {h} Helfer</>} · <span className="font-mono">{r.plz || 'keine PLZ'}</span></p>
              </div>
            </div>
          );
        })}
        {modus === 'leiter' && (
          <div className="flex items-start gap-3 px-4 py-3">
            <span className="mt-1 h-4 w-4 shrink-0 rounded" style={{ background: FREI }} />
            <p className="flex-1 text-sm">Nicht vergeben: {a.gesamt - a.vergeben} von {a.gesamt} PLZ</p>
          </div>
        )}
      </section>}
      <p className="text-xs text-slate-400">PLZ-Daten: WZB plz_geocoord (Apache-2.0), Landesgrenze: Natural Earth.{modus === 'tierheime' && verzeichnis.daten && <> Tierheime: {verzeichnis.daten.quelle}, Stand {verzeichnis.daten.stand}.</>}</p>
    </div>
  );
}

function PflegeListe({ nachBereich }: { nachBereich: Map<string, Tierheim[]> }) {
  const bereiche = [...nachBereich.keys()].sort();
  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-500">
        Notfall-Pflegestellen mit eigenem Zugang (Einladung unter „Einladungen & Registrierungen“, Rolle Pflegestelle). Sie können bei einem Fall als
        Transportziel gewählt werden, wenn kein Tierheim frei ist. Punkte liegen in der Mitte der Postleitzahl.
      </p>
      {!bereiche.length && <p className="karte p-4 text-center text-sm text-slate-500">Noch keine Pflegestelle eingetragen.</p>}
      {bereiche.map((b) => (
        <section key={b} className="karte overflow-hidden">
          <h3 className="flex items-center justify-between px-4 py-3 font-bold"><span>PLZ-Bereich {b}xxx</span><span className="text-sm font-normal text-slate-500">{nachBereich.get(b)!.length}</span></h3>
          <ul className="divide-y divide-himmel-100 border-t border-himmel-100 dark:divide-slate-700 dark:border-slate-700">
            {nachBereich.get(b)!.map((t) => <li key={t.id}><TierheimZeile t={t} rechts={<Link to={`/verwaltung/mitglieder?id=${encodeURIComponent(t.id)}`} className="text-sm font-semibold text-himmel-700 underline dark:text-himmel-300">Zugang</Link>} /></li>)}
          </ul>
        </section>
      ))}
    </div>
  );
}

function TierheimListe({ bereiche, nachBereich, fehler, nochmal }: { bereiche: string[]; nachBereich: Map<string, VerzeichnisTierheim[]>; fehler?: string; nochmal: () => void }) {
  if (fehler) return <Fehler fehler={fehler} nochmal={nochmal} />;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
        <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full" style={{ background: TIERHEIM }} />Tierheim (Lage genähert)</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full" style={{ background: REGISTRIERT }} />mit App-Zugang</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded" style={{ background: TIERHEIM, opacity: 0.5 }} />PLZ-Bereich mit Tierheim</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded" style={{ background: FREI, opacity: 0.5 }} />ohne Eintrag / noch nicht erfasst</span>
      </div>
      <p className="text-xs text-slate-500">
        Verzeichnis öffentlich bekannter Tierheime in ganz Deutschland ({bereiche.length} PLZ-Bereiche). Die Punkte liegen in der Mitte der jeweiligen Postleitzahl, nicht exakt an der Adresse.
        Bereich oder Punkt antippen zeigt Adresse und Telefon. Diese Tierheime können bei einer Anfrage auch ohne eigenen Zugang als Transportziel gewählt werden – vorher anrufen. Angaben ohne Gewähr.
      </p>
      {bereiche.map((b) => {
        const liste = nachBereich.get(b) ?? [];
        return (
          <section key={b} className="karte overflow-hidden">
            <h3 className="flex items-center justify-between px-4 py-3 font-bold"><span>PLZ-Bereich {b}xxx</span><span className="text-sm font-normal text-slate-500">{liste.length ? `${liste.length} Tierheim${liste.length === 1 ? '' : 'e'}` : 'kein Tierheim eingetragen'}</span></h3>
            {liste.length > 0 && (
              <ul className="divide-y divide-himmel-100 border-t border-himmel-100 dark:divide-slate-700 dark:border-slate-700">
                {liste.map((t) => (
                  <li key={t.id} className="px-4 py-2 text-sm">
                    <p className="font-semibold">{t.name}{t.registriert && <span className="ml-1.5 rounded bg-himmel-100 px-1.5 py-0.5 text-xs font-medium text-himmel-800 dark:bg-slate-700 dark:text-himmel-200">App-Zugang</span>}</p>
                    <p className="text-slate-600 dark:text-slate-300">{adresse(t)}</p>
                    {t.telefon && <a href={`tel:${t.telefon.replace(/\s/g, '')}`} className="font-medium text-himmel-700 underline dark:text-himmel-300">{t.telefon}</a>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

/** Admin: Deutschlandkarte; Regionalleiter: Karte der eigenen Region(en) */
function NachRolle() {
  const s = useSitzung();
  return s?.rolle === 'admin' ? <Inhalt /> : <Regionskarte />;
}

export default function Gebietskarte() {
  const s = useSitzung();
  return (
    <Seite titel={s?.rolle === 'regionalleiter' ? 'Karte meiner Region' : 'Deutschlandkarte'}>
      <NurAngemeldet rollen={['admin', 'regionalleiter']}><NachRolle /></NurAngemeldet>
    </Seite>
  );
}
