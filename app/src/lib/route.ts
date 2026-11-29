// Entfernung über freie Dienste von OpenStreetMap (ohne Google): Nominatim sucht den Ort, OSRM die Route.

export interface Punkt { lat: number; lon: number }

export async function ortSuchen(text: string): Promise<Punkt> {
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=de&q=${encodeURIComponent(text)}`;
  const r = await fetch(url, { headers: { Accept: 'application/json' } });
  const j = (await r.json()) as { lat: string; lon: string }[];
  if (!j.length) throw new Error(`„${text}“ nicht gefunden`);
  return { lat: Number(j[0].lat), lon: Number(j[0].lon) };
}

/** Straßenkilometer über alle Punkte der Reihe nach (z. B. Start → Einsatzort → Tierheim → Start) */
export async function strassenKm(punkte: Punkt[]): Promise<number> {
  const pfad = punkte.map((p) => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`).join(';');
  const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${pfad}?overview=false`);
  const j = (await r.json()) as { code: string; routes?: { distance: number }[] };
  if (j.code !== 'Ok' || !j.routes?.length) throw new Error('Keine Route gefunden');
  return Math.round(j.routes[0].distance / 100) / 10;
}
