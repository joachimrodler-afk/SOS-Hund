import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { NurAngemeldet } from '../components/Anmelden';
import { DringlichkeitMarke, StatusMarke, TelLink, ZielZeile } from '../components/Anfrage';
import { TransportZiel } from '../components/Tierheime';
import { AufgabenKarte, AufgabeSperre } from '../components/Aufgaben';
import { AnfrageFotos } from '../components/Fotos';
import { Icon } from '../components/Icon';
import { Fehler, Hinweis, Knopf, Laden, Seite, useLaden } from '../components/ui';
import { api } from '../lib/api';
import { klassen, vorZeit } from '../lib/helfer';
import { istAufnahme, istLeitung, STATUS_NAME, VERBLEIB, type Adresse, type AnfrageDetail as Detail, type Auftraggeber, type Hund, type Status } from '../lib/model';
import { useSitzung } from '../lib/sitzung';
import { chipFormat, chipPruefen } from '../lib/chip';
import { AmpelAnzeige, AmpelFelder, EinsatzPlanung, EquipmentWahl, RolleMarke, RolleWahl, ampelVollstaendig, andereRollen, belegteRollen, leereAmpel, type AmpelWerte } from '../components/Einsatz';
import type { EinsatzRolle } from '../lib/einsatz';
import { KostenAbschnitt, KostenAngabeKarte } from '../components/Kosten';
import { routeLink, StandortKarte, standortKarteSichtbar } from '../components/StandortKarte';
import { standortAbgleichen } from '../lib/standort';
import { StatusLinkBox } from '../components/StatusLink';
import { KlappKarte, klappKarteZeigen } from '../components/KlappKarte';
import { euro, KATEGORIEN, kategorieRahmen } from '../lib/kosten';
import type { Einstellungen, Kategorie } from '../lib/model';

const Karte = lazy(() => import('../components/Karte'));

const zeit = (iso: string) => (iso ? new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');

function Zeile({ label, children }: { label: string; children: ReactNode }) {
  if (!children) return null;
  return (
    <div className="grid grid-cols-[7.5rem_1fr] gap-2 py-1.5 text-sm">
      <dt className="text-slate-500">{label}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}

const NAECHSTER: Partial<Record<Status, Status[]>> = {
  uebernommen: ['vor_ort', 'falle', 'gesichert', 'abgeschlossen', 'abgebrochen'],
  vor_ort: ['falle', 'gesichert', 'abgeschlossen', 'abgebrochen'],
  falle: ['vor_ort', 'gesichert', 'abgeschlossen', 'abgebrochen'],
  gesichert: ['abgeschlossen'],
};

function Inhalt({ id, setTitel }: { id: string; setTitel: (t: string) => void }) {
  const s = useSitzung()!;
  const { daten: a, setDaten, fehler, laedt, neu } = useLaden(() => api<Detail>('anfrage_detail', { id }), [id]);
  // Auftrag erst, wenn das Netzwerk den Fall bestätigt hat (Freigabe bzw. Bestätigung durch die Regionalleitung)
  // Begriffe: Meldung (bis zur Prüfung) → Auftrag (nach der Freigabe) → Einsatz (vor Ort)
  useEffect(() => {
    if (!a) return;
    setTitel(['vor_ort', 'falle', 'gesichert'].includes(a.status) ? 'Einsatz' : a.bestaetigt ? 'Auftrag' : 'Meldung');
  }, [a, setTitel]);
  const nav = useNavigate();
  const [arbeitet, setArbeitet] = useState('');
  const [fehler2, setFehler2] = useState('');
  const [meldung, setMeldung] = useState('');
  const [notiz, setNotiz] = useState('');
  const [rolleFuer, setRolleFuer] = useState<'uebernehmen' | 'helfen' | null>(null);
  const [rolleGewaehlt, setRolleGewaehlt] = useState<EinsatzRolle | null>(null);
  const [pruefAmpelNeu, setPruefAmpel] = useState<AmpelWerte | null>(null);
  const [kategorieNeu, setKategorie] = useState<Kategorie | null>(null);
  const [angebotAendern, setAngebotAendern] = useState(false);
  const [mitAngebotWahl, setMitAngebotWahl] = useState(false);
  const [helferZahlNeu, setHelferZahl] = useState<number | null>(null);
  const einst = useLaden(() => (istLeitung(s) ? api<Einstellungen>('einstellungen') : Promise.resolve(null)), [s.token]);

  async function aktion(name: string, aufruf: string, daten: Record<string, unknown> = {}, frage?: string) {
    if (frage && !confirm(frage)) return;
    setArbeitet(name); setFehler2(''); setMeldung('');
    try {
      const r = await api<Detail & { benachrichtigt?: number; nichtMehrSichtbar?: boolean }>(aufruf, { id, ...daten });
      if (r.nichtMehrSichtbar) { setDaten(null); setMeldung('Danke – die Anfrage ist wieder offen und liegt jetzt wieder bei der zuständigen Region.'); return; }
      if (r.verlauf) setDaten(r); else await neu();
      setNotiz('');
      if (aufruf === 'anfrage_uebernehmen' || aufruf === 'anfrage_helfen') void standortAbgleichen();
      if (aufruf === 'anfrage_uebernehmen') setMeldung('Du hast den Auftrag übernommen. Bitte jetzt den Auftraggeber anrufen und dich abstimmen.');
      if (aufruf === 'meldungen_verwerfen') setMeldung('Meldung verworfen, Telefonnummer gesperrt.');
      if (aufruf === 'anfrage_pruefen') {
        const ra = r as unknown as { status: Status; benachrichtigt?: number; mail?: boolean };
        setAngebotAendern(false);
        setMeldung(!daten.freigeben ? 'Meldung verworfen.' : ra.status === 'angebot'
          ? `Angebot erstellt.${ra.mail ? ' Der Melder hat eine E-Mail mit dem Link bekommen.' : ' Der Melder hat keine E-Mail angegeben – bitte den Link unten per SMS oder WhatsApp schicken.'}`
          : `Freigegeben – ${ra.benachrichtigt ?? 0} Helfer benachrichtigt.`);
      }
      if (aufruf === 'angebot_muendlich') setMeldung(`Zusage eingetragen – ${r.benachrichtigt ?? 0} Helfer benachrichtigt.`);
      if (aufruf === 'abbruch_anfragen') setMeldung('Abbruch angefragt – das Einsatz-Team und die Regionalleitung sind informiert und bestätigen den Abbruch.');
      if (aufruf === 'anfrage_zurueckgeben' && r.rueckgabe) setMeldung('Fall zurückgegeben. Deine Mithelfer werden gefragt, ob jemand als P1 übernimmt.');
    } catch (e) {
      setFehler2((e as Error).message);
      void neu();
    } finally {
      setArbeitet('');
    }
  }

  if (fehler && !a) return <Fehler fehler={fehler} nochmal={neu} />;
  if (!a && meldung) return <div className="space-y-3"><Hinweis art="ok">{meldung}</Hinweis><Link to="/anfragen" className="block text-center font-semibold underline">Zu den Anfragen</Link></div>;
  if (laedt && !a) return <Laden />;
  if (!a) return null;
  const pruefAmpel = pruefAmpelNeu ?? leereAmpel(a.details.einsatz);
  const kostenAn = einst.daten?.kostenAktiv !== false;
  // Angebot: öffentliche Meldungen immer, Behörden nur wenn gewünscht, Mitglieder-Anfragen auf Wunsch der Leitung
  const mitAngebot = kostenAn && (a.quelle === 'oeffentlich' || (a.quelle === 'behoerde' && a.details.beauftragung !== 'sofort') || (a.quelle === 'mitglied' && mitAngebotWahl));
  const helferZahl = helferZahlNeu ?? (a.helferBenoetigt || 2);
  const teamUnvollstaendig = !!a.helferBenoetigt && (a.teamZahl ?? a.team.length) < a.helferBenoetigt;
  const kategorie = kategorieNeu ?? a.details.angebot?.kategorie ?? null;
  const zeigePruefen = a.rechte.leiten && (a.status === 'ungeprueft' || (a.status === 'angebot' && angebotAendern));

  const d = a.details;
  const ad: Partial<Adresse> = d.adresse ?? {};
  const ag: Partial<Auftraggeber> = d.auftraggeber ?? {};
  const h: Partial<Hund> = d.hund ?? {};
  const ichHelfe = a.helfer.some((x) => x.id === s.mitgliedId);
  const ichVerantwortlich = a.uebernommenVon === s.mitgliedId;
  const naechste = a.rechte.bearbeiten && s.rolle !== 'behoerde' ? NAECHSTER[a.status] ?? [] : [];
  // im laufenden Einsatz zählen Karte und Planung – Auftraggeber und Verlauf starten zugeklappt
  const laufend = ['uebernommen', 'vor_ort', 'falle', 'gesichert'].includes(a.status);
  const mitPlanung = s.rolle !== 'behoerde' && a.team.length > 0;
  const adresseText = [ad.strasse, `${ad.plz ?? ''} ${ad.ort ?? ''}`.trim()].filter(Boolean).join(', ');
  const sprung: [string, string][] = [
    ...(standortKarteSichtbar(a) ? [['werIstWo', 'Karte'] as [string, string]] : []),
    ...(mitPlanung ? [['einsatz', 'Einsatz'] as [string, string]] : []),
    ['ort', 'Ort'], ['hund', 'Hund'], ['kontakte', 'Kontakt'], ['verlauf', 'Verlauf'],
  ];

  return (
    <div className="space-y-4">
      <div className="karte space-y-2 p-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusMarke status={a.status} />
          <DringlichkeitMarke d={a.dringlichkeit} />
          {a.eskaliert && <span className="rounded-full bg-orange-100 px-2 py-0.5 text-xs font-bold text-orange-900">an Nachbarregionen</span>}
          {a.anonymisiert && <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs font-bold text-slate-700">anonymisiert</span>}
        </div>
        <h2 className="text-xl font-bold leading-snug">{d.beschreibung}</h2>
        <p className="text-sm text-slate-500">
          {a.regionName || 'ohne Region'} · {a.quelle === 'oeffentlich' ? 'öffentliche Meldung' : a.quelle === 'behoerde' ? 'Behörde' : 'Netzwerk'} · {vorZeit(a.erstellt)}
        </p>
        {a.ziel && <ZielZeile ziel={a.ziel} />}
        {!!a.weitereZiele && <p className="text-sm text-slate-500">+ {a.weitereZiele} weiteres Ziel für einen anderen Hund (siehe Unterbringung)</p>}
        {(a.details.vorgaenger || a.details.nachfolger) && (
          <p className="text-sm">
            {a.details.vorgaenger && <>Folgefall zu <Link className="font-semibold underline" to={`/anfragen/${a.details.vorgaenger.id}`}>{a.details.vorgaenger.nummer}</Link>. </>}
            {a.details.nachfolger && <>Folgefall: <Link className="font-semibold underline" to={`/anfragen/${a.details.nachfolger.id}`}>{a.details.nachfolger.nummer}</Link></>}
          </p>
        )}
        {a.uebernommenName && (
          <p className="rounded-xl bg-himmel-100 px-3 py-2 text-sm font-semibold text-himmel-900 dark:bg-himmel-900/40 dark:text-himmel-100">
            Übernommen von {a.uebernommenName} (P1) · {zeit(a.uebernommenAm)}
            {a.helfer.length > 0 && <span className="block font-normal">Helfer: {a.helfer.map((x) => x.name).join(', ')}</span>}
          </p>
        )}
        {a.rueckgabe && (
          <p className="rounded-xl bg-amber-100 px-3 py-2 text-sm font-semibold text-amber-950">
            {a.rueckgabe.von} hat den Fall zurückgegeben · {zeit(a.rueckgabe.am)}
            <span className="block font-normal">Ein Mithelfer kann als P1 übernehmen – sonst wird der Fall in Kürze wieder offen.</span>
          </p>
        )}
        {(!!a.helferBenoetigt || a.rechte.helferZahl) && s.rolle !== 'behoerde' && !['ungeprueft', 'angebot'].includes(a.status) && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className={klassen('rounded-full px-2 py-0.5 font-bold', !a.helferBenoetigt ? 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200' : teamUnvollstaendig ? 'bg-amber-100 text-amber-900' : 'bg-green-100 text-green-900')}>
              <Icon name="personen" className="-mt-0.5 mr-1 inline h-4 w-4" />
              {a.helferBenoetigt ? `${a.teamZahl ?? a.team.length} von ${a.helferBenoetigt} Helfern` : 'Helferzahl nicht festgelegt'}
            </span>
            {a.rechte.helferZahl && (
              <label className="flex items-center gap-1 text-slate-500">benötigt:
                <select className="rounded-lg bg-white px-2 py-1 font-semibold ring-1 ring-himmel-200 dark:bg-slate-800 dark:ring-slate-600" value={a.helferBenoetigt || ''} disabled={arbeitet === 'helferzahl'}
                  onChange={(e) => void aktion('helferzahl', 'helfer_benoetigt', { anzahl: Number(e.target.value) })} aria-label="Benötigte Helfer">
                  {!a.helferBenoetigt && <option value="">–</option>}
                  {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            )}
          </div>
        )}
      </div>

      <nav className="nicht-drucken flex gap-1" aria-label="Springen zu">
        {sprung.map(([id, text]) => (
          <button key={id} type="button" onClick={() => klappKarteZeigen(id)}
            className="min-w-0 flex-1 truncate rounded-full bg-white px-1 py-1.5 text-[13px] font-semibold text-himmel-800 ring-1 ring-himmel-200 dark:bg-slate-800 dark:text-himmel-200 dark:ring-slate-600">{text}</button>
        ))}
      </nav>

      {meldung && <Hinweis art="ok">{meldung}</Hinweis>}
      {fehler2 && <Hinweis art="fehler">{fehler2}</Hinweis>}

      {a.abbruchAnfrage && !['abgeschlossen', 'abgebrochen', 'verworfen'].includes(a.status) && (
        <div className="karte space-y-2 p-4 ring-2 ring-red-300">
          <p className="font-semibold">Die Behörde bittet um Abbruch</p>
          <p className="text-sm">{a.abbruchAnfrage.von} · {zeit(a.abbruchAnfrage.am)}{a.abbruchAnfrage.grund ? ` – ${a.abbruchAnfrage.grund}` : ''}</p>
          {s.rolle === 'behoerde'
            ? <p className="text-sm text-slate-500">Das Einsatz-Team bzw. die Regionalleitung bestätigt den Abbruch. Angefallener Aufwand (Zeit und km) wird abgerechnet.</p>
            : a.rechte.bearbeiten && (ichVerantwortlich || a.rechte.leiten) && (
              <Knopf art="gefahr" className="w-full" laedt={arbeitet === 'abgebrochen'}
                onClick={() => { const n = prompt('Kurzer Bericht für die Behörde (z. B. Stand beim Abbruch):'); if (n !== null) void aktion('abgebrochen', 'anfrage_status', { status: 'abgebrochen', notiz: n || 'Abbruch auf Wunsch der Behörde' }); }}>
                Abbruch bestätigen
              </Knopf>
            )}
        </div>
      )}

      {d.abschluss && (
        <div className="karte space-y-1 p-4">
          <p className="flex items-center gap-2 font-semibold"><Icon name="liste" className="h-5 w-5 text-himmel-700" /> Abschlussbericht</p>
          <p className="whitespace-pre-line text-sm">{d.abschluss.text}</p>
          <p className="text-xs text-slate-500">{d.abschluss.von} · {zeit(d.abschluss.am)}</p>
        </div>
      )}

      {(a.rechte.aufgaben || (a.rechte.imTeam && s.rolle !== 'behoerde' && !istAufnahme(s.rolle))) && <AufgabenKarte a={a} setA={setDaten} />}

      {/* Aktionen */}
      <div className="space-y-2">
        {s.rolle === 'behoerde' && <BehoerdeAngebot a={a} />}
        {a.status === 'angebot' && a.rechte.leiten && !angebotAendern && <AufgabeSperre a={a} setA={setDaten} k="pruefen"><AngebotKarte a={a} arbeitet={arbeitet}
          muendlich={() => aktion('muendlich', 'angebot_muendlich', { notiz: prompt('Notiz zur Zusage (optional):') ?? '' }, 'Hat der Melder das Angebot am Telefon angenommen? Danach werden die Helfer benachrichtigt.')}
          aendern={() => setAngebotAendern(true)}
          verwerfen={() => aktion('verwerfen', 'anfrage_pruefen', { freigeben: false, notiz: prompt('Grund (optional):') ?? '' }, 'Meldung verwerfen? Das Angebot wird zurückgezogen.')} /></AufgabeSperre>}
        {zeigePruefen && (<AufgabeSperre a={a} setA={setDaten} k="pruefen">
          <div className="karte space-y-2 p-4 ring-2 ring-amber-300">
            <p className="font-semibold">{a.status === 'angebot' ? 'Angebot ändern' : a.quelle === 'behoerde' ? 'Anfrage der Behörde prüfen' : a.quelle === 'mitglied' ? 'Anfrage eines Mitglieds prüfen' : 'Öffentliche Meldung prüfen'}</p>
            <p className="text-sm text-slate-500">{mitAngebot
              ? 'Bitte beim Melder anrufen, die Angaben prüfen und den Einsatz einstufen. Daraus wird ein Angebot, das der Melder über seinen Link annimmt – erst dann bekommen die Helfer eine Push-Nachricht.'
              : 'Bitte kurz beim Melder anrufen und prüfen, ob die Angaben stimmen. Erst nach der Freigabe bekommen die Helfer eine Push-Nachricht.'}</p>
            {a.quelle === 'behoerde' && a.details.beauftragung === 'sofort' && <Hinweis>Die Behörde beauftragt sofort (Kosten nach Aufwand) – es gibt kein Angebot.</Hinweis>}
            {a.quelle === 'mitglied' && a.status === 'ungeprueft' && kostenAn && (
              <label className="flex items-start gap-2 rounded-xl bg-himmel-50 p-3 text-sm dark:bg-slate-800">
                <input type="checkbox" className="mt-0.5 h-5 w-5" checked={mitAngebotWahl} onChange={(e) => setMitAngebotWahl(e.target.checked)} />
                <span><b>Angebot an den Auftraggeber schicken</b><span className="block text-slate-500">Der Auftraggeber ({ag.name || 'siehe unten'}) nimmt es über seinen Link an. Ohne Angebot ist der Fall nach der Freigabe sofort offen.</span></span>
              </label>
            )}
            {a.status !== 'angebot' && (
              <div className="space-y-1 rounded-xl bg-himmel-50 p-3 dark:bg-slate-800">
                <p className="text-sm font-semibold">Benötigte Helfer</p>
                <div className="grid grid-cols-5 gap-1" role="radiogroup" aria-label="Benötigte Helfer">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button key={n} type="button" role="radio" aria-checked={helferZahl === n} onClick={() => setHelferZahl(n)}
                      className={klassen('min-h-11 rounded-xl text-lg font-bold ring-1', helferZahl === n ? 'bg-himmel-600 text-white ring-himmel-600' : 'bg-white ring-himmel-200 dark:bg-slate-900 dark:ring-slate-600')}>{n}</button>
                  ))}
                </div>
                <p className="text-xs text-slate-500">Ist das Team vollständig, ist „Ich helfe mit“ gesperrt. Fehlen nach der Übernahme noch Helfer, fragt die App automatisch nach.</p>
              </div>
            )}
            {!a.region && <Hinweis art="warnung">Die PLZ gehört zu keiner Region. Bitte zuerst über „Bearbeiten“ eine Region zuordnen.</Hinweis>}
            <div className="space-y-1 rounded-xl bg-himmel-50 p-3 dark:bg-slate-800">
              <p className="text-sm font-semibold">Gefahrenbeurteilung (Ampel) – Pflicht vor der Freigabe</p>
              <p className="text-xs text-slate-500">Nach dem Gespräch mit dem Melder einschätzen. Die Helfer sehen die Ampel vor dem Übernehmen.</p>
              <AmpelFelder werte={pruefAmpel} darf aendern={(neu) => setPruefAmpel(neu)} />
            </div>
            {mitAngebot && (
              <div className="space-y-1 rounded-xl bg-himmel-50 p-3 dark:bg-slate-800">
                <p className="text-sm font-semibold">Kategorie – ergibt das Angebot</p>
                <div className="grid gap-2" role="radiogroup" aria-label="Kategorie">
                  {KATEGORIEN.map((k) => {
                    const r = kategorieRahmen(einst.daten ?? {}, k.id);
                    return (
                      <button key={k.id} type="button" role="radio" aria-checked={kategorie === k.id} onClick={() => setKategorie(k.id)}
                        className={klassen('flex min-h-12 items-center justify-between gap-2 rounded-xl px-3 py-2 text-left ring-1', kategorie === k.id ? 'bg-himmel-600 text-white ring-himmel-600' : 'bg-white ring-himmel-200 dark:bg-slate-900 dark:ring-slate-600')}>
                        <span><b className="capitalize">{k.titel}</b><span className={klassen('block text-xs', kategorie === k.id ? 'text-himmel-50' : 'text-slate-500')}>{k.text}</span></span>
                        <span className="shrink-0 text-sm font-bold">{euro(r.von)} – {euro(r.bis)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              {a.status === 'angebot'
                ? <Knopf art="leise" onClick={() => { setAngebotAendern(false); setKategorie(null); }}>Abbrechen</Knopf>
                : <Knopf art="gefahr" laedt={arbeitet === 'verwerfen'} onClick={() => aktion('verwerfen', 'anfrage_pruefen', { freigeben: false, notiz: prompt('Grund (optional):') ?? '' })}>Verwerfen</Knopf>}
              <Knopf laedt={arbeitet === 'freigeben'} disabled={!a.region || !ampelVollstaendig(pruefAmpel) || (mitAngebot && !kategorie)}
                onClick={() => aktion('freigeben', 'anfrage_pruefen', { freigeben: true, ampel: pruefAmpel, ...(mitAngebot ? { kategorie } : {}), ...(a.status !== 'angebot' ? { helferBenoetigt: helferZahl } : {}), ...(a.quelle === 'mitglied' ? { mitAngebot: mitAngebotWahl } : {}) })}>
                <Icon name="haken" className="h-5 w-5" /> {mitAngebot ? (a.status === 'angebot' ? 'Angebot ändern' : 'Angebot erstellen') : 'Freigeben'}
              </Knopf>
            </div>
            {(!ampelVollstaendig(pruefAmpel) || (mitAngebot && !kategorie)) && <p className="text-center text-xs text-slate-500">
              {mitAngebot ? 'Das Angebot geht, sobald die Ampel vollständig und eine Kategorie gewählt ist.' : 'Freigeben geht, sobald alle drei Felder eingeschätzt sind.'}</p>}
            {a.quelle === 'oeffentlich' && a.status === 'ungeprueft' && (
              <Knopf art="leise" className="w-full" laedt={arbeitet === 'sperren'}
                onClick={() => aktion('sperren', 'meldungen_verwerfen', { ids: [a.id], sperren: true, notiz: 'Missbrauch' }, 'Meldung verwerfen und die Telefonnummer des Melders sperren? Weitere Meldungen von dieser Nummer werden dann still verworfen.')}>
                Verwerfen und Nummer sperren
              </Knopf>
            )}
          </div>
        </AufgabeSperre>)}
        {istAufnahme(s.rolle) && a.details.transport?.tierheimId === s.mitgliedId && a.details.transport.zusage === 'zugeordnet' && (
          <Hinweis art="ok">Hund kommt zu Ihnen – telefonisch abgesprochen mit {a.details.transport.zusageVon || a.details.transport.gewaehltVon}.</Hinweis>
        )}
        {a.rechte.aufnahmeAntworten && a.details.transport && (
          <div className="karte space-y-2 p-4">
            <p className="font-semibold">{a.details.transport.zusage === 'zugesagt' ? 'Aufnahme zugesagt' : a.details.transport.zusage === 'abgelehnt' ? 'Aufnahme abgelehnt' : 'Könnt ihr diesen Hund aufnehmen?'}</p>
            <p className="text-sm text-slate-500">Das Team sieht deine Antwort sofort und bekommt eine Push-Nachricht. Du kannst sie später noch ändern.</p>
            <div className="grid grid-cols-2 gap-2">
              <Knopf laedt={arbeitet === 'zusagen'} disabled={a.details.transport.zusage === 'zugesagt'}
                onClick={() => { const n = prompt('Hinweis fürs Team (optional), z. B. „ab 16 Uhr“:'); if (n !== null) aktion('zusagen', 'aufnahme_antworten', { zusage: 'zugesagt', notiz: n }); }}>
                <Icon name="haken" className="h-5 w-5" /> Aufnahme zusagen
              </Knopf>
              <Knopf art="gefahr" laedt={arbeitet === 'ablehnen'} disabled={a.details.transport.zusage === 'abgelehnt'}
                onClick={() => { const n = prompt('Grund (optional):'); if (n !== null) aktion('ablehnen', 'aufnahme_antworten', { zusage: 'abgelehnt', notiz: n }); }}>
                Kein Platz
              </Knopf>
            </div>
          </div>
        )}
        {!mitPlanung && a.rechte.leiten && s.rolle !== 'behoerde' && !a.anonymisiert && !['abgeschlossen', 'abgebrochen', 'verworfen'].includes(a.status) && (
          <AufgabeSperre a={a} setA={setDaten} k="unterbringung"><div className="karte space-y-2 p-4">
            <p className="font-semibold">Unterbringung</p>
            <p className="text-sm text-slate-500">Schon vor der Übernahme klären, wer den Hund aufnimmt. Tierheime und Pflegestellen mit App-Zugang sagen in der App zu; das Team kann das Ziel später noch ändern.</p>
            <TransportZiel a={a} setA={setDaten} ohneSperre />
          </div></AufgabeSperre>
        )}
        {a.rechte.bestaetigen && (
          <div className="karte space-y-2 p-4">
            <p className="font-semibold">Anfrage eines Mitglieds bestätigen</p>
            <p className="text-sm text-slate-500">Ein Mitglied hat diese Anfrage angelegt. Mit der Bestätigung durch die Regionalleitung wird daraus ein Auftrag.</p>
            <Knopf className="w-full" laedt={arbeitet === 'bestaetigen'} onClick={() => aktion('bestaetigen', 'anfrage_bestaetigen')}>
              <Icon name="haken" className="h-5 w-5" /> Als Auftrag bestätigen
            </Knopf>
          </div>
        )}
        {a.rechte.p1Fehlt && (
          <Hinweis art="warnung">Übernehmen (P1 – am Hund und Einsatzleitung) geht erst mit der Freigabe deiner Regionalleitung. Du kannst aber mithelfen, sobald jemand übernommen hat.</Hinweis>
        )}
        {a.rechte.uebernehmen && (
          <Knopf className="min-h-16 w-full text-lg" laedt={arbeitet === 'uebernehmen'} onClick={() => { setRolleFuer('uebernehmen'); setRolleGewaehlt('P1'); }}>
            <Icon name="haken" /> {a.rueckgabe ? 'Ich übernehme als P1' : 'Ich übernehme (P1)'}
          </Knopf>
        )}
        {a.rechte.helfen && !ichHelfe && (
          <Knopf art="sekundaer" className="w-full" laedt={arbeitet === 'helfen'} onClick={() => setRolleFuer('helfen')}>
            <Icon name="personen" className="h-5 w-5" /> Ich helfe mit
          </Knopf>
        )}
        {ichHelfe && !['abgeschlossen', 'abgebrochen'].includes(a.status) && (
          <Knopf art="leise" className="w-full" laedt={arbeitet === 'helfen'} onClick={() => aktion('helfen', 'anfrage_helfen', { dabei: false })}>Ich helfe doch nicht mit</Knopf>
        )}
        {naechste.length > 0 && (
          <div className="karte space-y-2 p-4">
            <p className="text-sm font-semibold">Status setzen</p>
            <div className="grid grid-cols-2 gap-2">
              {naechste.map((st) => (
                <Knopf key={st} art={st === 'abgebrochen' ? 'gefahr' : st === 'abgeschlossen' ? 'primaer' : 'sekundaer'} laedt={arbeitet === st}
                  onClick={() => {
                    if (st === 'falle') {
                      const h = prompt('Falle gestellt – Kontrolle alle wie viele Stunden?', '4');
                      if (h === null) return;
                      void aktion(st, 'anfrage_status', { status: st, notiz, intervallStd: Number(h) || 4 }, a.status === 'uebernommen' && teamUnvollstaendig ? `Das Team ist noch unvollständig (${a.teamZahl ?? a.team.length} von ${a.helferBenoetigt}). Trotzdem starten? Die Regionalleitung wird informiert.` : undefined);
                      return;
                    }
                    void aktion(st, 'anfrage_status', { status: st, notiz }, st === 'abgebrochen' ? 'Auftrag wirklich abbrechen?'
                    : st === 'vor_ort' && a.status === 'uebernommen' && teamUnvollstaendig ? `Das Team ist noch unvollständig (${a.teamZahl ?? a.team.length} von ${a.helferBenoetigt}). Trotzdem starten? Die Regionalleitung wird informiert.` : undefined);
                  }}>
                  {STATUS_NAME[st]}
                </Knopf>
              ))}
            </div>
          </div>
        )}
        {s.rolle === 'behoerde' && a.rechte.zurueckziehen && (
          <Knopf art="gefahr" className="w-full" laedt={arbeitet === 'abgebrochen'}
            onClick={() => aktion('abgebrochen', 'anfrage_status', { status: 'abgebrochen', notiz: prompt('Grund für das Zurückziehen:') ?? '' }, 'Anfrage zurückziehen?')}>
            Anfrage zurückziehen
          </Knopf>
        )}
        {s.rolle === 'behoerde' && a.rechte.abbruchAnfragen && (
          <Knopf art="gefahr" className="w-full" laedt={arbeitet === 'abbruch'}
            onClick={() => { const g = prompt('Der Einsatz läuft bereits. Grund für den Abbruch (das Team bestätigt den Abbruch):'); if (g !== null) void aktion('abbruch', 'abbruch_anfragen', { grund: g }); }}>
            Abbruch anfragen
          </Knopf>
        )}
        <div className="flex flex-wrap gap-2">
          {a.rechte.zurueckgeben && (
            <Knopf art="leise" laedt={arbeitet === 'zurueck'} onClick={() => aktion('zurueck', 'anfrage_zurueckgeben', { notiz: prompt('Warum gibst du die Anfrage zurück?') ?? '' },
              a.helfer.length ? 'Fall zurückgeben? Deine Mithelfer werden gefragt, ob jemand als P1 übernimmt – sonst ist der Fall nach kurzer Zeit wieder offen.' : 'Anfrage wieder freigeben? Die Region wird erneut benachrichtigt.')}>
              {ichVerantwortlich ? 'Fall zurückgeben' : 'Übernahme aufheben'}
            </Knopf>
          )}
          {a.rechte.aendern && !a.anonymisiert && <Link to={`/anfragen/${a.id}/bearbeiten`} className="inline-flex min-h-12 items-center gap-1 rounded-xl px-4 font-semibold text-himmel-700 hover:bg-himmel-100 dark:text-himmel-200"><Icon name="stift" className="h-5 w-5" /> Bearbeiten</Link>}
          <button onClick={() => window.print()} className="nicht-drucken inline-flex min-h-12 items-center gap-1 rounded-xl px-4 font-semibold text-himmel-700 hover:bg-himmel-100 dark:text-himmel-200"><Icon name="drucker" className="h-5 w-5" /> Drucken</button>
        </div>
      </div>

      {rolleFuer && !rolleGewaehlt && (
        <RolleWahl titel={rolleFuer === 'uebernehmen' ? 'Ich übernehme – als …' : 'Ich helfe mit – als …'}
          text={rolleFuer === 'uebernehmen' ? 'Du übernimmst die Verantwortung für diese Anfrage. Welche Rolle hast du im Einsatz?' : 'Welche Rolle übernimmst du im Einsatz?'}
          belegt={belegteRollen(a)} vergeben={andereRollen(a, s.mitgliedId)} onAbbrechen={() => setRolleFuer(null)} ohne={['P1']}
          onWahl={(r: EinsatzRolle) => setRolleGewaehlt(r)} />
      )}
      {rolleFuer && rolleGewaehlt && (
        <EquipmentWahl rolle={rolleGewaehlt} onZurueck={() => setRolleGewaehlt(null)}
          onFertig={(material) => {
            const f = rolleFuer, r = rolleGewaehlt; setRolleFuer(null); setRolleGewaehlt(null);
            void (f === 'uebernehmen' ? aktion('uebernehmen', 'anfrage_uebernehmen', { rolle: r, material }) : aktion('helfen', 'anfrage_helfen', { dabei: true, rolle: r, material }));
          }} />
      )}

      {a.status === 'falle' && d.falle && <FalleKarte a={a} darf={a.rechte.bearbeiten && s.rolle !== 'behoerde' && !istAufnahme(s.rolle)} arbeitet={arbeitet} aktion={aktion} />}
      <NachsorgeKarte a={a} darf={!!a.rechte.leiten || !!a.rechte.imTeam} arbeitet={arbeitet} aktion={aktion} />
      {['abgeschlossen', 'abgebrochen'].includes(a.status) && !d.nachfolger && s.rolle !== 'behoerde' && !istAufnahme(s.rolle) && (a.rechte.leiten || a.rechte.imTeam || a.rechte.eigene) && (
        <div className="karte space-y-2 p-4">
          <p className="font-semibold">Hund wieder aufgetaucht?</p>
          <p className="text-sm text-slate-500">Ein beendeter Fall wird nicht wieder geöffnet. Lege einen Folgefall an – er übernimmt Hund, Ort und Auftraggeber und verweist auf diesen Fall.{a.rechte.leiten ? '' : ' Die Regionalleitung prüft ihn zuerst.'}</p>
          <Knopf art="sekundaer" className="w-full" laedt={arbeitet === 'folgefall'} onClick={async () => {
            const g = prompt('Was ist neu? (z. B. „Hund wieder gesichtet am Feldrand“)');
            if (g === null) return;
            setArbeitet('folgefall'); setFehler2('');
            try { const r = await api<{ id: string }>('folgefall_anlegen', { id, grund: g }); nav(`/anfragen/${r.id}`); } catch (e) { setFehler2((e as Error).message); } finally { setArbeitet(''); }
          }}>Folgefall anlegen</Knopf>
        </div>
      )}
      <KostenAngabeKarte a={a} setA={setDaten} />
      <KostenAbschnitt a={a} setA={setDaten} />

      <StandortKarte a={a} setA={setDaten} />

      {s.rolle !== 'behoerde' && !istAufnahme(s.rolle) && a.team.length === 0 && a.status !== 'ungeprueft' && a.status !== 'angebot' && <AmpelAnzeige e={a.details.einsatz} />}
      {mitPlanung && <EinsatzPlanung a={a} setA={setDaten} />}



      {/* Ort */}
      <KlappKarte id="ort" titel="Ort" icon="ort" kurz={adresseText}>
        {a.kontaktGesperrt && <Hinweis>Genaue Adresse, Halter und Kontaktdaten sieht nur das Team – nach der Übernahme bzw. wenn du mithilfst. Die Karte zeigt die Lage nur ungefähr.</Hinweis>}
        <dl>
          <Zeile label="Halter">{ad.halter}</Zeile>
          <Zeile label="Telefon Halter">{ad.halterTelefon && <TelLink nummer={ad.halterTelefon} />}</Zeile>
          <Zeile label="E-Mail Halter">{ad.halterEmail && <a className="underline" href={`mailto:${ad.halterEmail}`}>{ad.halterEmail}</a>}</Zeile>
          <Zeile label="Adresse">{[ad.strasse, `${ad.plz ?? ''} ${ad.ort ?? ''}`.trim()].filter(Boolean).join(', ')}</Zeile>
          <Zeile label="Hinweis">{ad.hinweis}</Zeile>
        </dl>
        {!a.anonymisiert && !a.kontaktGesperrt && (
          <a href={routeLink(a)} target="_blank" rel="noopener noreferrer" className="nicht-drucken flex min-h-12 items-center justify-center gap-2 rounded-xl bg-himmel-700 font-semibold text-white">
            <Icon name="route" className="h-5 w-5" /> Route starten
          </a>
        )}
        {ad.lat && ad.lon && !standortKarteSichtbar(a) && (
          <div className="nicht-drucken">
            <Suspense fallback={<Laden text="Karte lädt …" />}><Karte anfragen={[a]} hoehe="h-56" /></Suspense>
          </div>
        )}
      </KlappKarte>

      <AnfrageFotos id={a.id} anzahl={a.fotos ?? 0} />

      {/* Hund & Vorfall */}
      <KlappKarte id="hund" titel="Hund" icon="pfote" kurz={[h.rasse, h.name].filter(Boolean).join(' · ')}>
        <dl>
          <Zeile label="Rasse / Typ">{h.rasse}</Zeile>
          <Zeile label="Name">{h.name}</Zeile>
          <Zeile label="Alter">{h.alter}</Zeile>
          <Zeile label="Größe">{h.groesse}</Zeile>
          <Zeile label="Geschlecht">{h.geschlecht}</Zeile>
          <Zeile label="Farbe">{h.farbe}</Zeile>
          <Zeile label="Anzahl">{h.anzahl && h.anzahl > 1 ? h.anzahl : ''}</Zeile>
          <Zeile label="Merkmale">{h.merkmale}</Zeile>
          <Zeile label="Chipnummer">{h.chip ? <span><span className="font-mono">{chipFormat(h.chip)}</span><span className="block text-xs font-normal text-slate-500">{chipPruefen(h.chip)?.text}</span></span> : ''}</Zeile>
          <Zeile label="Impfstatus">{h.impfstatus}</Zeile>
          <Zeile label="Bezugsperson">{h.bezugsperson ? (h.bezugsperson === 'ja' ? 'kann den Hund führen' + (h.bezugspersonInfo ? ': ' + h.bezugspersonInfo : '') : 'keine, die den Hund führen kann') : ''}</Zeile>
        </dl>
        {d.vorfall && (
          <>
            <h4 className="mb-1 font-semibold">Was ist passiert?</h4>
            <p className="whitespace-pre-line text-sm">{d.vorfall}</p>
          </>
        )}
      </KlappKarte>

      {/* Kontakte (nicht für Helfer außerhalb des Teams – Datenschutz) */}
      {!a.kontaktGesperrt && <KlappKarte id="kontakte" titel="Auftraggeber" icon="telefon" zu={laufend} kurz={ag.organisation || ag.name}>
        <dl>
          <Zeile label="Name">{ag.name}</Zeile>
          <Zeile label="Organisation">{ag.organisation}</Zeile>
          <Zeile label="Aktenzeichen">{ag.aktenzeichen}</Zeile>
          <Zeile label="Ansprechpartner vor Ort">{ag.ansprechpartner}</Zeile>
          <Zeile label="Adresse">{[ag.strasse, `${ag.plz ?? ''} ${ag.ort ?? ''}`.trim()].filter(Boolean).join(', ')}</Zeile>
          <Zeile label="Telefon">{ag.telefon && <TelLink nummer={ag.telefon} />}</Zeile>
          <Zeile label="E-Mail">{ag.email && <a className="underline" href={`mailto:${ag.email}?subject=${encodeURIComponent(a.nummer)}`}>{ag.email}</a>}</Zeile>
          <Zeile label="Erreichbar">{ag.erreichbar}</Zeile>
          <Zeile label="Hundehalter">{ag.istHalter ? 'ja – der Auftraggeber ist selbst der Halter' : ''}</Zeile>
        </dl>
        {a.team.length > 0 && !mitPlanung && (
          <>
            <h4 className="mb-1 font-semibold">Team</h4>
            <ul className="space-y-1 text-sm">
              {a.team.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center gap-2"><RolleMarke rolle={t.einsatzRolle} klein /><b>{t.name}</b><span className="text-slate-500">({t.rolle})</span><TelLink nummer={t.telefon} /></li>
              ))}
            </ul>
          </>
        )}
        {a.rechte.bearbeiten && s.rolle !== 'behoerde' && !istAufnahme(s.rolle) && !a.anonymisiert && <LinkFuerAuftraggeber a={a} />}
      </KlappKarte>}

      {/* Verlauf */}
      <KlappKarte id="verlauf" titel="Verlauf" icon="uhr" zu={laufend} kurz={`${a.verlauf.length} Einträge`}>
        <ol className="relative space-y-3 border-l-2 border-himmel-200 pl-4 dark:border-slate-700">
          {a.verlauf.map((v, i) => (
            <li key={i} className="text-sm">
              <span className={klassen('absolute -left-[7px] mt-1.5 h-3 w-3 rounded-full', v.status ? 'bg-sos-rot' : 'bg-himmel-300')} />
              <p><b>{v.aktion}</b> · {v.name}</p>
              <p className="text-xs text-slate-500">{zeit(v.zeit)}</p>
              {v.notiz && <p className="mt-0.5 whitespace-pre-line rounded-lg bg-himmel-50 px-2 py-1 dark:bg-slate-800">{v.notiz}</p>}
            </li>
          ))}
        </ol>
        {a.rechte.bearbeiten && !['abgeschlossen', 'abgebrochen', 'verworfen'].includes(a.status) && (
          <form className="nicht-drucken flex gap-2" onSubmit={(e) => { e.preventDefault(); void aktion('notiz', 'anfrage_status', { notiz }); }}>
            <input className="eingabe" value={notiz} onChange={(e) => setNotiz(e.target.value)} placeholder="Notiz hinzufügen …" maxLength={500} />
            <Knopf type="submit" art="sekundaer" laedt={arbeitet === 'notiz'} disabled={!notiz.trim()} aria-label="Notiz speichern"><Icon name="plus" className="h-5 w-5" /></Knopf>
          </form>
        )}
      </KlappKarte>
    </div>
  );
}

export default function AnfrageDetail() {
  const { id = '' } = useParams();
  const [titel, setTitel] = useState('Anfrage');
  return (
    <Seite titel={titel}>
      <NurAngemeldet><Inhalt key={id} id={id} setTitel={setTitel} /></NurAngemeldet>
    </Seite>
  );
}

/** Sicht der Behörde: Prüfung, Angebot zum Annehmen (über den Link) und Rechnung */
function BehoerdeAngebot({ a }: { a: Detail }) {
  const token = (a.details as { statusToken?: string }).statusToken ?? '';
  const an = a.details.angebot;
  const ab = a.details.kosten?.abrechnung;
  if (a.status === 'ungeprueft') return <Hinweis>{a.details.beauftragung === 'sofort'
    ? 'Die Regionalleitung prüft Ihre Anfrage und setzt sich mit Ihnen in Verbindung. Danach werden die Helfer sofort informiert – abgerechnet wird nach Aufwand.'
    : 'Die Regionalleitung prüft Ihre Anfrage und setzt sich mit Ihnen in Verbindung. Danach erhalten Sie ein unverbindliches Angebot.'}</Hinweis>;
  if (a.status === 'angebot') return (
    <div className="karte space-y-3 p-4 ring-2 ring-orange-300">
      <p className="font-semibold">Angebot liegt vor</p>
      {an && <p className="rounded-xl bg-orange-50 p-3 text-sm dark:bg-slate-800">Kategorie <b>{an.kategorie}</b>: voraussichtlich <b>{euro(an.von)} bis {euro(an.bis)}</b></p>}
      <p className="text-sm">Bitte prüfen und annehmen – erst dann werden die Helfer informiert.</p>
      {token && <Link to={`/stand/${token}`} className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-sos-rot px-4 font-semibold text-white"><Icon name="haken" className="h-5 w-5" /> Angebot ansehen und annehmen</Link>}
    </div>
  );
  return (
    <div className="flex flex-wrap gap-2">
      {ab && <Link to={`/anfragen/${a.id}/rechnung`} className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-himmel-700 px-3 font-semibold text-white"><Icon name="drucker" className="h-5 w-5" /> Rechnung {ab.nummer}</Link>}
      {token && <Link to={`/stand/${token}`} className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-white px-3 font-semibold text-himmel-800 ring-1 ring-himmel-300 dark:bg-slate-800 dark:text-himmel-100"><Icon name="liste" className="h-5 w-5" /> Stand und Angebot</Link>}
    </div>
  );
}

/** Offenes Angebot: wartet auf die Annahme durch den Melder (Regionalleitung) */
function AngebotKarte({ a, arbeitet, muendlich, aendern, verwerfen }: { a: Detail; arbeitet: string; muendlich: () => void; aendern: () => void; verwerfen: () => void }) {
  const an = a.details.angebot;
  const token = (a.details as { statusToken?: string }).statusToken ?? '';
  const ag: Partial<Auftraggeber> = a.details.auftraggeber ?? {};
  return (
    <div className="karte space-y-3 p-4 ring-2 ring-orange-300">
      <div>
        <p className="font-semibold">Angebot wartet auf Annahme</p>
        <p className="text-sm text-slate-500">Erst wenn {a.quelle === 'behoerde' ? 'die Behörde' : 'der Melder'} das Angebot annimmt, bekommen die Helfer eine Push-Nachricht.</p>
      </div>
      {an && (
        <p className="rounded-xl bg-orange-50 p-3 text-sm dark:bg-slate-800">
          Kategorie <b>{an.kategorie}</b>: <b>{euro(an.von)} bis {euro(an.bis)}</b>
          <span className="block text-xs text-slate-500">erstellt {an.erstellt ? new Date(an.erstellt).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''}{an.vonName ? ` von ${an.vonName}` : ''}</span>
        </p>
      )}
      <p className="text-sm">{ag.email ? <>Der Melder hat eine E-Mail an <b>{ag.email}</b> mit dem Link bekommen.</> : 'Der Melder hat keine E-Mail angegeben. Bitte den Link per SMS oder WhatsApp schicken:'}</p>
      {token && <StatusLinkBox token={token} nummer={a.nummer} fuerAuftraggeber />}
      <Knopf className="w-full" laedt={arbeitet === 'muendlich'} onClick={muendlich}><Icon name="telefon" className="h-5 w-5" /> Am Telefon angenommen</Knopf>
      <div className="grid grid-cols-2 gap-2">
        <Knopf art="sekundaer" onClick={aendern}>Angebot ändern</Knopf>
        <Knopf art="gefahr" laedt={arbeitet === 'verwerfen'} onClick={verwerfen}>Verwerfen</Knopf>
      </div>
    </div>
  );
}

/** Persönlicher Link für den Auftraggeber: zeigt ihm den Stand ohne Konto (Helfer bleiben anonym) */
function LinkFuerAuftraggeber({ a }: { a: Detail }) {
  const [token, setToken] = useState((a.details as { statusToken?: string }).statusToken ?? '');
  const [offen, setOffen] = useState(false);
  const [laedt, setLaedt] = useState(false);
  const [fehler, setFehler] = useState('');
  async function zeigen() {
    setOffen(true);
    if (token) return;
    setLaedt(true); setFehler('');
    try { setToken((await api<{ token: string }>('status_link', { id: a.id })).token); } catch (e) { setFehler((e as Error).message); } finally { setLaedt(false); }
  }
  return (
    <div className="mt-3 border-t border-himmel-100 pt-3 dark:border-slate-700">
      {!offen ? (
        <Knopf art="leise" className="w-full" onClick={zeigen}><Icon name="liste" className="h-5 w-5" /> Link „Stand der Meldung“ für den Auftraggeber</Knopf>
      ) : (
        <div className="space-y-2">
          <p className="text-sm text-slate-500">Mit diesem Link sieht der Auftraggeber Status, Verlauf und Rechnung – ohne Namen der Helfer und ohne Notizen. Zum Beispiel per SMS oder Messenger schicken.</p>
          {fehler && <Hinweis art="fehler">{fehler}</Hinweis>}
          {laedt ? <Laden /> : token && <StatusLinkBox token={token} nummer={a.nummer} fuerAuftraggeber />}
          <Knopf art="leise" className="w-full" onClick={() => setOffen(false)}>Zuklappen</Knopf>
        </div>
      )}
    </div>
  );
}

const uhr = (iso?: string) => (iso ? new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + ' Uhr' : '');
type Aktion = (name: string, aufruf: string, daten?: Record<string, unknown>, frage?: string) => Promise<void>;

/** Falle gestellt: letzte Kontrolle, nächste fällig, Kontrolle eintragen, Intervall ändern */
function FalleKarte({ a, darf, arbeitet, aktion }: { a: Detail; darf: boolean; arbeitet: string; aktion: Aktion }) {
  const f = a.details.falle!;
  const letzte = f.letzteKontrolle || f.gestelltAm;
  const faellig = new Date(new Date(letzte).getTime() + (f.intervallStd || 4) * 3600e3);
  const ueberfaellig = faellig.getTime() < Date.now();
  return (
    <div className={klassen('karte space-y-2 p-4 ring-2', ueberfaellig ? 'ring-red-400' : 'ring-violet-300')}>
      <p className="font-semibold">Falle gestellt · Kontrolle alle {f.intervallStd} Std.</p>
      <p className="text-sm">Gestellt {uhr(f.gestelltAm)}{f.von ? ` von ${f.von}` : ''} · letzte Kontrolle {uhr(letzte)}</p>
      <p className={klassen('text-sm font-semibold', ueberfaellig ? 'text-red-700' : 'text-slate-600 dark:text-slate-300')}>
        {ueberfaellig ? `Kontrolle überfällig seit ${uhr(faellig.toISOString())}` : `Nächste Kontrolle bis ${uhr(faellig.toISOString())}`}
      </p>
      {!!f.kontrollen?.length && (
        <ul className="space-y-0.5 text-sm text-slate-600 dark:text-slate-300">
          {f.kontrollen.slice(-3).reverse().map((k, i) => <li key={i}>{uhr(k.am)} · {k.von}{k.notiz ? ` – ${k.notiz}` : ''}</li>)}
        </ul>
      )}
      {darf && (
        <div className="grid grid-cols-2 gap-2">
          <Knopf laedt={arbeitet === 'kontrolle'} onClick={() => { const n = prompt('Kurz, was war? (optional)'); if (n !== null) void aktion('kontrolle', 'falle_kontrolle', { notiz: n }); }}>
            <Icon name="haken" className="h-5 w-5" /> Kontrolliert
          </Knopf>
          <Knopf art="leise" laedt={arbeitet === 'intervall'} onClick={() => { const h = prompt('Kontrolle alle wie viele Stunden?', String(f.intervallStd || 4)); if (h !== null) void aktion('intervall', 'falle_kontrolle', { kontrolliert: false, intervallStd: Number(h) || 4 }); }}>
            Intervall ändern
          </Knopf>
        </div>
      )}
      <p className="text-xs text-slate-500">Das Team bekommt eine Erinnerung, wenn die Kontrolle fällig ist. Übergabe an ein anderes Team: „Fall zurückgeben“ – die Mithelfer werden gefragt.</p>
    </div>
  );
}

/** Nachsorge: Frist der Endlösung aus dem Übernahmeprotokoll und Verbleib des Hundes – je Hund */
function NachsorgeKarte({ a, darf, arbeitet, aktion }: { a: Detail; darf: boolean; arbeitet: string; aktion: Aktion }) {
  const d = a.details;
  const liste = [
    ...(d.protokoll ? [{ nr: 1, p: d.protokoll }] : []),
    ...Object.entries(d.weitereProtokolle ?? {}).map(([k, p]) => ({ nr: Number(k), p })),
  ].filter((x) => x.p?.fristBis);
  if (!liste.length) return null;
  const mehrere = (d.hund?.anzahl ?? 1) > 1;
  const heute = new Date().toLocaleDateString('sv-SE');
  return (
    <div className="karte space-y-2 p-4">
      <p className="font-semibold">Nachsorge</p>
      <ul className="space-y-3">
        {liste.map(({ nr, p }) => {
          const v = d.verbleib?.[nr];
          const abgelaufen = !v && p.fristBis <= heute;
          return (
            <li key={nr} className="space-y-1">
              <p className="text-sm">{mehrere && <b>Hund {nr}: </b>}bei {p.uebernehmer}, Endlösung bis <b className={abgelaufen ? 'text-red-700' : ''}>{new Date(p.fristBis + 'T12:00').toLocaleDateString('de-DE')}</b></p>
              {v ? (
                <p className="text-sm font-semibold text-green-800 dark:text-green-300">Verbleib: {VERBLEIB.find((x) => x.id === v.art)?.titel}{v.notiz ? ` – ${v.notiz}` : ''} <span className="font-normal text-slate-500">({v.von})</span></p>
              ) : darf ? (
                <label className="flex flex-wrap items-center gap-2 text-sm">Verbleib eintragen:
                  <select className="rounded-lg bg-white px-2 py-1 ring-1 ring-himmel-200 dark:bg-slate-800 dark:ring-slate-600" defaultValue="" disabled={arbeitet === 'verbleib' + nr}
                    onChange={(e) => { if (!e.target.value) return; const n = prompt('Anmerkung (optional), z. B. an wen vermittelt:'); if (n === null) { e.target.value = ''; return; } void aktion('verbleib' + nr, 'verbleib_setzen', { hund: nr, art: e.target.value, notiz: n }); }}>
                    <option value="">– wählen –</option>
                    {VERBLEIB.map((x) => <option key={x.id} value={x.id}>{x.titel}</option>)}
                  </select>
                </label>
              ) : <p className="text-sm text-slate-500">Verbleib noch offen</p>}
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-slate-500">Die Regionalleitung wird einen Tag vor der Frist und am Fristtag erinnert, bis der Verbleib eingetragen ist.</p>
    </div>
  );
}
