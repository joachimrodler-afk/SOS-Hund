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
