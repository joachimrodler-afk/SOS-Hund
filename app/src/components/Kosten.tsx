import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { euro, postenBetrag, zahlDe } from '../lib/kosten';
import type { Adresse, AnfrageDetail, KostenPosten, KostenSaetze } from '../lib/model';
import { ortSuchen, strassenKm, type Punkt } from '../lib/route';
import { Icon } from './Icon';
import { Hinweis, Knopf } from './ui';

type Zeile = { id: string; name: string; stunden: string; km: string; stauMin: string; start: string };
const zuZahl = (t: string) => Number(String(t).replace(',', '.')) || 0;

/** Kosten im Fall: Prognose bei der Meldung, Abrechnung je Helfer, Rechnung */
export function KostenAbschnitt({ a, setA }: { a: AnfrageDetail; setA: (a: AnfrageDetail) => void }) {
  const k = a.details.kosten;
  const ab = k?.abrechnung;
  const [edit, setEdit] = useState<Zeile[] | null>(null);
  const [notiz, setNotiz] = useState('');
  const [laedt, setLaedt] = useState('');
  const [fehler, setFehler] = useState('');
  const darf = !!a.rechte.abrechnen && !a.anonymisiert && !['offen', 'ungeprueft', 'verworfen'].includes(a.status);
  const saetze: KostenSaetze = ab?.saetze ?? k?.saetze ?? { stunde: 85, km: 0.4, pauschale: 0, mwst: 0 };
  // erst ab Übernahme zeigen – beim Prüfen und bei offenen Fällen ausgeblendet
  if (['ungeprueft', 'offen', 'verworfen'].includes(a.status)) return null;
  if (!k && !darf) return null;

  function starten() {
    const vorhanden = ab?.posten ?? [];
    const zeilen: Zeile[] = a.team.map((t) => {
      const p = vorhanden.find((x) => x.id === t.id);
      return { id: t.id, name: t.name, stunden: p ? zahlDe(p.stunden) : '', km: p ? zahlDe(p.km) : '', stauMin: p ? String(p.stauMin) : '', start: p?.start ?? '' };
    });
    for (const p of vorhanden) if (!p.id || !a.team.some((t) => t.id === p.id)) zeilen.push({ id: p.id, name: p.name, stunden: zahlDe(p.stunden), km: zahlDe(p.km), stauMin: String(p.stauMin), start: p.start });
    setEdit(zeilen.length ? zeilen : [{ id: '', name: '', stunden: '', km: '', stauMin: '', start: '' }]);
    setNotiz(ab?.notiz ?? '');
  }

  /** km hin und zurück: Start → Einsatzort (→ Tierheim) → Start, über OpenStreetMap */
  async function kmBerechnen(i: number) {
    const z = edit![i];
    if (!z.start.trim()) { setFehler('Bitte zuerst den Startort eintragen (z. B. PLZ und Ort des Helfers).'); return; }
    setLaedt('km' + i); setFehler('');
    try {
      const ad: Partial<Adresse> = a.details.adresse ?? {};
      const start = await ortSuchen(z.start);
      const einsatz: Punkt = ad.lat && ad.lon ? { lat: ad.lat, lon: ad.lon } : await ortSuchen([ad.strasse, `${ad.plz ?? ''} ${ad.ort ?? ''}`].filter(Boolean).join(', '));
      const tr = a.details.transport;
      const punkte = [start, einsatz];
      if (tr && (tr.ort || tr.plz)) punkte.push(await ortSuchen([tr.strasse, `${tr.plz} ${tr.ort}`].filter(Boolean).join(', ')));
      punkte.push(start);
      const km = await strassenKm(punkte);
      setEdit(edit!.map((x, j) => (j === i ? { ...x, km: zahlDe(km) } : x)));
    } catch (e) { setFehler('Entfernung nicht berechnet: ' + (e as Error).message + ' – bitte die km von Hand eintragen.'); } finally { setLaedt(''); }
  }

  async function speichern() {
    setLaedt('speichern'); setFehler('');
    try {
      const helfer = edit!.filter((z) => z.name.trim()).map((z) => ({ id: z.id, name: z.name, stunden: zuZahl(z.stunden), km: zuZahl(z.km), stauMin: zuZahl(z.stauMin), start: z.start }));
      setA(await api<AnfrageDetail>('kosten_abrechnen', { id: a.id, helfer, notiz }));
      setEdit(null);
    } catch (e) { setFehler((e as Error).message); } finally { setLaedt(''); }
  }

  const vorschau = edit?.filter((z) => z.name.trim()).reduce((n, z) => n + postenBetrag({ stunden: zuZahl(z.stunden), km: zuZahl(z.km), stauMin: zuZahl(z.stauMin) }, saetze), 0) ?? 0;

  return (
    <section className="karte space-y-3 p-4">
      <h3 className="flex items-center gap-2 font-bold"><Icon name="liste" className="h-5 w-5 text-sos-rot" /> Kosten</h3>
      {fehler && <Hinweis art="fehler">{fehler}</Hinweis>}
      {k?.prognose && (
        <p className="text-sm">
          {k.akzeptiert ? 'Kostenpflicht bestätigt' : 'Prognose'} · geschätzt <b>{euro(k.prognose.von)} bis {euro(k.prognose.bis)}</b>
          <span className="block text-xs text-slate-500">{euro(saetze.stunde)} je Helfer und Stunde, {euro(saetze.km)} je km{saetze.pauschale ? `, ${euro(saetze.pauschale)} Pauschale je Helfer` : ''}</span>
        </p>
      )}
      {edit ? (
        <div className="space-y-3">
          <p className="text-sm text-slate-500">Je Helfer: Einsatzzeit, gefahrene km (hin und zurück) und Wartezeit im Stau. Die km kann die App über OpenStreetMap berechnen.</p>
          {edit.map((z, i) => {
            const setz = (x: Partial<Zeile>) => setEdit(edit.map((y, j) => (j === i ? { ...y, ...x } : y)));
            return (
              <div key={i} className="space-y-2 rounded-xl p-3 ring-1 ring-himmel-200 dark:ring-slate-600">
                <div className="flex gap-2">
                  <input className="eingabe font-semibold" value={z.name} onChange={(e) => setz({ name: e.target.value })} placeholder="Name" aria-label="Name" />
                  <button type="button" className="flex h-12 w-10 shrink-0 items-center justify-center text-slate-500" onClick={() => setEdit(edit.filter((_, j) => j !== i))} aria-label="Zeile entfernen"><Icon name="x" className="h-5 w-5" /></button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <label className="text-xs"><span className="label">Stunden</span><input className="eingabe" inputMode="decimal" value={z.stunden} onChange={(e) => setz({ stunden: e.target.value })} placeholder="2,5" /></label>
                  <label className="text-xs"><span className="label">km hin + zurück</span><input className="eingabe" inputMode="decimal" value={z.km} onChange={(e) => setz({ km: e.target.value })} /></label>
                  <label className="text-xs"><span className="label">Stau (Min.)</span><input className="eingabe" inputMode="numeric" value={z.stauMin} onChange={(e) => setz({ stauMin: e.target.value })} placeholder="0" /></label>
                </div>
                <div className="flex gap-2">
                  <input className="eingabe text-sm" value={z.start} onChange={(e) => setz({ start: e.target.value })} placeholder="Startort, z. B. 85737 Ismaning" aria-label="Startort" />
                  <Knopf art="sekundaer" className="shrink-0 px-3 text-sm" laedt={laedt === 'km' + i} onClick={() => kmBerechnen(i)}><Icon name="route" className="h-4 w-4" /> km</Knopf>
                </div>
                <p className="text-right text-sm font-semibold">{euro(postenBetrag({ stunden: zuZahl(z.stunden), km: zuZahl(z.km), stauMin: zuZahl(z.stauMin) }, saetze))}</p>
              </div>
            );
          })}
          <Knopf art="leise" className="w-full" onClick={() => setEdit([...edit, { id: '', name: '', stunden: '', km: '', stauMin: '', start: '' }])}><Icon name="plus" className="h-5 w-5" /> Weitere Person</Knopf>
          <textarea className="eingabe min-h-16 text-sm" value={notiz} onChange={(e) => setNotiz(e.target.value)} maxLength={500} placeholder="Bemerkung für die Rechnung (optional)" />
          <p className="text-right font-bold">Summe netto {euro(vorschau)}{saetze.mwst ? ` · zzgl. ${zahlDe(saetze.mwst)} % USt.` : ''}</p>
          <div className="grid grid-cols-2 gap-2">
            <Knopf art="leise" onClick={() => setEdit(null)}>Abbrechen</Knopf>
            <Knopf laedt={laedt === 'speichern'} onClick={speichern}>Abrechnung speichern</Knopf>
          </div>
        </div>
      ) : ab ? (
        <div className="space-y-2 text-sm">
          <ul className="divide-y divide-himmel-100 dark:divide-slate-700">
            {ab.posten.map((p: KostenPosten, i: number) => (
              <li key={i} className="flex justify-between gap-2 py-1">
                <span>{p.name}<span className="block text-xs text-slate-500">{zahlDe(p.stunden)} Std.{p.stauMin ? ` + ${p.stauMin} Min. Stau` : ''} · {zahlDe(p.km)} km</span></span>
                <b className="tabular-nums">{euro(p.betrag)}</b>
              </li>
            ))}
          </ul>
          <p className="flex justify-between border-t-2 border-himmel-200 pt-1 font-bold dark:border-slate-600"><span>Gesamt{ab.mwst ? ' inkl. USt.' : ''}</span><span>{euro(ab.brutto)}</span></p>
          <div className="flex flex-wrap gap-2">
            <Link to={`/anfragen/${a.id}/rechnung`} className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-himmel-700 px-3 font-semibold text-white"><Icon name="drucker" className="h-5 w-5" /> Rechnung {ab.nummer}</Link>
            {darf && <Knopf art="leise" onClick={starten}><Icon name="stift" className="h-5 w-5" /> Ändern</Knopf>}
          </div>
        </div>
      ) : darf ? (
        <Knopf art="sekundaer" className="w-full" onClick={starten}>Einsatz abrechnen</Knopf>
      ) : <p className="text-sm text-slate-500">Noch nicht abgerechnet.</p>}
    </section>
  );
}
