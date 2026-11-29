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
