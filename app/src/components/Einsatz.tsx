import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../lib/api';
import { verkleinern } from '../lib/bilder';
import {
  AMPEL, AMPEL_KLASSE, AMPEL_NAME, BESPRECHUNG, KONTAKT_FUNKTIONEN, MATERIAL_ALLE, ROLLEN, VOR_ORT, gesamtAmpel, packliste, rolleInfo,
  type AmpelBereich, type AmpelFarbe, type Ansprechpartner, type Besprechung, type Einsatz, type EinsatzRolle, type MaterialPosten,
} from '../lib/einsatz';
import { klassen } from '../lib/helfer';
import type { AnfrageDetail } from '../lib/model';
import { useSitzung } from '../lib/sitzung';
import { TelLink } from './Anfrage';
import { Icon } from './Icon';
import { Hinweis, Knopf } from './ui';
import { TransportZiel } from './Tierheime';

export function RolleMarke({ rolle, klein }: { rolle?: string; klein?: boolean }) {
  const r = rolleInfo(rolle);
  if (!r) return null;
  return <span className={klassen('inline-flex items-center justify-center rounded-full font-extrabold', r.farbe, klein ? 'h-6 min-w-6 px-1.5 text-xs' : 'h-8 min-w-8 px-2 text-sm')}>{r.id}</span>;
}

/** Auswahl der Rolle P1–P5 beim Übernehmen oder Mithelfen */
export function RolleWahl({ titel, text, belegt, onWahl, onAbbrechen }: {
  titel: string; text: string; belegt: Partial<Record<EinsatzRolle, string[]>>;
  onWahl: (r: EinsatzRolle) => void; onAbbrechen: () => void;
}) {
  return createPortal(
    <div className="fixed inset-0 z-[2000] flex items-end justify-center bg-black/50 p-3 sm:items-center" role="dialog" aria-modal="true" aria-label={titel} onClick={onAbbrechen}>
      <div className="karte max-h-[90vh] w-full max-w-md space-y-3 overflow-y-auto p-4" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold">{titel}</h2>
        <p className="text-sm text-slate-500">{text}</p>
        <div className="space-y-2">
          {ROLLEN.map((r) => (
            <button key={r.id} type="button" onClick={() => onWahl(r.id)}
              className="flex w-full items-start gap-3 rounded-xl p-3 text-left ring-1 ring-himmel-200 hover:bg-himmel-50 dark:ring-slate-600 dark:hover:bg-slate-800">
              <RolleMarke rolle={r.id} />
              <span className="flex-1">
                <span className="block font-bold">{r.titel}</span>
                <span className="block text-sm text-slate-500">{r.aufgabe}</span>
                {belegt[r.id]?.length ? <span className="mt-0.5 block text-xs font-semibold text-amber-700 dark:text-amber-300">schon belegt: {belegt[r.id]!.join(', ')}</span> : null}
              </span>
            </button>
          ))}
        </div>
        <Knopf art="leise" className="w-full" onClick={onAbbrechen}>Abbrechen</Knopf>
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

/** Die vier Felder der Gefahrenbeurteilung (Hund, Mensch, Umgebung, Türen) – antippen wechselt die Farbe */
export function AmpelFelder({ werte, darf, laedt, aendern }: { werte: AmpelWerte; darf: boolean; laedt?: boolean; aendern: (neu: AmpelWerte) => Promise<unknown> | void }) {
  const [notizFuer, setNotizFuer] = useState<AmpelBereich | null>(null);
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {AMPEL.map((x) => {
          const w = werte[x.id];
          return (
            <div key={x.id} className="space-y-1">
              <button type="button" disabled={!darf || laedt} aria-label={`${x.titel}: ${w.farbe ? AMPEL_NAME[w.farbe as Exclude<AmpelFarbe, ''>] : 'nicht eingeschätzt'}${darf ? ' – antippen zum Ändern' : ''}`}
                onClick={() => void aendern({ ...werte, [x.id]: { ...w, farbe: naechsteFarbe[w.farbe] } })}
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
      {darf && <p className="text-xs text-slate-500">Antippen wechselt: grün (geringe Gefahr) → gelb (Vorsicht) → rot (hohe Gefahr) → offen.</p>}
    </div>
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

function Abschnitt({ titel, children, aktion }: { titel: string; children: React.ReactNode; aktion?: React.ReactNode }) {
  return (
    <div className="space-y-2 border-t border-himmel-100 pt-3 first:border-0 first:pt-0 dark:border-slate-700">
      <div className="flex items-center justify-between gap-2"><h4 className="font-semibold">{titel}</h4>{aktion}</div>
      {children}
    </div>
  );
}

/** Material des eigenen Helfers bearbeiten: Vorschlag aus der Rolle, Anzahl änderbar */
function MaterialEditor({ start, rolle, speichern, abbrechen }: { start: MaterialPosten[]; rolle?: string; speichern: (m: MaterialPosten[]) => Promise<void>; abbrechen: () => void }) {
  const vorschlag = rolleInfo(rolle)?.material ?? [];
  const [liste, setListe] = useState<MaterialPosten[]>(start.length ? start : vorschlag.map((name) => ({ name, anzahl: name === 'Kabelbinder' ? 10 : 1 })));
  const [frei, setFrei] = useState('');
  const [laedt, setLaedt] = useState(false);
  const namen = [...new Set([...vorschlag, ...MATERIAL_ALLE, ...liste.map((m) => m.name)])];
  const anzahl = (n: string) => liste.find((m) => m.name === n)?.anzahl ?? 0;
  const setze = (n: string, z: number) => setListe(z <= 0 ? liste.filter((m) => m.name !== n) : anzahl(n) ? liste.map((m) => (m.name === n ? { ...m, anzahl: z } : m)) : [...liste, { name: n, anzahl: z }]);
  return (
    <div className="space-y-2 rounded-xl bg-himmel-50 p-3 dark:bg-slate-800">
      <p className="text-sm text-slate-500">Was bringst du mit? {rolle ? `Vorschlag für ${rolle} ist angehakt.` : ''}</p>
      <ul className="grid gap-1 sm:grid-cols-2">
        {namen.map((n) => (
          <li key={n} className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5" checked={anzahl(n) > 0} onChange={(e) => setze(n, e.target.checked ? 1 : 0)} aria-label={n} />
            <span className="flex-1">{n}</span>
            {anzahl(n) > 0 && <input type="number" min={1} max={999} value={anzahl(n)} onChange={(e) => setze(n, Number(e.target.value) || 1)} className="eingabe h-9 w-16 px-2 py-0 text-sm" aria-label={`Anzahl ${n}`} />}
          </li>
        ))}
      </ul>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (frei.trim()) { setze(frei.trim(), 1); setFrei(''); } }}>
        <input className="eingabe" value={frei} onChange={(e) => setFrei(e.target.value)} placeholder="Weiteres Material …" maxLength={60} />
        <Knopf type="submit" art="sekundaer" aria-label="Material hinzufügen"><Icon name="plus" className="h-5 w-5" /></Knopf>
      </form>
      <div className="grid grid-cols-2 gap-2">
        <Knopf art="leise" onClick={abbrechen}>Abbrechen</Knopf>
        <Knopf laedt={laedt} onClick={async () => { setLaedt(true); try { await speichern(liste); } finally { setLaedt(false); } }}>Speichern</Knopf>
      </div>
    </div>
  );
}

/**
 * Einsatzplanung im Fall: Gefahrenbeurteilung (Ampel), Rollen P1–P5 mit Material, Packliste,
 * Ansprechpartner, Lageplan und Einsatzbesprechung – aufgebaut wie die Planungstafel im Handout.
 */
export function EinsatzPlanung({ a, setA }: { a: AnfrageDetail; setA: (a: AnfrageDetail) => void }) {
  const s = useSitzung()!;
  const e: Einsatz = a.details.einsatz ?? {};
  const darf = a.rechte.bearbeiten && !['abgeschlossen', 'abgebrochen', 'verworfen'].includes(a.status) && !a.anonymisiert;
  const imTeam = !!a.rechte.imTeam;
  const ich = a.team.find((t) => t.id === s.mitgliedId);
  const [fehler, setFehler] = useState('');
  const [arbeitet, setArbeitet] = useState('');
  const [rolleOffen, setRolleOffen] = useState(false);
  const [materialOffen, setMaterialOffen] = useState(false);
  const [kontakte, setKontakte] = useState<Ansprechpartner[] | null>(null);
  const datei = useRef<HTMLInputElement>(null);

  async function speichern(name: string, daten: Record<string, unknown>, aufruf = 'einsatz_speichern') {
    setArbeitet(name); setFehler('');
    try { setA(await api<AnfrageDetail>(aufruf, { id: a.id, ...daten })); return true; } catch (err) { setFehler((err as Error).message); return false; } finally { setArbeitet(''); }
  }

  const alleAmpel = () => leereAmpel(e);
  const ges = gesamtAmpel(e);
  const pack = packliste(e);
  const b: Besprechung = e.besprechung ?? {};
  const besprechung = (neu: Partial<Besprechung>) => speichern('besprechung', { besprechung: { ...b, ...neu } });

  async function lageplan(liste: FileList | null) {
    if (!liste?.length) return;
    setArbeitet('foto'); setFehler('');
    try {
      const f = await verkleinern(liste[0]);
      setA(await api<AnfrageDetail>('anfrage_fotos_dazu', { id: a.id, fotos: [{ mime: f.mime, data: f.data }] }));
    } catch (err) { setFehler((err as Error).message); } finally { setArbeitet(''); if (datei.current) datei.current.value = ''; }
  }

  return (
    <section className="karte space-y-4 p-4">
      <h3 className="flex items-center gap-2 font-bold">
        <Icon name="liste" className="h-5 w-5 text-sos-rot" /> Einsatzplanung
        {ges && <span className={klassen('ml-auto rounded-full px-2 py-0.5 text-xs font-bold', AMPEL_KLASSE[ges])}>Gesamt: {AMPEL_NAME[ges]}</span>}
      </h3>
      {fehler && <Hinweis art="fehler">{fehler}</Hinweis>}

      <Abschnitt titel="Gefahrenbeurteilung (Ampel)">
        <AmpelFelder werte={alleAmpel()} darf={darf} laedt={arbeitet === 'ampel'} aendern={(neu) => speichern('ampel', { ampel: neu })} />
      </Abschnitt>

      <Abschnitt titel="Rollen und Material" aktion={imTeam && darf && (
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
                    <MaterialEditor start={t.material ?? []} rolle={t.einsatzRolle || undefined} abbrechen={() => setMaterialOffen(false)}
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
        <Abschnitt titel="Packliste (alle Helfer zusammen)">
          <ul className="grid grid-cols-2 gap-x-4 text-sm sm:grid-cols-3">
            {pack.map((m) => <li key={m.name} className="flex justify-between border-b border-dashed border-himmel-100 py-0.5 dark:border-slate-700"><span>{m.name}</span><b className="tabular-nums">{m.anzahl}</b></li>)}
          </ul>
        </Abschnitt>
      )}

      <Abschnitt titel="Wichtige Ansprechpartner" aktion={darf && !kontakte && (
        <Knopf art="leise" className="min-h-9 px-2 text-sm" onClick={() => setKontakte(e.kontakte?.length ? e.kontakte : [{ funktion: 'Veterinäramt', name: '', telefon: '' }])}>Bearbeiten</Knopf>
      )}>
        {kontakte ? (
          <div className="space-y-2">
            {kontakte.map((k, i) => {
              const setzeK = (neu: Partial<Ansprechpartner>) => setKontakte(kontakte.map((x, j) => (j === i ? { ...x, ...neu } : x)));
              return (
                <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-1 sm:grid-cols-[10rem_1fr_9rem_auto]">
                  <select className="eingabe col-span-3 sm:col-span-1" value={k.funktion} onChange={(ev) => setzeK({ funktion: ev.target.value })} aria-label="Funktion">
                    {[...new Set([...KONTAKT_FUNKTIONEN, k.funktion])].filter(Boolean).map((f) => <option key={f}>{f}</option>)}
                  </select>
                  <input className="eingabe" value={k.name} onChange={(ev) => setzeK({ name: ev.target.value })} placeholder="Name" maxLength={80} aria-label="Name" />
                  <input className="eingabe" type="tel" value={k.telefon} onChange={(ev) => setzeK({ telefon: ev.target.value })} placeholder="Telefon" maxLength={40} aria-label="Telefon" />
                  <button type="button" className="flex h-12 w-10 items-center justify-center text-slate-500" onClick={() => setKontakte(kontakte.filter((_, j) => j !== i))} aria-label="Ansprechpartner entfernen"><Icon name="x" className="h-5 w-5" /></button>
                </div>
              );
            })}
            <Knopf art="leise" className="w-full" onClick={() => setKontakte([...kontakte, { funktion: 'Polizei', name: '', telefon: '' }])}><Icon name="plus" className="h-5 w-5" /> Ansprechpartner hinzufügen</Knopf>
            <div className="grid grid-cols-2 gap-2">
              <Knopf art="leise" onClick={() => setKontakte(null)}>Abbrechen</Knopf>
              <Knopf laedt={arbeitet === 'kontakte'} onClick={async () => { if (await speichern('kontakte', { kontakte })) setKontakte(null); }}>Speichern</Knopf>
            </div>
          </div>
        ) : e.kontakte?.length ? (
          <ul className="space-y-1 text-sm">
            {e.kontakte.map((k, i) => <li key={i} className="flex flex-wrap items-center gap-2"><span className="w-28 text-slate-500">{k.funktion}</span><b>{k.name}</b>{k.telefon && <TelLink nummer={k.telefon} />}</li>)}
          </ul>
        ) : <p className="text-sm text-slate-500">Noch keine Ansprechpartner eingetragen.</p>}
      </Abschnitt>

      <Abschnitt titel="Transportziel (Tierheim)">
        <TransportZiel a={a} setA={setA} />
      </Abschnitt>

      <Abschnitt titel="Lageplan" aktion={darf && (
        <Knopf art="leise" className="min-h-9 px-2 text-sm" laedt={arbeitet === 'foto'} onClick={() => datei.current?.click()}><Icon name="kamera" className="h-4 w-4" /> Foto / Skizze</Knopf>
      )}>
        <p className="text-sm text-slate-500">Eine Skizze oder ein Foto vom Gelände mit Ein- und Ausgängen. Es erscheint oben bei den Fotos.</p>
        <input ref={datei} type="file" accept="image/*" className="hidden" onChange={(ev) => void lageplan(ev.target.files)} />
      </Abschnitt>

      <Abschnitt titel="Einsatzbesprechung">
        <ul className="space-y-1">
          {BESPRECHUNG.map((p) => (
            <li key={p.id}>
              <label className="flex min-h-10 items-center gap-3 text-sm">
                <input type="checkbox" className="h-5 w-5" checked={!!b[p.id]} disabled={!darf || arbeitet === 'besprechung'} onChange={(ev) => void besprechung({ [p.id]: ev.target.checked })} />
                <span className={klassen(b[p.id] && 'text-slate-500 line-through')}>{p.text}</span>
              </label>
            </li>
          ))}
        </ul>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-sm"><span className="label">Abbruchwort</span>
            <input className="eingabe" defaultValue={b.abbruchwort ?? ''} disabled={!darf} maxLength={40} placeholder="z. B. Amsel"
              onBlur={(ev) => ev.target.value !== (b.abbruchwort ?? '') && void besprechung({ abbruchwort: ev.target.value })} />
          </label>
          <label className="text-sm"><span className="label">Ziel für den Hund</span>
            <input className="eingabe" defaultValue={b.zielText ?? ''} disabled={!darf} maxLength={200} placeholder="z. B. Tierheim Musterstadt"
              onBlur={(ev) => ev.target.value !== (b.zielText ?? '') && void besprechung({ zielText: ev.target.value })} />
          </label>
        </div>
        <details className="text-sm">
          <summary className="cursor-pointer font-semibold text-himmel-700 dark:text-himmel-300">Vor Ort beachten</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-slate-600 dark:text-slate-300">{VOR_ORT.map((t) => <li key={t}>{t}</li>)}</ul>
        </details>
      </Abschnitt>

      {rolleOffen && (
        <RolleWahl titel="Deine Rolle im Einsatz" text="Welche Aufgabe übernimmst du?" belegt={belegteRollen(a)} onAbbrechen={() => setRolleOffen(false)}
          onWahl={async (r) => { setRolleOffen(false); await speichern('rolle', { rolle: r }); }} />
      )}
    </section>
  );
}
