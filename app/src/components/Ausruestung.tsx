import { useState } from 'react';
import type { MaterialPosten } from '../lib/einsatz';
import { klassen } from '../lib/helfer';
import { Icon } from './Icon';
import { Knopf } from './ui';

/**
 * Auswahlliste für Equipment: feste Vorschläge (Handout bzw. eigene Ausrüstung) zum Anhaken mit Anzahl,
 * dazu Freitext für weitere Sachen.
 */
export function AusruestungAuswahl({ vorschlaege, wert, onChange, kompakt }: {
  vorschlaege: string[]; wert: MaterialPosten[]; onChange: (neu: MaterialPosten[]) => void; kompakt?: boolean;
}) {
  const [frei, setFrei] = useState('');
  const namen = [...new Set([...vorschlaege, ...wert.map((m) => m.name)])];
  const anzahl = (n: string) => wert.find((m) => m.name === n)?.anzahl ?? 0;
  const setze = (n: string, z: number) =>
    onChange(z <= 0 ? wert.filter((m) => m.name !== n) : anzahl(n) ? wert.map((m) => (m.name === n ? { ...m, anzahl: z } : m)) : [...wert, { name: n, anzahl: z }]);
  const dazu = () => { const t = frei.trim(); if (t) { setze(t, Math.max(1, anzahl(t))); setFrei(''); } };

  return (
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
}
