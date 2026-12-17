import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { euro, postenBetrag, zahlDe } from '../lib/kosten';
import type { Adresse, AnfrageDetail, Auftraggeber, KostenPosten, KostenSaetze, RechnungAn, RechnungAnArt } from '../lib/model';
import { Icon } from './Icon';
import { Hinweis, Knopf } from './ui';
import { klassen } from '../lib/helfer';
import { useSitzung } from '../lib/sitzung';
import { AufgabeSperre } from './Aufgaben';

type Zeile = { id: string; name: string; stunden: string; km: string; stauMin: string; start: string };

/** Nach Abschluss: jeder Helfer trägt seine Einsatzzeit, km und Stauzeit selbst ein */
export function KostenAngabeKarte({ a, setA }: { a: AnfrageDetail; setA: (a: AnfrageDetail) => void }) {
  const s = useSitzung()!;
  const vorhanden = a.details.kosten?.angaben?.[s.mitgliedId];
  const abgerechnet = !!a.details.kosten?.abrechnung;
  const [edit, setEdit] = useState(!vorhanden);
  const [w, setW] = useState({ stunden: vorhanden ? zahlDe(vorhanden.stunden) : '', km: vorhanden ? zahlDe(vorhanden.km) : '', stauMin: vorhanden ? String(vorhanden.stauMin || '') : '', start: vorhanden?.start ?? '' });
  const [laedt, setLaedt] = useState('');
  const [fehler, setFehler] = useState('');
  if (!a.rechte.kostenAngabe) return null;

  async function speichern() {
    setLaedt('speichern'); setFehler('');
    try { setA(await api<AnfrageDetail>('kosten_angabe', { id: a.id, stunden: zuZahl(w.stunden), km: zuZahl(w.km), stauMin: zuZahl(w.stauMin), start: w.start })); setEdit(false); }
    catch (e) { setFehler((e as Error).message); } finally { setLaedt(''); }
  }

  return (
    <section className={klassen('karte space-y-3 p-4', !vorhanden && 'ring-2 ring-sonne')}>
      <h3 className="flex items-center gap-2 font-bold"><Icon name="uhr" className="h-5 w-5 text-sos-rot" /> Deine Zeit und Kilometer</h3>
      {fehler && <Hinweis art="fehler">{fehler}</Hinweis>}
      {!edit && vorhanden ? (
        <div className="space-y-2 text-sm">
          <p>{zahlDe(vorhanden.stunden)} Std. Einsatzzeit · {zahlDe(vorhanden.km)} km hin und zurück{vorhanden.stauMin ? ` · ${vorhanden.stauMin} Min. Stau` : ''}</p>
          <p className="text-xs text-slate-500">{abgerechnet ? 'Die Regionalleitung hat abgerechnet.' : 'Eingetragen – die Regionalleitung erstellt daraus die Abrechnung.'}</p>
          {!abgerechnet && <Knopf art="leise" onClick={() => setEdit(true)}><Icon name="stift" className="h-5 w-5" /> Ändern</Knopf>}
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-sm text-slate-500">Der Einsatz ist beendet. Bitte trag für die Abrechnung ein, wie lange du im Einsatz warst und wie weit du gefahren bist.</p>
          <div className="grid grid-cols-3 gap-2">
            <label className="text-xs"><span className="label">Stunden *</span><input className={klassen('eingabe', !zuZahl(w.stunden) && 'ring-2 ring-sonne')} inputMode="decimal" value={w.stunden} onChange={(e) => setW({ ...w, stunden: e.target.value })} autoFocus={!vorhanden} /></label>
            <label className="text-xs"><span className="label">km hin + zurück</span><input className="eingabe" inputMode="decimal" value={w.km} onChange={(e) => setW({ ...w, km: e.target.value })} /></label>
            <label className="text-xs"><span className="label">Stau (Min.)</span><input className="eingabe" inputMode="numeric" value={w.stauMin} onChange={(e) => setW({ ...w, stauMin: e.target.value })} placeholder="0" /></label>
          </div>
          {!zuZahl(w.stunden) && <p className="text-center text-sm font-semibold text-amber-700 dark:text-amber-300">Bitte zuerst die Stunden eintragen, z. B. 2,5.</p>}
          <div className="flex gap-2">
            <Knopf className="flex-1" laedt={laedt === 'speichern'} disabled={!zuZahl(w.stunden)} onClick={speichern}>Speichern</Knopf>
            {vorhanden && <Knopf art="leise" onClick={() => setEdit(false)}>Abbrechen</Knopf>}
          </div>
        </div>
      )}
    </section>
  );
}
const zuZahl = (t: string) => Number(String(t).replace(',', '.')) || 0;

/** Kosten im Fall: Prognose bei der Meldung, Abrechnung je Helfer, Rechnung */
export function KostenAbschnitt({ a, setA }: { a: AnfrageDetail; setA: (a: AnfrageDetail) => void }) {
  const k = a.details.kosten;
  const ab = k?.abrechnung;
  const [edit, setEdit] = useState<Zeile[] | null>(null);
  const [notiz, setNotiz] = useState('');
  const [laedt, setLaedt] = useState('');
  const [fehler, setFehler] = useState('');
  const darf = !!a.rechte.abrechnen && !a.anonymisiert;
  const saetze: KostenSaetze = ab?.saetze ?? k?.saetze ?? { stunde: 85, km: 0.4, pauschale: 0, mwst: 0 };
  const angaben = k?.angaben ?? {};
  // nur für die Regionalleitung, wenn der Einsatz abgeschlossen oder abgebrochen ist
  if (!a.rechte.abrechnen) return null;

  function starten() {
    const vorhanden = ab?.posten ?? [];
    const zeilen: Zeile[] = a.team.map((t) => {
      const p = vorhanden.find((x) => x.id === t.id) ?? angaben[t.id];
      return { id: t.id, name: t.name, stunden: p ? zahlDe(p.stunden) : '', km: p ? zahlDe(p.km) : '', stauMin: p?.stauMin ? String(p.stauMin) : '', start: p?.start ?? '' };
    });
    for (const p of vorhanden) if (!p.id || !a.team.some((t) => t.id === p.id)) zeilen.push({ id: p.id, name: p.name, stunden: zahlDe(p.stunden), km: zahlDe(p.km), stauMin: String(p.stauMin), start: p.start });
    setEdit(zeilen.length ? zeilen : [{ id: '', name: '', stunden: '', km: '', stauMin: '', start: '' }]);
    setNotiz(ab?.notiz ?? '');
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
    <AufgabeSperre a={a} setA={setA} k="abrechnung">
    <section className="karte space-y-3 p-4">
      <h3 className="flex items-center gap-2 font-bold"><Icon name="liste" className="h-5 w-5 text-sos-rot" /> Kosten</h3>
      {fehler && <Hinweis art="fehler">{fehler}</Hinweis>}
      {k?.prognose && (
        <p className="text-sm">
          {k.akzeptiert ? 'Kostenpflicht bestätigt' : 'Prognose'} · geschätzt <b>{euro(k.prognose.von)} bis {euro(k.prognose.bis)}</b>
          <span className="block text-xs text-slate-500">{euro(saetze.stunde)} je Helfer und Stunde, {euro(saetze.km)} je km{saetze.pauschale ? `, ${euro(saetze.pauschale)} Pauschale je Helfer` : ''}</span>
        </p>
      )}
      {a.quelle !== 'behoerde' && <RechnungAn a={a} setA={setA} darf={darf} />}
      {!edit && !ab && (
        <div className="space-y-1 text-sm">
          <p className="font-semibold">Angaben der Helfer</p>
          <ul className="divide-y divide-himmel-100 dark:divide-slate-700">
            {a.team.map((t) => {
              const g = angaben[t.id];
              return (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                  <span>{t.name}{t.einsatzRolle ? ` (${t.einsatzRolle})` : ''}</span>
                  {g ? <span className="text-slate-600 dark:text-slate-300">{zahlDe(g.stunden)} Std. · {zahlDe(g.km)} km{g.stauMin ? ` · ${g.stauMin} Min. Stau` : ''}</span>
                    : <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">fehlt noch</span>}
                </li>
              );
            })}
          </ul>
          {a.team.some((t) => !angaben[t.id]) && <p className="text-xs text-slate-500">Die Helfer wurden per Push gebeten, ihre Zeit und km einzutragen. Du kannst trotzdem schon abrechnen und fehlende Werte selbst eintragen.</p>}
        </div>
      )}
      {edit ? (
        <div className="space-y-3">
          <p className="text-sm text-slate-500">Je Helfer: Einsatzzeit, gefahrene km (hin und zurück) und Wartezeit im Stau.</p>
          {edit.map((z, i) => {
            const setz = (x: Partial<Zeile>) => setEdit(edit.map((y, j) => (j === i ? { ...y, ...x } : y)));
            return (
              <div key={i} className="space-y-2 rounded-xl p-3 ring-1 ring-himmel-200 dark:ring-slate-600">
                <div className="flex gap-2">
                  <input className="eingabe font-semibold" value={z.name} onChange={(e) => setz({ name: e.target.value })} placeholder="Name" aria-label="Name" />
                  <button type="button" className="flex h-12 w-10 shrink-0 items-center justify-center text-slate-500" onClick={() => setEdit(edit.filter((_, j) => j !== i))} aria-label="Zeile entfernen"><Icon name="x" className="h-5 w-5" /></button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <label className="text-xs"><span className="label">Stunden</span><input className="eingabe" inputMode="decimal" value={z.stunden} onChange={(e) => setz({ stunden: e.target.value })} /></label>
                  <label className="text-xs"><span className="label">km hin + zurück</span><input className="eingabe" inputMode="decimal" value={z.km} onChange={(e) => setz({ km: e.target.value })} /></label>
                  <label className="text-xs"><span className="label">Stau (Min.)</span><input className="eingabe" inputMode="numeric" value={z.stauMin} onChange={(e) => setz({ stauMin: e.target.value })} placeholder="0" /></label>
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
        <Knopf className="w-full" onClick={starten}>Abrechnung erstellen</Knopf>
      ) : <p className="text-sm text-slate-500">Noch nicht abgerechnet.</p>}
    </section>
    </AufgabeSperre>
  );
}

const RECHNUNG_AN_NAME: Record<RechnungAnArt, string> = { auftraggeber: 'Auftraggeber (Melder)', halter: 'Hundehalter', gemeinde: 'Gemeinde / Behörde', sonstige: 'Sonstige' };

/** Rechnungsempfänger (Entscheidung 8.7): bei Fundhunden z. B. Halter oder Gemeinde statt des Melders */
function RechnungAn({ a, setA, darf }: { a: AnfrageDetail; setA: (a: AnfrageDetail) => void; darf: boolean }) {
  const r = a.details.rechnungAn;
  const ag: Partial<Auftraggeber> = a.details.auftraggeber ?? {};
  const ad: Partial<Adresse> = a.details.adresse ?? {};
  const [form, setForm] = useState<RechnungAn | null>(null);
  const [laedt, setLaedt] = useState(false);
  const [fehler, setFehler] = useState('');
  const art: RechnungAnArt = r?.art ?? 'auftraggeber';
  const anzeige = art === 'auftraggeber' ? [ag.organisation, ag.name].filter(Boolean).join(', ')
    : art === 'halter' ? (r?.name || ad.halter || 'Halter (Name fehlt)') : [r?.name, r?.zuHaenden && `z. Hd. ${r.zuHaenden}`].filter(Boolean).join(', ');
  async function speichern(e: React.FormEvent) {
    e.preventDefault(); setLaedt(true); setFehler('');
    try { setA(await api<AnfrageDetail>('rechnung_empfaenger', { id: a.id, ...form })); setForm(null); } catch (err) { setFehler((err as Error).message); } finally { setLaedt(false); }
  }
  const feld = (k: keyof RechnungAn, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block text-xs font-semibold">{label}<input className="eingabe mt-0.5" value={String(form?.[k] ?? '')} onChange={(e) => setForm({ ...form!, [k]: e.target.value })} {...extra} /></label>
  );
  return (
    <div className="rounded-xl bg-himmel-50 p-3 text-sm dark:bg-slate-800">
      {!form ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span><b>Rechnung an:</b> {RECHNUNG_AN_NAME[art]}{anzeige ? ` – ${anzeige}` : ''}</span>
          {darf && <Knopf art="leise" className="min-h-9 px-2 text-sm" onClick={() => setForm({ art, name: r?.name ?? '', zuHaenden: r?.zuHaenden ?? '', strasse: r?.strasse ?? '', plz: r?.plz ?? '', ort: r?.ort ?? '', email: r?.email ?? '' })}>ändern</Knopf>}
        </div>
      ) : (
        <form onSubmit={speichern} className="space-y-2">
          <p className="font-semibold">Wer bekommt die Rechnung?</p>
          <div className="grid grid-cols-2 gap-1">
            {(Object.keys(RECHNUNG_AN_NAME) as RechnungAnArt[]).map((k) => (
              <button type="button" key={k} onClick={() => setForm({ ...form, art: k, ...(k === 'halter' && !form.name ? { name: ad.halter ?? '', strasse: ad.strasse ?? '', plz: ad.plz ?? '', ort: ad.ort ?? '', email: ad.halterEmail ?? '' } : {}) })}
                className={klassen('min-h-10 rounded-lg px-2 text-xs font-semibold ring-1', form.art === k ? 'bg-himmel-700 text-white ring-himmel-700' : 'bg-white ring-himmel-200 dark:bg-slate-900 dark:ring-slate-600')}>{RECHNUNG_AN_NAME[k]}</button>
            ))}
          </div>
          {form.art === 'auftraggeber' ? <p className="text-xs text-slate-500">Die Rechnung geht an den Auftraggeber aus der Meldung.</p> : (
            <div className="grid grid-cols-2 gap-2">
              <div className="col-span-2">{feld('name', form.art === 'gemeinde' ? 'Gemeinde / Behörde *' : form.art === 'halter' ? 'Name des Halters' : 'Name *', { maxLength: 100 })}</div>
              {form.art !== 'halter' && <div className="col-span-2">{feld('zuHaenden', 'zu Händen (z. B. Ordnungsamt)', { maxLength: 80 })}</div>}
              <div className="col-span-2">{feld('strasse', 'Straße und Hausnummer', { maxLength: 100 })}</div>
              {feld('plz', 'PLZ', { inputMode: 'numeric', maxLength: 5 })}
              {feld('ort', 'Ort', { maxLength: 60 })}
              <div className="col-span-2">{feld('email', 'E-Mail (für den Versand)', { type: 'email', maxLength: 80 })}</div>
            </div>
          )}
          {fehler && <Hinweis art="fehler">{fehler}</Hinweis>}
          <div className="flex gap-2"><Knopf art="leise" onClick={() => setForm(null)}>Abbrechen</Knopf><Knopf type="submit" laedt={laedt}>Speichern</Knopf></div>
        </form>
      )}
    </div>
  );
}
