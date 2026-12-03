import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { NurAngemeldet } from '../components/Anmelden';
import { AnfrageFormular, LEERE_ANFRAGE } from '../components/AnfrageFormular';
import { Hinweis, Knopf, Laden, Seite, useLaden } from '../components/ui';
import { api } from '../lib/api';
import { istLeitung, type AnfrageEingabe, type Einstellungen, type Mitglied } from '../lib/model';
import { klassen } from '../lib/helfer';
import { useSitzung } from '../lib/sitzung';
import { istDemo } from '../config';
import { StatusLinkBox } from '../components/StatusLink';
import { eigeneMeldungMerken } from '../lib/statuslink';

/** Nur Demo: Musterbeispiel einer Behördenbeauftragung aus dem PLZ-Bereich 85 (Auftraggeber bleibt das eigene Konto) */
const BEISPIEL_BEHOERDE: Omit<AnfrageEingabe, 'auftraggeber'> & { auftraggeber: Partial<AnfrageEingabe['auftraggeber']> } = {
  dringlichkeit: 'akut',
  beschreibung: 'Sicherstellung nach Beißvorfall – Hund auf Grundstück, Halter in Gewahrsam',
  vorfall: 'Der Hund hat heute gegen 9 Uhr einen Spaziergänger gebissen (leicht verletzt, ärztlich versorgt). Der Halter wurde in Gewahrsam genommen. '
    + 'Der Hund läuft frei auf dem umzäunten Grundstück und verteidigt es. Anordnung der Sicherstellung durch das Veterinäramt, Unterbringung im Tierheim.',
  hund: {
    rasse: 'American-Staffordshire-Mix', groesse: 'mittel', farbe: 'gestromt', alter: 'ca. 3 Jahre', geschlecht: 'Rüde',
    merkmale: 'kein Halsband, Narbe am linken Ohr', name: 'Tyson', anzahl: 1,
    chip: '', impfstatus: 'unbekannt', bezugsperson: 'nein', bezugspersonInfo: '',
  },
  adresse: {
    halter: 'Klaus Bauer', halterTelefon: '', halterEmail: '', strasse: 'Haindlfinger Straße 22', plz: '85354', ort: 'Freising',
    hinweis: 'Streife der PI Freising wartet am Hoftor; Schlüssel liegt bei der Polizei', lat: null, lon: null,
  },
  auftraggeber: {
    erreichbar: 'Mo–Fr 7:30–16 Uhr, sonst über die Bereitschaft',
    aktenzeichen: 'VA-2026-1184',
    ansprechpartner: 'PHM Huber, PI Freising, 0170 1112233',
    strasse: 'Landshuter Straße 31', plz: '85356', ort: 'Freising',
  },
};

function Inhalt() {
  const s = useSitzung()!;
  const nav = useNavigate();
  const ich = useLaden(() => api<Mitglied>('ich'), [s.token]);
  const einst = useLaden(() => api<Einstellungen>('einstellungen'));
  const [beispiel, setBeispiel] = useState(0);
  const [beauftragung, setBeauftragung] = useState<'angebot' | 'sofort'>('angebot');
  const [helferZahl, setHelferZahl] = useState(2);
  const [ergebnis, setErgebnis] = useState<{ id: string; nummer: string; region: string; benachrichtigt: number; status?: string; statusToken?: string } | null>(null);

  if (ergebnis) {
    return (
      <div className="space-y-3">
        <Hinweis art="ok">
          Anfrage <b>{ergebnis.nummer}</b> ist angelegt.{' '}
          {!ergebnis.region ? 'Die PLZ gehört zu keiner Region – die Admins wurden informiert und ordnen sie zu.'
            : ergebnis.status === 'ungeprueft' && s.rolle !== 'behoerde' ? 'Die Regionalleitung prüft sie zuerst – erst nach der Freigabe bekommen die Helfer eine Push-Nachricht.'
            : ergebnis.status === 'ungeprueft' && beauftragung === 'sofort' ? 'Die Regionalleitung prüft sie und setzt sich mit Ihnen in Verbindung. Danach werden die Helfer sofort informiert – abgerechnet wird nach Aufwand.'
            : ergebnis.status === 'ungeprueft' ? 'Die Regionalleitung prüft sie und setzt sich mit Ihnen in Verbindung. Danach erhalten Sie unter Ihrem Link (und per E-Mail) ein unverbindliches Angebot – sobald Sie es annehmen, werden die Helfer informiert.'
            : `${ergebnis.benachrichtigt} Helfer in der Region wurden benachrichtigt.`}
        </Hinweis>
        {ergebnis.statusToken && ergebnis.status === 'ungeprueft' && s.rolle === 'behoerde' && (
          <div className="karte space-y-2 p-4">
            <h2 className="font-bold">Stand und Angebot</h2>
            <p className="text-sm">Unter diesem Link sehen Sie den Stand, nehmen das Angebot an und finden später die Rechnung. Er ist auch in der Anfrage zu finden.</p>
            <StatusLinkBox token={ergebnis.statusToken} nummer={ergebnis.nummer} />
          </div>
        )}
        <Knopf className="w-full" onClick={() => nav(`/anfragen/${ergebnis.id}`, { replace: true })}>Zur Anfrage</Knopf>
        <Link to="/anfragen" className="block text-center font-semibold underline">Alle Anfragen</Link>
      </div>
    );
  }
  if (ich.laedt && !ich.daten) return <Laden />;

  const m = ich.daten;
  const start: AnfrageEingabe = s.rolle === 'behoerde' && m
    ? { ...LEERE_ANFRAGE, auftraggeber: { name: `${m.vorname} ${m.nachname}`, organisation: m.organisation, telefon: m.telefon, email: m.email, erreichbar: '' } }
    : LEERE_ANFRAGE;
  const mitBeispiel = istDemo && s.rolle === 'behoerde';
  const startWert: AnfrageEingabe = mitBeispiel && beispiel
    ? { ...BEISPIEL_BEHOERDE, auftraggeber: { ...start.auftraggeber, ...BEISPIEL_BEHOERDE.auftraggeber } }
    : start;
  return (
    <div className="space-y-4">
      {mitBeispiel && (
        <div className="flex items-center gap-2 rounded-xl bg-sonne/30 p-3 text-sm">
          <span className="flex-1">Demo: Formular mit einem Musterbeispiel aus dem PLZ-Bereich 85 füllen.</span>
          <button type="button" onClick={() => setBeispiel((n) => n + 1)} className="min-h-11 shrink-0 rounded-xl bg-white px-3 font-semibold text-himmel-800 ring-1 ring-himmel-200 dark:bg-slate-800 dark:text-himmel-100">Beispiel einfügen</button>
        </div>
      )}
      <p className="text-sm text-slate-600 dark:text-slate-300">
        {s.rolle === 'behoerde'
          ? 'Die Anfrage wird über die PLZ der Regionalleitung zugeteilt. Sie prüft sie und setzt sich mit Ihnen in Verbindung. Die Rechnung geht an Ihre Behörde.'
          : istLeitung(s)
            ? 'Die Anfrage wird über die PLZ einer Region zugeordnet. Legen Sie sie in Ihrer Region an, ist sie sofort ein Auftrag und alle einsatzbereiten Helfer dort bekommen eine Push-Nachricht (ohne Adresse).'
            : 'Die Regionalleitung prüft deine Anfrage zuerst – erst nach der Freigabe bekommen die Helfer eine Push-Nachricht. Trage als Auftraggeber die Person oder Stelle ein, die den Einsatz beauftragt; die Leitung schickt ihr bei Bedarf ein Angebot.'}
      </p>
      {s.rolle === 'behoerde' && (
        <div className="karte space-y-2 p-4" role="radiogroup" aria-label="Beauftragung">
          <p className="font-semibold">Wie möchten Sie beauftragen?</p>
          {([['angebot', 'Angebot gewünscht', 'Sie erhalten nach der Prüfung ein unverbindliches Angebot. Erst nach Ihrer Annahme werden die Helfer informiert.'],
            ['sofort', 'Sofort beauftragen (Kosten nach Aufwand)', 'Nach der Prüfung durch die Regionalleitung werden die Helfer sofort informiert. Abgerechnet wird nach Aufwand.']] as const).map(([id, titel, text]) => (
            <button key={id} type="button" role="radio" aria-checked={beauftragung === id} onClick={() => setBeauftragung(id)}
              className={klassen('block w-full rounded-xl p-3 text-left ring-1', beauftragung === id ? 'bg-himmel-600 text-white ring-himmel-600' : 'bg-white ring-himmel-200 dark:bg-slate-900 dark:ring-slate-600')}>
              <b>{titel}</b><span className={klassen('block text-sm', beauftragung === id ? 'text-himmel-50' : 'text-slate-500')}>{text}</span>
            </button>
          ))}
        </div>
      )}
      {istLeitung(s) && (
        <div className="karte space-y-1 p-4">
          <p className="font-semibold">Benötigte Helfer</p>
          <div className="grid grid-cols-5 gap-1" role="radiogroup" aria-label="Benötigte Helfer">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" role="radio" aria-checked={helferZahl === n} onClick={() => setHelferZahl(n)}
                className={klassen('min-h-11 rounded-xl text-lg font-bold ring-1', helferZahl === n ? 'bg-himmel-600 text-white ring-himmel-600' : 'bg-white ring-himmel-200 dark:bg-slate-900 dark:ring-slate-600')}>{n}</button>
            ))}
          </div>
          <p className="text-xs text-slate-500">Gilt, wenn die Anfrage in Ihrer Region liegt. Ist das Team vollständig, ist „Ich helfe mit“ gesperrt.</p>
        </div>
      )}
      <AnfrageFormular key={beispiel} start={startWert} behoerde={s.rolle === 'behoerde'} kosten={s.rolle === 'behoerde' ? einst.daten ?? { kostenAktiv: true } : null} knopf="Anfrage senden" senden={async (d) => {
        const r = await api<{ id: string; nummer: string; region: string; benachrichtigt: number; status?: string; statusToken?: string }>('anfrage_anlegen', { ...d, ...(s.rolle === 'behoerde' ? { beauftragung } : {}), ...(istLeitung(s) ? { helferBenoetigt: helferZahl } : {}) });
        setErgebnis(r);
        if (r.statusToken) eigeneMeldungMerken({ token: r.statusToken, nummer: r.nummer, zeit: new Date().toISOString() });
        window.scrollTo(0, 0);
      }} />
    </div>
  );
}

export default function AnfrageNeu() {
  return (
    <Seite titel="Neue Anfrage">
      <NurAngemeldet text="Bitte anmelden, um eine Anfrage anzulegen. Ohne Zugang können Sie einen Hund unter „Melden“ melden.">
        <Inhalt />
      </NurAngemeldet>
    </Seite>
  );
}
