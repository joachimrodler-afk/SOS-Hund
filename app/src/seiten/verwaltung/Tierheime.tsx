import { Link } from 'react-router-dom';
import { NurAngemeldet } from '../../components/Anmelden';
import { Icon } from '../../components/Icon';
import { TierheimZeile } from '../../components/Tierheime';
import { Fehler, Laden, Seite, useLaden } from '../../components/ui';
import { api } from '../../lib/api';
import type { Tierheim } from '../../lib/model';
import { useSitzung } from '../../lib/sitzung';

/** Aufnahmefähige Tierheime der eigenen Regionen – die Tierheime pflegen ihre freien Plätze selbst */
function Inhalt() {
  const s = useSitzung()!;
  const liste = useLaden(() => api<Tierheim[]>('tierheime_liste', {}), [s.token]);
  const frei = (liste.daten ?? []).reduce((n, t) => n + t.plaetze, 0);
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">
        Tierheime bekommen einen eigenen Zugang und tragen ihre freien Plätze selbst ein. Im Fall wählen die Helfer daraus das Transportziel.
      </p>
      <Link to="/verwaltung/zugaenge?rolle=tierheim" className="flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-himmel-700 font-bold text-white shadow">
        <Icon name="einladung" className="h-5 w-5" /> Tierheim einladen
      </Link>
      {liste.laedt && !liste.daten ? <Laden /> : liste.fehler ? <Fehler fehler={liste.fehler} nochmal={liste.neu} /> : (
        <>
          <p className="text-sm font-semibold">{liste.daten!.length} Tierheime · {frei} freie Plätze</p>
          {liste.daten!.length ? (
            <ul className="karte divide-y divide-himmel-100 overflow-hidden dark:divide-slate-700">
              {liste.daten!.map((t) => (
                <li key={t.id}>
                  <TierheimZeile t={t} rechts={<Link to={`/verwaltung/mitglieder?id=${t.id}`} className="text-sm font-semibold text-himmel-700 underline dark:text-himmel-300">Zugang</Link>} />
                </li>
              ))}
            </ul>
          ) : <p className="karte p-4 text-center text-sm text-slate-500">Noch keine Tierheime in deinen Regionen.</p>}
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
