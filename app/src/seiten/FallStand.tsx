import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { Fehler, Hinweis, Knopf, Laden, Seite, useLaden } from '../components/ui';
import { api } from '../lib/api';
import { klassen } from '../lib/helfer';
import { euro, zahlDe } from '../lib/kosten';
import type { Angebot, KostenSaetze, Status } from '../lib/model';
import { eigeneMeldungMerken } from '../lib/statuslink';

interface FallStandDaten {
  nummer: string; status: Status; statusText: string; erstellt: string; ende: boolean; anonymisiert: boolean;
  beschreibung: string; ort: string;
  verlauf: { zeit: string; status: Status; text: string }[];
  angebot: (Angebot & { offen: boolean }) | null;
  kosten: { prognose: { von: number; bis: number } | null; akzeptiert: boolean } | null;
  rechnung: {
    nummer: string; datum: string; netto: number; mwst: number; brutto: number; saetze: KostenSaetze; notiz: string;
    absender: string; fuss: string; netzwerk: string; empfaenger: { name?: string; organisation?: string };
    posten: { name: string; stunden: number; km: number; stauMin: number; betrag: number }[];
  } | null;
  /** Rechnung geht an jemand anderen (z. B. Halter oder Gemeinde) */
  rechnungAnAndere?: boolean;
}

const SCHRITTE: { status: Status[]; text: string }[] = [
  { status: ['ungeprueft'], text: 'Gemeldet' },
  { status: ['angebot'], text: 'Angebot' },
  { status: ['offen'], text: 'Bestä\u00adtigt' },
  { status: ['uebernommen'], text: 'Über\u00adnommen' },
  { status: ['vor_ort', 'falle'], text: 'Vor Ort' },
  { status: ['gesichert'], text: 'Gesichert' },
  { status: ['abgeschlossen', 'abgebrochen'], text: 'Erledigt' },
];
const zeit = (iso: string) => {
  const d = new Date(String(iso).replace(/^'/, ''));
  return isNaN(d.getTime()) ? '' : d.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + ' Uhr';
};

/** Öffentliche Seite für den Auftraggeber: Stand der Bearbeitung über den persönlichen Link, ohne Konto */
export default function FallStand() {
  const { token = '' } = useParams();
  const { daten: f, setDaten, fehler, laedt, neu } = useLaden(() => api<FallStandDaten>('fall_status', { token }), [token]);

  // auf diesem Gerät merken, damit die Meldung auf der Startseite wiederzufinden ist
  useEffect(() => { if (f) eigeneMeldungMerken({ token, nummer: f.nummer, zeit: f.erstellt }); }, [f, token]);
  // solange der Einsatz läuft, jede Minute nachsehen
  useEffect(() => {
    if (!f || f.ende) return;
    const t = window.setInterval(() => void neu(), 60000);
    return () => window.clearInterval(t);
  }, [f, neu]);

  const [antwortet, setAntwortet] = useState('');
  const [antwortFehler, setAntwortFehler] = useState('');
  async function antworten(annehmen: boolean) {
    if (!annehmen && !confirm('Angebot wirklich ablehnen? Dann findet kein Einsatz statt.')) return;
    setAntwortet(annehmen ? 'ja' : 'nein'); setAntwortFehler('');
    try {
      setDaten(await api<FallStandDaten>('angebot_antwort', { token, annehmen, grund: annehmen ? '' : (prompt('Möchten Sie uns einen Grund nennen? (optional)') ?? '') }));
    } catch (e) { setAntwortFehler((e as Error).message); void neu(); } finally { setAntwortet(''); }
  }

  if (fehler) return <Seite titel="Stand Ihrer Meldung"><Fehler fehler={fehler} nochmal={neu} /></Seite>;
  if (!f) return <Seite titel="Stand Ihrer Meldung"><Laden /></Seite>;

  const erreicht = (i: number) => {
    if (f.status === 'verworfen') return i === 0;
    const jetzt = SCHRITTE.findIndex((s) => s.status.includes(f.status));
    return i <= jetzt || f.verlauf.some((v) => SCHRITTE[i].status.includes(v.status));
  };
  const r = f.rechnung;

  return (
    <Seite titel="Stand Ihrer Meldung">
      <div className="space-y-4">
        <section className="karte space-y-3 p-4">
          <p className="text-sm text-slate-500">Meldung {f.nummer} · {zeit(f.erstellt)}{f.ort ? ` · ${f.ort}` : ''}</p>
          {f.beschreibung && <p className="font-semibold">{f.beschreibung}</p>}
          <p className={klassen('rounded-xl p-3 text-lg font-bold', f.status === 'gesichert' || f.status === 'abgeschlossen' ? 'bg-green-50 text-green-800 dark:bg-green-950/40 dark:text-green-200'
            : f.status === 'verworfen' || f.status === 'abgebrochen' ? 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200' : 'bg-himmel-50 text-himmel-800 dark:bg-slate-800 dark:text-himmel-100')}>
            {f.statusText}
          </p>
          {f.status !== 'verworfen' && (
            <ol className="grid grid-cols-7 gap-1" aria-label="Fortschritt">
              {SCHRITTE.map((s, i) => (
                <li key={s.text} className="flex flex-col items-center gap-1 text-center">
                  <span className={klassen('flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold', erreicht(i) ? 'bg-green-600 text-white' : 'bg-slate-200 text-slate-500 dark:bg-slate-700')}>
                    {erreicht(i) ? <Icon name="haken" className="h-4 w-4" /> : i + 1}
                  </span>
                  <span className={klassen('break-words text-[10.5px] leading-tight', erreicht(i) ? 'font-semibold' : 'text-slate-500')}>{s.status.includes('abgebrochen') && f.status === 'abgebrochen' ? 'Abbruch' : s.text}</span>
                </li>
              ))}
            </ol>
          )}
          {!f.ende && f.status !== 'angebot' && <p className="text-xs text-slate-500">Die Seite aktualisiert sich jede Minute. Die Helfer melden sich telefonisch bei Ihnen.</p>}
          <Knopf art="leise" className="w-full" laedt={laedt} onClick={() => void neu()}><Icon name="aktualisieren" className="h-5 w-5" /> Aktualisieren</Knopf>
        </section>

        {f.angebot && (f.angebot.offen ? (
          <section className="karte space-y-3 p-4 ring-2 ring-orange-300">
            <h2 className="text-lg font-bold">Unser Angebot</h2>
            <p className="text-sm">Wir haben Ihre Meldung geprüft und den Einsatz als <b>{f.angebot.kategorie}</b> eingestuft.</p>
            <p className="rounded-xl bg-orange-50 p-3 text-center dark:bg-slate-800">
              <span className="block text-sm">Voraussichtliche Kosten</span>
              <b className="text-xl">{euro(f.angebot.von)} bis {euro(f.angebot.bis)}</b>
            </p>
            <p className="text-sm">
              Abgerechnet wird nach dem tatsächlichen Aufwand: {euro(f.angebot.saetze.stunde)} je Helfer und Stunde und die Fahrt jedes Helfers hin und zurück mit {euro(f.angebot.saetze.km)} je km
              {f.angebot.saetze.pauschale ? `, dazu ${euro(f.angebot.saetze.pauschale)} Fahrtpauschale je Helfer` : ''}{f.angebot.saetze.mwst ? `, zzgl. ${zahlDe(f.angebot.saetze.mwst)} % USt.` : ''}. Wartezeit im Stau zählt als Arbeitszeit.
              {' '}<Link to="/kosten" className="font-semibold text-himmel-700 underline dark:text-himmel-300">So setzen sich die Kosten zusammen</Link>
            </p>
            <p className="text-sm font-semibold">Erst wenn Sie das Angebot annehmen, machen sich unsere Helfer auf den Weg.</p>
            {antwortFehler && <Hinweis art="fehler">{antwortFehler}</Hinweis>}
            <Knopf className="min-h-14 w-full text-lg" laedt={antwortet === 'ja'} disabled={!!antwortet} onClick={() => void antworten(true)}><Icon name="haken" /> Angebot annehmen</Knopf>
            <Knopf art="leise" className="w-full" laedt={antwortet === 'nein'} disabled={!!antwortet} onClick={() => void antworten(false)}>Ablehnen</Knopf>
          </section>
        ) : (f.angebot.angenommen || f.angebot.abgelehnt) && (
          <section className="karte space-y-1 p-4 text-sm">
            <h2 className="font-bold">Angebot</h2>
            <p>Kategorie <b>{f.angebot.kategorie}</b>, voraussichtlich {euro(f.angebot.von)} bis {euro(f.angebot.bis)}.</p>
            <p className="text-slate-500">{f.angebot.angenommen
              ? `Angenommen ${zeit(f.angebot.angenommen)}${f.angebot.wie === 'muendlich' ? ' (telefonisch)' : ''}`
              : `Abgelehnt ${zeit(f.angebot.abgelehnt ?? '')}`}</p>
          </section>
        ))}

        <section className="karte space-y-2 p-4">
          <h2 className="font-bold">Verlauf</h2>
          <ul className="space-y-2">
            {[...f.verlauf].reverse().map((v, i) => (
              <li key={i} className="flex gap-3 text-sm">
                <span className="w-[7.5rem] shrink-0 text-slate-500">{zeit(v.zeit)}</span><span>{v.text}</span>
              </li>
            ))}
          </ul>
        </section>

        {f.kosten?.prognose && !r && !f.angebot && (
          <section className="karte space-y-1 p-4 text-sm">
            <h2 className="font-bold">Kosten</h2>
            <p>Geschätzt {euro(f.kosten.prognose.von)} bis {euro(f.kosten.prognose.bis)}. Die Rechnung erscheint hier nach dem Einsatz.</p>
            <Link to="/kosten" className="font-semibold text-himmel-700 underline dark:text-himmel-300">So setzen sich die Kosten zusammen</Link>
          </section>
        )}

        {f.rechnungAnAndere && (
          <section className="karte p-4 text-sm"><p>Die Kosten dieses Einsatzes werden nicht Ihnen in Rechnung gestellt.</p></section>
        )}

        {r && (
          <section className="karte rechnung space-y-3 bg-white p-4 text-sm text-slate-900">
            <div className="flex flex-wrap justify-between gap-2">
              <div className="whitespace-pre-line">{r.absender || r.netzwerk}</div>
              <div className="text-right"><p className="text-lg font-extrabold">Rechnung</p><p>Nr. {r.nummer}</p><p>{zeit(r.datum).replace(/,.*$/, '')}</p></div>
            </div>
            {(r.empfaenger.organisation || r.empfaenger.name) && <p>An: {[r.empfaenger.organisation, r.empfaenger.name].filter(Boolean).join(', ')}</p>}
            <ul className="divide-y divide-slate-200">
              {r.posten.map((p, i) => (
                <li key={i} className="flex justify-between gap-2 py-1">
                  <span>{p.name}<span className="block text-xs text-slate-500">{zahlDe(p.stunden)} Std.{p.stauMin ? ` + ${p.stauMin} Min. Stau` : ''} · {zahlDe(p.km)} km{r.saetze.pauschale ? ' · Pauschale' : ''}</span></span>
                  <b className="tabular-nums">{euro(p.betrag)}</b>
                </li>
              ))}
            </ul>
            {r.mwst > 0 && <p className="flex justify-between"><span>zzgl. Umsatzsteuer {zahlDe(r.saetze.mwst)} %</span><span>{euro(r.mwst)}</span></p>}
            <p className="flex justify-between border-t-2 border-slate-300 pt-1 text-base font-extrabold"><span>Gesamtbetrag</span><span>{euro(r.brutto)}</span></p>
            {r.notiz && <p className="whitespace-pre-line">{r.notiz}</p>}
            {r.fuss && <p className="whitespace-pre-line border-t border-slate-200 pt-2 text-xs text-slate-600">{r.fuss}</p>}
            <Knopf art="sekundaer" className="nicht-drucken w-full" onClick={() => window.print()}><Icon name="drucker" className="h-5 w-5" /> Drucken / als PDF speichern</Knopf>
          </section>
        )}

        <Hinweis art="warnung">Bei Gefahr für Menschen bitte sofort <a className="font-bold underline" href="tel:112">112</a> oder <a className="font-bold underline" href="tel:110">110</a> anrufen.</Hinweis>
      </div>
    </Seite>
  );
}
