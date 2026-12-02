import { useMemo, useState } from 'react';
import { api } from '../lib/api';
import { klassen, vorZeit } from '../lib/helfer';
import { useSitzung } from '../lib/sitzung';
import { EIGNUNG, ROLLEN_NAME, ZUSAGE_KLASSE, ZUSAGE_NAME, type AnfrageDetail, type KartenZiel, type Tierheim, type Transport } from '../lib/model';
import { TelLink } from './Anfrage';
import { Icon } from './Icon';
import { Feld, Fehler, Hinweis, Knopf, Laden, useLaden } from './ui';
import { entfernungKm, istRegistriert, plzLage, plzLageLaden, verzeichnisLaden, type VerzeichnisTierheim } from '../lib/verzeichnis';

export function PlaetzeMarke({ t }: { t: Tierheim }) {
  return (
    <span className={klassen('shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold', t.plaetze > 0 ? 'bg-green-600 text-white' : 'bg-slate-200 text-slate-700')}>
      {t.plaetze > 0 ? `${t.plaetze} frei` : 'voll'}{t.plaetzeGesamt ? ` / ${t.plaetzeGesamt}` : ''}
    </span>
  );
}

export function TierheimZeile({ t, rechts }: { t: Tierheim; rechts?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 p-3">
      <div className="flex-1 space-y-0.5 text-sm">
        <p className="flex flex-wrap items-center gap-2"><b className="text-base">{t.name}</b><PlaetzeMarke t={t} />{t.art === 'pflegestelle' && <span className="rounded bg-violet-100 px-1.5 py-0.5 text-xs font-semibold text-violet-800 dark:bg-violet-900/40 dark:text-violet-200">Pflegestelle</span>}</p>
        <p className="text-slate-500">{[t.strasse, `${t.plz} ${t.ort}`.trim()].filter(Boolean).join(', ') || 'Adresse fehlt'}</p>
        {t.art === 'pflegestelle' && <PflegeInfo t={t} />}
        {t.hinweis && <p>{t.hinweis}</p>}
        <p className="flex flex-wrap items-center gap-2">{t.telefon && <TelLink nummer={t.telefon} />}<span className="text-xs text-slate-500">{t.aktualisiert ? `Plätze aktualisiert ${vorZeit(t.aktualisiert)}` : 'Plätze noch nie gepflegt'}</span></p>
      </div>
      {rechts}
    </div>
  );
}

type ZielOhneLage = Omit<KartenZiel, 'lat' | 'lon' | 'von'> & { lat?: number; lon?: number };
type Markieren = (z: ZielOhneLage, an: boolean) => void;

/** Häkchen „Auf der Karte zeigen“ – markiert ein mögliches Ziel für die Karte „Wer ist wo?“ */
function KarteHaken({ an, laedt, onChange }: { an: boolean; laedt: boolean; onChange: (an: boolean) => void }) {
  return (
    <label className={klassen('mt-2 flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-himmel-800 dark:text-himmel-200', laedt && 'opacity-50')}>
      <input type="checkbox" className="h-5 w-5 accent-himmel-700" checked={an} disabled={laedt} onChange={(e) => onChange(e.target.checked)} />
      Auf der Karte zeigen
    </label>
  );
}

/** Kurzinfo einer Pflegestelle: Dauer, Eignung, Qualifikation */
export function PflegeInfo({ t }: { t: Tierheim }) {
  const teile = [t.maxTage ? `bis ${t.maxTage} Tage` : '', ...(t.eignung ?? []).map((e) => EIGNUNG[e] ?? e)].filter(Boolean);
  return (
    <>
      {teile.length > 0 && <p className="text-xs text-violet-800 dark:text-violet-200">{teile.join(' · ')}</p>}
      {t.qualifikation && <p className="text-xs text-slate-600 dark:text-slate-300">Qualifikation: {t.qualifikation}</p>}
    </>
  );
}

/** Zusätzliche Felder einer Pflegestelle im Bearbeiten-Formular */
function PflegeFelder({ t, setze }: { t: Tierheim; setze: (x: Partial<Tierheim>) => void }) {
  if (t.art !== 'pflegestelle') return null;
  const eignung = t.eignung ?? [];
  return (
    <>
      <Feld label="Höchstens aufnehmen für (Tage)"><input className="eingabe" type="number" min={0} max={365} value={t.maxTage ?? 0} onChange={(e) => setze({ maxTage: Number(e.target.value) || 0 })} /></Feld>
      <fieldset className="space-y-1">
        <legend className="text-sm font-semibold">Geeignet für</legend>
        {Object.entries(EIGNUNG).map(([k, text]) => (
          <label key={k} className="flex min-h-10 items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5" checked={eignung.includes(k)} onChange={(e) => setze({ eignung: e.target.checked ? [...eignung, k] : eignung.filter((x) => x !== k) })} /> {text}
          </label>
        ))}
      </fieldset>
      <Feld label="Qualifikation"><input className="eingabe" value={t.qualifikation ?? ''} maxLength={200} onChange={(e) => setze({ qualifikation: e.target.value })} placeholder="z. B. Sachkunde § 11 TierSchG, Hundetrainerin, Erfahrung mit Herdenschutzhunden" /></Feld>
    </>
  );
}

const pflegeDaten = (t: Tierheim) => (t.art === 'pflegestelle' ? { maxTage: t.maxTage ?? 0, eignung: t.eignung ?? [], qualifikation: t.qualifikation ?? '' } : {});
const artName = (t: Tierheim) => (t.art === 'pflegestelle' ? 'der Pflegestelle' : 'des Tierheims');

/** Startseite eines Tierheim-Zugangs: freie Plätze pflegen, Adresse und Hinweise */
export function TierheimPflege({ start, gespeichert }: { start: Tierheim; gespeichert?: (t: Tierheim) => void }) {
  const [t, setT] = useState(start);
  const [form, setForm] = useState<Tierheim | null>(null);
  const [laedt, setLaedt] = useState('');
  const [fehler, setFehler] = useState('');

  async function speichern(daten: Partial<Tierheim>, was: string) {
    setLaedt(was); setFehler('');
    try {
      const neu = await api<Tierheim>('tierheim_speichern', { id: t.id, ...daten });
      setT(neu); gespeichert?.(neu); return true;
    } catch (e) { setFehler((e as Error).message); return false; } finally { setLaedt(''); }
  }

  return (
    <section className="karte space-y-3 p-4">
      <h2 className="flex items-center gap-2 font-bold"><Icon name="pfote" className="h-5 w-5 text-sos-rot" /> {t.name}</h2>
      {fehler && <Hinweis art="fehler">{fehler}</Hinweis>}
      <div className="flex items-center justify-center gap-4">
        <Knopf art="sekundaer" className="h-14 w-14 text-2xl" disabled={t.plaetze <= 0} laedt={laedt === 'minus'} onClick={() => speichern({ plaetze: t.plaetze - 1 }, 'minus')} aria-label="Ein Platz weniger">−</Knopf>
        <div className="text-center">
          <p className="text-4xl font-extrabold tabular-nums">{t.plaetze}</p>
          <p className="text-sm text-slate-500">freie Plätze für Hunde{t.plaetzeGesamt ? ` (von ${t.plaetzeGesamt})` : ''}</p>
        </div>
        <Knopf art="sekundaer" className="h-14 w-14 text-2xl" laedt={laedt === 'plus'} onClick={() => speichern({ plaetze: t.plaetze + 1 }, 'plus')} aria-label="Ein Platz mehr">+</Knopf>
      </div>
      <p className="text-center text-xs text-slate-500">{t.aktualisiert ? `Zuletzt aktualisiert ${vorZeit(t.aktualisiert)}` : 'Bitte die freien Plätze eintragen.'} Die Helfer sehen die Zahl, wenn sie ein Transportziel wählen.</p>
      {form ? (
        <form className="space-y-2" onSubmit={async (e) => { e.preventDefault(); if (await speichern(form, 'form')) setForm(null); }}>
          <Feld label={`Name ${artName(form)}`}><input className="eingabe" value={form.name} maxLength={80} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Feld>
          <Feld label="Straße"><input className="eingabe" value={form.strasse} maxLength={100} onChange={(e) => setForm({ ...form, strasse: e.target.value })} /></Feld>
          <div className="grid grid-cols-[7rem_1fr] gap-2">
            <Feld label="PLZ"><input className="eingabe" inputMode="numeric" maxLength={5} value={form.plz} onChange={(e) => setForm({ ...form, plz: e.target.value.replace(/\D/g, '') })} /></Feld>
            <Feld label="Ort"><input className="eingabe" value={form.ort} maxLength={60} onChange={(e) => setForm({ ...form, ort: e.target.value })} /></Feld>
          </div>
          <Feld label="Plätze insgesamt"><input className="eingabe" type="number" min={0} max={999} value={form.plaetzeGesamt} onChange={(e) => setForm({ ...form, plaetzeGesamt: Number(e.target.value) || 0 })} /></Feld>
          <Feld label="Hinweis für die Helfer"><input className="eingabe" value={form.hinweis} maxLength={300} onChange={(e) => setForm({ ...form, hinweis: e.target.value })} placeholder="z. B. Aufnahme rund um die Uhr, nur nach Anruf, Quarantäne möglich" /></Feld>
          <PflegeFelder t={form} setze={(x) => setForm({ ...form, ...x })} />
          <div className="grid grid-cols-2 gap-2">
            <Knopf art="leise" onClick={() => setForm(null)}>Abbrechen</Knopf>
            <Knopf type="submit" laedt={laedt === 'form'}>Speichern</Knopf>
          </div>
        </form>
      ) : (
        <div className="space-y-1 text-sm">
          <p>{[t.strasse, `${t.plz} ${t.ort}`.trim()].filter(Boolean).join(', ') || <span className="text-amber-700">Adresse fehlt noch</span>}</p>
          {t.art === 'pflegestelle' && <PflegeInfo t={t} />}
          {t.hinweis && <p className="text-slate-500">{t.hinweis}</p>}
          <Knopf art="leise" className="w-full" onClick={() => setForm(t)}><Icon name="stift" className="h-5 w-5" /> Angaben bearbeiten</Knopf>
        </div>
      )}
    </section>
  );
}

/** Mein Konto (Tierheim): Name, Anschrift, Plätze und Hinweis jederzeit ändern */
export function TierheimAngaben({ gespeichert }: { gespeichert?: (t: Tierheim) => void }) {
  const start = useLaden(() => api<{ tierheim?: Tierheim }>('start'), []);
  const [form, setForm] = useState<Tierheim | null>(null);
  const [laedt, setLaedt] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (start.laedt && !start.daten) return <Laden />;
  if (start.fehler) return <Fehler fehler={start.fehler} nochmal={start.neu} />;
  const t = form ?? start.daten?.tierheim ?? null;
  if (!t) return null;
  const setze = (x: Partial<Tierheim>) => { setForm({ ...t, ...x }); setMsg(null); };
  const adresseFehlt = !t.strasse || !t.plz || !t.ort;
  async function speichern(e: React.FormEvent) {
    e.preventDefault();
    if (!t) return;
    if (t.plz && !/^\d{5}$/.test(t.plz)) { setMsg({ ok: false, text: 'Bitte eine fünfstellige Postleitzahl angeben.' }); return; }
    setLaedt(true); setMsg(null);
    try {
      const neu = await api<Tierheim>('tierheim_speichern', { id: t.id, name: t.name, strasse: t.strasse, plz: t.plz, ort: t.ort, plaetzeGesamt: t.plaetzeGesamt, hinweis: t.hinweis, ...pflegeDaten(t) });
      setForm(neu); gespeichert?.(neu); setMsg({ ok: true, text: 'Gespeichert.' });
    } catch (err) { setMsg({ ok: false, text: (err as Error).message }); } finally { setLaedt(false); }
  }
  return (
    <form onSubmit={speichern} className="karte space-y-3 p-4">
      <h2 className="flex items-center gap-2 font-bold"><Icon name="pfote" className="h-5 w-5 text-sos-rot" /> Angaben {artName(t)}</h2>
      {adresseFehlt && <Hinweis art="warnung">Bitte die Adresse eintragen – die Helfer brauchen sie für den Transport.</Hinweis>}
      <Feld label={`Name ${artName(t)}`}><input className="eingabe" value={t.name} maxLength={80} required onChange={(e) => setze({ name: e.target.value })} /></Feld>
      <Feld label="Straße und Hausnummer"><input className="eingabe" value={t.strasse} maxLength={100} autoComplete="street-address" onChange={(e) => setze({ strasse: e.target.value })} /></Feld>
      <div className="grid grid-cols-[7rem_1fr] gap-2">
        <Feld label="PLZ"><input className="eingabe" inputMode="numeric" maxLength={5} value={t.plz} autoComplete="postal-code" onChange={(e) => setze({ plz: e.target.value.replace(/\D/g, '') })} /></Feld>
        <Feld label="Ort"><input className="eingabe" value={t.ort} maxLength={60} autoComplete="address-level2" onChange={(e) => setze({ ort: e.target.value })} /></Feld>
      </div>
      <Feld label="Plätze für Hunde insgesamt"><input className="eingabe" type="number" min={0} max={999} value={t.plaetzeGesamt} onChange={(e) => setze({ plaetzeGesamt: Number(e.target.value) || 0 })} /></Feld>
      <Feld label="Hinweis für die Helfer"><input className="eingabe" value={t.hinweis} maxLength={300} onChange={(e) => setze({ hinweis: e.target.value })} placeholder="z. B. Aufnahme rund um die Uhr, nur nach Anruf, Quarantäne möglich" /></Feld>
      <PflegeFelder t={t} setze={setze} />
      <p className="text-xs text-slate-500">Die freien Plätze stellen Sie auf der Startseite mit − und + ein.</p>
      {msg && <Hinweis art={msg.ok ? 'ok' : 'fehler'}>{msg.text}</Hinweis>}
      <Knopf type="submit" className="w-full" laedt={laedt}>Speichern</Knopf>
    </form>
  );
}

const SCHRITT = 20;

/** Lange Listen stückweise zeigen: „Nächste 20 zeigen“ und „Zuklappen“ */
function useStueckweise<T>(liste: T[], start = SCHRITT) {
  const [n, setN] = useState(start);
  const knoepfe = liste.length > start ? (
    <div className="flex gap-2">
      {n < liste.length && <Knopf art="leise" className="flex-1" onClick={() => setN(n + SCHRITT)}>Nächste {Math.min(SCHRITT, liste.length - n)} ({liste.length - n} weitere)</Knopf>}
      {n > start && <Knopf art="leise" className="flex-1" onClick={() => setN(start)}>Zuklappen</Knopf>}
    </div>
  ) : null;
  return { zeigen: liste.slice(0, n), knoepfe };
}

/** Transportziel im Fall: Tierheim aus Region und Nachbarregionen wählen */
/** Stand der Aufnahme-Zusage zum Transportziel */
export function ZusageStand({ tr }: { tr: Transport }) {
  const z = tr.zusage || 'angefragt';
  return (
    <div className={klassen('mt-1 rounded-lg px-2 py-1 text-sm font-semibold', ZUSAGE_KLASSE[z])}>
      {z === 'zugesagt' || z === 'zugeordnet' ? '✓ ' : z === 'abgelehnt' ? '✗ ' : ''}{ZUSAGE_NAME[z]}
      {z === 'angefragt' && <span className="block text-xs font-normal">{tr.tierheimId ? 'Wartet auf Antwort in der App.' : 'Bitte anrufen und die Antwort eintragen.'}</span>}
      {z !== 'angefragt' && tr.zusageVon && <span className="block text-xs font-normal">{tr.telefonisch ? 'telefonisch, eingetragen von ' : 'von '}{tr.zusageVon}{tr.zusageNotiz ? ` – ${tr.zusageNotiz}` : ''}</span>}
      {z === 'abgelehnt' && <span className="block text-xs font-normal">Bitte ein anderes Ziel wählen.</span>}
    </div>
  );
}

/** Hinweis, wer sich um die Unterbringung kümmert (Aufgabe der Leitung bzw. vom Helfer übernommen) */
export function UnterbringungHinweis({ a }: { a: AnfrageDetail }) {
  const z = a.details.aufgaben?.unterbringung;
  if (!z) return null;
  return (
    <p className="flex items-start gap-2 rounded-xl bg-indigo-50 px-3 py-2 text-sm font-semibold text-indigo-900 ring-1 ring-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-100 dark:ring-indigo-800">
      <Icon name="personen" className="mt-0.5 h-4 w-4 shrink-0" />
      <span>Unterbringung: {z.name} ({ROLLEN_NAME[z.rolle] ?? z.rolle}) kümmert sich</span>
    </p>
  );
}

export function TransportZiel({ a, setA }: { a: AnfrageDetail; setA: (a: AnfrageDetail) => void }) {
  const s = useSitzung()!;
  const tr = a.details.transport;
  const darf = a.rechte.bearbeiten && !['abgeschlossen', 'abgebrochen', 'verworfen'].includes(a.status) && !a.anonymisiert;
  const [auswahl, setAuswahl] = useState(false);
  const [laedt, setLaedt] = useState('');
  const [fehler, setFehler] = useState('');
  const zust = a.details.aufgaben?.unterbringung;
  const fremd = !!zust && zust.id !== s.mitgliedId;
  const [bewusst, setBewusst] = useState(false);
  const [modus, setModus] = useState<'anfragen' | 'direkt'>('anfragen');
  const leitung = !!a.rechte.aufgaben;
  const adminHat = zust?.rolle === 'admin' && s.rolle !== 'admin';

  async function kuemmern(an: boolean) {
    setLaedt('kuemmern'); setFehler('');
    try { setA(await api<AnfrageDetail>('aufgabe_setzen', { id: a.id, aufgabe: 'unterbringung', an })); } catch (e) { setFehler((e as Error).message); } finally { setLaedt(''); }
  }

  const [haken, setHaken] = useState('');
  const markiert = new Set((a.details.kartenZiele ?? []).map((z) => z.schluessel));
  // Häkchen nur für die Vorauswahl, solange noch kein Ziel feststeht
  const markieren: Markieren | undefined = tr ? undefined : async (z, an) => {
    setHaken(z.schluessel); setFehler('');
    try {
      let { lat, lon } = z;
      if (an && (lat == null || lon == null)) {
        const l = plzLage(z.plz, await plzLageLaden());
        if (!l) throw new Error(`Lage von ${z.name} unbekannt (Postleitzahl fehlt)`);
        [lat, lon] = l;
      }
      setA(await api<AnfrageDetail>('karte_ziel', { id: a.id, an, ziel: { ...z, lat, lon } }));
    } catch (e) { setFehler((e as Error).message); } finally { setHaken(''); }
  };

  async function antworten(zusage: 'zugesagt' | 'abgelehnt') {
    const notiz = prompt(zusage === 'zugesagt' ? 'Mit wem gesprochen? (optional)' : 'Grund (optional):');
    if (notiz === null) return;
    setLaedt(zusage); setFehler('');
    try { setA(await api<AnfrageDetail>('aufnahme_antworten', { id: a.id, zusage, notiz })); } catch (e) { setFehler((e as Error).message); } finally { setLaedt(''); }
  }

  async function setzen(tierheimId: string, verzeichnis?: VerzeichnisTierheim) {
    if (!tierheimId && !verzeichnis && fremd && !bewusst && !confirm(`${zust!.name} kümmert sich bereits um die Unterbringung. Ziel trotzdem entfernen?`)) return;
    setLaedt(verzeichnis?.id || tierheimId || 'weg'); setFehler('');
    const basis = { id: a.id, modus, bewusst: fremd ? true : undefined };
    try { setA(await api<AnfrageDetail>('transport_setzen', verzeichnis ? { ...basis, verzeichnis } : { ...basis, tierheimId })); setAuswahl(false); setBewusst(false); } catch (e) { setFehler((e as Error).message); } finally { setLaedt(''); }
  }

  return (
    <div className="space-y-2">
      {fehler && <Hinweis art="fehler">{fehler}</Hinweis>}
      <UnterbringungHinweis a={a} />
      {leitung && darf && !adminHat && (
        <label className="flex min-h-11 items-center gap-3 rounded-xl bg-white px-3 text-sm font-semibold ring-1 ring-himmel-200 dark:bg-slate-900 dark:ring-slate-600">
          <input type="checkbox" className="h-5 w-5 accent-himmel-700" checked={zust?.id === s.mitgliedId} disabled={laedt === 'kuemmern'}
            onChange={(e) => void kuemmern(e.target.checked)} />
          Ich kümmere mich um die Unterbringung
        </label>
      )}
      {tr ? (
        <div className="rounded-xl bg-green-50 p-3 text-sm ring-1 ring-green-300 dark:bg-green-950/30">
          <p className="font-bold">{tr.name}</p>
          <p>{[tr.strasse, `${tr.plz} ${tr.ort}`.trim()].filter(Boolean).join(', ')}</p>
          <p className="flex flex-wrap items-center gap-2">{tr.telefon && <TelLink nummer={tr.telefon} />}<span className="text-xs text-slate-500">gewählt von {tr.gewaehltVon}</span></p>
          <ZusageStand tr={tr} />
          {tr.art === 'pflegestelle' && <p className="text-xs font-semibold text-violet-800 dark:text-violet-200">Notfall-Pflegestelle – bitte Übernahmeprotokoll ausfüllen.</p>}
          {tr.verzeichnisId && <p className="text-xs text-slate-500">Aus dem Tierheim-Verzeichnis, ohne App-Zugang – bitte anrufen und die Zusage hier eintragen.</p>}
          {!tr.tierheimId && darf && (
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Knopf className="min-h-10 text-sm" disabled={tr.zusage === 'zugesagt'} laedt={laedt === 'zugesagt'} onClick={() => antworten('zugesagt')}>Telefonisch zugesagt</Knopf>
              <Knopf art="gefahr" className="min-h-10 text-sm" disabled={tr.zusage === 'abgelehnt'} laedt={laedt === 'abgelehnt'} onClick={() => antworten('abgelehnt')}>Kein Platz</Knopf>
            </div>
          )}
          {(tr.strasse || tr.ort) && (
            <a className="mt-1 inline-flex items-center gap-1 font-semibold text-himmel-700 underline dark:text-himmel-300" target="_blank" rel="noopener noreferrer"
              href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent([tr.strasse, `${tr.plz} ${tr.ort}`].join(', '))}`}><Icon name="route" className="h-4 w-4" /> Route zum Ziel</a>
          )}
        </div>
      ) : <p className="text-sm text-slate-500">Noch kein Tierheim und keine Pflegestelle als Ziel gewählt.</p>}
      {darf && !auswahl && (
        <div className="flex gap-2">
          <Knopf art="sekundaer" className="flex-1" onClick={() => setAuswahl(true)}>{tr ? 'Anderes Ziel' : 'Tierheim oder Pflegestelle wählen'}</Knopf>
          {tr && <Knopf art="leise" laedt={laedt === 'weg'} onClick={() => setzen('')}>Entfernen</Knopf>}
        </div>
      )}
      {auswahl && fremd && (
        <label className="flex items-start gap-3 rounded-xl bg-amber-50 p-3 text-sm ring-1 ring-amber-300 dark:bg-amber-950/40 dark:ring-amber-700">
          <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-amber-600" checked={bewusst} onChange={(e) => setBewusst(e.target.checked)} />
          <span><b>Mir ist bewusst, dass sich {zust!.name} ({ROLLEN_NAME[zust!.rolle] ?? zust!.rolle}) bereits um die Unterbringung kümmert.</b>
            <span className="block text-xs text-slate-600 dark:text-slate-300">{leitung ? `${zust!.name} wird über die Änderung benachrichtigt.` : `Wählst du ein Ziel, übernimmst du die Unterbringung; ${zust!.name} wird benachrichtigt.`}</span></span>
        </label>
      )}
      {auswahl && (!fremd || bewusst) && (
        <div className="space-y-1">
          <p className="text-sm font-semibold">So zuordnen:</p>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="So zuordnen">
            {([['anfragen', 'In der App anfragen', 'Ziel sagt in der App zu'], ['direkt', 'Telefonisch geklärt', 'direkt zuordnen, ohne Rückmeldung']] as const).map(([k, t, u]) => (
              <button key={k} type="button" role="radio" aria-checked={modus === k} onClick={() => setModus(k)}
                className={klassen('rounded-xl px-2 py-2 text-left text-sm ring-1', modus === k ? 'bg-himmel-700 text-white ring-himmel-700' : 'bg-white ring-himmel-200 dark:bg-slate-900 dark:ring-slate-600')}>
                <b className="block">{t}</b><span className={klassen('text-xs', modus === k ? 'text-himmel-50' : 'text-slate-500')}>{u}</span>
              </button>
            ))}
          </div>
          <p className="text-xs text-slate-500">Tierheime aus dem Verzeichnis (ohne App) werden immer direkt zugeordnet.</p>
        </div>
      )}
      {auswahl && (!fremd || bewusst) && <TierheimAuswahl a={a} aktuell={tr?.verzeichnisId || tr?.tierheimId} laedt={laedt} waehlen={setzen} abbrechen={() => setAuswahl(false)} markiert={markiert} haken={haken} markieren={markieren} />}
    </div>
  );
}

function TierheimAuswahl({ a, aktuell, laedt, waehlen, abbrechen, markiert, haken, markieren }: { a: AnfrageDetail; aktuell?: string; laedt: string; waehlen: (id: string, v?: VerzeichnisTierheim) => void; abbrechen: () => void; markiert: Set<string>; haken: string; markieren?: Markieren }) {
  const anfrageId = a.id;
  const liste = useLaden(() => api<Tierheim[]>('tierheime_liste', { anfrageId }), [anfrageId]);
  const heime = (liste.daten ?? []).filter((t) => t.art !== 'pflegestelle');
  const pflege = (liste.daten ?? []).filter((t) => t.art === 'pflegestelle');
  const h = useStueckweise(heime);
  const p = useStueckweise(pflege);
  const zeilen = (l: Tierheim[], knoepfe: React.ReactNode) => (
    <>
      <ul className="divide-y divide-himmel-100 rounded-xl bg-white dark:divide-slate-700 dark:bg-slate-900">
        {l.map((t) => (
          <li key={t.id}>
            <TierheimZeile t={t} rechts={<div className="flex shrink-0 flex-col items-end">
              <Knopf className="min-h-10 px-3 text-sm" disabled={t.id === aktuell} laedt={laedt === t.id} onClick={() => waehlen(t.id)}>{t.id === aktuell ? 'gewählt' : 'Wählen'}</Knopf>
              {markieren && <KarteHaken an={markiert.has(t.id)} laedt={haken === t.id} onChange={(an) => markieren({ schluessel: t.id, name: t.name, art: t.art === 'pflegestelle' ? 'pflegestelle' : 'tierheim', telefon: t.telefon, strasse: t.strasse, plz: t.plz, ort: t.ort }, an)} />}
            </div>} />
          </li>
        ))}
      </ul>
      {knoepfe}
    </>
  );
  return (
    <div className="space-y-2 rounded-xl bg-himmel-50 p-2 dark:bg-slate-800">
      <div className="flex items-start gap-2">
        <p className="flex-1 px-1 text-sm text-slate-500">Tierheime und Notfall-Pflegestellen in der Region und den Nachbarregionen – mit freien Plätzen zuerst. Bitte vorher anrufen.</p>
        <button type="button" onClick={abbrechen} className="flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-sm font-semibold text-himmel-700 dark:text-himmel-300" aria-label="Auswahl zuklappen">
          <Icon name="x" className="h-4 w-4" /> Zuklappen
        </button>
      </div>
      {liste.laedt && !liste.daten ? <Laden /> : liste.fehler ? <Fehler fehler={liste.fehler} nochmal={liste.neu} /> : (
        <>
          <p className="px-1 pt-1 text-sm font-semibold">Tierheime mit App-Zugang</p>
          {heime.length ? zeilen(h.zeigen, h.knoepfe) : <p className="p-2 text-sm">In dieser Gegend hat noch kein Tierheim einen App-Zugang. Die Regionalleitung kann Tierheime einladen – unten stehen Tierheime aus dem Verzeichnis.</p>}
          <p className="px-1 pt-1 text-sm font-semibold">Notfall-Pflegestellen</p>
          {pflege.length ? zeilen(p.zeigen, p.knoepfe) : <p className="p-2 text-sm">In dieser Gegend ist noch keine Pflegestelle eingetragen.</p>}
        </>
      )}
      <VerzeichnisAuswahl a={a} konten={heime} aktuell={aktuell} laedt={laedt} waehlen={(t) => waehlen('', t)} markiert={markiert} haken={haken} markieren={markieren} />
      <Knopf art="leise" className="w-full" onClick={abbrechen}>Zuklappen</Knopf>
    </div>
  );
}

/** Weitere Tierheime aus dem Verzeichnis (ohne App-Zugang), nach Entfernung zum Einsatzort */
function VerzeichnisAuswahl({ a, konten, aktuell, laedt, waehlen, markiert, haken, markieren }: { a: AnfrageDetail; konten: Tierheim[]; aktuell?: string; laedt: string; waehlen: (t: VerzeichnisTierheim) => void; markiert: Set<string>; haken: string; markieren?: Markieren }) {
  const v = useLaden(verzeichnisLaden);
  const plz = String(a.details.adresse?.plz ?? '');
  const sortiert = useMemo(() => {
    // registrierte Tierheime stehen oben in der eigenen Liste, ihr Verzeichnis-Eintrag entfällt
    const l = (v.daten?.tierheime ?? []).filter((t) => !istRegistriert(t, konten));
    if (a.lat != null && a.lon != null) {
      return l.map((t) => ({ t, km: entfernungKm(a.lat!, a.lon!, t.lat, t.lon) })).sort((x, y) => x.km - y.km);
    }
    // ohne Koordinaten: gleicher PLZ-Bereich zuerst, dann nach PLZ-Nähe
    const n = Number(plz.slice(0, 2)) || 0;
    return l.map((t) => ({ t, km: null as number | null })).sort((x, y) =>
      Math.abs(Number(x.t.plz.slice(0, 2)) - n) - Math.abs(Number(y.t.plz.slice(0, 2)) - n) || x.t.plz.localeCompare(y.t.plz));
  }, [v.daten, a.lat, a.lon, plz, konten]);
  const st = useStueckweise(sortiert, 5);
  if (v.fehler) return null;
  if (!v.daten) return <Laden />;
  return (
    <div className="space-y-2">
      <p className="px-1 pt-1 text-sm font-semibold">Weitere Tierheime (Verzeichnis, ohne App-Zugang)</p>
      <p className="px-1 text-xs text-slate-500">Öffentliches Verzeichnis, ohne Gewähr. Sortiert nach Luftlinie zum Einsatzort (genähert). Unbedingt vorher anrufen.</p>
      <ul className="divide-y divide-himmel-100 rounded-xl bg-white dark:divide-slate-700 dark:bg-slate-900">
        {st.zeigen.map(({ t, km }) => (
          <li key={t.id} className="flex items-start gap-3 p-3 text-sm">
            <div className="flex-1">
              <p className="font-semibold">{t.name}{km != null && <span className="font-normal text-slate-500"> · ca. {Math.round(km)} km</span>}</p>
              <p className="text-slate-600 dark:text-slate-300">{[t.strasse, `${t.plz} ${t.ort}`].filter(Boolean).join(', ')}</p>
              {t.telefon && <TelLink nummer={t.telefon} />}
            </div>
            <div className="flex shrink-0 flex-col items-end">
              <Knopf className="min-h-10 px-3 text-sm" disabled={t.id === aktuell} laedt={laedt === t.id} onClick={() => waehlen(t)}>{t.id === aktuell ? 'gewählt' : 'Wählen'}</Knopf>
              {markieren && <KarteHaken an={markiert.has('v:' + t.id)} laedt={haken === 'v:' + t.id} onChange={(an) => markieren({ schluessel: 'v:' + t.id, name: t.name, art: 'tierheim', telefon: t.telefon, strasse: t.strasse, plz: t.plz, ort: t.ort, lat: t.lat, lon: t.lon }, an)} />}
            </div>
          </li>
        ))}
      </ul>
      {st.knoepfe}
    </div>
  );
}
