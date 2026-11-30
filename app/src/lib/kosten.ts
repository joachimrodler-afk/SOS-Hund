import type { Einstellungen, KostenSaetze } from './model';

export const euro = (x: number) => x.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
export const zahlDe = (x: number) => x.toLocaleString('de-DE', { maximumFractionDigits: 2 });

const n = (v: unknown) => Number(String(v ?? '').replace(',', '.')) || 0;

export function saetze(e: Partial<Einstellungen>): KostenSaetze {
  return { stunde: n(e.kostenStunde), km: n(e.kostenKm), pauschale: n(e.kostenPauschale), mwst: n(e.rechnungMwst) };
}

/** Grobe Spanne wie im Backend: Helfer × (Stunden × Satz + Fahrt hin und zurück + Pauschale) */
export function prognose(e: Partial<Einstellungen>) {
  const k = saetze(e);
  const fahrt = 2 * n(e.kostenKmSchaetzung) * k.km + k.pauschale;
  return {
    von: Math.round((n(e.kostenHelferMin) || 1) * ((n(e.kostenStundenMin) || 1) * k.stunde + fahrt)),
    bis: Math.round((n(e.kostenHelferMax) || 1) * ((n(e.kostenStundenMax) || 1) * k.stunde + fahrt)),
  };
}

export function postenBetrag(p: { stunden: number; km: number; stauMin: number }, k: KostenSaetze) {
  return Math.round((p.stunden * k.stunde + (p.stauMin / 60) * k.stunde + p.km * k.km + k.pauschale) * 100) / 100;
}

export interface Beispiel { titel: string; helfer: number; stunden: number; kmEinfach: number; stauMin: number }
export const BEISPIELE: Beispiel[] = [
  { titel: 'Kleiner Einsatz', helfer: 2, stunden: 1, kmEinfach: 15, stauMin: 0 },
  { titel: 'Typischer Einsatz', helfer: 3, stunden: 2, kmEinfach: 25, stauMin: 15 },
  { titel: 'Aufwendiger Einsatz', helfer: 4, stunden: 2.5, kmEinfach: 30, stauMin: 20 },
];

/** Beispielrechnung mit denselben Regeln wie die Abrechnung */
export function beispielRechnung(b: Beispiel, k: KostenSaetze) {
  const zeit = b.helfer * b.stunden * k.stunde;
  const stau = b.helfer * (b.stauMin / 60) * k.stunde;
  const fahrt = b.helfer * 2 * b.kmEinfach * k.km;
  const pauschale = b.helfer * k.pauschale;
  const netto = Math.round((zeit + stau + fahrt + pauschale) * 100) / 100;
  const mwst = Math.round(netto * k.mwst) / 100;
  return { zeit, stau, fahrt, pauschale, netto, mwst, brutto: Math.round((netto + mwst) * 100) / 100 };
}
