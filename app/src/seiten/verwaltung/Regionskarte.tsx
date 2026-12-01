import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import { Link, useSearchParams } from 'react-router-dom';
import 'leaflet/dist/leaflet.css';
import { Fehler, Hinweis, Laden, useLaden } from '../../components/ui';
import { api } from '../../lib/api';
import type { Region, Tierheim } from '../../lib/model';
import { zuordnen } from '../../lib/plz';
import { useSitzung } from '../../lib/sitzung';
import { plzLage, plzLageLaden, registriertesKonto, verzeichnisLaden } from '../../lib/verzeichnis';
import { TierheimZeile } from '../../components/Tierheime';
import { pflegeHtml } from '../../lib/kartenHtml';

interface Bereich {
  type: 'Feature';
  properties: { bereich: string; plz: string[]; lat: number; lon: number };
  geometry: unknown;
}

/** Eintrag der Tierheim-Liste: Verzeichnis, Verzeichnis mit App-Zugang oder nur App-Zugang */
interface Eintrag {
  id: string;
  name: string;
  adresse: string;
  telefon: string;
  plz: string;
  lat?: number;
  lon?: number;
  registriert: boolean;
  plaetze?: number;
}

const GEBIET = '#16a34a';
const TIERHEIM = '#0d9488';
const REGISTRIERT = '#1d4ed8';
const PFLEGE = '#7c3aed';
const LEITUNG = '#b45309';
const BEREIT = '#2563eb';
const NICHT_BEREIT = '#94a3b8';

interface Person { id: string; name: string; plz: string; bereit: boolean; leiter: boolean }
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

async function bereicheLaden(): Promise<Bereich[]> {
  const r = await fetch(`${import.meta.env.BASE_URL}karten/plz2.json`);
  if (!r.ok) throw new Error('Kartendaten konnten nicht geladen werden');
  return (await r.json()).features;
}

/** Karte für Regionalleiter: eigene Region(en) mit Regionalleitern, Helfern und Tierheimen */
export default function Regionskarte() {
  const s = useSitzung()!;
  const [params, setParams] = useSearchParams();
  const m = params.get('modus');
  const modus = m === 'tierheime' || m === 'pflegestellen' ? m : 'helfer';
  const regionen = useLaden(() => api<Region[]>('regionen_verwaltung'));
  const flaechen = useLaden(bereicheLaden);
  const verzeichnis = useLaden(verzeichnisLaden);
  const kontenAlle = useLaden(() => api<Tierheim[]>('tierheime_liste'));
  const lagen = useLaden(plzLageLaden);
  const konten = useMemo(() => ({ daten: kontenAlle.daten?.filter((t) => t.art !== 'pflegestelle') }), [kontenAlle.daten]);
  const pflege = useMemo(() => (kontenAlle.daten ?? []).filter((t) => t.art === 'pflegestelle').map((t) => ({ t, lage: lagen.daten ? plzLage(t.plz, lagen.daten) : null })), [kontenAlle.daten, lagen.daten]);
  const el = useRef<HTMLDivElement>(null);

  const eigene = useMemo(() => (regionen.daten ?? []).filter((r) => s.regionen.includes(r.id) && r.aktiv !== false), [regionen.daten, s.regionen]);

  // Regionalleiter und Helfer der eigenen Regionen (ohne Doppelte bei mehreren Regionen)
  const personen = useMemo(() => {
    const m = new Map<string, Person>();
    for (const r of eigene) {
      r.leiterIds?.forEach((id, i) => m.set(id, { id, name: r.leiter?.[i] ?? '', plz: r.leiterPlz?.[i] ?? '', bereit: true, leiter: true }));
      r.helferListe?.forEach((h) => { if (!m.has(h.id)) m.set(h.id, { id: h.id, name: h.name, plz: h.plz ?? '', bereit: h.bereit, leiter: false }); });
    }
    return [...m.values()];
  }, [eigene]);

  // welche PLZ gehören zu den eigenen Regionen (gleiche Regel wie im Backend)
  const gebiet = useMemo(() => {
    const bereiche = flaechen.daten ?? [];
    const zu = zuordnen(bereiche.flatMap((b) => b.properties.plz), regionen.daten ?? []);
    const ids = new Set(eigene.map((r) => r.id));
    const plz = new Set<string>();
    for (const [p, z] of zu) if (ids.has(z.region)) plz.add(p);
    const anteil = new Map<string, number>();
    for (const b of bereiche) {
      const n = b.properties.plz.filter((p) => plz.has(p)).length;
      if (n) anteil.set(b.properties.bereich, n / b.properties.plz.length);
    }
    return { plz, anteil };
  }, [flaechen.daten, regionen.daten, eigene]);

  const tierheime = useMemo(() => {
    const k = konten.daten ?? [];
    const liste: Eintrag[] = [];
    const vergeben = new Set<string>();
    for (const v of verzeichnis.daten?.tierheime ?? []) {
      if (!gebiet.plz.has(v.plz)) continue;
      const konto = registriertesKonto(v, k);
      if (konto) vergeben.add(konto.id);
      liste.push(konto
        ? { id: konto.id, name: konto.name || v.name, adresse: adresseVon(konto.strasse || v.strasse, v.plz, konto.ort || v.ort), telefon: konto.telefon || v.telefon, plz: v.plz, lat: v.lat, lon: v.lon, registriert: true, plaetze: konto.plaetze }
        : { id: v.id, name: v.name, adresse: adresseVon(v.strasse, v.plz, v.ort), telefon: v.telefon, plz: v.plz, lat: v.lat, lon: v.lon, registriert: false });
    }
    // registrierte Tierheime der Region, die nicht im Verzeichnis stehen: Lage über den PLZ-Bereich
    for (const t of k) {
      if (vergeben.has(t.id)) continue;
      const b = flaechen.daten?.find((x) => x.properties.plz.includes(t.plz));
      liste.push({ id: t.id, name: t.name, adresse: adresseVon(t.strasse, t.plz, t.ort), telefon: t.telefon, plz: t.plz, lat: b?.properties.lat, lon: b?.properties.lon, registriert: true, plaetze: t.plaetze });
    }
    return liste.sort((x, y) => Number(y.registriert) - Number(x.registriert) || x.plz.localeCompare(y.plz) || x.name.localeCompare(y.name, 'de'));
  }, [verzeichnis.daten, konten.daten, gebiet, flaechen.daten]);

  const laedt = !regionen.daten || !flaechen.daten;

  useEffect(() => {
    if (!el.current || laedt) return;
    const karte = L.map(el.current, { zoomSnap: 0.25 });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 13,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · PLZ-Bereiche genähert',
    }).addTo(karte);
    const teile = (flaechen.daten ?? []).filter((b) => gebiet.anteil.has(b.properties.bereich));
    const flaeche = L.geoJSON({ type: 'FeatureCollection', features: teile } as unknown as GeoJSON.FeatureCollection, {
      style: (f) => {
        const a = gebiet.anteil.get(f!.properties.bereich) ?? 0;
        return { color: GEBIET, weight: 2, fillColor: GEBIET, fillOpacity: 0.12 + 0.3 * a };
      },
      onEachFeature: (f, layer) => {
        const a = gebiet.anteil.get(f.properties.bereich) ?? 0;
        layer.bindTooltip(`PLZ ${f.properties.bereich}xxx · ${Math.round(a * 100)} % deiner Region`, { sticky: true });
      },
    });
    // erst den Ausschnitt setzen, dann Ebenen hinzufügen (Leaflet braucht dafür eine Ansicht)
    if (teile.length) karte.fitBounds(flaeche.getBounds(), { padding: [16, 16], maxZoom: 10 });
    else karte.setView([51.2, 10.4], 5.5);
    flaeche.addTo(karte);
    if (modus === 'helfer' && lagen.daten) {
      // mehrere Personen mit gleicher PLZ leicht versetzt, damit alle sichtbar sind
      const gleich = new Map<string, number>();
      for (const p of personen) {
        const lage = p.plz ? plzLage(p.plz, lagen.daten) : null;
        if (!lage) continue;
        const n = gleich.get(p.plz) ?? 0; gleich.set(p.plz, n + 1);
        const w = n * 2.4, r = n ? 0.006 + 0.002 * n : 0;
        const pos: [number, number] = [lage[0] + r * Math.cos(w), lage[1] + r * 1.5 * Math.sin(w)];
        L.circleMarker(pos, { radius: p.leiter ? 9 : 7, color: '#ffffff', weight: 2, fillColor: p.leiter ? LEITUNG : p.bereit ? BEREIT : NICHT_BEREIT, fillOpacity: 1 })
          .bindPopup(`<b>${esc(p.name)}</b><br>${p.leiter ? 'Regionalleitung' : p.bereit ? 'Helfer · einsatzbereit' : 'Helfer · nicht bereit'}<br><span style="color:#64748b">PLZ ${esc(p.plz)}</span><br><a href="#/verwaltung/mitglieder?id=${encodeURIComponent(p.id)}" style="color:#1d4ed8;text-decoration:underline">Profil öffnen</a>`)
          .addTo(karte);
      }
    }
    if (modus === 'pflegestellen') {
      for (const { t, lage } of pflege) {
        if (!lage) continue;
        L.circleMarker(lage, { radius: 8, color: '#ffffff', weight: 2, fillColor: PFLEGE, fillOpacity: 1 }).bindPopup(pflegeHtml(t), { maxWidth: 300 }).addTo(karte);
      }
    }
    if (modus === 'tierheime') {
      for (const t of tierheime) {
        if (t.lat == null || t.lon == null) continue;
        L.circleMarker([t.lat, t.lon], { radius: t.registriert ? 8 : 7, color: '#ffffff', weight: 2, fillColor: t.registriert ? REGISTRIERT : TIERHEIM, fillOpacity: 1 })
          .bindPopup(`<b>${esc(t.name)}</b>${t.registriert ? ' <span style="color:#1d4ed8;font-size:12px">· App-Zugang</span>' : ''}<br>${esc(t.adresse)}${t.telefon ? `<br><a href="tel:${esc(t.telefon.replace(/\s/g, ''))}" style="color:#1d4ed8;text-decoration:underline">${esc(t.telefon)}</a>` : ''}`)
          .addTo(karte);
      }
    }
    return () => { karte.remove(); };
  }, [laedt, modus, gebiet, tierheime, flaechen.daten, pflege, personen, lagen.daten]);

  if (regionen.fehler) return <Fehler fehler={regionen.fehler} nochmal={regionen.neu} />;
  if (laedt) return <Laden />;
  if (!eigene.length) return <Hinweis>Dir ist noch keine aktive Region zugeordnet.</Hinweis>;

  const leiter = new Map<string, string>();
  const helfer = new Map<string, { name: string; bereit: boolean }>();
  for (const r of eigene) {
    r.leiterIds?.forEach((id, i) => leiter.set(id, r.leiter?.[i] ?? ''));
    r.helferListe?.forEach((h) => helfer.set(h.id, { name: h.name, bereit: h.bereit }));
  }
  const bereit = [...helfer.values()].filter((h) => h.bereit).length;
  const kachel = (zahl: React.ReactNode, text: string) => (
    <div className="karte p-3"><p className="text-2xl font-bold text-himmel-800 dark:text-himmel-200">{zahl}</p><p className="text-xs text-slate-500">{text}</p></div>
  );
  const person = (id: string, name: string) => (
    <Link to={`/verwaltung/mitglieder?id=${encodeURIComponent(id)}`} className="font-medium text-himmel-700 underline dark:text-himmel-300">{name}</Link>
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-1 rounded-2xl bg-himmel-50 p-1 dark:bg-slate-800">
        {([['helfer', 'Helfer'], ['tierheime', 'Tierheime'], ['pflegestellen', 'Pflegestellen']] as const).map(([k, t]) => (
          <button key={k} onClick={() => setParams(k === 'helfer' ? {} : { modus: k }, { replace: true })}
            className={`min-h-11 rounded-xl text-sm font-semibold ${modus === k ? 'bg-white shadow dark:bg-slate-700' : 'text-slate-600 dark:text-slate-300'}`}>{t}</button>
        ))}
      </div>

      {modus === 'helfer' ? (
        <div className="grid grid-cols-3 gap-2 text-center">
          {kachel(leiter.size, 'Regionalleiter')}
          {kachel(helfer.size, 'Helfer')}
          {kachel(bereit, 'einsatzbereit')}
        </div>
      ) : modus === 'pflegestellen' ? (
        <div className="grid grid-cols-2 gap-2 text-center">
          {kachel(pflege.length, 'Notfall-Pflegestellen')}
          {kachel(pflege.reduce((n, x) => n + (x.t.plaetze || 0), 0), 'freie Plätze')}
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-2 text-center">
          {kachel(tierheime.length, 'Tierheime im Gebiet')}
          {kachel(tierheime.filter((t) => t.registriert).length, 'mit App-Zugang')}
          {kachel(tierheime.filter((t) => !t.registriert).length, 'noch nicht registriert')}
        </div>
      )}

      <div ref={el} className="karte h-[26rem] w-full overflow-hidden" role="region" aria-label="Karte meiner Region" />
      <p className="text-xs text-slate-500">
        Grün: deine Region, je kräftiger, desto mehr Postleitzahlen des Bereichs gehören dazu.
        {modus === 'pflegestellen' ? ' Lila: Notfall-Pflegestellen deiner Regionen (Mitte der Postleitzahl).' : modus === 'helfer' ? hilfeHelfer(personen) : ' Punkte liegen in der Mitte der Postleitzahl, nicht genau an der Adresse. Blau: mit App-Zugang.'}
      </p>

      {modus === 'helfer' ? eigene.map((r) => (
        <section key={r.id} className="karte overflow-hidden">
          <h3 className="px-4 py-3 font-bold">{r.name}{r.plz && <span className="ml-2 text-sm font-normal text-slate-500">{r.plz}</span>}</h3>
          <div className="space-y-3 border-t border-himmel-100 px-4 py-3 text-sm dark:border-slate-700">
            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Regionalleitung</p>
              {r.leiterIds?.length ? (
                <ul className="space-y-1">
                  {r.leiterIds.map((id, i) => (
                    <li key={id}>{person(id, r.leiter?.[i] ?? '?')}{id === s.mitgliedId && <span className="ml-1.5 text-slate-500">(du)</span>}</li>
                  ))}
                </ul>
              ) : <p className="text-slate-500">keine</p>}
            </div>
            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Helfer ({r.helferListe?.length ?? 0})</p>
              {r.helferListe?.length ? (
                <ul className="space-y-1">
                  {r.helferListe.map((h) => (
                    <li key={h.id} className="flex items-center gap-2">
                      <span className={`h-2.5 w-2.5 rounded-full ${h.bereit ? 'bg-green-600' : 'bg-slate-300'}`} aria-hidden />
                      {person(h.id, h.name)}
                      {!h.plz && <span className="text-xs text-amber-700">ohne PLZ</span>}
                      <span className="text-xs text-slate-500">{h.bereit ? 'einsatzbereit' : 'nicht bereit'}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-slate-500">noch keine Helfer</p>}
            </div>
          </div>
        </section>
      )) : modus === 'pflegestellen' ? (
        <section className="karte overflow-hidden">
          {!pflege.length ? (
            <p className="p-4 text-center text-sm text-slate-500">In deinen Regionen ist noch keine Pflegestelle eingetragen. Einladen unter „Einladungen & Registrierungen“, Rolle Pflegestelle.</p>
          ) : (
            <ul className="divide-y divide-himmel-100 dark:divide-slate-700">
              {pflege.map(({ t }) => <li key={t.id}><TierheimZeile t={t} /></li>)}
            </ul>
          )}
        </section>
      ) : (
        <section className="karte overflow-hidden">
          {verzeichnis.fehler ? <div className="p-4"><Fehler fehler={verzeichnis.fehler} nochmal={verzeichnis.neu} /></div> : !tierheime.length ? (
            <p className="p-4 text-center text-sm text-slate-500">In deinem Gebiet ist kein Tierheim bekannt.</p>
          ) : (
            <ul className="divide-y divide-himmel-100 dark:divide-slate-700">
              {tierheime.map((t) => (
                <li key={t.id} className="px-4 py-2 text-sm">
                  <p className="font-semibold">{t.name}{t.registriert && <span className="ml-1.5 rounded bg-himmel-100 px-1.5 py-0.5 text-xs font-medium text-himmel-800 dark:bg-slate-700 dark:text-himmel-200">App-Zugang{t.plaetze != null ? ` · ${t.plaetze} frei` : ''}</span>}</p>
                  <p className="text-slate-600 dark:text-slate-300">{t.adresse}</p>
                  {t.telefon && <a href={`tel:${t.telefon.replace(/\s/g, '')}`} className="font-medium text-himmel-700 underline dark:text-himmel-300">{t.telefon}</a>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

function hilfeHelfer(personen: Person[]) {
  const ohne = personen.filter((p) => !p.plz).length;
  return ` Punkte: Regionalleitung (braun), einsatzbereite Helfer (blau), nicht bereite (grau) – ungefähr in der Mitte ihrer Wohnort-PLZ.${ohne ? ` ${ohne} ${ohne === 1 ? 'Person hat' : 'Personen haben'} noch keine PLZ im Konto eingetragen und ${ohne === 1 ? 'steht' : 'stehen'} nur in der Liste.` : ''}`;
}

function adresseVon(strasse: string, plz: string, ort: string) {
  return [strasse, `${plz} ${ort}`.trim()].filter(Boolean).join(', ');
}

