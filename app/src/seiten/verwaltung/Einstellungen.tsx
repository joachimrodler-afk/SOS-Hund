import { useState } from 'react';
import { NurAngemeldet } from '../../components/Anmelden';
import { Fehler, Feld, Hinweis, Knopf, Laden, Schalter, Seite, useLaden } from '../../components/ui';
import { api, merke } from '../../lib/api';
import type { Einstellungen } from '../../lib/model';
import { euro, prognose } from '../../lib/kosten';

/** Zahl im Eingabefeld: Komma statt Punkt anzeigen, Eingabe bleibt Text bis zum Speichern */
const zahl = (v: unknown) => (v === undefined || v === null ? '' : typeof v === 'number' ? String(v).replace('.', ',') : String(v));

function Inhalt() {
  const { daten, setDaten, fehler, neu } = useLaden(() => api<Einstellungen>('einstellungen'));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [laedt, setLaedt] = useState(false);
  if (fehler) return <Fehler fehler={fehler} nochmal={neu} />;
  if (!daten) return <Laden />;
  const e = daten;
  const setze = (x: Partial<Einstellungen>) => setDaten({ ...e, ...x });

  async function speichern(ev: React.FormEvent) {
    ev.preventDefault();
    setLaedt(true); setMsg(null);
    try {
      const r = await api<Einstellungen>('einstellungen_speichern', { ...e });
      setDaten(r);
      merke('einstellungen', r);
      setMsg({ ok: true, text: 'Gespeichert.' });
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    } finally {
      setLaedt(false);
    }
  }

  return (
    <form onSubmit={speichern} className="space-y-4">
      <div className="karte space-y-3 p-4">
        <h2 className="font-bold">Texte (öffentlich)</h2>
        <Feld label="Name des Netzwerks"><input className="eingabe" value={e.netzwerkName} onChange={(x) => setze({ netzwerkName: x.target.value })} /></Feld>
        <Feld label="Info-Seite" hilfe="Markdown: ## Überschrift, - Liste, **fett**, [Text](https://…)">
          <textarea className="eingabe min-h-48 font-mono text-sm" value={e.info} onChange={(x) => setze({ info: x.target.value })} />
        </Feld>
        <Feld label="Notfall-Kontakte" hilfe="z. B. - **Tierheim:** [089 123](tel:089123)">
          <textarea className="eingabe min-h-24 font-mono text-sm" value={e.notfall} onChange={(x) => setze({ notfall: x.target.value })} />
        </Feld>
        <Feld label="Datenschutzhinweis">
          <textarea className="eingabe min-h-28 text-sm" value={e.datenschutz} onChange={(x) => setze({ datenschutz: x.target.value })} />
        </Feld>
      </div>
      <div className="karte space-y-3 p-4">
        <h2 className="font-bold">Öffentliches Meldeformular</h2>
        <div className="-mx-4 border-y border-himmel-100 dark:border-slate-700">
          <Schalter an={e.meldenAktiv !== false} onChange={(v) => setze({ meldenAktiv: v })} label="„Hund melden“ ohne Anmeldung erlauben"
            text="Notschalter bei Missbrauch: aus = statt des Formulars erscheinen Notruf und Notfall-Kontakte" />
        </div>
        <Feld label="Gesperrte Telefonnummern" hilfe="Eine Nummer pro Zeile. Meldungen von diesen Nummern werden still verworfen. Beim Verwerfen einer Meldung kann die Regionalleitung Nummern hier eintragen lassen.">
          <textarea className="eingabe min-h-24 font-mono text-sm" value={(e.gesperrteNummern ?? []).join('\n')}
            onChange={(x) => setze({ gesperrteNummern: x.target.value.split('\n') })} placeholder="z. B. 01511234567" />
        </Feld>
        <p className="text-xs text-slate-500">Immer aktiv: unsichtbare Rechenaufgabe gegen Bots, PLZ muss zu einer Region gehören, höchstens 3 Meldungen je Telefonnummer in 6 Stunden, gleiche Meldungen werden abgewiesen, Push an die Regionalleitung höchstens alle 10 Minuten.</p>
      </div>
      <div className="karte space-y-3 p-4">
        <h2 className="font-bold">Ampelsystem</h2>
        <Feld label="Link zum Dokument „Ampelsystem und Planung“" hilfe="Erscheint bei der Ampel (Prüfen, Fall, Einsatzplanung). Das Dokument muss für Regionalleiter und Helfer freigegeben sein, z. B. in Google Drive „Jeder mit dem Link: Betrachter“.">
          <input className="eingabe" type="url" value={e.ampelLink ?? ''} onChange={(x) => setze({ ampelLink: x.target.value })} placeholder="https://…" />
        </Feld>
      </div>
      <div className="karte space-y-3 p-4">
        <h2 className="font-bold">Kosten & Rechnung</h2>
        <div className="-mx-4 border-y border-himmel-100 dark:border-slate-700">
          <Schalter an={e.kostenAktiv !== false} onChange={(v) => setze({ kostenAktiv: v })} label="Einsätze sind kostenpflichtig"
            text="Melder und Behörden sehen vor dem Absenden die geschätzten Kosten und müssen sie bestätigen" />
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Feld label="€ je Helfer und Stunde"><input className="eingabe" inputMode="decimal" value={zahl(e.kostenStunde)} onChange={(x) => setze({ kostenStunde: x.target.value as unknown as number })} /></Feld>
          <Feld label="€ je km"><input className="eingabe" inputMode="decimal" value={zahl(e.kostenKm)} onChange={(x) => setze({ kostenKm: x.target.value as unknown as number })} /></Feld>
          <Feld label="Pauschale je Helfer"><input className="eingabe" inputMode="decimal" value={zahl(e.kostenPauschale)} onChange={(x) => setze({ kostenPauschale: x.target.value as unknown as number })} /></Feld>
        </div>
        <p className="text-sm font-semibold">Schätzung beim Melden</p>
        <div className="grid grid-cols-3 gap-3">
          <Feld label="Stunden von–bis">
            <div className="flex gap-1"><input className="eingabe" inputMode="decimal" value={zahl(e.kostenStundenMin)} onChange={(x) => setze({ kostenStundenMin: x.target.value as unknown as number })} aria-label="Stunden von" />
            <input className="eingabe" inputMode="decimal" value={zahl(e.kostenStundenMax)} onChange={(x) => setze({ kostenStundenMax: x.target.value as unknown as number })} aria-label="Stunden bis" /></div>
          </Feld>
          <Feld label="Helfer von–bis">
            <div className="flex gap-1"><input className="eingabe" inputMode="numeric" value={zahl(e.kostenHelferMin)} onChange={(x) => setze({ kostenHelferMin: x.target.value as unknown as number })} aria-label="Helfer von" />
            <input className="eingabe" inputMode="numeric" value={zahl(e.kostenHelferMax)} onChange={(x) => setze({ kostenHelferMax: x.target.value as unknown as number })} aria-label="Helfer bis" /></div>
          </Feld>
          <Feld label="km einfach je Helfer"><input className="eingabe" inputMode="decimal" value={zahl(e.kostenKmSchaetzung)} onChange={(x) => setze({ kostenKmSchaetzung: x.target.value as unknown as number })} /></Feld>
        </div>
        <p className="rounded-xl bg-himmel-50 p-2 text-sm dark:bg-slate-800">Ergibt beim Melden: <b>{euro(prognose(e).von)} bis {euro(prognose(e).bis)}</b></p>
        <p className="text-sm font-semibold">Angebot nach der Prüfung (€ von–bis je Kategorie)</p>
        <p className="text-xs text-slate-500">Die Regionalleitung stuft öffentliche Meldungen beim Prüfen ein. Der Melder bekommt den Rahmen der Kategorie als Angebot und muss es annehmen, bevor die Helfer benachrichtigt werden.</p>
        <div className="grid grid-cols-3 gap-3">
          {([['einfach', 'katEinfachVon', 'katEinfachBis'], ['mittel', 'katMittelVon', 'katMittelBis'], ['schwer', 'katSchwerVon', 'katSchwerBis']] as const).map(([t, v, b]) => (
            <Feld key={t} label={t}>
              <div className="flex gap-1"><input className="eingabe" inputMode="decimal" value={zahl(e[v])} onChange={(x) => setze({ [v]: x.target.value as unknown as number })} aria-label={`${t} von`} />
              <input className="eingabe" inputMode="decimal" value={zahl(e[b])} onChange={(x) => setze({ [b]: x.target.value as unknown as number })} aria-label={`${t} bis`} /></div>
            </Feld>
          ))}
        </div>
        <Feld label="Eigener Text auf der Seite „Kosten“" hilfe="Erscheint über den Sätzen und Beispielen, z. B. Zahlungsweise, Ermäßigungen, Hinweise für Behörden">
          <textarea className="eingabe min-h-24 text-sm" value={e.kostenText ?? ''} onChange={(x) => setze({ kostenText: x.target.value })} maxLength={4000} />
        </Feld>
        <a href="#/kosten" target="_blank" rel="noopener" className="inline-flex items-center gap-1 text-sm font-semibold underline">Seite „Kosten“ ansehen</a>
        <Feld label="Rechnung: Absender" hilfe="Name und Anschrift des Netzwerks, mehrzeilig">
          <textarea className="eingabe min-h-24 text-sm" value={e.rechnungAbsender ?? ''} onChange={(x) => setze({ rechnungAbsender: x.target.value })} placeholder={'SOS Hund e.V.\nMusterstraße 1\n85737 Ismaning'} />
        </Feld>
        <Feld label="Rechnung: Fußzeile" hilfe="Bankverbindung, Steuernummer, Zahlungsziel">
          <textarea className="eingabe min-h-20 text-sm" value={e.rechnungFuss ?? ''} onChange={(x) => setze({ rechnungFuss: x.target.value })} placeholder={'Bitte zahlen Sie innerhalb von 14 Tagen.\nIBAN DE00 0000 0000 0000 0000 00'} />
        </Feld>
        <Feld label="Umsatzsteuer in %" hilfe="0 = ohne Umsatzsteuer (z. B. Kleinunternehmer oder steuerbefreiter Verein – bitte mit dem Steuerberater klären)">
          <input className="eingabe" inputMode="decimal" value={zahl(e.rechnungMwst)} onChange={(x) => setze({ rechnungMwst: x.target.value as unknown as number })} />
        </Feld>
      </div>
      <div className="karte space-y-3 p-4">
        <h2 className="font-bold">Eskalation</h2>
        <div className="-mx-4 border-y border-himmel-100 dark:border-slate-700">
          <Schalter an={!!e.eskalationAktiv} onChange={(v) => setze({ eskalationAktiv: v })} label="Nachbarregionen benachrichtigen" text="wenn eine Anfrage nicht rechtzeitig übernommen wird" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Feld label="nach Minuten (normal/dringend)"><input className="eingabe" type="number" min={5} max={720} value={e.eskalationMin} onChange={(x) => setze({ eskalationMin: Number(x.target.value) })} /></Feld>
          <Feld label="nach Minuten (akut)"><input className="eingabe" type="number" min={5} max={720} value={e.eskalationAkutMin} onChange={(x) => setze({ eskalationAkutMin: Number(x.target.value) })} /></Feld>
        </div>
        <p className="text-xs text-slate-500">Gezählt ab „offen seit“ (Freigabe, Annahme des Angebots oder Rückgabe). Geprüft wird alle 5 Minuten. Die Regionalleitung wird zusätzlich informiert.</p>
        <h3 className="pt-2 text-sm font-bold">Zweite Stufe: niemand übernimmt</h3>
        <p className="text-xs text-slate-500">Auch nach der Weitergabe an die Nachbarregionen nicht übernommen: dringende Nachricht an Regionalleitung und Admins („bitte Melder anrufen“).</p>
        <div className="grid grid-cols-2 gap-3">
          <ZahlFeld label="nach Minuten (normal/dringend)" k="alarmMin" e={e} setze={setze} />
          <ZahlFeld label="nach Minuten (akut)" k="alarmAkutMin" e={e} setze={setze} />
        </div>
      </div>
      <div className="karte space-y-3 p-4">
        <h2 className="font-bold">Leitung, Angebote und Team</h2>
        <p className="text-xs text-slate-500">Ungeprüfte Meldungen gehen zuerst an die Hauptleitung der Region. Reagiert niemand, folgt eine Erinnerung an alle Regionalleiter (Stellvertretung), nach derselben Zeit an die Admins.</p>
        <div className="grid grid-cols-2 gap-3">
          <ZahlFeld label="Leitung: Minuten (normal/dringend)" k="leitungStufeMin" e={e} setze={setze} />
          <ZahlFeld label="Leitung: Minuten (akut)" k="leitungStufeAkutMin" e={e} setze={setze} />
          <ZahlFeld label="Angebot: Hinweis nach Stunden" k="angebotErinnerungStd" e={e} setze={setze} />
          <ZahlFeld label="Angebot: verfällt nach Stunden" k="angebotVerfallStd" e={e} setze={setze} />
          <ZahlFeld label="Team unvollständig: nachfragen nach Min. (normal)" k="helferNachfrageMin" e={e} setze={setze} />
          <ZahlFeld label="… (akut)" k="helferNachfrageAkutMin" e={e} setze={setze} />
          <ZahlFeld label="Rückgabe: Mithelfer können übernehmen (Min.)" k="rueckgabeMin" e={e} setze={setze} />
        </div>
      </div>
      <div className="karte space-y-3 p-4">
        <h2 className="font-bold">Datenschutz & Auftraggeber</h2>
        <Feld label="Anonymisieren nach (Monaten)" hilfe="Abgeschlossene Anfragen: Namen, Adressen, Telefonnummern und Notizen werden gelöscht, Hund, Ort und Datum bleiben für die Statistik. Fälle mit offener Abrechnung warten, bis die Rechnung erstellt ist; Rechnungsnummer, Betrag und Datum bleiben erhalten.">
          <input className="eingabe" type="number" min={1} max={120} value={e.anonymMonate} onChange={(x) => setze({ anonymMonate: Number(x.target.value) })} />
        </Feld>
        <div className="-mx-4 border-t border-himmel-100 dark:border-slate-700">
          <Schalter an={!!e.auftraggeberMail} onChange={(v) => setze({ auftraggeberMail: v })} label="Auftraggeber per E-Mail informieren" text="wenn jemand die Anfrage übernimmt (nur wenn eine E-Mail angegeben ist)" />
        </div>
      </div>
      {msg && <Hinweis art={msg.ok ? 'ok' : 'fehler'}>{msg.text}</Hinweis>}
      <Knopf type="submit" className="w-full" laedt={laedt}>Speichern</Knopf>
    </form>
  );
}

export default function EinstellungenSeite() {
  return (
    <Seite titel="Einstellungen">
      <NurAngemeldet rollen={['admin']}><Inhalt /></NurAngemeldet>
    </Seite>
  );
}

type ZeitSchluessel = 'alarmMin' | 'alarmAkutMin' | 'leitungStufeMin' | 'leitungStufeAkutMin' | 'angebotErinnerungStd' | 'angebotVerfallStd' | 'helferNachfrageMin' | 'helferNachfrageAkutMin' | 'rueckgabeMin';
function ZahlFeld({ label, k, e, setze }: { label: string; k: ZeitSchluessel; e: Partial<Einstellungen>; setze: (x: Partial<Einstellungen>) => void }) {
  return <Feld label={label}><input className="eingabe" type="number" min={1} max={10000} value={e[k] ?? ''} onChange={(x) => setze({ [k]: Number(x.target.value) })} /></Feld>;
}
