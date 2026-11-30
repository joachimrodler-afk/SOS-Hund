import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnfrageFormular, LEERE_ANFRAGE, type FormularErgebnis } from '../components/AnfrageFormular';
import { Hinweis, Seite, useLaden } from '../components/ui';
import { api } from '../lib/api';
import { markdown } from '../lib/helfer';
import { eigeneMeldungMerken } from '../lib/statuslink';
import { StatusLinkBox } from '../components/StatusLink';
import { Icon } from '../components/Icon';
import { aufgabeStarten, type GeloesteAufgabe } from '../lib/aufgabe';
import type { Einstellungen } from '../lib/model';
import { useSitzung } from '../lib/sitzung';
import { istDemo } from '../config';
import type { AnfrageEingabe } from '../lib/model';

/** Nur Demo: Beispiel aus dem PLZ-Bereich 85 zum Ausprobieren */
const BEISPIEL: AnfrageEingabe = {
  dringlichkeit: 'dringend',
  beschreibung: 'Aggressiver Hund im Garten, Halterin im Krankenhaus',
  vorfall: 'Die Halterin wurde heute Morgen ins Krankenhaus gebracht. Der Hund ist allein im Garten, bellt und springt am Zaun hoch. Er hat den Paketboten angeknurrt und nach ihm geschnappt.',
  hund: {
    rasse: 'Rottweiler-Mix', groesse: 'groß', farbe: 'schwarz mit braunen Abzeichen', alter: 'ca. 5 Jahre', geschlecht: 'Rüde',
    merkmale: 'rotes Lederhalsband, kupierter Schwanz', name: 'Bruno', anzahl: 1,
    chip: '276098106543210', impfstatus: 'geimpft', bezugsperson: 'ja', bezugspersonInfo: 'Sohn der Halterin, Thomas Berger, 0171 2345987 – kann den Hund führen, ist ab 18 Uhr vor Ort',
  },
  adresse: {
    halter: 'Gisela Berger', halterTelefon: '089 3101234', halterEmail: '', strasse: 'Alexander-Pachmann-Straße 12', plz: '85716', ort: 'Unterschleißheim',
    hinweis: 'Gartentor zur Straße ist abgeschlossen, Zugang über den Nachbargarten (Nr. 14)', lat: null, lon: null,
  },
  auftraggeber: {
    name: 'Markus Nachbar', organisation: '', telefon: '0160 9876543', email: 'markus.nachbar@example.org', erreichbar: 'jederzeit, wohnt nebenan',
    strasse: 'Alexander-Pachmann-Straße 14', plz: '85716', ort: 'Unterschleißheim', istHalter: false,
  },
};

/** Öffentliche Meldung: ohne Anmeldung, landet „ungeprüft“ bei der Regionalleitung */
export default function Melden() {
  const s = useSitzung();
  const [nummer, setNummer] = useState('');
  const [token, setToken] = useState('');
  const [beispiel, setBeispiel] = useState(0);
  const einst = useLaden(() => api<Einstellungen>('einstellungen'));
  // Sicherheitsprüfung startet beim Öffnen und läuft im Hintergrund
  const aufgabe = useRef<Promise<GeloesteAufgabe> | null>(null);
  useEffect(() => {
    aufgabe.current = aufgabeStarten();
    aufgabe.current.catch(() => { /* wird beim Absenden gemeldet */ });
  }, []);

  async function senden(d: FormularErgebnis) {
    if (!aufgabe.current) aufgabe.current = aufgabeStarten();
    const geloest = await aufgabe.current;
    try {
      const r = await api<{ nummer?: string; statusToken?: string }>('melden', { ...d, aufgabe: geloest });
      if (r.statusToken) { setToken(r.statusToken); eigeneMeldungMerken({ token: r.statusToken, nummer: r.nummer ?? '', zeit: new Date().toISOString() }); }
      setNummer(r.nummer ?? ' ');
      window.scrollTo(0, 0);
    } catch (err) {
      // abgelaufen oder schon benutzt: für den nächsten Versuch eine neue Aufgabe holen
      if (/Sicherheitsprüfung|bereits gesendet/.test((err as Error).message)) aufgabe.current = aufgabeStarten();
      throw err;
    }
  }

  if (nummer) {
    return (
      <Seite titel="Danke!">
        <div className="space-y-4">
          <Hinweis art="ok">
            Ihre Meldung ist eingegangen{nummer ? <> (Nummer <b>{nummer}</b>)</> : ''}. Die Regionalleitung prüft sie und ruft Sie unter der angegebenen Telefonnummer an.
            {einst.daten?.kostenAktiv !== false ? ' Danach erhalten Sie unter Ihrem Link ein Angebot – sobald Sie es annehmen, werden die Helfer in der Nähe informiert.' : ' Danach werden die Helfer in der Nähe informiert.'}
          </Hinweis>
          {token && (
            <div className="karte space-y-2 p-4">
              <h2 className="flex items-center gap-2 font-bold"><Icon name="liste" className="h-5 w-5 text-himmel-600" /> Stand Ihrer Meldung</h2>
              <p className="text-sm">Unter diesem persönlichen Link sehen Sie jederzeit, wie weit die Bearbeitung ist. Bitte speichern oder an sich selbst schicken – wer den Link hat, sieht den Stand.</p>
              <StatusLinkBox token={token} nummer={nummer} />
              <Link to={`/stand/${token}`} className="block text-center text-sm font-semibold text-himmel-700 underline dark:text-himmel-300">Stand jetzt ansehen</Link>
            </div>
          )}
          <Hinweis art="warnung">Bitte halten Sie Abstand zum Hund und versuchen Sie nicht, ihn selbst einzufangen. Bei Gefahr für Menschen: <a className="font-bold underline" href="tel:112">112</a>.</Hinweis>
          <Link to="/" className="block text-center font-semibold text-himmel-700 underline dark:text-himmel-300">Zur Startseite</Link>
        </div>
      </Seite>
    );
  }

  return (
    <Seite titel="Hund melden">
      <div className="space-y-4">
        {s && <Hinweis>Du bist angemeldet. <Link to="/anfragen/neu" className="font-semibold underline">Als Anfrage anlegen</Link> – dann werden die Helfer sofort benachrichtigt.</Hinweis>}
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Je genauer Ihre Angaben, desto schneller kann geholfen werden. Pflichtfelder sind mit * markiert.
          Die Meldung wird geprüft und dann an die Helfer in Ihrer Region weitergegeben.
        </p>
        {einst.daten?.meldenAktiv === false ? (
          <div className="space-y-3">
            <Hinweis art="warnung">Das Meldeformular ist gerade abgeschaltet. Bei Gefahr für Menschen bitte sofort den Notruf wählen.</Hinweis>
            <div className="flex gap-3">
              <a href="tel:112" className="flex-1 rounded-2xl bg-sos-rot py-4 text-center text-2xl font-bold text-white">112</a>
              <a href="tel:110" className="flex-1 rounded-2xl bg-himmel-800 py-4 text-center text-2xl font-bold text-white">110</a>
            </div>
            {einst.daten.notfall && <div className="karte md p-4" dangerouslySetInnerHTML={{ __html: markdown(einst.daten.notfall) }} />}
          </div>
        ) : (
          <>
          {istDemo && (
            <div className="flex items-center gap-2 rounded-xl bg-sonne/30 p-3 text-sm">
              <span className="flex-1">Demo: Formular mit einem Beispiel aus dem PLZ-Bereich 85 füllen.</span>
              <button type="button" onClick={() => setBeispiel((n) => n + 1)} className="min-h-11 shrink-0 rounded-xl bg-white px-3 font-semibold text-himmel-800 ring-1 ring-himmel-200 dark:bg-slate-800 dark:text-himmel-100">Beispiel einfügen</button>
            </div>
          )}
          <AnfrageFormular key={beispiel} start={beispiel ? BEISPIEL : LEERE_ANFRAGE} oeffentlich kosten={einst.daten ?? { kostenAktiv: true }} knopf="Meldung absenden" senden={senden} />
          </>
        )}
        <p className="text-center text-xs text-slate-500"><Link to="/info#datenschutz" className="underline">Datenschutzhinweis</Link></p>
      </div>
    </Seite>
  );
}
