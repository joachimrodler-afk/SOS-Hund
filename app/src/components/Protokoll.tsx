import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import type { AnfrageDetail, Hund, Protokoll } from '../lib/model';
import { useSitzung } from '../lib/sitzung';
import { Icon } from './Icon';
import { Feld, Hinweis, Knopf } from './ui';

const ART_NAME: Record<Protokoll['uebernehmerArt'], string> = { helfer: 'Helfer/in', pflegestelle: 'Notfall-Pflegestelle', tierheim: 'Tierheim' };

/** Datum + n Tage als JJJJ-MM-TT */
const inTagen = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const jetztLokal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
export const datumDe = (iso?: string) => (iso ? new Date(String(iso).replace(/^'/, '')).toLocaleDateString('de-DE') : '');

/** Vorschlag aus dem Fall: Transportziel als Übernehmer, Hund aus der Meldung, Frist 14 Tage bzw. höchste Dauer der Pflegestelle */
function vorschlag(a: AnfrageDetail, name: string): Protokoll {
  const tr = a.details.transport;
  const h: Partial<Hund> = a.details.hund ?? {};
  return {
    uebernehmer: tr?.name ?? '', uebernehmerArt: tr ? (tr.art ?? 'tierheim') : 'helfer',
    uebernehmerTelefon: tr?.telefon ?? '', uebernehmerAdresse: tr ? [tr.strasse, `${tr.plz} ${tr.ort}`.trim()].filter(Boolean).join(', ') : '',
    uebergebenVon: name, zeitpunkt: jetztLokal(), fristBis: inTagen(14),
    typ: [h.rasse, h.groesse, h.farbe].filter(Boolean).join(', '), geschlecht: h.geschlecht ?? '', alter: h.alter ?? '', chip: h.chip ?? '',
    zustand: '', verletzungen: '', verhalten: '', mitgegeben: '', bemerkung: '',
  };
}

/** Angaben zum Übernehmer je Reiter: Helfer/in = eigener Name und Telefon, Pflegestelle/Tierheim = Transportziel dieser Art */
function uebernehmerFuer(a: AnfrageDetail, art: Protokoll['uebernehmerArt'], mitgliedId: string, name: string): Partial<Protokoll> {
  if (art === 'helfer') {
    const ich = a.team.find((t) => t.id === mitgliedId);
    return { uebernehmerArt: art, uebernehmer: ich?.name || name, uebernehmerTelefon: ich?.telefon ?? '', uebernehmerAdresse: '' };
  }
  const tr = a.details.transport;
  if (tr && (tr.art ?? 'tierheim') === art) {
    return { uebernehmerArt: art, uebernehmer: tr.name, uebernehmerTelefon: tr.telefon ?? '', uebernehmerAdresse: [tr.strasse, `${tr.plz} ${tr.ort}`.trim()].filter(Boolean).join(', ') };
  }
  return { uebernehmerArt: art, uebernehmer: '', uebernehmerTelefon: '', uebernehmerAdresse: '' };
}

/** Übernahmeprotokoll im Fall: wer übernimmt den Hund, bis wann muss eine Endlösung gefunden sein, Befund */
export function UebernahmeProtokoll({ a, setA, hund }: { a: AnfrageDetail; setA: (a: AnfrageDetail) => void; hund?: number }) {
  const s = useSitzung()!;
  const p = a.details.protokoll;
  const darf = a.rechte.bearbeiten && s.rolle !== 'behoerde' && !a.anonymisiert;
  const [form, setForm] = useState<Protokoll | null>(null);
  const [laedt, setLaedt] = useState(false);
  const [fehler, setFehler] = useState('');
  const setze = (x: Partial<Protokoll>) => setForm((f) => (f ? { ...f, ...x } : f));

  async function speichern(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setLaedt(true); setFehler('');
    try { setA(await api<AnfrageDetail>('protokoll_speichern', { id: a.id, protokoll: form, hund })); setForm(null); } catch (err) { setFehler((err as Error).message); } finally { setLaedt(false); }
  }

  if (form) {
    const text = (k: keyof Protokoll, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
      <Feld label={label}><input className="eingabe" value={String(form[k] ?? '')} onChange={(e) => setze({ [k]: e.target.value } as Partial<Protokoll>)} {...extra} /></Feld>
    );
    const feld = (k: keyof Protokoll, label: string, platzhalter = '') => (
      <Feld label={label}><textarea className="eingabe min-h-20" value={String(form[k] ?? '')} maxLength={400} placeholder={platzhalter} onChange={(e) => setze({ [k]: e.target.value } as Partial<Protokoll>)} /></Feld>
    );
    return (
      <form onSubmit={speichern} className="space-y-3">
        <p className="text-sm font-semibold">Wer übernimmt den Hund?</p>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-himmel-50 p-1 dark:bg-slate-800">
          {(Object.keys(ART_NAME) as Protokoll['uebernehmerArt'][]).map((k) => (
            <button type="button" key={k} onClick={() => k !== form.uebernehmerArt && setze(uebernehmerFuer(a, k, s.mitgliedId, s.name))}
              className={`min-h-10 rounded-lg text-xs font-semibold ${form.uebernehmerArt === k ? 'bg-white shadow dark:bg-slate-700' : 'text-slate-600 dark:text-slate-300'}`}>{ART_NAME[k]}</button>
          ))}
        </div>
        <p className="text-xs text-slate-500">
          {form.uebernehmerArt === 'helfer' ? 'Du nimmst den Hund vorübergehend selbst – dein Name und deine Telefonnummer sind eingetragen, bitte die Adresse der Unterbringung ergänzen.'
            : a.details.transport && (a.details.transport.art ?? 'tierheim') === form.uebernehmerArt ? 'Angaben aus dem gewählten Transportziel übernommen.'
              : `${form.uebernehmerArt === 'tierheim' ? 'Kein Tierheim' : 'Keine Pflegestelle'} als Transportziel gewählt – bitte Angaben eintragen.`}
        </p>
        {text('uebernehmer', form.uebernehmerArt === 'helfer' ? 'Name *' : form.uebernehmerArt === 'tierheim' ? 'Name des Tierheims *' : 'Name der Pflegestelle *', { required: true, maxLength: 120 })}
        <div className="grid grid-cols-2 gap-2">
          {text('uebernehmerTelefon', 'Telefon', { type: 'tel', maxLength: 40 })}
          {text('uebergebenVon', 'Übergeben von', { maxLength: 120 })}
        </div>
        {text('uebernehmerAdresse', 'Adresse (Unterbringung)', { maxLength: 160 })}
        <div className="grid grid-cols-2 gap-2">
          {text('zeitpunkt', 'Übernahme am', { type: 'datetime-local' })}
          {text('fristBis', 'Endlösung bis *', { type: 'date', required: true })}
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          {[7, 14, 28].map((n) => <button type="button" key={n} className="rounded-full bg-himmel-100 px-3 py-1 font-semibold text-himmel-800 dark:bg-slate-700 dark:text-himmel-200" onClick={() => setze({ fristBis: inTagen(n) })}>{n} Tage</button>)}
        </div>
        <p className="pt-1 text-sm font-semibold">Hund: Typ und Zustand</p>
        {text('typ', 'Typ / Rasse, Größe, Farbe', { maxLength: 120 })}
        <div className="grid grid-cols-3 gap-2">
          {text('geschlecht', 'Geschlecht', { maxLength: 30 })}
          {text('alter', 'Alter (ca.)', { maxLength: 30 })}
          {text('chip', 'Chip', { maxLength: 40, inputMode: 'numeric' })}
        </div>
        {feld('zustand', 'Allgemeinzustand', 'z. B. Ernährungszustand, Fell, Pfoten, trinkt/frisst')}
        {feld('verletzungen', 'Verletzungen / Auffälligkeiten', 'z. B. Wunde am linken Vorderlauf, humpelt')}
        {feld('verhalten', 'Verhalten', 'z. B. ängstlich, schnappt bei Annäherung, verträglich mit Hündinnen')}
        {text('mitgegeben', 'Mitgegeben', { maxLength: 200, placeholder: 'z. B. Halsband, Leine, Futter, Medikamente' })}
        {feld('bemerkung', 'Bemerkung')}
        {fehler && <Hinweis art="fehler">{fehler}</Hinweis>}
        <div className="grid grid-cols-2 gap-2">
          <Knopf art="leise" onClick={() => setForm(null)}>Abbrechen</Knopf>
          <Knopf type="submit" laedt={laedt}>Speichern</Knopf>
        </div>
      </form>
    );
  }

  const abgelaufen = p?.fristBis && p.fristBis < new Date().toISOString().slice(0, 10);
  return (
    <div className="space-y-2 text-sm">
      {p ? (
        <div className={`rounded-xl p-3 ring-1 ${abgelaufen ? 'bg-red-50 ring-red-300 dark:bg-red-950/30' : 'bg-violet-50 ring-violet-300 dark:bg-violet-950/30'}`}>
          <p><b>{p.uebernehmer}</b> <span className="text-slate-500">({ART_NAME[p.uebernehmerArt]})</span></p>
          <p className={abgelaufen ? 'font-bold text-sos-rot' : ''}>Endlösung bis {datumDe(p.fristBis)}{abgelaufen ? ' – Frist abgelaufen' : ''}</p>
          {p.zustand && <p className="text-slate-600 dark:text-slate-300">{p.zustand}</p>}
          <p className="text-xs text-slate-500">erstellt von {p.erstelltVon}</p>
        </div>
      ) : <p className="text-slate-500">Noch kein Übernahmeprotokoll. Es hält fest, wer den Hund übernimmt, bis wann eine Endlösung gefunden sein muss und in welchem Zustand der Hund ist.</p>}
      <div className="flex gap-2">
        {darf && <Knopf art="sekundaer" className="flex-1" onClick={() => setForm(p ? { ...p } : vorschlag(a, s.name))}>{p ? 'Bearbeiten' : 'Protokoll anlegen'}</Knopf>}
        {p && <Link to={`/anfragen/${a.id}/protokoll${(hund ?? 1) > 1 ? `?hund=${hund}` : ''}`} className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-himmel-700 px-3 font-semibold text-white"><Icon name="drucker" className="h-5 w-5" /> PDF</Link>}
      </div>
    </div>
  );
}
