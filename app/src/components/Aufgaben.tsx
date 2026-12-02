import { useState } from 'react';
import { api } from '../lib/api';
import { klassen } from '../lib/helfer';
import { AUFGABEN, ROLLEN_NAME, type AnfrageDetail, type AufgabeKey } from '../lib/model';
import type { Sitzung } from '../lib/model';
import { useSitzung } from '../lib/sitzung';
import { Icon } from './Icon';
import { Hinweis, Knopf } from './ui';

/**
 * Hat ein Admin die Aufgabe übernommen, darf die Regionalleitung trotzdem handeln –
 * aber erst nach dem Hinweis und einer Bestätigung. Gibt true zurück, wenn es weitergehen darf.
 */
export function aufgabeFreigabe(a: AnfrageDetail, s: Pick<Sitzung, 'rolle' | 'mitgliedId'>, k: AufgabeKey): boolean {
  const z = a.details.aufgaben?.[k];
  if (!z || z.rolle !== 'admin' || s.rolle === 'admin' || z.id === s.mitgliedId) return true;
  const t = AUFGABEN.find((x) => x.id === k)!.titel;
  return confirm(`Der Admin ${z.name} kümmert sich um „${t}“. Trotzdem fortfahren?`);
}

/** Karte „Aufgaben der Leitung“: wer kümmert sich um Unterbringung, Prüfen & Angebot, Kontakt Behörden, Abrechnung */
export function AufgabenKarte({ a, setA }: { a: AnfrageDetail; setA: (a: AnfrageDetail) => void }) {
  const s = useSitzung()!;
  const [laedt, setLaedt] = useState('');
  const [fehler, setFehler] = useState('');
  const darf = !!a.rechte.aufgaben && !a.anonymisiert && !['abgeschlossen', 'abgebrochen', 'verworfen'].includes(a.status);
  const admin = s.rolle === 'admin';

  async function setzen(k: AufgabeKey, an: boolean, frage?: string) {
    if (frage && !confirm(frage)) return;
    setLaedt(k); setFehler('');
    try { setA(await api<AnfrageDetail>('aufgabe_setzen', { id: a.id, aufgabe: k, an })); } catch (e) { setFehler((e as Error).message); } finally { setLaedt(''); }
  }

  return (
    <div className="karte space-y-2 p-4">
      <p className="flex items-center gap-2 font-semibold"><Icon name="personen" className="h-5 w-5 text-himmel-700" /> Aufgaben der Leitung</p>
      {fehler && <Hinweis art="fehler">{fehler}</Hinweis>}
      <ul className="divide-y divide-himmel-100 dark:divide-slate-700">
        {AUFGABEN.map((t) => {
          const z = a.details.aufgaben?.[t.id];
          const ich = z?.id === s.mitgliedId;
          const gesperrt = !!z && z.rolle === 'admin' && !admin; // nur ein Admin gibt Admin-Aufgaben zurück
          return (
            <li key={t.id} className={klassen('flex items-center gap-3 py-2', z && '-mx-2 rounded-xl bg-green-50 px-2 dark:bg-green-950/30')}>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">{t.titel}
                  {z && <span className="rounded-full bg-green-600 px-2 py-0.5 text-[11px] font-bold text-white">✓ übernommen</span>}</p>
                <p className={klassen('text-xs', z ? 'font-semibold text-green-900 dark:text-green-200' : 'text-slate-500')}>
                  {z ? `${ich ? 'Du kümmerst dich' : `${z.name} (${ROLLEN_NAME[z.rolle] ?? z.rolle}) kümmert sich`}` : 'noch niemand zuständig'}
                </p>
              </div>
              {darf && !gesperrt && (ich
                ? <Knopf art="leise" className="min-h-10 px-3 text-sm" laedt={laedt === t.id} onClick={() => void setzen(t.id, false)}>{admin ? 'Aufgabe zurückgeben' : 'Abgeben'}</Knopf>
                : z
                  ? <Knopf art="leise" className="min-h-10 px-3 text-sm" laedt={laedt === t.id}
                      onClick={() => void setzen(t.id, true, `${z.name} kümmert sich bereits. Aufgabe „${t.titel}“ selbst übernehmen?`)}>Selbst übernehmen</Knopf>
                  : <Knopf art={admin ? 'primaer' : 'sekundaer'} className="min-h-10 px-3 text-sm" laedt={laedt === t.id} onClick={() => void setzen(t.id, true)}>
                      {admin ? 'Aufgabe übernehmen' : 'Ich kümmere mich'}
                    </Knopf>)}
              {darf && admin && z && !ich && z.rolle === 'admin' && (
                <Knopf art="leise" className="min-h-10 px-3 text-sm" laedt={laedt === t.id} onClick={() => void setzen(t.id, false)}>Zurückgeben</Knopf>
              )}
            </li>
          );
        })}
      </ul>
      {!a.rechte.aufgaben && <p className="text-xs text-slate-500">Zuständigkeiten legt die Regionalleitung fest.</p>}
    </div>
  );
}
