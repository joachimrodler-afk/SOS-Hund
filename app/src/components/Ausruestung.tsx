import { useState } from 'react';
import type { MaterialPosten } from '../lib/einsatz';
import { klassen } from '../lib/helfer';
import { Icon } from './Icon';
import { Knopf } from './ui';

/**
 * Auswahlliste für Equipment: feste Vorschläge (Handout bzw. eigene Ausrüstung) zum Anhaken mit Anzahl,
 * dazu Freitext für weitere Sachen.
 */
export function AusruestungAuswahl({ vorschlaege, wert, onChange, kompakt, einklappbar, titel = 'Ausrüstung' }: {
  vorschlaege: string[]; wert: MaterialPosten[]; onChange: (neu: MaterialPosten[]) => void; kompakt?: boolean;
  /** eingeklappt: nur das Gewählte als Liste, die volle Auswahl erst nach dem Aufklappen */
  einklappbar?: boolean; titel?: string;
}) {
  const [frei, setFrei] = useState('');
  const [offen, setOffen] = useState(false);
  const namen = [...new Set([...vorschlaege, ...wert.map((m) => m.name)])];
  const anzahl = (n: string) => wert.find((m) => m.name === n)?.anzahl ?? 0;
  const setze = (n: string, z: number) =>
    onChange(z <= 0 ? wert.filter((m) => m.name !== n) : anzahl(n) ? wert.map((m) => (m.name === n ? { ...m, anzahl: z } : m)) : [...wert, { name: n, anzahl: z }]);
  const dazu = () => { const t = frei.trim(); if (t) { setze(t, Math.max(1, anzahl(t))); setFrei(''); } };

  const auswahl = (
    <div className="space-y-2">
      <ul className={klassen('grid gap-x-4 gap-y-1', !kompakt && 'sm:grid-cols-2')}>
        {namen.map((n) => (
          <li key={n} className="flex min-h-10 items-center gap-2 text-sm">
            <label className="flex flex-1 items-center gap-2">
              <input type="checkbox" className="h-5 w-5" checked={anzahl(n) > 0} onChange={(e) => setze(n, e.target.checked ? 1 : 0)} />
              <span className={klassen(!vorschlaege.includes(n) && 'italic')}>{n}</span>
            </label>
            {anzahl(n) > 0 && (
              <input type="number" min={1} max={999} inputMode="numeric" value={anzahl(n)} onChange={(e) => setze(n, Math.max(1, Number(e.target.value) || 1))}
                className="eingabe h-9 w-16 px-2 py-0 text-sm" aria-label={`Anzahl ${n}`} />
            )}
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <input className="eingabe" value={frei} onChange={(e) => setFrei(e.target.value)} maxLength={60} placeholder="Weiteres Equipment (Freitext) …"
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); dazu(); } }} aria-label="Weiteres Equipment" />
        <Knopf art="sekundaer" onClick={dazu} aria-label="Equipment hinzufügen"><Icon name="plus" className="h-5 w-5" /></Knopf>
      </div>
    </div>
  );
  if (!einklappbar) return auswahl;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {wert.length === 0 && <span className="text-sm text-slate-500">noch nichts eingetragen</span>}
        {wert.map((m) => (
          <span key={m.name} className="inline-flex min-h-9 items-center gap-1 rounded-full bg-himmel-100 px-3 text-sm font-semibold text-himmel-900 dark:bg-slate-700 dark:text-himmel-100">
            {m.name}{m.anzahl > 1 ? ` × ${m.anzahl}` : ''}
            <button type="button" onClick={() => setze(m.name, 0)} className="-mr-1 flex h-7 w-7 items-center justify-center rounded-full hover:bg-himmel-200 dark:hover:bg-slate-600" aria-label={`${m.name} entfernen`}>
              <Icon name="x" className="h-4 w-4" />
            </button>
          </span>
        ))}
      </div>
      <button type="button" onClick={() => setOffen(!offen)} aria-expanded={offen}
        className="flex min-h-11 w-full items-center justify-between rounded-xl bg-himmel-50 px-3 text-sm font-semibold text-himmel-800 ring-1 ring-himmel-200 dark:bg-slate-800 dark:text-himmel-100 dark:ring-slate-600">
        <span>{offen ? `${titel} zuklappen` : wert.length ? `${titel} ändern` : `${titel} wählen`}</span>
        <Icon name="rechts" className={klassen('h-5 w-5 transition-transform', offen && 'rotate-90')} />
      </button>
      {offen && <div className="rounded-xl p-3 ring-1 ring-himmel-200 dark:ring-slate-600">{auswahl}</div>}
    </div>
  );
}
