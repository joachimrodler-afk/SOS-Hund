import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { Fehler, Knopf, Laden, Schalter, useLaden } from '../components/ui';
import { AnfrageZeile } from '../components/Anfrage';
import { config } from '../config';
import { ApiFehler, api, erinnere, merke } from '../lib/api';
import { klassen, markdown } from '../lib/helfer';
import { ROLLEN_NAME, istAufnahme, istHelfer, istLeitung, type AnfrageKurz, type StartDaten } from '../lib/model';
import { useSitzung } from '../lib/sitzung';
import { pushAuffrischen, pushEinschalten, pushErlaubnis, pushMoeglich, pushStatus, pushTesten } from '../lib/push';
import { Hinweis } from '../components/ui';
import { TierheimPflege } from '../components/Tierheime';
import { eigeneMeldungEntfernen, eigeneMeldungErledigt, eigeneMeldungen, lesen as alleGemerkten } from '../lib/statuslink';

type Reiter = 'offen' | 'laufend' | 'abgeschlossen';
const REITER_STATUS: Record<Reiter, string[]> = {
  offen: ['ungeprueft', 'angebot', 'offen'],
  laufend: ['uebernommen', 'vor_ort', 'falle', 'gesichert'],
  abgeschlossen: ['abgeschlossen', 'abgebrochen'],
};
const REITER_TITEL: Record<Reiter, string> = { offen: 'Offene Meldungen und Aufträge', laufend: 'Laufende Einsätze', abgeschlossen: 'Abgeschlossen (letzte 30 Tage)' };
const REITER_LEER: Record<Reiter, string> = {
  offen: 'Gerade keine offenen Meldungen oder Aufträge in deinen Regionen. 🐾',
  laufend: 'Gerade läuft kein Einsatz.',
  abgeschlossen: 'In den letzten 30 Tagen wurde nichts abgeschlossen.',
};

/** Reiter auf der Startseite: schaltet die Liste darunter um */
function Kachel({ aktiv, zahl, text, rot, onClick }: { aktiv: boolean; zahl: number; text: string; rot?: boolean; onClick: () => void }) {
  const rotAn = rot && zahl > 0;
  return (
    <button type="button" role="tab" aria-selected={aktiv} onClick={onClick}
      className={klassen('karte relative flex flex-col items-center justify-center p-3 text-center transition',
        rotAn && 'bg-sos-rot text-white dark:bg-sos-rot', rotAn && !aktiv && 'ring-sos-rot',
        aktiv ? 'ring-4 ring-himmel-600 dark:ring-himmel-400' : 'opacity-80')}>
      <span className="text-3xl font-extrabold tabular-nums">{zahl}</span>
      <span className={klassen('text-xs font-semibold', !rotAn && 'text-slate-500')}>{text}</span>
      {aktiv && <span aria-hidden className="absolute -bottom-2 left-1/2 h-0 w-0 -translate-x-1/2 border-x-8 border-t-8 border-x-transparent border-t-himmel-600 dark:border-t-himmel-400" />}
    </button>
  );
}

/** Ansicht für angemeldete Zugänge: Zahlen, Verfügbarkeit, offene Anfragen */
function Angemeldet({ d, neu }: { d: StartDaten; neu: () => void }) {
  const s = useSitzung()!;
  const [verfuegbar, setVerfuegbar] = useState(d.verfuegbar !== false);
  const [reiter, setReiter] = useState<Reiter>(() => (sessionStorage.getItem('sos.startReiter') as Reiter) || 'offen');
  const waehle = (r: Reiter) => { setReiter(r); try { sessionStorage.setItem('sos.startReiter', r); } catch { /* egal */ } };
  const liste = useLaden(() => api<AnfrageKurz[]>('anfragen_liste', { filter: reiter === 'abgeschlossen' ? 'erledigt' : 'aktiv' }), [s.token, reiter === 'abgeschlossen']);
  useEffect(() => { void pushAuffrischen().catch(() => undefined); }, []);

  async function setzeVerfuegbar(v: boolean) {
    setVerfuegbar(v);
    await api('profil_speichern', { verfuegbar: v }).catch(() => setVerfuegbar(!v));
    neu();
  }

  const vor30 = Date.now() - 30 * 24 * 3600e3;
  const offene = (liste.daten ?? []).filter((a) => istAufnahme(s.rolle) || (REITER_STATUS[reiter].includes(a.status)
    && (reiter !== 'abgeschlossen' || new Date(a.geaendert || a.erstellt).getTime() >= vor30)));
  const meine = (liste.daten ?? []).filter((a) => a.meine && a.status !== 'offen');
  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm text-slate-500">Hallo</p>
        <h1 className="text-2xl font-bold">{s.name.split(' ')[0]}</h1>
        <p className="text-sm text-slate-500">{ROLLEN_NAME[s.rolle]}{s.organisation ? ` · ${s.organisation}` : ''}</p>
      </div>

      {d.einfuehrung === false && <Einfuehrung p1Frei={!!d.p1Frei} fertig={neu} />}

      {istAufnahme(s.rolle) && d.tierheim && <TierheimPflege start={d.tierheim} />}

      {istHelfer(s) && (
        <div className="karte overflow-hidden">
          <Schalter an={verfuegbar} onChange={setzeVerfuegbar} label={verfuegbar ? 'Ich bin einsatzbereit' : 'Ich bin gerade nicht verfügbar'}
            text={verfuegbar ? 'Du bekommst Push-Nachrichten zu neuen Aufträgen.' : 'Keine Push-Nachrichten zu neuen Aufträgen (z. B. Urlaub).'} />
        </div>
      )}
      {istLeitung(s) && <LeitungAnwesend bis={d.abwesendBis ?? ''} neu={neu} />}

      {!istAufnahme(s.rolle) && <div role="tablist" aria-label="Anfragen nach Stand" className="grid grid-cols-3 gap-2">
        <Kachel aktiv={reiter === 'offen'} onClick={() => waehle('offen')} zahl={d.nochOffen ?? d.offen ?? 0} text="Offen" rot />
        <Kachel aktiv={reiter === 'laufend'} onClick={() => waehle('laufend')} zahl={d.inBearbeitung ?? 0} text="In Bearbeitung" />
        <Kachel aktiv={reiter === 'abgeschlossen'} onClick={() => waehle('abgeschlossen')} zahl={d.abgeschlossen ?? 0} text="Abgeschlossen" />
      </div>}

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
          <span>{istAufnahme(s.rolle) ? 'Hunde, die zu Ihnen kommen' : REITER_TITEL[reiter]}</span>
          <Link to={istAufnahme(s.rolle) ? '/anfragen' : `/anfragen?zeige=${reiter}`} className="text-sm font-semibold text-himmel-700 dark:text-himmel-300">Alle & Karte</Link>
        </h2>
        {liste.laedt && !liste.daten ? <Laden /> : liste.fehler ? <Fehler fehler={liste.fehler} nochmal={liste.neu} /> : offene.length ? (
          offene.slice(0, 5).map((a) => <AnfrageZeile key={a.id} a={a} />)
        ) : (
          <p className="karte p-4 text-center text-sm text-slate-500">{istAufnahme(s.rolle) ? 'Gerade ist kein Hund zu Ihnen unterwegs.' : REITER_LEER[reiter]}</p>
        )}
      </section>

      {(d.angabenFehlen ?? []).map((a) => (
        <Link key={a.id} to={`/anfragen/${a.id}`} className="karte flex items-center gap-3 p-4 ring-2 ring-sonne">
          <Icon name="uhr" className="h-6 w-6 shrink-0 text-sos-rot" />
          <span className="flex-1"><b>Zeit und km eintragen</b><span className="block text-sm text-slate-500">{a.nummer}: {a.beschreibung}</span></span>
          <Icon name="rechts" className="h-5 w-5 text-slate-400" />
        </Link>
      ))}

      {!istAufnahme(s.rolle) && reiter === 'offen' && meine.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-bold">Meine laufenden Anfragen</h2>
          {meine.map((a) => <AnfrageZeile key={a.id} a={a} />)}
        </section>
      )}
    </div>
  );
}

const datumDe = (iso: string) => (iso ? new Date(iso + 'T12:00:00').toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');

/** Leitung: anwesend oder abwesend bis … – getrennt von „Ich bin einsatzbereit“ (Helfer-Nachrichten) */
function LeitungAnwesend({ bis, neu }: { bis: string; neu: () => void }) {
  const [abwesend, setAbwesend] = useState(bis);
  const [waehlt, setWaehlt] = useState(false);
  const [datum, setDatum] = useState(() => { const t = new Date(Date.now() + 7 * 864e5); return t.toISOString().slice(0, 10); });
  const [fehler, setFehler] = useState('');
  const heute = new Date().toISOString().slice(0, 10);
  async function speichern(wert: string) {
    setFehler('');
    try { await api('profil_speichern', { abwesendBis: wert }); setAbwesend(wert); setWaehlt(false); neu(); } catch (e) { setFehler((e as Error).message); }
  }
  return (
    <div className="karte overflow-hidden">
      <Schalter an={!abwesend} onChange={(an) => (an ? void speichern('') : setWaehlt(true))}
        label={abwesend ? `Leitung: abwesend bis ${datumDe(abwesend)}` : 'Leitung: anwesend'}
        text={abwesend ? 'Keine Leitungsnachrichten – sie gehen an die Stellvertretung.' : 'Du bekommst die Leitungsnachrichten deiner Regionen.'} />
      {waehlt && (
        <div className="flex flex-wrap items-end gap-2 border-t border-himmel-100 p-3 dark:border-slate-700">
          <label className="flex-1 text-sm font-semibold">Abwesend bis einschließlich
            <input type="date" className="eingabe mt-1" min={heute} value={datum} onChange={(e) => setDatum(e.target.value)} />
          </label>
          <Knopf disabled={!datum} onClick={() => void speichern(datum)}>Speichern</Knopf>
          <Knopf art="leise" onClick={() => setWaehlt(false)}>Abbrechen</Knopf>
        </div>
      )}
      {fehler && <p className="px-4 pb-3 text-sm text-red-700">{fehler}</p>}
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

/** Einführung nach der ersten Anmeldung: App installieren, Push einschalten und testen, kurz erklärt */
function Einfuehrung({ p1Frei, fertig }: { p1Frei: boolean; fertig: () => void }) {
  const [laedt, setLaedt] = useState('');
  const [fehler, setFehler] = useState('');
  const [test, setTest] = useState('');
  const [st, setSt] = useState(pushStatus);
  const moeglich = pushMoeglich();
  const pushAn = !!st.token && moeglich.ok && pushErlaubnis() === 'granted';
  const installiert = window.matchMedia('(display-mode: standalone)').matches;
  async function an() {
    setLaedt('an'); setFehler('');
    try { await pushEinschalten(st.einstellungen); setSt(pushStatus()); } catch (e) { setFehler((e as Error).message); } finally { setLaedt(''); }
  }
  async function testen() {
    setLaedt('test'); setFehler(''); setTest('');
    try { const n = await pushTesten(); setTest(n ? 'Test-Nachricht gesendet – ist sie angekommen?' : 'Kein Gerät registriert – bitte Push noch einmal einschalten.'); } catch (e) { setFehler((e as Error).message); } finally { setLaedt(''); }
  }
  async function abschliessen() {
    setLaedt('fertig'); setFehler('');
    try { await api('profil_speichern', { einfuehrungFertig: true }); fertig(); } catch (e) { setFehler((e as Error).message); setLaedt(''); }
  }
  const schritt = (ok: boolean, titel: string, inhalt: React.ReactNode) => (
    <li className="flex gap-3">
      <span className={klassen('mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-sm font-bold', ok ? 'bg-green-600 text-white' : 'bg-himmel-100 text-himmel-800 dark:bg-slate-700 dark:text-himmel-200')}>{ok ? '✓' : '•'}</span>
      <div className="flex-1 space-y-1"><p className="font-semibold">{titel}</p>{inhalt}</div>
    </li>
  );
  return (
    <div className="karte space-y-3 p-4 ring-2 ring-himmel-300">
      <p className="text-lg font-bold">Willkommen – kurz einrichten</p>
      <ol className="space-y-3 text-sm">
        {schritt(installiert, 'App auf den Home-Bildschirm', installiert ? <p className="text-slate-500">Erledigt.</p>
          : <p className="text-slate-500">iPhone: Teilen-Symbol → „Zum Home-Bildschirm“. Android: Menü ⋮ → „App installieren“. Danach die App von dort öffnen – auf dem iPhone geht Push nur so.</p>)}
        {schritt(pushAn && !!test, 'Push einschalten und testen', (
          <>
            <p className="text-slate-500">Ohne Push bekommst du keine Alarme zu neuen Aufträgen. Die Regionalleitung sieht, wer noch keinen Push hat.</p>
            {!moeglich.ok ? <Hinweis>{moeglich.grund}</Hinweis> : (
              <div className="flex flex-wrap gap-2">
                {!pushAn && <Knopf laedt={laedt === 'an'} onClick={an}><Icon name="glocke" className="h-5 w-5" /> Push einschalten</Knopf>}
                {pushAn && <Knopf art="sekundaer" laedt={laedt === 'test'} onClick={testen}>Test-Nachricht senden</Knopf>}
              </div>
            )}
            {test && <p className="font-semibold">{test}</p>}
          </>
        ))}
        {schritt(false, 'So läuft ein Fall', (
          <p className="text-slate-500">
            <b>Meldung</b> (jemand meldet einen Hund) → die Regionalleitung prüft → <b>Auftrag</b> (freigegeben, Team gesucht) → <b>Einsatz</b> (das Team ist vor Ort).
            {p1Frei ? ' Du darfst Aufträge übernehmen (P1 – am Hund und Einsatzleitung).' : ' Übernehmen (P1) geht nach der Freigabe durch deine Regionalleitung – mithelfen kannst du sofort.'}
          </p>
        ))}
      </ol>
      {fehler && <Fehler fehler={fehler} />}
      <Knopf className="w-full" laedt={laedt === 'fertig'} onClick={abschliessen}>{pushAn ? 'Fertig' : 'Später – Einführung schließen'}</Knopf>
    </div>
  );
}
