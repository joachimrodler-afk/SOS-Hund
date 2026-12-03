import { Link, useParams, useSearchParams } from 'react-router-dom';
import { NurAngemeldet } from '../components/Anmelden';
import { Icon } from '../components/Icon';
import { datumDe } from '../components/Protokoll';
import { Fehler, Laden, Seite, useLaden } from '../components/ui';
import { api } from '../lib/api';
import { fuerHund, type Adresse, type AnfrageDetail, type Protokoll } from '../lib/model';

const ART: Record<Protokoll['uebernehmerArt'], string> = { helfer: 'Helfer/in', pflegestelle: 'Notfall-Pflegestelle', tierheim: 'Tierheim' };
const zeit = (iso?: string) => (iso ? new Date(String(iso).replace(/^'/, '')).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) : '');

/** Übernahmeprotokoll zum Drucken oder als PDF speichern, mit Unterschriftsfeldern */
function Inhalt({ id, hund }: { id: string; hund: number }) {
  const { daten: a0, fehler, neu } = useLaden(() => api<AnfrageDetail>('anfrage_detail', { id }), [id]);
  if (fehler) return <Fehler fehler={fehler} nochmal={neu} />;
  if (!a0) return <Laden />;
  const a = fuerHund(a0, hund);
  const p = a.details.protokoll;
  if (!p) return <p className="karte p-4">Für diesen Fall gibt es noch kein Übernahmeprotokoll. <Link className="underline" to={`/anfragen/${id}`}>Zurück</Link></p>;
  const ad: Partial<Adresse> = a.details.adresse ?? {};
  const zeile = (label: string, wert?: string) => (wert ? <tr><th className="w-44 py-1 pr-3 text-left align-top font-semibold">{label}</th><td className="whitespace-pre-line py-1">{wert}</td></tr> : null);
  return (
    <div className="space-y-4">
      <div className="nicht-drucken flex gap-2">
        <button onClick={() => window.print()} className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-himmel-700 px-4 font-semibold text-white"><Icon name="drucker" className="h-5 w-5" /> Drucken / als PDF speichern</button>
      </div>
      <article className="karte space-y-5 bg-white p-6 text-sm text-slate-900 print:shadow-none print:ring-0">
        <header className="flex flex-wrap justify-between gap-2 border-b border-slate-200 pb-3">
          <div>
            <p className="text-xl font-extrabold">Übernahmeprotokoll{hund > 1 || (a.details.hund?.anzahl ?? 1) > 1 ? ` – Hund ${hund}` : ''}</p>
            <p>Fall {a.nummer}{a.details.beschreibung ? `: ${a.details.beschreibung}` : ''}</p>
          </div>
          <div className="text-right text-xs text-slate-600">
            <p>Netzwerk Hundesicherung · SOS Hund</p>
            <p>erstellt {zeit(p.erstelltAm)} von {p.erstelltVon}</p>
          </div>
        </header>
        <section>
          <h2 className="mb-1 font-bold">Übernahme</h2>
          <table className="w-full"><tbody>
            {zeile('Übernommen von', `${p.uebernehmer} (${ART[p.uebernehmerArt]})`)}
            {zeile('Telefon', p.uebernehmerTelefon)}
            {zeile('Unterbringung', p.uebernehmerAdresse)}
            {zeile('Übergeben von', p.uebergebenVon)}
            {zeile('Übernahme am', zeit(p.zeitpunkt))}
            {zeile('Fundort / Einsatzort', [ad.strasse, `${ad.plz ?? ''} ${ad.ort ?? ''}`.trim()].filter(Boolean).join(', '))}
          </tbody></table>
          <p className="mt-2 rounded-lg border-2 border-slate-800 p-2 font-bold">Eine Endlösung (Tierheim, Halter, Vermittlung) muss bis spätestens {datumDe(p.fristBis)} gefunden sein.</p>
        </section>
        <section>
          <h2 className="mb-1 font-bold">Hund: Typ und Zustand</h2>
          <table className="w-full"><tbody>
            {zeile('Typ / Rasse', p.typ)}
            {zeile('Geschlecht', p.geschlecht)}
            {zeile('Alter (ca.)', p.alter)}
            {zeile('Chip', p.chip)}
            {zeile('Allgemeinzustand', p.zustand)}
            {zeile('Verletzungen', p.verletzungen)}
            {zeile('Verhalten', p.verhalten)}
            {zeile('Mitgegeben', p.mitgegeben)}
            {zeile('Bemerkung', p.bemerkung)}
          </tbody></table>
        </section>
        <section className="grid grid-cols-2 gap-8 pt-8">
          <div className="border-t border-slate-800 pt-1 text-xs">Ort, Datum, Unterschrift übergebende Person</div>
          <div className="border-t border-slate-800 pt-1 text-xs">Ort, Datum, Unterschrift übernehmende Person / Stelle</div>
        </section>
        <footer className="border-t border-slate-200 pt-2 text-xs text-slate-600">
          Die übernehmende Person bzw. Stelle versorgt den Hund bis zur Endlösung artgerecht, meldet Veränderungen am Gesundheitszustand
          sofort der Regionalleitung und gibt den Hund nicht ohne Absprache weiter.
        </footer>
      </article>
    </div>
  );
}

export default function ProtokollDruck() {
  const { id = '' } = useParams();
  const [q] = useSearchParams();
  const hund = Number(q.get('hund')) || 1;
  return (
    <Seite titel="Übernahmeprotokoll">
      <NurAngemeldet><Inhalt id={id} hund={hund} /></NurAngemeldet>
    </Seite>
  );
}
