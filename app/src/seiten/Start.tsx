import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { Fehler, Laden, Schalter, useLaden } from '../components/ui';
import { AnfrageZeile } from '../components/Anfrage';
import { config } from '../config';
import { ApiFehler, api, erinnere, merke } from '../lib/api';
import { klassen, markdown } from '../lib/helfer';
import { ROLLEN_NAME, istAufnahme, istHelfer, istLeitung, type AnfrageKurz, type StartDaten } from '../lib/model';
import { useSitzung } from '../lib/sitzung';
import { pushAuffrischen } from '../lib/push';
import { TierheimPflege } from '../components/Tierheime';
import { eigeneMeldungEntfernen, eigeneMeldungErledigt, eigeneMeldungen, lesen as alleGemerkten } from '../lib/statuslink';

function Kachel({ zu, zahl, text, rot }: { zu: string; zahl: number; text: string; rot?: boolean }) {
  return (
    <Link to={zu} className={klassen('karte flex flex-col items-center justify-center p-3 text-center',
      rot && zahl > 0 && 'bg-sos-rot text-white ring-sos-rot dark:bg-sos-rot')}>
      <span className="text-3xl font-extrabold tabular-nums">{zahl}</span>
      <span className={klassen('text-xs font-semibold', !(rot && zahl > 0) && 'text-slate-500')}>{text}</span>
    </Link>
  );
}

/** Ansicht für angemeldete Zugänge: Zahlen, Verfügbarkeit, offene Anfragen */
function Angemeldet({ d, neu }: { d: StartDaten; neu: () => void }) {
  const s = useSitzung()!;
  const [verfuegbar, setVerfuegbar] = useState(d.verfuegbar !== false);
  const liste = useLaden(() => api<AnfrageKurz[]>('anfragen_liste', { filter: 'aktiv' }), [s.token]);
  useEffect(() => { void pushAuffrischen().catch(() => undefined); }, []);

  async function setzeVerfuegbar(v: boolean) {
    setVerfuegbar(v);
    await api('profil_speichern', { verfuegbar: v }).catch(() => setVerfuegbar(!v));
    neu();
  }

  const offene = (liste.daten ?? []).filter((a) => istAufnahme(s.rolle) || a.status === 'offen' || a.status === 'ungeprueft' || a.status === 'angebot');
  const meine = (liste.daten ?? []).filter((a) => a.meine && a.status !== 'offen');
  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm text-slate-500">Hallo</p>
        <h1 className="text-2xl font-bold">{s.name.split(' ')[0]}</h1>
        <p className="text-sm text-slate-500">{ROLLEN_NAME[s.rolle]}{s.organisation ? ` · ${s.organisation}` : ''}</p>
      </div>

      {istAufnahme(s.rolle) && d.tierheim && <TierheimPflege start={d.tierheim} />}

      {!istAufnahme(s.rolle) && <div className={klassen('grid gap-2', istLeitung(s) ? 'grid-cols-3' : 'grid-cols-2')}>
        <Kachel zu="/anfragen?zeige=offen" zahl={d.offen ?? 0} text="offen" rot />
        <Kachel zu="/anfragen?zeige=meine" zahl={d.meine ?? 0} text={s.rolle === 'behoerde' ? 'meine laufenden' : 'meine Einsätze'} />
        {istLeitung(s) && <Kachel zu="/anfragen?zeige=pruefen" zahl={d.ungeprueft ?? 0} text="zu prüfen" rot />}
      </div>}

      {istHelfer(s) && (
        <div className="karte overflow-hidden">
          <Schalter an={verfuegbar} onChange={setzeVerfuegbar} label={verfuegbar ? 'Ich bin einsatzbereit' : 'Ich bin gerade nicht verfügbar'}
            text={verfuegbar ? 'Du bekommst Push-Nachrichten zu neuen Anfragen.' : 'Keine Push-Nachrichten zu neuen Anfragen (z. B. Urlaub).'} />
        </div>
      )}

      {s.rolle === 'behoerde' && (
        <div className="space-y-2">
          <Link to="/anfragen/neu" className="flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-sos-rot text-lg font-bold text-white shadow">
            <Icon name="plus" /> Neue Anfrage stellen
          </Link>
          <Link to="/export" className="karte flex min-h-12 items-center justify-center gap-2 font-semibold"><Icon name="download" className="h-5 w-5" /> Export (CSV / PDF)</Link>
        </div>
      )}

      <section className="space-y-2">
        <h2 className="flex items-center justify-between font-bold">
          <span>{istAufnahme(s.rolle) ? 'Hunde, die zu Ihnen kommen' : 'Offene Anfragen'}</span>
          <Link to="/anfragen" className="text-sm font-semibold text-himmel-700 dark:text-himmel-300">Alle & Karte</Link>
        </h2>
        {liste.laedt && !liste.daten ? <Laden /> : liste.fehler ? <Fehler fehler={liste.fehler} nochmal={liste.neu} /> : offene.length ? (
          offene.slice(0, 5).map((a) => <AnfrageZeile key={a.id} a={a} />)
        ) : (
          <p className="karte p-4 text-center text-sm text-slate-500">{istAufnahme(s.rolle) ? 'Gerade ist kein Hund zu Ihnen unterwegs.' : 'Gerade keine offenen Anfragen in deinen Regionen. 🐾'}</p>
        )}
      </section>

      {(d.angabenFehlen ?? []).map((a) => (
        <Link key={a.id} to={`/anfragen/${a.id}`} className="karte flex items-center gap-3 p-4 ring-2 ring-sonne">
          <Icon name="uhr" className="h-6 w-6 shrink-0 text-sos-rot" />
          <span className="flex-1"><b>Zeit und km eintragen</b><span className="block text-sm text-slate-500">{a.nummer}: {a.beschreibung}</span></span>
          <Icon name="rechts" className="h-5 w-5 text-slate-400" />
        </Link>
      ))}

      {!istAufnahme(s.rolle) && meine.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-bold">Meine laufenden Anfragen</h2>
          {meine.map((a) => <AnfrageZeile key={a.id} a={a} />)}
        </section>
      )}
    </div>
  );
}

/** Öffentliche Startseite */
function Oeffentlich({ d }: { d: StartDaten | null }) {
  const [behoerde, setBehoerde] = useState(false);
  return (
    <div className="space-y-4">
      <div className="karte overflow-hidden">
        <div className="wolken flex items-center gap-4 p-5 text-white">
          <img src="icons/logo-gross.png" alt="Logo Netzwerk Hundesicherung" className="h-24 w-24 shrink-0 rounded-full bg-white shadow-lg ring-4 ring-white/80" />
          <div>
            <h1 className="text-2xl font-extrabold">{d?.einstellungen.netzwerkName ?? config.name}</h1>
            <p className="opacity-90">{config.untertitel}</p>
          </div>
        </div>
        <div className="space-y-3 p-4">
          <p className="font-semibold">Wer meldet?</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Link to="/melden" className="flex min-h-24 flex-col items-center justify-center gap-1 rounded-2xl bg-sos-rot p-4 text-center text-white shadow">
              <span className="flex items-center gap-2 text-lg font-bold"><Icon name="notfall" /> Ich bin Privatperson</span>
              <span className="text-sm opacity-90">Auffälligen, entlaufenen oder herrenlosen Hund melden</span>
            </Link>
            <button type="button" onClick={() => setBehoerde(!behoerde)} aria-expanded={behoerde}
              className="flex min-h-24 flex-col items-center justify-center gap-1 rounded-2xl bg-himmel-700 p-4 text-center text-white shadow">
              <span className="flex items-center gap-2 text-lg font-bold"><Icon name="schloss" /> Ich bin eine Behörde</span>
              <span className="text-sm opacity-90">Ordnungsamt, Veterinäramt, Polizei</span>
            </button>
          </div>
          {behoerde && (
            <div className="space-y-2 rounded-2xl bg-himmel-50 p-4 text-sm ring-1 ring-himmel-200 dark:bg-slate-800 dark:ring-slate-600">
              <p>Behörden melden Fälle über einen <b>eigenen Zugang</b>. Dort gibt es ein Formular mit Aktenzeichen und Ansprechpartner, und Sie sehen den Stand Ihrer Fälle.</p>
              <div className="grid grid-cols-2 gap-2">
                <Link to="/konto" className="karte flex min-h-12 items-center justify-center gap-2 p-2 font-semibold"><Icon name="schloss" className="h-5 w-5" /> Anmelden</Link>
                <Link to="/einladung" className="karte flex min-h-12 items-center justify-center gap-2 p-2 font-semibold"><Icon name="einladung" className="h-5 w-5" /> Zugang mit Code</Link>
              </div>
              <p className="text-slate-500">Noch keinen Zugang? Die Regionalleitung legt ihn an. Im Notfall können Sie auch ohne Zugang <Link to="/melden" className="font-semibold underline">als Privatperson melden</Link>.</p>
            </div>
          )}
          <EigeneMeldungen />
          <p className="rounded-xl bg-sonne-hell p-3 text-sm text-amber-950">
            <b>Gefahr für Menschen?</b> Bitte sofort <a href="tel:112" className="font-bold underline">112</a> oder <a href="tel:110" className="font-bold underline">110</a> anrufen.
          </p>
        </div>
      </div>
      {d?.einstellungen.info && <div className="karte md p-4" dangerouslySetInnerHTML={{ __html: markdown(d.einstellungen.info) }} />}
      <div className="grid grid-cols-2 gap-2">
        <Link to="/konto" className="karte flex min-h-16 items-center justify-center gap-2 p-3 font-semibold"><Icon name="schloss" /> Anmelden</Link>
        <Link to="/einladung" className="karte flex min-h-16 items-center justify-center gap-2 p-3 font-semibold"><Icon name="einladung" /> Einladung</Link>
      </div>
    </div>
  );
}

export default function Start() {
  const s = useSitzung();
  const [d, setD] = useState<StartDaten | null>(() => erinnere<StartDaten>(s ? 'start-' + s.mitgliedId : 'start'));
  const [fehler, setFehler] = useState('');
  const laden = () => {
    api<StartDaten>('start').then((x) => { setD(x); merke(s ? 'start-' + s.mitgliedId : 'start', x); setFehler(''); })
      .catch((e) => setFehler((e as Error).message));
  };
  useEffect(() => {
    document.title = config.name;
    laden();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s?.token]);

  return (
    <div className="mx-auto max-w-2xl px-4 pb-6 pt-4">
      {fehler && !d && <Fehler fehler={fehler} nochmal={laden} />}
      {s ? (d ? <Angemeldet d={d} neu={laden} /> : <Laden />) : <Oeffentlich d={d} />}
    </div>
  );
}

/** „Ihre Meldungen auf diesem Gerät“: prüft beim Öffnen, ob es die Meldungen noch gibt bzw. ob sie erledigt sind, und räumt auf */
function EigeneMeldungen() {
  const [liste, setListe] = useState(() => eigeneMeldungen());
  useEffect(() => {
    let aus = false;
    void Promise.all(alleGemerkten().map(async (m) => {
      try {
        const f = await api<{ ende: boolean }>('fall_status', { token: m.token });
        if (f.ende) eigeneMeldungErledigt(m.token);
      } catch (e) {
        if (e instanceof ApiFehler && e.status === 404) eigeneMeldungEntfernen(m.token);
      }
    })).then(() => { if (!aus) setListe(eigeneMeldungen()); });
    return () => { aus = true; };
  }, []);
  if (!liste.length) return null;
  return (
    <div className="space-y-1">
      <p className="text-sm font-semibold">Ihre Meldungen auf diesem Gerät</p>
      {liste.map((m) => (
        <div key={m.token} className="karte flex min-h-12 items-center gap-1 pr-1 text-sm font-semibold">
          <Link to={`/stand/${m.token}`} className="flex min-h-12 flex-1 items-center gap-2 p-3">
            <Icon name="liste" className="h-5 w-5 text-himmel-600" /><span className="flex-1">Stand der Meldung {m.nummer}{m.endeSeit ? ' · erledigt' : ''}</span><Icon name="rechts" className="h-5 w-5 text-slate-400" />
          </Link>
          <button type="button" aria-label={`Meldung ${m.nummer} aus der Liste entfernen`} className="flex h-10 w-10 items-center justify-center rounded-xl text-xl text-slate-400 hover:bg-himmel-50 dark:hover:bg-slate-800"
            onClick={() => { if (confirm(`Meldung ${m.nummer} aus dieser Liste entfernen? Die Meldung selbst bleibt bestehen.`)) { eigeneMeldungEntfernen(m.token); setListe(eigeneMeldungen()); } }}>×</button>
        </div>
      ))}
    </div>
  );
}
