import { useState } from 'react';
import { statusUrl } from '../lib/statuslink';
import { Icon } from './Icon';
import { Knopf } from './ui';

/** Link zum Stand der Meldung: kopieren, teilen oder öffnen */
export function StatusLinkBox({ token, nummer, fuerAuftraggeber }: { token: string; nummer?: string; fuerAuftraggeber?: boolean }) {
  const url = statusUrl(token);
  const [kopiert, setKopiert] = useState(false);
  const teilenMoeglich = typeof navigator !== 'undefined' && 'share' in navigator;
  async function kopieren() {
    try { await navigator.clipboard.writeText(url); setKopiert(true); window.setTimeout(() => setKopiert(false), 2500); } catch { window.prompt('Link kopieren:', url); }
  }
  async function teilen() {
    try {
      await navigator.share({ title: `SOS Hund – Meldung ${nummer ?? ''}`.trim(), text: fuerAuftraggeber ? 'Hier sehen Sie den aktuellen Stand Ihrer Meldung:' : 'Stand meiner Meldung:', url });
    } catch { /* abgebrochen */ }
  }
  return (
    <div className="space-y-2">
      <p className="break-all rounded-xl bg-himmel-50 p-2 font-mono text-xs dark:bg-slate-800">{url}</p>
      <div className={teilenMoeglich ? 'grid grid-cols-2 gap-2' : 'grid gap-2'}>
        <Knopf art="sekundaer" onClick={kopieren}><Icon name={kopiert ? 'haken' : 'kopieren'} className="h-5 w-5" /> {kopiert ? 'Kopiert' : 'Link kopieren'}</Knopf>
        {teilenMoeglich && <Knopf art="sekundaer" onClick={teilen}><Icon name="flieger" className="h-5 w-5" /> Teilen</Knopf>}
      </div>
    </div>
  );
}
