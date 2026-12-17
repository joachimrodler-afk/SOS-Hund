import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { NurAngemeldet } from '../../components/Anmelden';
import { RegionenWahl } from '../../components/RegionenWahl';
import { TelLink } from '../../components/Anfrage';
import { Icon } from '../../components/Icon';
import { Fehler, Feld, Hinweis, Knopf, Laden, Seite, useLaden } from '../../components/ui';
import { api } from '../../lib/api';
import { SPEICHER } from '../../config';
import { datumKurz, klassen } from '../../lib/helfer';
import { ROLLEN_NAME, istAufnahme, type Mitglied, type Rolle } from '../../lib/model';
import { regionenNamen, useRegionen } from '../../lib/regionen';
import { useSitzung } from '../../lib/sitzung';
import { PinAnzeige } from './Zugaenge';

const ROLLEN: Rolle[] = ['mitglied', 'regionalleiter', 'behoerde', 'tierheim', 'pflegestelle', 'admin'];

function Eintrag({ m, neu, onPin, ziel = false, ichSuper = false }: { m: Mitglied; neu: () => void; onPin: (p: { name: string; pin: string; telefon: string; email: string }) => void; ziel?: boolean; ichSuper?: boolean }) {
  const s = useSitzung()!;
  const alle = useRegionen();
  const admin = s.rolle === 'admin';
  const [offen, setOffen] = useState(ziel);
  const [fehler, setFehler] = useState('');
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ziel) { setOffen(true); el.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  }, [ziel]);
  const [arbeitet, setArbeitet] = useState(false);
  const ich = m.id === s.mitgliedId;
  const darf = admin || (!ich && (m.rolle === 'mitglied' || m.rolle === 'behoerde' || istAufnahme(m.rolle)));
  const waehlbar = admin ? alle : alle.filter((r) => s.regionen.includes(r.id));

  async function aendern(d: Partial<Mitglied>) {
    setArbeitet(true); setFehler('');
    try { await api('mitglied_aendern', { id: m.id, ...d }); neu(); } catch (e) { setFehler((e as Error).message); } finally { setArbeitet(false); }
  }
  async function pin() {
    if (!confirm(`Neuen PIN für ${m.vorname} ${m.nachname} erzeugen? Der alte PIN gilt dann nicht mehr und alle Geräte werden abgemeldet.`)) return;
    try {
      const r = await api<{ pin: string; telefon: string; email: string }>('pin_zuruecksetzen', { id: m.id });
      onPin({ name: `${m.vorname} ${m.nachname}`, ...r });
      neu();
    } catch (e) { setFehler((e as Error).message); }
  }
  async function loeschen() {
    if (!confirm(`${m.vorname} ${m.nachname} endgültig löschen?`)) return;
    try { await api('mitglied_loeschen', { id: m.id }); neu(); } catch (e) { setFehler((e as Error).message); }
  }

  return (
    <div ref={el} className={klassen('scroll-mt-24 px-4 py-3', !m.aktiv && 'opacity-60', ziel && 'bg-himmel-50 ring-2 ring-inset ring-himmel-400 dark:bg-slate-800')}>
      <button className="flex w-full items-center gap-3 text-left" onClick={() => setOffen(!offen)} aria-expanded={offen}>
        <span className="flex-1">
          <span className="block font-semibold">{m.vorname} {m.nachname}{ich && ' (du)'}</span>
          <span className="block text-xs text-slate-500">
            {ROLLEN_NAME[m.rolle]}{m.organisation && ` · ${m.organisation}`} · {regionenNamen(m.regionen, alle) || 'keine Region'}
            {!m.aktiv && ' · deaktiviert'}{m.aktiv && m.rolle !== 'behoerde' && !istAufnahme(m.rolle) && !m.verfuegbar && ' · nicht verfügbar'}{!m.angemeldet && ' · noch nie angemeldet'}
          </span>
          {m.aktiv && m.rolle !== 'behoerde' && !istAufnahme(m.rolle) && (
            <span className="mt-0.5 flex flex-wrap gap-1">
              {m.rolle === 'mitglied' && (m.p1Frei
                ? <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-800 dark:bg-green-900/40 dark:text-green-200">P1 frei</span>
                : <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600 dark:bg-slate-700 dark:text-slate-300">ohne P1</span>)}
              {m.angemeldet && !m.pushGeraete && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">Push fehlt</span>}
              {m.profil.qualifikation && (m.profil.qualiGeprueft?.text === m.profil.qualifikation
                ? <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-800 dark:bg-green-900/40 dark:text-green-200">Qualifikation geprüft</span>
                : <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600 dark:bg-slate-700 dark:text-slate-300">Qualifikation ungeprüft</span>)}
              {m.superAdmin && <span className="rounded-full bg-himmel-100 px-2 py-0.5 text-xs font-semibold text-himmel-800 dark:bg-slate-700 dark:text-himmel-200">Super-Admin</span>}
              {m.superVertretung && <span className="rounded-full bg-himmel-100 px-2 py-0.5 text-xs font-semibold text-himmel-800 dark:bg-slate-700 dark:text-himmel-200">Super-Admin-Vertretung</span>}
              {m.angemeldet && !m.profil.einfuehrung && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">Einführung offen</span>}
            </span>
          )}
        </span>
        <Icon name={offen ? 'x' : 'rechts'} className="h-5 w-5 text-slate-400" />
      </button>
      {offen && (
        <div className="mt-3 space-y-3 rounded-xl bg-himmel-50 p-3 text-sm dark:bg-slate-800">
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <TelLink nummer={m.telefon} />
            {m.email && <a href={`mailto:${m.email}`} className="underline">{m.email}</a>}
            {m.letzteAnmeldung && <span className="text-slate-500">zuletzt angemeldet {datumKurz(m.letzteAnmeldung)}</span>}
          </div>
          {(m.profil.fahrzeug || m.profil.ausruestung?.length || m.profil.qualifikation) && (
            <p>{[m.profil.fahrzeug && 'Fahrzeug', ...(m.profil.ausruestung ?? []).map((x) => (x.anzahl > 1 ? `${x.anzahl}× ${x.name}` : x.name))].filter(Boolean).join(', ')}{m.profil.qualifikation && <> · {m.profil.qualifikation}</>}</p>
          )}
          {darf && (
            <>
              {admin && !ich && (
                <Feld label="Rolle">
                  <select className="eingabe" value={m.rolle} disabled={arbeitet} onChange={(e) => aendern({ rolle: e.target.value as Rolle })}>
                    {ROLLEN.map((r) => <option key={r} value={r}>{ROLLEN_NAME[r]}</option>)}
                  </select>
                </Feld>
              )}
              {m.rolle === 'mitglied' && !ich && (
                <label className="flex items-start gap-2">
                  <input type="checkbox" className="mt-1 h-5 w-5" checked={!!m.p1Frei} disabled={arbeitet}
                    onChange={async (e) => {
                      const an = e.target.checked;
                      if (!an && !confirm(`P1-Freigabe für ${m.vorname} entziehen? Laufende Einsätze bleiben unberührt.`)) return;
                      setArbeitet(true); setFehler('');
                      try { await api('p1_freigabe', { id: m.id, an }); neu(); } catch (err) { setFehler((err as Error).message); } finally { setArbeitet(false); }
                    }} />
                  <span><b>Freigabe für P1</b> – darf Einsätze übernehmen (am Hund und Einsatzleitung){m.profil.p1 && <span className="block text-xs text-slate-500">erteilt von {m.profil.p1.von} am {datumKurz(m.profil.p1.am)}</span>}</span>
                </label>
              )}
              {!ich && (admin || m.rolle === 'mitglied') && m.rolle !== 'behoerde' && !istAufnahme(m.rolle) && (
                <div className="space-y-1">
                  <p><b>Erfahrung / Qualifikation:</b> {m.profil.qualifikation || <span className="text-slate-500">nichts eingetragen</span>}</p>
                  {m.profil.qualifikation && (
                    <label className="flex items-start gap-2">
                      <input type="checkbox" className="mt-1 h-5 w-5" disabled={arbeitet} checked={m.profil.qualiGeprueft?.text === m.profil.qualifikation}
                        onChange={async (e) => {
                          const an = e.target.checked;
                          if (!an && !confirm(`Prüfung der Qualifikation von ${m.vorname} zurücknehmen?`)) return;
                          setArbeitet(true); setFehler('');
                          try { await api('quali_freigabe', { id: m.id, an }); neu(); } catch (err) { setFehler((err as Error).message); } finally { setArbeitet(false); }
                        }} />
                      <span><b>Qualifikation geprüft</b> – erscheint im Profil von {m.vorname}{m.profil.qualiGeprueft?.text === m.profil.qualifikation && <span className="block text-xs text-slate-500">geprüft von {m.profil.qualiGeprueft.von} am {datumKurz(m.profil.qualiGeprueft.am)}</span>}{m.profil.qualiGeprueft && m.profil.qualiGeprueft.text !== m.profil.qualifikation && <span className="block text-xs text-amber-700 dark:text-amber-300">Angabe wurde geändert – bitte neu prüfen</span>}</span>
                    </label>
                  )}
                </div>
              )}
              {ichSuper && m.rolle === 'admin' && m.aktiv && !m.superAdmin && (
                <Knopf art="leise" className="w-full" laedt={arbeitet} onClick={async () => {
                  const an = !m.superVertretung;
                  if (!confirm(an ? `${m.vorname} ${m.nachname} als Vertretung des Super-Admins festlegen? Eine bisherige Vertretung wird ersetzt.` : `Vertretung von ${m.vorname} zurücknehmen?`)) return;
                  setArbeitet(true); setFehler('');
                  try { await api('super_vertretung', { id: an ? m.id : '' }); neu(); } catch (err) { setFehler((err as Error).message); } finally { setArbeitet(false); }
                }}>{m.superVertretung ? 'Vertretung des Super-Admins zurücknehmen' : 'Als Vertretung des Super-Admins festlegen'}</Knopf>
              )}
              {m.angemeldet && !m.pushGeraete && m.rolle !== 'behoerde' && !istAufnahme(m.rolle) && (
                <p className="text-xs text-amber-800 dark:text-amber-200">Kein Gerät mit Push-Benachrichtigungen – {m.vorname} bekommt Alarme nicht mit. Bitte Push in der App einschalten lassen.</p>
              )}
              <Feld label="Regionen">
                <RegionenWahl alle={waehlbar} wert={m.regionen} gesperrt={arbeitet} klein onChange={(neu) => aendern({ regionen: neu })} />
              </Feld>
              {fehler && <Hinweis art="fehler">{fehler}</Hinweis>}
              <div className="flex flex-wrap gap-2">
                {!ich && <Knopf art="sekundaer" onClick={pin}><Icon name="schloss" className="h-4 w-4" /> Neuer PIN</Knopf>}
                {!ich && <Knopf art={m.aktiv ? 'gefahr' : 'sekundaer'} laedt={arbeitet} onClick={() => { if (m.aktiv && !confirm(`${m.vorname} ${m.nachname} deaktivieren? Die Person wird abgemeldet. Laufende Einsätze, die sie als P1 leitet, gibt die App automatisch zurück – Mithelfer werden gefragt, sonst ist der Fall wieder offen.`)) return; void aendern({ aktiv: !m.aktiv }); }}>{m.aktiv ? 'Deaktivieren' : 'Aktivieren'}</Knopf>}
                {admin && !m.aktiv && !ich && <Knopf art="gefahr" onClick={loeschen}><Icon name="muell" className="h-4 w-4" /> Löschen</Knopf>}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Anlegen({ fertig }: { fertig: (p: { name: string; pin: string; telefon: string; email: string }) => void }) {
  const alle = useRegionen();
  const [offen, setOffen] = useState(false);
  const [d, setD] = useState({ vorname: '', nachname: '', telefon: '', email: '', organisation: '', rolle: 'mitglied' as Rolle, regionen: [] as string[] });
  const [fehler, setFehler] = useState('');
  if (!offen) return <Knopf art="sekundaer" className="w-full" onClick={() => setOffen(true)}><Icon name="plus" className="h-5 w-5" /> Zugang direkt anlegen</Knopf>;
  async function los(e: React.FormEvent) {
    e.preventDefault();
    try {
      const r = await api<{ pin: string }>('mitglied_anlegen', d);
      fertig({ name: `${d.vorname} ${d.nachname}`, pin: r.pin, telefon: d.telefon, email: d.email });
      setOffen(false);
    } catch (err) { setFehler((err as Error).message); }
  }
  return (
    <form onSubmit={los} className="karte space-y-3 p-4">
      <h2 className="font-bold">Zugang anlegen</h2>
      <div className="grid grid-cols-2 gap-3">
        <Feld label="Vorname"><input className="eingabe" required value={d.vorname} onChange={(e) => setD({ ...d, vorname: e.target.value })} /></Feld>
        <Feld label="Nachname"><input className="eingabe" required value={d.nachname} onChange={(e) => setD({ ...d, nachname: e.target.value })} /></Feld>
        <Feld label="Telefon"><input className="eingabe" type="tel" value={d.telefon} onChange={(e) => setD({ ...d, telefon: e.target.value })} /></Feld>
        <Feld label="E-Mail"><input className="eingabe" type="email" value={d.email} onChange={(e) => setD({ ...d, email: e.target.value })} /></Feld>
        <Feld label="Rolle">
          <select className="eingabe" value={d.rolle} onChange={(e) => setD({ ...d, rolle: e.target.value as Rolle })}>{ROLLEN.map((r) => <option key={r} value={r}>{ROLLEN_NAME[r]}</option>)}</select>
        </Feld>
        {(d.rolle === 'behoerde' || istAufnahme(d.rolle)) && <Feld label={d.rolle === 'tierheim' ? 'Name des Tierheims' : d.rolle === 'pflegestelle' ? 'Name der Pflegestelle' : 'Behörde'}><input className="eingabe" value={d.organisation} onChange={(e) => setD({ ...d, organisation: e.target.value })} /></Feld>}
      </div>
      <Feld label="Regionen">
        <RegionenWahl alle={alle} wert={d.regionen} klein onChange={(neu) => setD({ ...d, regionen: neu })} />
      </Feld>
      {fehler && <Hinweis art="fehler">{fehler}</Hinweis>}
      <div className="flex gap-2">
        <Knopf type="button" art="sekundaer" className="flex-1" onClick={() => setOffen(false)}>Abbrechen</Knopf>
        <Knopf type="submit" className="flex-1">Anlegen</Knopf>
      </div>
    </form>
  );
}

/** Dieselbe Person mehrfach registriert (gleiche Telefonnummer, E-Mail oder gleicher Name) – Admins führen zusammen */
function Dubletten({ geaendert }: { geaendert: () => void }) {
  const s = useSitzung()!;
  const alle = useRegionen();
  const liste = useLaden(() => api<{ grund: string[]; zugaenge: Mitglied[] }[]>('dubletten_liste'), [s.token]);
  const [laedt, setLaedt] = useState('');
  const [fehler, setFehler] = useState('');
  const [offen, setOffen] = useState(false);
  if (!liste.daten?.length) return null;

  async function zusammen(behalten: Mitglied, weg: Mitglied[]) {
    const namen = weg.map((w) => `„${w.vorname} ${w.nachname}“`).join(', ');
    if (!confirm(`${namen} in „${behalten.vorname} ${behalten.nachname}“ zusammenführen?\n\nRegionen, fehlende Kontaktdaten, Einsätze und Verlauf werden übernommen. Die anderen Zugänge werden gelöscht und abgemeldet.`)) return;
    setLaedt(behalten.id); setFehler('');
    try {
      for (const w of weg) await api('mitglieder_zusammenfuehren', { behalten: behalten.id, weg: w.id });
      await liste.neu(); geaendert();
    } catch (e) { setFehler((e as Error).message); } finally { setLaedt(''); }
  }

  return (
    <section className="karte space-y-2 p-4 ring-2 ring-sonne">
      <button type="button" className="flex w-full items-center justify-between text-left font-bold" onClick={() => setOffen(!offen)} aria-expanded={offen}>
        <span>{liste.daten.length === 1 ? '1 Person ist vermutlich doppelt registriert' : `${liste.daten.length} Personen sind vermutlich doppelt registriert`}</span><Icon name={offen ? 'x' : 'rechts'} className="h-5 w-5 text-slate-400" />
      </button>
      {offen && (
        <div className="space-y-3">
          <p className="text-sm text-slate-500">Dieselbe Person ist offenbar mehrfach registriert, oft mit verschiedenen Postleitzahlen.{s.rolle === 'admin' ? ' Wähle, welcher Zugang bleibt.' : ' Zusammenführen können die Admins.'}</p>
          {fehler && <Hinweis art="fehler">{fehler}</Hinweis>}
          {liste.daten.map((g, i) => (
            <div key={i} className="space-y-2 rounded-xl bg-himmel-50 p-3 dark:bg-slate-800">
              <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">{g.grund.join(', ')}</p>
              {g.zugaenge.map((m) => (
                <div key={m.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="flex-1"><b>{m.vorname} {m.nachname}</b> · {ROLLEN_NAME[m.rolle]}<span className="block text-xs text-slate-500">{regionenNamen(m.regionen, alle) || 'keine Region'} · {m.telefon} {m.email}{m.letzteAnmeldung ? ` · zuletzt ${datumKurz(m.letzteAnmeldung)}` : ' · nie angemeldet'}</span></span>
                  {s.rolle === 'admin' && (
                    <Knopf art="sekundaer" className="min-h-9 px-3 text-sm" laedt={laedt === m.id} disabled={!!laedt}
                      onClick={() => zusammen(m, g.zugaenge.filter((x) => x.id !== m.id))}>Diesen behalten</Knopf>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function Inhalt() {
  const s = useSitzung()!;
  const { daten, fehler, laedt, neu } = useLaden(() => api<Mitglied[]>('mitglieder_liste'));
  const [pin, setPin] = useState<{ name: string; pin: string; telefon: string; email: string } | null>(null);
  const [suche, setSuche] = useState('');
  const [rolle, setRolle] = useState<Rolle | ''>('');
  const [sortierung, setSortierung] = useState<'nachname' | 'vorname'>(() => {
    try { return localStorage.getItem(SPEICHER + 'zugaenge.sortierung') === 'vorname' ? 'vorname' : 'nachname'; } catch { return 'nachname'; }
  });
  const sortiere = (x: 'nachname' | 'vorname') => { setSortierung(x); try { localStorage.setItem(SPEICHER + 'zugaenge.sortierung', x); } catch { /* ignorieren */ } };
  const [params] = useSearchParams();
  const zielId = params.get('id') ?? '';
  if (fehler) return <Fehler fehler={fehler} nochmal={neu} />;
  if (laedt && !daten) return <Laden />;
  const ichM = (daten ?? []).find((m) => m.id === s.mitgliedId);
  const ichSuper = !!ichM && (ichM.superAdmin || !!ichM.superVertretung);
  const schluessel = (m: Mitglied) => (sortierung === 'vorname' ? `${m.vorname} ${m.nachname}` : `${m.nachname} ${m.vorname}`);
  const liste = (daten ?? [])
    .filter((m) => (!rolle || m.rolle === rolle) && `${m.vorname} ${m.nachname} ${m.organisation}`.toLowerCase().includes(suche.toLowerCase()))
    .sort((a, b) => schluessel(a).localeCompare(schluessel(b), 'de', { sensitivity: 'base' }));
  return (
    <div className="space-y-3">
      {pin && <PinAnzeige {...pin} schliessen={() => setPin(null)} />}
      {s.rolle === 'admin' && <Anlegen fertig={(p) => { setPin(p); void neu(); }} />}
      <Dubletten geaendert={() => void neu()} />
      <div className="flex gap-2">
        <input className="eingabe" placeholder="Suchen …" value={suche} onChange={(e) => setSuche(e.target.value)} />
        <select className="eingabe w-40" value={rolle} onChange={(e) => setRolle(e.target.value as Rolle | '')}>
          <option value="">alle Rollen</option>
          {ROLLEN.map((r) => <option key={r} value={r}>{ROLLEN_NAME[r]}</option>)}
        </select>
      </div>
      <div className="flex items-center gap-2 text-sm">
        <span className="text-slate-500">Sortiert nach</span>
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-himmel-100 p-1 dark:bg-slate-800" role="group" aria-label="Sortierung">
          {(['nachname', 'vorname'] as const).map((x) => (
            <button key={x} type="button" aria-pressed={sortierung === x} onClick={() => sortiere(x)}
              className={klassen('min-h-9 rounded-lg px-3 font-semibold', sortierung === x && 'bg-white shadow dark:bg-slate-700')}>{x === 'nachname' ? 'Nachname' : 'Vorname'}</button>
          ))}
        </div>
      </div>
      <p className="text-sm text-slate-500">{liste.length} Zugänge · {liste.filter((m) => m.aktiv && m.rolle !== 'behoerde' && !istAufnahme(m.rolle) && m.verfuegbar).length} einsatzbereit</p>
      <div className="karte divide-y divide-himmel-100 overflow-hidden dark:divide-slate-700">
        {liste.map((m) => <Eintrag key={m.id} m={m} neu={() => void neu()} onPin={setPin} ziel={m.id === zielId} ichSuper={ichSuper} />)}
      </div>
    </div>
  );
}

export default function Mitglieder() {
  return (
    <Seite titel="Zugänge">
      <NurAngemeldet rollen={['regionalleiter', 'admin']}><Inhalt /></NurAngemeldet>
    </Seite>
  );
}
