import { useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { klassen } from '../lib/helfer';
import { AUFGABEN, ROLLEN_NAME, istAufnahme, type AnfrageDetail, type AufgabeKey, type Sitzung } from '../lib/model';
import { useSitzung } from '../lib/sitzung';
import { Icon } from './Icon';
import { Hinweis, Knopf } from './ui';

/** Darf diese Person die Aufgabe übernehmen? Leitung: alle; Helfer im Team: nur die Unterbringung */
export function darfAufgabe(a: AnfrageDetail, s: Pick<Sitzung, 'rolle'>, k: AufgabeKey): boolean {
  if (a.anonymisiert) return false;
  if (k !== 'abrechnung' && ['abgeschlossen', 'abgebrochen', 'verworfen'].includes(a.status)) return false;
  if (a.rechte.aufgaben) return true;
  return k === 'unterbringung' && !!a.rechte.imTeam && s.rolle !== 'behoerde' && !istAufnahme(s.rolle);
}

const titel = (k: AufgabeKey) => AUFGABEN.find((x) => x.id === k)!.titel;

function useUebernehmen(a: AnfrageDetail, setA: (a: AnfrageDetail) => void) {
  const [laedt, setLaedt] = useState('');
  const [fehler, setFehler] = useState('');
  async function setzen(k: AufgabeKey, an: boolean, frage?: string) {
    if (frage && !confirm(frage)) return;
    setLaedt(k); setFehler('');
    try { setA(await api<AnfrageDetail>('aufgabe_setzen', { id: a.id, aufgabe: k, an })); } catch (e) { setFehler((e as Error).message); } finally { setLaedt(''); }
  }
  return { laedt, fehler, setzen };
}

/**
 * Sperrt einen Bereich, solange jemand anderes die Aufgabe übernommen hat.
 * Antippen zeigt den Hinweis „zuerst selbst übernehmen“ mit Knopf.
 */
export function AufgabeSperre({ a, setA, k, children }: { a: AnfrageDetail; setA: (a: AnfrageDetail) => void; k: AufgabeKey; children: ReactNode }) {
  const s = useSitzung()!;
  const [offen, setOffen] = useState(false);
  const { laedt, fehler, setzen } = useUebernehmen(a, setA);
  const z = a.details.aufgaben?.[k];
  const kann = darfAufgabe(a, s, k);
  if (z?.id === s.mitgliedId) return <>{children}</>;
  if (!z) {
    // Noch niemand zuständig: wer hier etwas einträgt, übernimmt die Aufgabe – vorher nachfragen
    if (!kann) return <>{children}</>;
    return (
      <div className="space-y-2" onClickCapture={(e) => {
        const ziel = (e.target as HTMLElement).closest('button, a, select, input[type="checkbox"], input[type="radio"], [role="radio"]');
        if (!ziel || ziel.closest('[data-ohne-aufgabe]')) return;
        e.preventDefault(); e.stopPropagation(); setOffen(true);
      }}>
        {offen && (
          <div data-ohne-aufgabe>
            <Hinweis art="warnung">
              <p className="font-semibold">Damit übernimmst du die Aufgabe „{titel(k)}“ – fortfahren?</p>
              <p className="text-sm">Danach bist du zuständig, und der Bereich ist für andere gesperrt, bis du ihn abgibst.</p>
              {fehler && <p className="text-sm text-red-700">{fehler}</p>}
              <div className="mt-2 flex gap-2">
                <Knopf className="flex-1" laedt={laedt === k} onClick={() => { void setzen(k, true).then(() => setOffen(false)); }}>
                  <Icon name="haken" className="h-5 w-5" /> Übernehmen
                </Knopf>
                <Knopf art="leise" onClick={() => setOffen(false)}>Abbrechen</Knopf>
              </div>
            </Hinweis>
          </div>
        )}
        {children}
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <p className="flex items-center gap-2 text-sm font-semibold text-slate-600 dark:text-slate-300">
        <span aria-hidden>🔒</span> Gesperrt – {z.name} ({ROLLEN_NAME[z.rolle] ?? z.rolle}) kümmert sich um „{titel(k)}“.
      </p>
      {offen && (
        <Hinweis art="warnung">
          <p className="font-semibold">Bitte übernimm die Aufgabe „{titel(k)}“ zuerst selbst.</p>
          <p className="text-sm">{z.name} kümmert sich gerade darum{kann ? ' und wird benachrichtigt, wenn du übernimmst.' : '.'}</p>
          {fehler && <p className="text-sm text-red-700">{fehler}</p>}
          <div className="mt-2 flex gap-2">
            {kann && (
              <Knopf className="flex-1" laedt={laedt === k} onClick={() => void setzen(k, true, `${z.name} kümmert sich bereits. Aufgabe „${titel(k)}“ selbst übernehmen?`)}>
                <Icon name="haken" className="h-5 w-5" /> Aufgabe selbst übernehmen
              </Knopf>
            )}
            <Knopf art="leise" className={kann ? '' : 'w-full'} onClick={() => setOffen(false)}>Abbrechen</Knopf>
          </div>
        </Hinweis>
      )}
      <div className="relative">
        <div className="pointer-events-none select-none opacity-45" aria-hidden>{children}</div>
        <button type="button" className="absolute inset-0 cursor-not-allowed rounded-2xl" aria-label={`Gesperrt – ${z.name} kümmert sich um ${titel(k)}`} onClick={() => setOffen(true)} />
      </div>
    </div>
  );
}

/** Karte „Aufgaben der Leitung“: wer kümmert sich um Prüfen & Angebot, Unterbringung, Abrechnung */
export function AufgabenKarte({ a, setA }: { a: AnfrageDetail; setA: (a: AnfrageDetail) => void }) {
  const s = useSitzung()!;
  const { laedt, fehler, setzen } = useUebernehmen(a, setA);
  const admin = s.rolle === 'admin';

  return (
    <div className="karte space-y-2 p-4">
      <p className="flex items-center gap-2 font-semibold"><Icon name="personen" className="h-5 w-5 text-himmel-700" /> Aufgaben der Leitung</p>
      {fehler && <Hinweis art="fehler">{fehler}</Hinweis>}
      <ul className="divide-y divide-himmel-100 dark:divide-slate-700">
        {AUFGABEN.map((t) => {
          const z = a.details.aufgaben?.[t.id];
          const ich = z?.id === s.mitgliedId;
          const darf = darfAufgabe(a, s, t.id);
          return (
            <li key={t.id} className={klassen('flex items-center gap-3 py-2', z && '-mx-2 rounded-xl bg-green-50 px-2 dark:bg-green-950/30')}>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">{t.titel}
                  {z && <span className="rounded-full bg-green-600 px-2 py-0.5 text-[11px] font-bold text-white">✓ übernommen</span>}</p>
                <p className={klassen('text-xs', z ? 'font-semibold text-green-900 dark:text-green-200' : 'text-slate-500')}>
                  {z ? (ich ? 'Du kümmerst dich' : `${z.name} (${ROLLEN_NAME[z.rolle] ?? z.rolle}) kümmert sich`) : 'noch niemand zuständig'}
                </p>
              </div>
              {darf && (ich
                ? <Knopf art="leise" className="min-h-10 px-3 text-sm" laedt={laedt === t.id} onClick={() => void setzen(t.id, false)}>{admin ? 'Aufgabe zurückgeben' : 'Abgeben'}</Knopf>
                : z
                  ? <Knopf art="leise" className="min-h-10 px-3 text-sm" laedt={laedt === t.id}
                      onClick={() => void setzen(t.id, true, `${z.name} kümmert sich bereits. Aufgabe „${t.titel}“ selbst übernehmen?`)}>Selbst übernehmen</Knopf>
                  : <Knopf art={admin ? 'primaer' : 'sekundaer'} className="min-h-10 px-3 text-sm" laedt={laedt === t.id} onClick={() => void setzen(t.id, true)}>
                      {admin ? 'Aufgabe übernehmen' : 'Ich kümmere mich'}
                    </Knopf>)}
            </li>
          );
        })}
      </ul>
      {!a.rechte.aufgaben && <p className="text-xs text-slate-500">Zuständigkeiten legt die Regionalleitung fest; die Unterbringung kannst du selbst übernehmen.</p>}
    </div>
  );
}
