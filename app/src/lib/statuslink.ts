import { SPEICHER } from '../config';

/** Persönlicher Link, unter dem der Auftraggeber den Stand seiner Meldung sieht */
export const statusUrl = (token: string) => `${location.origin}${location.pathname}#/stand/${token}`;

const KEY = SPEICHER + 'meine.meldungen';
export interface EigeneMeldung { token: string; nummer: string; zeit: string }

/** Meldungen, die auf diesem Gerät abgeschickt wurden – damit der Melder sie auf der Startseite wiederfindet */
export function eigeneMeldungen(): EigeneMeldung[] {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]') as EigeneMeldung[]; } catch { return []; }
}
export function eigeneMeldungMerken(m: EigeneMeldung) {
  try { localStorage.setItem(KEY, JSON.stringify([m, ...eigeneMeldungen().filter((x) => x.token !== m.token)].slice(0, 10))); } catch { /* ignorieren */ }
}
