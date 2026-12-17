import { Link, useParams } from 'react-router-dom';
import { NurAngemeldet } from '../components/Anmelden';
import { Icon } from '../components/Icon';
import { Fehler, Laden, Seite, useLaden } from '../components/ui';
import { api } from '../lib/api';
import { useSitzung } from '../lib/sitzung';
import { euro, zahlDe } from '../lib/kosten';
import type { Adresse, AnfrageDetail, Auftraggeber } from '../lib/model';

const datum = (iso: string) => (iso ? new Date(String(iso).replace(/^'/, '')).toLocaleDateString('de-DE') : '');

/** Rechnung zum Drucken oder als PDF speichern – geht an den Melder (Auftraggeber) */
function Inhalt({ id }: { id: string }) {
  const s = useSitzung();
  const { daten: a, fehler, neu } = useLaden(() => api<AnfrageDetail>('anfrage_detail', { id }), [id]);
  if (fehler) return <Fehler fehler={fehler} nochmal={neu} />;
  if (!a) return <Laden />;
  const ab = a.details.kosten?.abrechnung;
  if (!ab) return <p className="karte p-4">Für diese Anfrage gibt es noch keine Abrechnung. <Link className="underline" to={`/anfragen/${id}`}>Zurück</Link></p>;
  const ag: Partial<Auftraggeber> = a.details.auftraggeber ?? {};
  const ad: Partial<Adresse> = a.details.adresse ?? {};
  const k = ab.saetze;
  // Behördenaufträge: Rechnung immer an die Behörde (zu Händen des Ansprechpartners, mit Aktenzeichen)
  const em = ab.empfaenger;
  const empfaenger = em && em.art !== 'auftraggeber'
    ? [em.name, em.zuHaenden ? `z. Hd. ${em.zuHaenden}` : '', em.aktenzeichen ? `Az. ${em.aktenzeichen}` : '', em.strasse, [em.plz, em.ort].filter(Boolean).join(' ')].filter(Boolean) as string[]
    : [ag.organisation, ag.name, ag.strasse, [ag.plz, ag.ort].filter(Boolean).join(' ')].filter(Boolean) as string[];
  const mailAn = em && em.art !== 'auftraggeber' ? em.email : ag.email;
  const mailName = em && em.art !== 'auftraggeber' ? (em.zuHaenden || em.name) : ag.name;
  const mailText = `Guten Tag ${mailName ?? ''},\n\nanbei unsere Rechnung ${ab.nummer} für den Einsatz ${a.nummer} (${a.details.beschreibung ?? ''}).\nBetrag: ${euro(ab.brutto)}\n\n${ab.fuss}\n\nViele Grüße\n${ab.netzwerk}`;

  return (
    <div className="space-y-4">
      <div className="nicht-drucken flex flex-wrap gap-2">
        <button onClick={() => window.print()} className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-himmel-700 px-4 font-semibold text-white"><Icon name="drucker" className="h-5 w-5" /> Drucken / als PDF speichern</button>
        {mailAn && s?.rolle !== 'behoerde' && (
          <a href={`mailto:${mailAn}?subject=${encodeURIComponent(`Rechnung ${ab.nummer}`)}&body=${encodeURIComponent(mailText)}`}
            className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-white px-4 font-semibold text-himmel-800 ring-1 ring-himmel-300 dark:bg-slate-800 dark:text-himmel-100">
            <Icon name="sprechblase" className="h-5 w-5" /> E-Mail an {mailName || 'Empfänger'}
          </a>
        )}
      </div>
      <p className="nicht-drucken text-xs text-slate-500">Tipp: Erst als PDF speichern, dann der E-Mail anhängen.</p>

      <article className="rechnung karte space-y-6 bg-white p-6 text-sm text-slate-900 print:shadow-none print:ring-0">
        <header className="flex flex-wrap justify-between gap-4">
          <div className="whitespace-pre-line">{ab.absender || ab.netzwerk}</div>
          <div className="text-right">
            <p className="text-xl font-extrabold">Rechnung</p>
            <p>Nr. <b>{ab.nummer}</b></p>
            <p>Datum: {datum(ab.datum)}</p>
          </div>
        </header>
        <div>
          <p className="text-xs text-slate-500">Rechnung an</p>
          {empfaenger.length ? empfaenger.map((z, i) => <p key={i} className={i === 0 ? 'font-semibold' : ''}>{z}</p>) : <p>{ag.name}</p>}
          {ag.aktenzeichen && <p className="mt-1">Ihr Aktenzeichen: {ag.aktenzeichen}</p>}
        </div>
        <div>
          <p className="font-semibold">Einsatz {a.nummer}: {a.details.beschreibung}</p>
          <p>Einsatzort: {[ad.strasse, `${ad.plz ?? ''} ${ad.ort ?? ''}`.trim()].filter(Boolean).join(', ')} · Einsatztag: {datum(a.uebernommenAm || a.erstellt)}</p>
        </div>
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b-2 border-slate-300 text-left">
              <th className="py-1">Leistung</th><th className="py-1 text-right">Menge</th><th className="py-1 text-right">Satz</th><th className="py-1 text-right">Betrag</th>
            </tr>
          </thead>
          <tbody>
            {ab.posten.map((p, i) => {
              const zeilen: [string, string, string, number][] = [
                [`${p.name}: Einsatzzeit`, `${zahlDe(p.stunden)} Std.`, euro(k.stunde), p.stunden * k.stunde],
                ...(p.stauMin ? [[`${p.name}: Wartezeit Stau`, `${p.stauMin} Min.`, `${euro(k.stunde)}/Std.`, (p.stauMin / 60) * k.stunde] as [string, string, string, number]] : []),
                [`${p.name}: Fahrt hin und zurück`, `${zahlDe(p.km)} km`, euro(k.km), p.km * k.km],
                ...(k.pauschale ? [[`${p.name}: Fahrtpauschale`, '1', euro(k.pauschale), k.pauschale] as [string, string, string, number]] : []),
              ];
              return zeilen.map(([t, m, s2, b], j) => (
                <tr key={`${i}-${j}`} className="border-b border-slate-200">
                  <td className="py-1">{t}</td><td className="py-1 text-right">{m}</td><td className="py-1 text-right">{s2}</td><td className="py-1 text-right tabular-nums">{euro(Math.round(b * 100) / 100)}</td>
                </tr>
              ));
            })}
          </tbody>
          <tfoot>
            <tr><td colSpan={3} className="pt-2 text-right">Summe netto</td><td className="pt-2 text-right tabular-nums">{euro(ab.netto)}</td></tr>
            {k.mwst > 0 && <tr><td colSpan={3} className="text-right">Umsatzsteuer {zahlDe(k.mwst)} %</td><td className="text-right tabular-nums">{euro(ab.mwst)}</td></tr>}
            <tr className="text-base font-extrabold"><td colSpan={3} className="pt-1 text-right">Gesamtbetrag</td><td className="whitespace-nowrap pl-3 pt-1 text-right tabular-nums">{euro(ab.brutto)}</td></tr>
          </tfoot>
        </table>
        {k.mwst === 0 && <p className="text-xs text-slate-500">Im Rechnungsbetrag ist keine Umsatzsteuer enthalten.</p>}
        {ab.notiz && <p className="whitespace-pre-line">{ab.notiz}</p>}
        {ab.fuss && <footer className="whitespace-pre-line border-t border-slate-200 pt-3 text-xs text-slate-600">{ab.fuss}</footer>}
      </article>
    </div>
  );
}

export default function Rechnung() {
  const { id = '' } = useParams();
  return (
    <Seite titel="Rechnung">
      <NurAngemeldet><Inhalt id={id} /></NurAngemeldet>
    </Seite>
  );
}
