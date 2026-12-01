import { Link } from 'react-router-dom';
import { NurAngemeldet } from '../../components/Anmelden';
import { Icon } from '../../components/Icon';
import { TierheimZeile } from '../../components/Tierheime';
import { Fehler, Laden, Seite, useLaden } from '../../components/ui';
import { api } from '../../lib/api';
import type { Tierheim } from '../../lib/model';
import { useSitzung } from '../../lib/sitzung';

/** Aufnahmefähige Tierheime und Notfall-Pflegestellen der eigenen Regionen – sie pflegen ihre freien Plätze selbst */
function Inhalt() {
  const s = useSitzung()!;
  const liste = useLaden(() => api<Tierheim[]>('tierheime_liste', {}), [s.token]);
  const alle = liste.daten ?? [];
  const heime = alle.filter((t) => t.art !== 'pflegestelle');
  const pflege = alle.filter((t) => t.art === 'pflegestelle');
  const frei = (l: Tierheim[]) => l.reduce((n, t) => n + t.plaetze, 0);
  const einladen = (rolle: string, text: string) => (
    <Link to={`/verwaltung/zugaenge?rolle=${rolle}`} className="flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-himmel-700 px-2 text-center font-bold text-white shadow">
      <Icon name="einladung" className="h-5 w-5 shrink-0" /> {text}
    </Link>
  );
  const block = (titel: string, l: Tierheim[], leer: string) => (
    <section className="space-y-2">
      <p className="text-sm font-semibold">{titel}: {l.length} · {frei(l)} freie Plätze</p>
      {l.length ? (
        <ul className="karte divide-y divide-himmel-100 overflow-hidden dark:divide-slate-700">
          {l.map((t) => (
            <li key={t.id}>
              <TierheimZeile t={t} rechts={<Link to={`/verwaltung/mitglieder?id=${t.id}`} className="text-sm font-semibold text-himmel-700 underline dark:text-himmel-300">Zugang</Link>} />
            </li>
          ))}
        </ul>
      ) : <p className="karte p-4 text-center text-sm text-slate-500">{leer}</p>}
    </section>
  );
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">
        Tierheime und Notfall-Pflegestellen bekommen einen eigenen Zugang und tragen ihre freien Plätze selbst ein. Im Fall wählen die Helfer daraus das Transportziel; Pflegestellen werden genommen, wenn kein Tierheim frei ist.
      </p>
      <div className="grid grid-cols-2 gap-2">
        {einladen('tierheim', 'Tierheim einladen')}
        {einladen('pflegestelle', 'Pflegestelle einladen')}
      </div>
      {liste.laedt && !liste.daten ? <Laden /> : liste.fehler ? <Fehler fehler={liste.fehler} nochmal={liste.neu} /> : (
        <>
          {block('Tierheime', heime, 'Noch keine Tierheime in deinen Regionen.')}
          {block('Notfall-Pflegestellen', pflege, 'Noch keine Notfall-Pflegestellen in deinen Regionen.')}
        </>
      )}
    </div>
  );
}

export default function Tierheime() {
  return (
    <Seite titel="Tierheime & Pflegestellen">
      <NurAngemeldet rollen={['regionalleiter', 'admin']}><Inhalt /></NurAngemeldet>
    </Seite>
  );
}
