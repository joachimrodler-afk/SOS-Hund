import { BEISPIELE, beispielRechnung, euro, KATEGORIEN, kategorieRahmen, prognose, saetze, zahlDe } from '../lib/kosten';
import type { Einstellungen } from '../lib/model';

/** Erklärt Sätze, Rechenweg und Beispiele – alles aus den Einstellungen des Admins */
export function KostenErklaerung({ e }: { e: Partial<Einstellungen> }) {
  const k = saetze(e);
  const p = prognose(e);
  return (
    <div className="space-y-4 text-sm leading-relaxed">
      <p>
        Ein Einsatz zur Sicherung eines Hundes ist <b>kostenpflichtig</b>. Die Rechnung geht an Sie als Melder bzw. an die beauftragende Behörde.
        Abgerechnet wird nach dem tatsächlichen Aufwand jedes eingesetzten Helfers.
      </p>
      {e.kostenText && <div className="whitespace-pre-line rounded-xl bg-himmel-50 p-3 dark:bg-slate-800">{e.kostenText}</div>}

      <section className="space-y-2">
        <h2 className="text-base font-bold">Die Sätze</h2>
        <table className="w-full border-collapse">
          <tbody>
            <tr className="border-b border-himmel-100 dark:border-slate-700"><td className="py-1.5 pr-2">Einsatzzeit je Helfer</td><td className="py-1.5 text-right font-semibold">{euro(k.stunde)} pro Stunde</td></tr>
            <tr className="border-b border-himmel-100 dark:border-slate-700"><td className="py-1.5 pr-2">Wartezeit im Stau</td><td className="py-1.5 text-right font-semibold">wie Einsatzzeit</td></tr>
            <tr className="border-b border-himmel-100 dark:border-slate-700"><td className="py-1.5 pr-2">Fahrt je Helfer, hin und zurück</td><td className="py-1.5 text-right font-semibold">{euro(k.km)} pro km</td></tr>
            {k.pauschale > 0 && <tr className="border-b border-himmel-100 dark:border-slate-700"><td className="py-1.5 pr-2">Fahrtpauschale je Helfer</td><td className="py-1.5 text-right font-semibold">{euro(k.pauschale)}</td></tr>}
            <tr><td className="py-1.5 pr-2">Umsatzsteuer</td><td className="py-1.5 text-right font-semibold">{k.mwst ? `${zahlDe(k.mwst)} %` : 'keine'}</td></tr>
          </tbody>
        </table>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold">So wird gerechnet</h2>
        <p>Für jeden Helfer:</p>
        <p className="rounded-xl bg-himmel-50 p-3 font-semibold dark:bg-slate-800">
          (Stunden + Stauzeit) × {euro(k.stunde)} + gefahrene km × {euro(k.km)}{k.pauschale ? ` + ${euro(k.pauschale)}` : ''}
        </p>
        <p>Die Summe aller Helfer ergibt den Rechnungsbetrag. Die Kilometer zählen vom Startort des Helfers zum Einsatzort, gegebenenfalls weiter zum Tierheim oder zur Pflegestelle, und zurück.</p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold">Beispiele</h2>
        <div className="grid gap-2 sm:grid-cols-3">
          {BEISPIELE.map((b) => {
            const r = beispielRechnung(b, k);
            return (
              <div key={b.titel} className="rounded-xl p-3 ring-1 ring-himmel-200 dark:ring-slate-600">
                <p className="font-bold">{b.titel}</p>
                <p className="text-xs text-slate-500">{b.helfer} Helfer · {zahlDe(b.stunden)} Std. · je {b.kmEinfach} km einfach{b.stauMin ? ` · ${b.stauMin} Min. Stau` : ''}</p>
                <ul className="mt-1 space-y-0.5 text-xs">
                  <li className="flex justify-between"><span>Einsatzzeit</span><span>{euro(r.zeit)}</span></li>
                  {r.stau > 0 && <li className="flex justify-between"><span>Stau</span><span>{euro(r.stau)}</span></li>}
                  <li className="flex justify-between"><span>Fahrt</span><span>{euro(r.fahrt)}</span></li>
                  {r.pauschale > 0 && <li className="flex justify-between"><span>Pauschale</span><span>{euro(r.pauschale)}</span></li>}
                  {r.mwst > 0 && <li className="flex justify-between"><span>USt.</span><span>{euro(r.mwst)}</span></li>}
                </ul>
                <p className="mt-1 flex justify-between border-t border-himmel-200 pt-1 font-bold dark:border-slate-600"><span>Gesamt</span><span>{euro(r.brutto)}</span></p>
              </div>
            );
          })}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold">Ihr Angebot</h2>
        <p>
          Ihre Meldung wird der Regionalleitung Ihrer Region zugeteilt. Sie setzt sich mit Ihnen in Verbindung, bespricht die Lage und stuft den Einsatz ein. Danach erhalten Sie ein <b>unverbindliches Angebot</b> mit dem voraussichtlichen
          Preisrahmen – über Ihren persönlichen Link und, wenn Sie eine E-Mail-Adresse angegeben haben, per E-Mail. Erst wenn Sie das Angebot annehmen,
          machen sich die Helfer auf den Weg.
        </p>
        <table className="w-full border-collapse">
          <tbody>
            {KATEGORIEN.map((k) => { const r = kategorieRahmen(e, k.id); return (
              <tr key={k.id} className="border-b border-himmel-100 last:border-0 dark:border-slate-700">
                <td className="py-1.5 pr-2"><b className="capitalize">{k.titel}</b><span className="block text-xs text-slate-500">{k.text}</span></td>
                <td className="py-1.5 text-right font-semibold">{euro(r.von)} – {euro(r.bis)}</td>
              </tr>
            ); })}
          </tbody>
        </table>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-bold">Die Schätzung beim Melden</h2>
        <p>
          Beim Melden zeigen wir eine grobe Spanne von <b>{euro(p.von)} bis {euro(p.bis)}</b>. Sie geht von {e.kostenHelferMin ?? 2} bis {e.kostenHelferMax ?? 4} Helfern,
          {' '}{zahlDe(Number(e.kostenStundenMin) || 1)} bis {zahlDe(Number(e.kostenStundenMax) || 3)} Stunden und je {e.kostenKmSchaetzung ?? 30} km einfacher Strecke aus.
          Wie viele Helfer nötig sind und wie lange es dauert, hängt vom Hund und von der Lage vor Ort ab.
        </p>
      </section>
    </div>
  );
}
