import { useState } from 'react';
import { klassen } from '../lib/helfer';
import type { Region } from '../lib/model';
import { Icon } from './Icon';

/**
 * Regionen wählen, eingeklappt: oben nur die gewählten Regionen, die volle Liste (mit Suche) erst nach dem Aufklappen.
 * Bei 95 PLZ-Regionen bleibt die Seite so übersichtlich.
 */
export function RegionenWahl({ alle, wert, onChange, gesperrt, klein }: {
  alle: Region[]; wert: string[]; onChange: (neu: string[]) => void; gesperrt?: boolean; klein?: boolean;
}) {
  const [offen, setOffen] = useState(false);
  const [suche, setSuche] = useState('');
  const gewaehlt = alle.filter((r) => wert.includes(r.id));
  const q = suche.trim().toLowerCase();
  const liste = q ? alle.filter((r) => `${r.name} ${r.plz ?? ''}`.toLowerCase().includes(q)) : alle;
  const umschalten = (id: string) => onChange(wert.includes(id) ? wert.filter((x) => x !== id) : [...wert, id]);
  const chip = klein ? 'min-h-9 px-3 text-xs' : 'min-h-10 px-3 text-sm';

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {gewaehlt.length === 0 && <span className="text-sm text-slate-500">keine Region gewählt</span>}
        {gewaehlt.map((r) => (
          <span key={r.id} className={klassen('inline-flex items-center gap-1 rounded-full bg-himmel-700 font-semibold text-white', chip)}>
            {r.name}
            {!gesperrt && (
              <button type="button" onClick={() => umschalten(r.id)} className="-mr-1 flex h-7 w-7 items-center justify-center rounded-full hover:bg-white/20" aria-label={`${r.name} entfernen`}>
                <Icon name="x" className="h-4 w-4" />
              </button>
            )}
          </span>
        ))}
      </div>
      {!gesperrt && (
        <button type="button" onClick={() => setOffen(!offen)} aria-expanded={offen}
          className="flex min-h-11 w-full items-center justify-between rounded-xl bg-himmel-50 px-3 text-sm font-semibold text-himmel-800 ring-1 ring-himmel-200 dark:bg-slate-800 dark:text-himmel-100 dark:ring-slate-600">
          <span>{offen ? 'Regionen zuklappen' : gewaehlt.length ? 'Regionen ändern' : 'Regionen wählen'}</span>
          <Icon name="rechts" className={klassen('h-5 w-5 transition-transform', offen && 'rotate-90')} />
        </button>
      )}
      {offen && !gesperrt && (
        <div className="space-y-2 rounded-xl p-2 ring-1 ring-himmel-200 dark:ring-slate-600">
          <input className="eingabe" value={suche} onChange={(e) => setSuche(e.target.value)} placeholder="Suchen: Stadt oder PLZ, z. B. 85 oder München" aria-label="Region suchen" />
          <div className="flex max-h-72 flex-wrap gap-2 overflow-y-auto">
            {liste.map((r) => {
              const an = wert.includes(r.id);
              return (
                <button type="button" key={r.id} aria-pressed={an} onClick={() => umschalten(r.id)}
                  className={klassen('rounded-full font-semibold ring-1', chip, an ? 'bg-himmel-700 text-white ring-himmel-700' : 'bg-white ring-himmel-300 dark:bg-slate-900')}>
                  {r.name}
                </button>
              );
            })}
            {!liste.length && <p className="p-2 text-sm text-slate-500">Keine Region gefunden.</p>}
          </div>
        </div>
      )}
    </div>
  );
}
