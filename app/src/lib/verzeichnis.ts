/** Tierheim-Verzeichnis (öffentliche Adressen, ohne eigenen Zugang in der App) */
export interface VerzeichnisTierheim {
  id: string;
  name: string;
  strasse: string;
  plz: string;
  ort: string;
  telefon: string;
  /** genähert über den Mittelpunkt der Postleitzahl */
  lat: number;
  lon: number;
  /** nur in der Anzeige: Tierheim hat sich inzwischen mit eigenem Zugang registriert */
  registriert?: boolean;
}

export interface Verzeichnis {
  stand: string;
  quelle: string;
  /** bereits erfasste 2-stellige PLZ-Bereiche */
  bereiche: string[];
  tierheime: VerzeichnisTierheim[];
}

let cache: Promise<Verzeichnis> | null = null;

export function verzeichnisLaden(): Promise<Verzeichnis> {
  cache ??= fetch(`${import.meta.env.BASE_URL}karten/tierheime.json`).then((r) => {
    if (!r.ok) throw new Error('Tierheim-Verzeichnis konnte nicht geladen werden');
    return r.json() as Promise<Verzeichnis>;
  }).catch((e) => { cache = null; throw e; });
  return cache;
}

/** Luftlinie in km */
export function entfernungKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

/** Straße vergleichbar machen („Hauptstraße 5“ = „Hauptstr. 5“) */
export function strasseNorm(s: string): string {
  return s.toLowerCase().replace(/ß/g, 'ss').replace(/stra?sse/g, 'str').replace(/[^a-z0-9äöü]/g, '');
}

/** Gehört der Verzeichnis-Eintrag zu einem registrierten Tierheim (gleiche PLZ und Straße)? */
export function istRegistriert(v: VerzeichnisTierheim, konten: { plz?: string; strasse?: string }[]): boolean {
  return !!registriertesKonto(v, konten);
}

/** passender registrierter Zugang zu einem Verzeichnis-Eintrag */
export function registriertesKonto<K extends { plz?: string; strasse?: string }>(v: VerzeichnisTierheim, konten: K[]): K | undefined {
  const s = strasseNorm(v.strasse);
  return konten.find((k) => {
    if (!k.plz || k.plz !== v.plz || !k.strasse) return false;
    const t = strasseNorm(k.strasse);
    return !!s && !!t && (s === t || s.startsWith(t) || t.startsWith(s));
  });
}

let plzCache: Promise<Record<string, [number, number]>> | null = null;

/** Mittelpunkte aller fünfstelligen Postleitzahlen (WZB plz_geocoord) */
export function plzLageLaden(): Promise<Record<string, [number, number]>> {
  plzCache ??= fetch(`${import.meta.env.BASE_URL}karten/plz5.json`).then((r) => {
    if (!r.ok) throw new Error('Postleitzahl-Daten konnten nicht geladen werden');
    return r.json() as Promise<Record<string, [number, number]>>;
  }).catch((e) => { plzCache = null; throw e; });
  return plzCache;
}

/** Lage einer PLZ; fehlt sie, die nächstgelegene Nummer mit gleichen ersten Stellen */
export function plzLage(plz: string, lagen: Record<string, [number, number]>): [number, number] | null {
  if (!/^\d{5}$/.test(plz)) return null;
  if (lagen[plz]) return lagen[plz];
  for (const n of [3, 2]) {
    const kand = Object.keys(lagen).filter((k) => k.startsWith(plz.slice(0, n)));
    if (kand.length) return lagen[kand.reduce((b, k) => (Math.abs(+k - +plz) < Math.abs(+b - +plz) ? k : b))];
  }
  return null;
}
