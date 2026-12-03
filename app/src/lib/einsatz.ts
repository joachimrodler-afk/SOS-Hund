// Einsatzplanung nach dem Handout „Ampelsystem und Planung“ (Lebenslänglich aggressiv?)

export type EinsatzRolle = 'P1' | 'P2' | 'P3' | 'P4' | 'P5';
export type AmpelFarbe = '' | 'rot' | 'gelb' | 'gruen';
/** umgebung = „Gelände“ laut Handout */
export type AmpelBereich = 'hund' | 'mensch' | 'umgebung';

export interface MaterialPosten { name: string; anzahl: number }
export interface Ansprechpartner { funktion: string; name: string; telefon: string }
export interface Besprechung {
  rollen?: boolean; halter?: boolean; hund?: boolean; gelaende?: boolean; abbruch?: boolean; behoerden?: boolean; ziel?: boolean;
  abbruchwort?: string; zielText?: string;
}
export interface Einsatz {
  ampel?: Partial<Record<AmpelBereich, { farbe: AmpelFarbe; notiz: string }>>;
  rollen?: Record<string, EinsatzRolle>;
  material?: Record<string, MaterialPosten[]>;
  kontakte?: Ansprechpartner[];
  besprechung?: Besprechung;
}

export const ROLLEN: { id: EinsatzRolle; titel: string; aufgabe: string; farbe: string; ring: string; material: string[] }[] = [
  { id: 'P1', titel: 'P1 – am Hund und Einsatzleitung', aufgabe: 'Hat den Fall übernommen und leitet den Einsatz vor Ort. Geht in den Gefahrenbereich und arbeitet am Hund. Trägt die volle Schutzkleidung.', farbe: 'bg-red-600 text-white', ring: 'ring-red-600',
    material: ['Sicherheitsschuhe', 'Vollschutzhose', 'Vollschutzjacke', 'Helm inkl. Nackenschutz', 'Handschuhe', 'Moxon', 'Schild', 'Abwehrspray', 'Cat Grabber', 'Maulkorb', 'Kabelbinder', 'Funkgerät'] },
  { id: 'P2', titel: 'P2 – Zureicher', aufgabe: 'Reicht P1 das Material zu und sichert P1.', farbe: 'bg-yellow-400 text-slate-900', ring: 'ring-yellow-400',
    material: ['Sicherheitsschuhe', 'Moxon', 'Schild', 'Abwehrspray', 'Fangstange', 'Maulkorb', 'Kabelbinder', 'Funkgerät'] },
  { id: 'P3', titel: 'P3 – Bindeglied', aufgabe: 'Verbindung zwischen P2 und P4, hält Kontakt zu Halter bzw. Bezugsperson.', farbe: 'bg-green-600 text-white', ring: 'ring-green-600',
    material: ['Sicherheitsschuhe', 'Moxon', 'Funkgerät'] },
  { id: 'P4', titel: 'P4 – Behörden', aufgabe: 'Verbindung zu Polizei, Veterinäramt und Tierheim. Führt die Gespräche mit den Behörden.', farbe: 'bg-blue-600 text-white', ring: 'ring-blue-600',
    material: ['Sicherheitsschuhe', 'Moxon', 'Funkgerät'] },
  { id: 'P5', titel: 'P5 – Reserve', aufgabe: 'Weitere Helfer ohne feste Aufgabe, z. B. Fahrer, Absicherung, Ablösung.', farbe: 'bg-slate-500 text-white', ring: 'ring-slate-500',
    material: ['Sicherheitsschuhe', 'Funkgerät'] },
];
export const rolleInfo = (id?: string) => ROLLEN.find((r) => r.id === id);

/** Equipment wie in der Liste des Handouts „Ampelsystem und Planung“ – im Konto und beim Übernehmen wählbar, dazu Freitext */
export const EQUIPMENT_HANDOUT = ['Moxon', 'Cat Grabber', 'Polizeischild', 'Handschuhe', 'Sicherheitsschuhe', 'Vollschutzanzug', 'Helm',
  'Kabelbinder', 'Abwehrspray', 'Maulkorb', 'Schlingstange', 'Funkgeräte'];
export const MATERIAL_ALLE = EQUIPMENT_HANDOUT;

export const AMPEL: { id: AmpelBereich; titel: string }[] = [
  { id: 'hund', titel: 'Hund' },
  { id: 'mensch', titel: 'Mensch' },
  { id: 'umgebung', titel: 'Gelände' },
];
export const AMPEL_NAME: Record<Exclude<AmpelFarbe, ''>, string> = { rot: 'hohe Gefahr', gelb: 'Vorsicht', gruen: 'geringe Gefahr' };
export const AMPEL_KLASSE: Record<AmpelFarbe, string> = {
  '': 'bg-slate-100 text-slate-500 dark:bg-slate-800',
  rot: 'bg-red-600 text-white',
  gelb: 'bg-yellow-400 text-slate-900',
  gruen: 'bg-green-600 text-white',
};

/** Gesamtampel = die höchste Gefahr der vier Bereiche */
export function gesamtAmpel(e?: Einsatz): AmpelFarbe {
  const f = AMPEL.map((b) => e?.ampel?.[b.id]?.farbe ?? '');
  return f.includes('rot') ? 'rot' : f.includes('gelb') ? 'gelb' : f.includes('gruen') ? 'gruen' : '';
}

export const BESPRECHUNG: { id: Exclude<keyof Besprechung, 'abbruchwort' | 'zielText'>; text: string }[] = [
  { id: 'rollen', text: 'Rollenverteilung geklärt' },
  { id: 'halter', text: 'Informationen zum Halter eingeholt' },
  { id: 'hund', text: 'Informationen zum Hund bzw. zu den Hunden eingeholt' },
  { id: 'gelaende', text: 'Informationen zum Gelände eingeholt' },
  { id: 'abbruch', text: 'Abbruchsignal geklärt' },
  { id: 'behoerden', text: 'Zusammenarbeit mit Veterinäramt / Polizei geklärt' },
  { id: 'ziel', text: 'Ziel für den Hund geklärt' },
];

export const VOR_ORT = [
  'Lagebesprechung: Ist-Situation, Umfeld, Vorgeschichte von Mensch und Hund',
  'Gefahr erkennen (Werkzeuge, Waffen) – sofort melden!',
  'Ein- und Ausgang einprägen',
  'Anonym bleiben – gegenüber Behörden nur P1 bis P5 nennen',
  'Wohlwollend auftreten, Diskussionen den Behörden überlassen',
];

export const KONTAKT_FUNKTIONEN = ['Veterinäramt', 'Tierheim', 'Polizei', 'Ordnungsamt', 'Tierarzt', 'Halter / Bezugsperson', 'Sonstige'];

/** Material aller Helfer zusammenzählen */
export function packliste(e?: Einsatz): MaterialPosten[] {
  const summe = new Map<string, number>();
  for (const liste of Object.values(e?.material ?? {})) for (const m of liste) summe.set(m.name, (summe.get(m.name) ?? 0) + m.anzahl);
  return [...summe].map(([name, anzahl]) => ({ name, anzahl })).sort((a, b) => a.name.localeCompare(b.name, 'de'));
}
