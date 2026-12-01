import { useEffect, useState, type ReactNode } from 'react';
import { klassen } from '../lib/helfer';
import { Icon } from './Icon';

const SPEICHER = 'sos-hund.klapp.';
const EREIGNIS = 'sos-klapp-oeffnen';

function gemerkt(id: string): boolean | null {
  try { const v = localStorage.getItem(SPEICHER + id); return v === null ? null : v === '1'; } catch { return null; }
}
function merken(id: string, offen: boolean) {
  try { localStorage.setItem(SPEICHER + id, offen ? '1' : '0'); } catch { /* ohne Speicher: nur für diese Sitzung */ }
}

/** Karte von außen öffnen und hinscrollen (z. B. aus der Sprungleiste) */
export function klappKarteZeigen(id: string) {
  window.dispatchEvent(new CustomEvent(EREIGNIS, { detail: id }));
  window.setTimeout(() => document.getElementById('karte-' + id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
}

/**
 * Karte der Anfrageseite, per Tipp auf die Überschrift auf- und zuklappbar.
 * Der Zustand wird pro Gerät gemerkt; ohne gemerkten Zustand gilt `zu`.
 * `behalten`: Inhalt beim Zuklappen nur verstecken (z. B. Leaflet-Karte), `onAuf` meldet das Aufklappen.
 */
export function KlappKarte({ id, titel, icon, rechts, kurz, zu = false, behalten = false, onAuf, className, children }: {
  id: string; titel: ReactNode; icon: string; rechts?: ReactNode; kurz?: ReactNode; zu?: boolean; behalten?: boolean;
  onAuf?: () => void; className?: string; children: ReactNode;
}) {
  const [offen, setOffenRoh] = useState(() => gemerkt(id) ?? !zu);
  const setOffen = (v: boolean) => { setOffenRoh(v); merken(id, v); if (v) onAuf?.(); };

  useEffect(() => {
    const auf = (e: Event) => { if ((e as CustomEvent<string>).detail === id) { setOffenRoh(true); onAuf?.(); } };
    window.addEventListener(EREIGNIS, auf);
    return () => window.removeEventListener(EREIGNIS, auf);
  }, [id, onAuf]);

  return (
    <section id={'karte-' + id} className={klassen('karte scroll-mt-36 p-4', className)}>
      <div className="flex items-center gap-2">
        <button type="button" className="flex min-h-10 flex-1 items-center gap-2 text-left font-bold" aria-expanded={offen} onClick={() => setOffen(!offen)}>
          <Icon name={icon} className="h-5 w-5 shrink-0 text-sos-rot" />
          <span>{titel}</span>
          {!offen && kurz && <span className="min-w-0 truncate text-sm font-normal text-slate-500">· {kurz}</span>}
          <Icon name="rechts" className={klassen('ml-auto h-4 w-4 shrink-0 text-slate-400 transition-transform', offen && 'rotate-90')} />
        </button>
        {rechts}
      </div>
      {behalten ? <div className={klassen('mt-3 space-y-3', !offen && 'hidden')}>{children}</div> : offen && <div className="mt-3 space-y-3">{children}</div>}
    </section>
  );
}
