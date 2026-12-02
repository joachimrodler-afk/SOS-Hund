import { SPEICHER } from '../config';

/** Persönlicher Link, unter dem der Auftraggeber den Stand seiner Meldung sieht */
export const statusUrl = (token: string) => `${location.origin}${location.pathname}#/stand/${token}`;

export const MELDUNGEN_KEY = SPEICHER + 'meine.meldungen';
const KEY = MELDUNGEN_KEY;
/** endeSeit: wann die Meldung als erledigt gesehen wurde – nach 30 Tagen wird sie ausgeblendet */
export interface EigeneMeldung { token: string; nummer: string; zeit: string; endeSeit?: string }
const TAGE_30 = 30 * 24 * 3600e3;

/** alle gespeicherten Einträge, auch doppelte (zum Aufräumen) */
export function lesen(): EigeneMeldung[] {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]') as EigeneMeldung[]; } catch { return []; }
}
function schreiben(l: EigeneMeldung[]) {
  try { localStorage.setItem(KEY, JSON.stringify(l.slice(0, 10))); } catch { /* ignorieren */ }
}

/** Meldungen, die auf diesem Gerät abgeschickt wurden – ohne Doppelte (gleiche Nummer: die neueste) und ohne seit 30 Tagen erledigte */
export function eigeneMeldungen(): EigeneMeldung[] {
  const gesehen = new Set<string>();
  return lesen()
    .filter((m) => { if (gesehen.has(m.nummer)) return false; gesehen.add(m.nummer); return true; })
    .filter((m) => !m.endeSeit || Date.now() - new Date(m.endeSeit).getTime() < TAGE_30);
}
export function eigeneMeldungMerken(m: EigeneMeldung) {
  schreiben([m, ...lesen().filter((x) => x.token !== m.token && x.nummer !== m.nummer)]);
}
export function eigeneMeldungEntfernen(token: string) {
  schreiben(lesen().filter((x) => x.token !== token));
}
/** Merkt sich, dass die Meldung erledigt ist (einmalig, für die 30-Tage-Frist) */
export function eigeneMeldungErledigt(token: string) {
  const l = lesen();
  const m = l.find((x) => x.token === token);
  if (m && !m.endeSeit) { m.endeSeit = new Date().toISOString(); schreiben(l); }
}
