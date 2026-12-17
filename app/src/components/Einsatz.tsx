import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../lib/api';
import {
  AMPEL, AMPEL_KLASSE, AMPEL_NAME, EQUIPMENT_HANDOUT, ROLLEN, gesamtAmpel, packliste, rolleInfo,
  type AmpelBereich, type AmpelFarbe, type Einsatz, type EinsatzRolle, type MaterialPosten,
} from '../lib/einsatz';
import { klassen } from '../lib/helfer';
import { fuerHund, LAUFEND, type AnfrageDetail, type Einstellungen, type Mitglied } from '../lib/model';
import { AusruestungAuswahl } from './Ausruestung';
import { useSitzung } from '../lib/sitzung';
import { TelLink } from './Anfrage';
import { Icon } from './Icon';
import { KlappKarte } from './KlappKarte';
import { Hinweis, Knopf } from './ui';
import { TransportZiel } from './Tierheime';
import { UebernahmeProtokoll } from './Protokoll';

export function RolleMarke({ rolle, klein }: { rolle?: string; klein?: boolean }) {
  const r = rolleInfo(rolle);
  if (!r) return null;
  return <span className={klassen('inline-flex items-center justify-center rounded-full font-extrabold', r.farbe, klein ? 'h-6 min-w-6 px-1.5 text-xs' : 'h-8 min-w-8 px-2 text-sm')}>{r.id}</span>;
}

/** Auswahl der Rolle P1–P5 beim Übernehmen oder Mithelfen */
/** Rollen der anderen im Team (für die Reihenfolge P1 → P5) */
export function andereRollen(a: AnfrageDetail, ichId: string): EinsatzRolle[] {
  return a.team.filter((t) => t.id !== ichId && t.einsatzRolle).map((t) => t.einsatzRolle as EinsatzRolle);
}

/** Welche Rollen müssen vor dieser noch vergeben werden? (P2 erst nach P1, P3 erst nach P1 und P2 …) */
export function fehlendeVorRolle(rolle: EinsatzRolle, vergeben: EinsatzRolle[]): EinsatzRolle[] {
  const k = ROLLEN.findIndex((r) => r.id === rolle);
  return ROLLEN.slice(0, Math.max(0, k)).map((r) => r.id).filter((id) => !vergeben.includes(id));
}

export function RolleWahl({ titel, text, belegt, vergeben, onWahl, onAbbrechen, ohne = [] }: {
  titel: string; text: string; belegt: Partial<Record<EinsatzRolle, string[]>>;
  /** Rollen, die hier nicht wählbar sind (P1 = Einsatzleitung, das ist, wer übernommen hat) */
  ohne?: EinsatzRolle[];
  /** Rollen der anderen im Team – bestimmt, welche Rolle als nächste frei ist */
  vergeben: EinsatzRolle[];
  onWahl: (r: EinsatzRolle) => void; onAbbrechen: () => void;
}) {
  const [meldung, setMeldung] = useState('');
  function waehlen(r: EinsatzRolle) {
    const fehlt = fehlendeVorRolle(r, vergeben);
    if (fehlt.length) {
      const liste = fehlt.length === 1 ? fehlt[0] : `${fehlt.slice(0, -1).join(', ')} und ${fehlt[fehlt.length - 1]}`;
      setMeldung(`${r} ist noch nicht möglich: Zuerst ${fehlt.length === 1 ? 'muss' : 'müssen'} ${liste} vergeben werden. Die Rollen werden der Reihe nach besetzt.`);
      return;
    }
    onWahl(r);
  }
  return createPortal(
    <div className="fixed inset-0 z-[2000] flex items-end justify-center bg-black/50 p-3 sm:items-center" role="dialog" aria-modal="true" aria-label={titel} onClick={onAbbrechen}>
      <div className="karte max-h-[90vh] w-full max-w-md space-y-3 overflow-y-auto p-4" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold">{titel}</h2>
        <p className="text-sm text-slate-500">{text}</p>
        <div className="space-y-2">
          {ROLLEN.filter((r) => !ohne.includes(r.id)).map((r) => (
            <button key={r.id} type="button" onClick={() => waehlen(r.id)} aria-disabled={fehlendeVorRolle(r.id, vergeben).length > 0}
              className={klassen('flex w-full items-start gap-3 rounded-xl p-3 text-left ring-1 ring-himmel-200 hover:bg-himmel-50 dark:ring-slate-600 dark:hover:bg-slate-800',
                fehlendeVorRolle(r.id, vergeben).length > 0 && 'opacity-50')}>
              <RolleMarke rolle={r.id} />
              <span className="flex-1">
                <span className="block font-bold">{r.titel}</span>
                <span className="block text-sm text-slate-500">{r.aufgabe}</span>
                {belegt[r.id]?.length ? <span className="mt-0.5 block text-xs font-semibold text-amber-700 dark:text-amber-300">schon belegt: {belegt[r.id]!.join(', ')}</span> : null}
              </span>
            </button>
          ))}
        </div>
        {meldung && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-900 ring-1 ring-amber-300 dark:bg-amber-900/40 dark:text-amber-100">{meldung}</p>}
        <Knopf art="leise" className="w-full" onClick={onAbbrechen}>Abbrechen</Knopf>
      </div>
    </div>,
    document.body,
  );
}

/** Zweiter Schritt beim Übernehmen/Mithelfen: Equipment aus der eigenen Ausrüstung wählen, dazu Freitext */
export function EquipmentWahl({ rolle, onFertig, onZurueck }: { rolle: EinsatzRolle; onFertig: (m: MaterialPosten[]) => void; onZurueck: () => void }) {
  const [eigene, setEigene] = useState<MaterialPosten[] | null>(null);
  const [wahl, setWahl] = useState<MaterialPosten[]>([]);
  useEffect(() => {
    let aus = false;
    api<Mitglied>('ich').then((m) => { if (aus) return; const l = m.profil.ausruestung ?? []; setEigene(l); setWahl(l); })
      .catch(() => { if (!aus) setEigene([]); });
    return () => { aus = true; };
  }, []);
  const vorschlaege = eigene?.length ? eigene.map((m) => m.name) : (rolleInfo(rolle)?.material ?? EQUIPMENT_HANDOUT);
  return createPortal(
    <div className="fixed inset-0 z-[2000] flex items-end justify-center bg-black/50 p-3 sm:items-center" role="dialog" aria-modal="true" aria-label="Equipment wählen" onClick={onZurueck}>
      <div className="karte flex max-h-[90vh] w-full max-w-md flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="space-y-1 p-4 pb-2">
          <h2 className="flex items-center gap-2 text-lg font-bold"><RolleMarke rolle={rolle} /> Was nimmst du mit?</h2>
          <p className="text-sm text-slate-500">
            {eigene === null ? 'Deine Ausrüstung wird geladen …' : eigene.length ? 'Aus deiner Ausrüstung im Konto – abwählen, was zu Hause bleibt.' : 'Im Konto ist noch keine Ausrüstung hinterlegt. Vorschlag für deine Rolle:'}
          </p>
        </div>
        <div className="overflow-y-auto px-4">{eigene !== null && <AusruestungAuswahl vorschlaege={vorschlaege} wert={wahl} onChange={setWahl} kompakt />}</div>
        <div className="grid grid-cols-2 gap-2 p-4">
          <Knopf art="leise" onClick={onZurueck}>Zurück</Knopf>
          <Knopf disabled={eigene === null} onClick={() => onFertig(wahl)}>Fertig</Knopf>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Welche Rollen sind im Team schon vergeben? */
export function belegteRollen(a: AnfrageDetail) {
  const b: Partial<Record<EinsatzRolle, string[]>> = {};
  for (const t of a.team) if (t.einsatzRolle) (b[t.einsatzRolle] ??= []).push(t.name.split(' ')[0]);
  return b;
}

const naechsteFarbe: Record<AmpelFarbe, AmpelFarbe> = { '': 'gruen', gruen: 'gelb', gelb: 'rot', rot: '' };

export type AmpelWerte = Record<AmpelBereich, { farbe: AmpelFarbe; notiz: string }>;
export const leereAmpel = (e?: Einsatz): AmpelWerte =>
  Object.fromEntries(AMPEL.map((b) => [b.id, e?.ampel?.[b.id] ?? { farbe: '' as AmpelFarbe, notiz: '' }])) as AmpelWerte;
export const ampelVollstaendig = (w: AmpelWerte) => AMPEL.every((b) => !!w[b.id]?.farbe);

/** Die drei Felder der Gefahrenbeurteilung (Hund, Mensch, Gelände) – antippen wechselt die Farbe */
const hoeher: Record<AmpelFarbe, AmpelFarbe> = { '': 'gruen', gruen: 'gelb', gelb: 'rot', rot: 'rot' };
export function AmpelFelder({ werte, darf, laedt, aendern, nurHoch }: { werte: AmpelWerte; darf: boolean; laedt?: boolean; aendern: (neu: AmpelWerte) => Promise<unknown> | void; nurHoch?: boolean }) {
  const [notizFuer, setNotizFuer] = useState<AmpelBereich | null>(null);
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-3 gap-2">
        {AMPEL.map((x) => {
          const w = werte[x.id];
          return (
            <div key={x.id} className="space-y-1">
              <button type="button" disabled={!darf || laedt || (nurHoch && w.farbe === 'rot')} aria-label={`${x.titel}: ${w.farbe ? AMPEL_NAME[w.farbe as Exclude<AmpelFarbe, ''>] : 'nicht eingeschätzt'}${darf ? ' – antippen zum Ändern' : ''}`}
                onClick={() => {
                  if (nurHoch) {
                    const neu = hoeher[w.farbe];
                    if (!confirm(`${x.titel} auf „${AMPEL_NAME[neu as Exclude<AmpelFarbe, ''>]}“ hochstufen? Die Regionalleitung wird informiert. Zurückstufen kann nur sie.`)) return;
                    void aendern({ ...werte, [x.id]: { ...w, farbe: neu } });
                    return;
                  }
                  void aendern({ ...werte, [x.id]: { ...w, farbe: naechsteFarbe[w.farbe] } });
                }}
                className={klassen('flex min-h-16 w-full flex-col items-center justify-center rounded-xl p-2 text-center font-bold', AMPEL_KLASSE[w.farbe], darf && !w.farbe && 'ring-2 ring-dashed ring-slate-300')}>
                {x.titel}
                <span className="text-xs font-semibold opacity-90">{w.farbe ? AMPEL_NAME[w.farbe as Exclude<AmpelFarbe, ''>] : darf ? 'antippen' : 'offen'}</span>
              </button>
              {notizFuer === x.id ? (
                <form onSubmit={async (ev) => { ev.preventDefault(); const t = new FormData(ev.currentTarget).get('n') as string; await aendern({ ...werte, [x.id]: { ...w, notiz: t } }); setNotizFuer(null); }}>
                  <textarea name="n" defaultValue={w.notiz} maxLength={300} className="eingabe min-h-16 text-sm" autoFocus />
                  <Knopf type="submit" art="sekundaer" className="mt-1 w-full" laedt={laedt}>OK</Knopf>
                </form>
              ) : (
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  {w.notiz}
                  {darf && <button type="button" className="ml-1 font-semibold text-himmel-700 underline dark:text-himmel-300" onClick={() => setNotizFuer(x.id)}>{w.notiz ? 'ändern' : 'Notiz'}</button>}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {darf && <p className="text-xs text-slate-500">{nurHoch ? 'Als P1 kannst du die Ampel im Einsatz hochstufen: antippen = eine Stufe höher (grün → gelb → rot).' : 'Antippen wechselt: grün (geringe Gefahr) → gelb (Vorsicht) → rot (hohe Gefahr) → offen.'}</p>}
      <AmpelDokument />
    </div>
  );
}

/** Link zum Handout „Ampelsystem und Planung“ (in den Einstellungen änderbar) */
let ampelLinkLaden: Promise<string> | null = null;
function AmpelDokument() {
  const [link, setLink] = useState('');
  useEffect(() => {
    ampelLinkLaden ??= api<Einstellungen>('einstellungen').then((e) => e.ampelLink ?? '').catch(() => { ampelLinkLaden = null; return ''; });
    let aus = false;
    void ampelLinkLaden.then((l) => !aus && setLink(l));
    return () => { aus = true; };
  }, []);
  if (!link) return null;
  return (
    <a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center gap-1 text-sm font-semibold text-himmel-700 underline dark:text-himmel-300">
      <Icon name="extern" className="h-4 w-4" /> Dokument „Ampelsystem und Planung“ öffnen
    </a>
  );
}

/** Gefahreneinschätzung zum Lesen – für Helfer, bevor sie übernehmen */
export function AmpelAnzeige({ e }: { e?: Einsatz }) {
  const ges = gesamtAmpel(e);
  if (!ges) return null;
  return (
    <section className="karte space-y-2 p-4">
      <h3 className="flex items-center gap-2 font-bold">
        <Icon name="info" className="h-5 w-5 text-sos-rot" /> Gefahreneinschätzung
        <span className={klassen('ml-auto rounded-full px-2 py-0.5 text-xs font-bold', AMPEL_KLASSE[ges])}>Gesamt: {AMPEL_NAME[ges as Exclude<AmpelFarbe, ''>]}</span>
      </h3>
      <AmpelFelder werte={leereAmpel(e)} darf={false} aendern={() => undefined} />
    </section>
  );
}

/** Abschnitt der Einsatzplanung – per Tipp auf die Überschrift auf- und zuklappbar */
function Abschnitt({ titel, children, aktion, zu = false, kurz }: { titel: string; children: React.ReactNode; aktion?: React.ReactNode; zu?: boolean; kurz?: React.ReactNode }) {
  const [offen, setOffen] = useState(!zu);
  return (
    <div className="space-y-2 border-t border-himmel-100 pt-3 first:border-0 first:pt-0 dark:border-slate-700">
      <div className="flex items-center justify-between gap-2">
        <button type="button" className="flex min-h-9 flex-1 items-center gap-2 text-left" aria-expanded={offen} onClick={() => setOffen(!offen)}>
          <Icon name="rechts" className={klassen('h-4 w-4 shrink-0 text-slate-500 transition-transform', offen && 'rotate-90')} />
          <span className="font-semibold">{titel}</span>
          {!offen && kurz && <span className="truncate text-sm text-slate-500">· {kurz}</span>}
        </button>
        {offen && aktion}
      </div>
      {offen && children}
    </div>
  );
}

/** Material des eigenen Helfers bearbeiten: Vorschlag aus der Rolle, Anzahl änderbar */
/** Eigenes Equipment im Fall nachträglich ändern – Auswahl wie im Konto (Handout-Liste + Freitext) */
function MaterialEditor({ start, speichern, abbrechen }: { start: MaterialPosten[]; speichern: (m: MaterialPosten[]) => Promise<void>; abbrechen: () => void }) {
  const [liste, setListe] = useState<MaterialPosten[]>(start);
  const [laedt, setLaedt] = useState(false);
  return (
    <div className="space-y-2 rounded-xl bg-himmel-50 p-3 dark:bg-slate-800">
      <p className="text-sm text-slate-500">Was bringst du mit?</p>
      <AusruestungAuswahl vorschlaege={EQUIPMENT_HANDOUT} wert={liste} onChange={setListe} />
      <div className="grid grid-cols-2 gap-2">
        <Knopf art="leise" onClick={abbrechen}>Abbrechen</Knopf>
        <Knopf laedt={laedt} onClick={async () => { setLaedt(true); try { await speichern(liste); } finally { setLaedt(false); } }}>Speichern</Knopf>
      </div>
    </div>
  );
}

/**
 * Einsatzplanung im Fall: Gefahrenbeurteilung (Ampel), Rollen P1–P5 mit Material, Packliste,
 * Transportziel – aufgebaut wie die Planungstafel im Handout.
 */
export function EinsatzPlanung({ a, setA }: { a: AnfrageDetail; setA: (a: AnfrageDetail) => void }) {
  const s = useSitzung()!;
  const e: Einsatz = a.details.einsatz ?? {};
  const darf = a.rechte.bearbeiten && !['abgeschlossen', 'abgebrochen', 'verworfen'].includes(a.status) && !a.anonymisiert;
  const imTeam = !!a.rechte.imTeam;
  const ich = a.team.find((t) => t.id === s.mitgliedId);
  const [fehler, setFehler] = useState('');
  const hunde = Math.max(1, Math.min(10, a.details.hund?.anzahl ?? 1));
  const [hund, setHund] = useState(1);
  const ahund = fuerHund(a, hund);
  const [arbeitet, setArbeitet] = useState('');
  const [rolleOffen, setRolleOffen] = useState(false);
  const [materialOffen, setMaterialOffen] = useState(false);

  async function speichern(name: string, daten: Record<string, unknown>, aufruf = 'einsatz_speichern') {
    setArbeitet(name); setFehler('');
    try { setA(await api<AnfrageDetail>(aufruf, { id: a.id, ...daten })); return true; } catch (err) { setFehler((err as Error).message); return false; } finally { setArbeitet(''); }
  }

  const alleAmpel = () => leereAmpel(e);
  // P1 darf im laufenden Einsatz hochstufen (Entscheidung 8.2)
  const p1Hoch = a.uebernommenVon === s.mitgliedId && LAUFEND.includes(a.status);
  const ges = gesamtAmpel(e);
  const pack = packliste(e);

  return (
    <KlappKarte id="einsatz" titel="Einsatzplanung" icon="liste"
      rechts={ges && <span className={klassen('shrink-0 rounded-full px-2 py-0.5 text-xs font-bold', AMPEL_KLASSE[ges])}>{AMPEL_NAME[ges]}</span>}>
      {fehler && <Hinweis art="fehler">{fehler}</Hinweis>}

      <Abschnitt titel="Gefahrenbeurteilung (Ampel)" kurz={ges ? AMPEL_NAME[ges] : undefined}>
        {!a.rechte.leiten && !p1Hoch && <p className="text-xs text-slate-500">Eingeschätzt von der Regionalleitung – ändern kann sie nur die Regionalleitung.</p>}
        <AmpelFelder werte={alleAmpel()} darf={darf && (!!a.rechte.leiten || p1Hoch)} nurHoch={!a.rechte.leiten && p1Hoch} laedt={arbeitet === 'ampel'} aendern={(neu) => speichern('ampel', { ampel: neu })} />
      </Abschnitt>

      <Abschnitt titel="Rollen und Material" kurz={a.team.map((t) => t.einsatzRolle || '–').join(' · ')} aktion={imTeam && darf && a.uebernommenVon !== s.mitgliedId && (
        <Knopf art="leise" className="min-h-9 px-2 text-sm" onClick={() => setRolleOffen(true)}>{ich?.einsatzRolle ? 'Rolle ändern' : 'Rolle wählen'}</Knopf>
      )}>
        {a.team.length === 0 ? <p className="text-sm text-slate-500">Noch niemand im Einsatz-Team.</p> : (
          <ul className="space-y-2">
            {[...a.team].sort((x, y) => (x.einsatzRolle || 'P9').localeCompare(y.einsatzRolle || 'P9')).map((t) => (
              <li key={t.id} className={klassen('rounded-xl p-3 ring-1', rolleInfo(t.einsatzRolle)?.ring ?? 'ring-himmel-200 dark:ring-slate-600')}>
                <div className="flex flex-wrap items-center gap-2">
                  {t.einsatzRolle ? <RolleMarke rolle={t.einsatzRolle} /> : <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs font-bold text-slate-600">ohne Rolle</span>}
                  <b>{t.name}</b>
                  {t.telefon && <TelLink nummer={t.telefon} />}
                </div>
                {t.einsatzRolle && <p className="mt-1 text-xs text-slate-500">{rolleInfo(t.einsatzRolle)?.aufgabe}</p>}
                {t.id === s.mitgliedId && materialOffen ? (
                  <div className="mt-2">
                    <MaterialEditor start={t.material ?? []} abbrechen={() => setMaterialOffen(false)}
                      speichern={async (m) => { if (await speichern('material', { material: m })) setMaterialOffen(false); }} />
                  </div>
                ) : (
                  <p className="mt-1 text-sm">
                    {t.material?.length ? t.material.map((m) => (m.anzahl > 1 ? `${m.anzahl}× ${m.name}` : m.name)).join(', ') : <span className="text-slate-500">kein Material eingetragen</span>}
                    {t.id === s.mitgliedId && darf && <button type="button" className="ml-2 font-semibold text-himmel-700 underline dark:text-himmel-300" onClick={() => setMaterialOffen(true)}>Mein Material {t.material?.length ? 'ändern' : 'eintragen'}</button>}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
        {imTeam && !ich?.einsatzRolle && darf && <Hinweis art="warnung">Bitte wähle deine Rolle P1–P5.</Hinweis>}
      </Abschnitt>

      {pack.length > 0 && (
        <Abschnitt titel="Equipment im Einsatz (alle Helfer)" zu kurz={`${pack.length} Positionen`}>
          <table className="w-full text-sm">
            <thead><tr className="border-b border-himmel-200 text-left text-xs text-slate-500 dark:border-slate-600"><th className="py-1 font-semibold">Material</th><th className="py-1 text-right font-semibold">Anzahl</th><th className="py-1 pl-3 font-semibold">bringt mit</th></tr></thead>
            <tbody>
              {pack.map((m) => (
                <tr key={m.name} className="border-b border-dashed border-himmel-100 dark:border-slate-700">
                  <td className="py-1">{m.name}</td>
                  <td className="py-1 text-right font-bold tabular-nums">{m.anzahl}</td>
                  <td className="py-1 pl-3 text-xs text-slate-500">{a.team.filter((t) => t.material?.some((x) => x.name === m.name)).map((t) => `${t.name.split(' ')[0]}${t.einsatzRolle ? ` (${t.einsatzRolle})` : ''}`).join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Abschnitt>
      )}

      {hunde > 1 && (
        <div className="karte space-y-1 p-3">
          <p className="text-sm font-semibold">{hunde} Hunde – Ziel und Protokoll je Hund</p>
          <div className="flex flex-wrap gap-1" role="tablist" aria-label="Hund wählen">
            {Array.from({ length: hunde }, (_, i) => i + 1).map((n) => {
              const ah = fuerHund(a, n);
              return (
                <button key={n} type="button" role="tab" aria-selected={hund === n} onClick={() => setHund(n)}
                  className={klassen('rounded-full px-3 py-1 text-sm font-semibold ring-1', hund === n ? 'bg-himmel-700 text-white ring-himmel-700' : 'bg-white ring-himmel-200 dark:bg-slate-900 dark:ring-slate-600')}>
                  Hund {n}{ah.details.protokoll ? ' ✓' : ah.details.transport ? ' ·' : ''}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <Abschnitt titel={`Transportziel (Tierheim oder Pflegestelle)${hunde > 1 ? ` – Hund ${hund}` : ''}`} kurz={ahund.details.transport ? `${ahund.details.transport.name} · ${ahund.details.transport.zusage === 'zugesagt' ? 'zugesagt' : ahund.details.transport.zusage === 'abgelehnt' ? 'abgelehnt' : 'angefragt'}` : 'noch offen'}>
        <TransportZiel key={'z' + hund} a={ahund} setA={setA} hund={hund} />
      </Abschnitt>

      <Abschnitt titel={`Übernahmeprotokoll${hunde > 1 ? ` – Hund ${hund}` : ''}`} kurz={ahund.details.protokoll ? 'angelegt' : 'noch keins'}>
        <UebernahmeProtokoll key={'p' + hund} a={ahund} setA={setA} hund={hund} />
      </Abschnitt>

      {rolleOffen && (
        <RolleWahl titel="Deine Rolle im Einsatz" text="Welche Aufgabe übernimmst du?" belegt={belegteRollen(a)} vergeben={andereRollen(a, s.mitgliedId)} onAbbrechen={() => setRolleOffen(false)} ohne={['P1']}
          onWahl={async (r) => { setRolleOffen(false); await speichern('rolle', { rolle: r }); }} />
      )}
    </KlappKarte>
  );
}
