import type { Einsatz, EinsatzRolle, MaterialPosten } from './einsatz';
/** Datentypen – entsprechen den Antworten des Backends (apps-script/Code.gs) */

export type Rolle = 'mitglied' | 'regionalleiter' | 'admin' | 'behoerde' | 'tierheim' | 'pflegestelle';
export type Status = 'ungeprueft' | 'angebot' | 'offen' | 'uebernommen' | 'vor_ort' | 'falle' | 'gesichert' | 'abgeschlossen' | 'abgebrochen' | 'verworfen';
/** laufender Einsatz (übernommen bis gesichert) */
export const LAUFEND: Status[] = ['uebernommen', 'vor_ort', 'falle', 'gesichert'];
export type Dringlichkeit = 'normal' | 'dringend' | 'akut';

export interface Sitzung {
  token: string;
  mitgliedId: string;
  name: string;
  rolle: Rolle;
  regionen: string[];
  organisation: string;
  /** 0 = unbegrenzt gültig */
  ablauf: number;
}

export type RechnungAnArt = 'auftraggeber' | 'halter' | 'gemeinde' | 'sonstige';
export interface RechnungAn { art: RechnungAnArt; name?: string; zuHaenden?: string; aktenzeichen?: string; strasse?: string; plz?: string; ort?: string; email?: string; von?: string; am?: string }

export interface Profil {
  qualifikation?: string;
  fahrzeug?: boolean;
  /** frühere Felder, werden beim Speichern entfernt */
  box?: boolean;
  fanggeraet?: boolean;
  /** eigene Ausrüstung (Equipment) mit Anzahl – Auswahl beim Übernehmen eines Falls */
  ausruestung?: { name: string; anzahl: number }[];
  /** Wohnort-PLZ (freiwillig) – Punkt auf der Karte der Regionalleitung */
  wohnPlz?: string;
  /** Freigabe für P1 (Übernehmen) durch die Regionalleitung */
  p1?: { von: string; am: string };
  /** Einführung nach der ersten Anmeldung abgeschlossen (Zeitpunkt) */
  einfuehrung?: string;
  /** Leitung: abwesend bis (Datum) */
  abwesendBis?: string;
  /** von der Regionalleitung geprüfte Qualifikation (gilt für genau diesen Text) */
  qualiGeprueft?: { text: string; von: string; am: string };
  /** Ruhezeit für Push (z. B. 22:00–07:00): nur akute Fälle kommen durch */
  ruhe?: { von: string; bis: string } | null;
}

export interface Mitglied {
  id: string;
  vorname: string;
  nachname: string;
  rolle: Rolle;
  regionen: string[];
  telefon: string;
  email: string;
  organisation: string;
  aktiv: boolean;
  verfuegbar: boolean;
  profil: Profil;
  superAdmin: boolean;
  /** Vertretung des Super-Admins */
  superVertretung?: boolean;
  letzteAnmeldung: string;
  angemeldet?: boolean;
  /** nur in der Zugangsliste: P1-Freigabe (Leitung immer) und Zahl der Geräte mit Push */
  p1Frei?: boolean;
  pushGeraete?: number;
}

export interface Region {
  id: string;
  name: string;
  plz?: string;
  nachbarn?: string[];
  aktiv?: boolean;
  mitglieder?: number;
  /** Namen der Regionalleiter (nur in der Verwaltung) */
  leiter?: string[];
  /** IDs der Regionalleiter, gleiche Reihenfolge wie leiter */
  leiterIds?: string[];
  /** Wohnort-PLZ der Regionalleiter, gleiche Reihenfolge (leer = nicht angegeben) */
  leiterPlz?: string[];
  /** abwesend bis (Datum) je Regionalleiter, gleiche Reihenfolge (leer = anwesend) */
  leiterAbwesend?: string[];
  /** Hauptleitung der Region (Mitglieds-ID) – bekommt neue Meldungen zuerst */
  hauptleitung?: string;
  /** IDs der Helfer (Mitglieder + Regionalleiter) bzw. der einsatzbereiten – für die Helfer-Karte */
  helferIds?: string[];
  bereitIds?: string[];
  helferListe?: { id: string; name: string; bereit: boolean; leiter: boolean; plz?: string }[];
}

export interface Hund {
  rasse: string;
  groesse: string;
  farbe: string;
  alter: string;
  geschlecht: string;
  merkmale: string;
  name: string;
  anzahl: number;
  /** Chipnummer (15 Ziffern), freiwillig */
  chip?: string;
  impfstatus?: '' | 'geimpft' | 'nicht geimpft' | 'unbekannt';
  /** Gibt es eine Bezugsperson, die den Hund führen kann? */
  bezugsperson?: '' | 'ja' | 'nein' | 'unbekannt';
  bezugspersonInfo?: string;
}

export interface Adresse {
  halter: string;
  halterTelefon: string;
  halterEmail: string;
  strasse: string;
  plz: string;
  ort: string;
  hinweis: string;
  lat: number | null;
  lon: number | null;
}

export interface Auftraggeber {
  name: string;
  organisation: string;
  telefon: string;
  email: string;
  erreichbar: string;
  strasse?: string;
  plz?: string;
  ort?: string;
  /** Der Melder ist selbst der Hundehalter – Name, Telefon, E-Mail und Adresse kommen aus „Wo ist der Hund?“ */
  istHalter?: boolean;
  /** nur Behörden: Aktenzeichen und Ansprechpartner vor Ort */
  aktenzeichen?: string;
  ansprechpartner?: string;
}

export interface AnfrageEingabe {
  dringlichkeit: Dringlichkeit;
  beschreibung: string;
  vorfall: string;
  hund: Hund;
  adresse: Adresse;
  auftraggeber: Auftraggeber;
}

export interface AnfrageKurz {
  id: string;
  /** Einsatz beendet, eigene Zeit/km fehlen noch */
  angabeFehlt?: boolean;
  /** vom Netzwerk bestätigt (freigegeben bzw. von der Regionalleitung bestätigt) – dann heißt der Fall „Auftrag“ */
  bestaetigt?: boolean;
  /** Transportziel mit Stand der Aufnahme-Zusage – schon vor der Übernahme sichtbar */
  ziel?: { name: string; art: 'tierheim' | 'pflegestelle'; zusage: Zusage | '' } | null;
  /** Gesamtampel der Gefahrenbeurteilung (höchste Gefahr) */
  ampel?: '' | 'rot' | 'gelb' | 'gruen';
  nummer: string;
  region: string;
  regionName: string;
  status: Status;
  dringlichkeit: Dringlichkeit;
  quelle: 'mitglied' | 'behoerde' | 'oeffentlich';
  erstellt: string;
  geaendert: string;
  beschreibung: string;
  ort: string;
  lat?: number | null;
  lon?: number | null;
  hund: string;
  uebernommenVon: string;
  uebernommenName: string;
  uebernommenAm: string;
  helfer: { id: string; name: string }[];
  eskaliert: boolean;
  eskaliertBeiMir: boolean;
  meine: boolean;
  anonymisiert: boolean;
  fotos: number;
  /** seit wann der Fall offen ist (Freigabe, Annahme, Rückgabe) – das Meldedatum bleibt in „erstellt“ */
  offenSeit?: string;
  /** benötigte Helfer (1–5, legt die Regionalleitung fest), 0 = nicht festgelegt */
  helferBenoetigt?: number;
  /** Teamgröße: P1 und Mithelfer */
  teamZahl?: number;
  /** Fall zurückgegeben – Mithelfer können übernehmen */
  rueckgabe?: { von: string; am: string } | null;
  /** Behörde bittet um Abbruch */
  abbruchAnfrage?: { von: string; am: string; grund: string } | null;
  /** Zahl weiterer Transportziele (Hund 2, 3 …) */
  weitereZiele?: number;
}

export type VerbleibArt = 'halter' | 'vermittelt' | 'tierheim' | 'pflegestelle' | 'verstorben' | 'sonstiges';
export const VERBLEIB: { id: VerbleibArt; titel: string }[] = [
  { id: 'halter', titel: 'zurück an den Halter' }, { id: 'vermittelt', titel: 'vermittelt' }, { id: 'tierheim', titel: 'dauerhaft im Tierheim' },
  { id: 'pflegestelle', titel: 'bleibt in der Pflegestelle' }, { id: 'verstorben', titel: 'verstorben' }, { id: 'sonstiges', titel: 'sonstiges' },
];
export interface Falle { gestelltAm: string; von?: string; intervallStd: number; letzteKontrolle?: string; erinnertAm?: string; endeAm?: string; kontrollen?: { am: string; von: string; notiz: string }[] }

export interface VerlaufEintrag {
  zeit: string;
  name: string;
  aktion: string;
  status: string;
  notiz: string;
}

export interface AnfrageDetail extends AnfrageKurz {
  details: Partial<Omit<AnfrageEingabe, 'dringlichkeit'>> & { hund?: Partial<Hund>; adresse?: Partial<Adresse>; auftraggeber?: Partial<Auftraggeber>; einsatz?: Einsatz; transport?: Transport | null; kartenZiele?: KartenZiel[]; kosten?: Kosten; angebot?: Angebot; protokoll?: Protokoll; aufgaben?: Partial<Record<AufgabeKey, Zustaendig>>; abschluss?: { text: string; von: string; am: string; status: string }; beauftragung?: 'angebot' | 'sofort'; behoerde?: string; helferBenoetigt?: number;
    falle?: Falle; weitereZiele?: Record<string, Transport>; weitereProtokolle?: Record<string, Protokoll>;
    verbleib?: Record<string, { art: VerbleibArt; notiz: string; von: string; am: string }>;
    vorgaenger?: { id: string; nummer: string }; nachfolger?: { id: string; nummer: string };
    rechnungAn?: RechnungAn };
  verlauf: VerlaufEintrag[];
  /** Datenschutz: Helfer außerhalb des Teams sehen nur Ort, Hund und Ampel */
  kontaktGesperrt?: boolean;
  rechte: { bearbeiten: boolean; leiten: boolean; uebernehmen: boolean; helfen: boolean; zurueckgeben: boolean; aendern: boolean; eigene: boolean; imTeam?: boolean; aufgaben?: boolean; aufnahmeAntworten?: boolean; bestaetigen?: boolean; abrechnen?: boolean; kostenAngabe?: boolean; helferZahl?: boolean; zurueckziehen?: boolean; abbruchAnfragen?: boolean; p1Fehlt?: boolean };
  team: { id: string; name: string; telefon: string; rolle: string; einsatzRolle?: EinsatzRolle | ''; material?: MaterialPosten[] }[];
}

export interface Einladung {
  code: string;
  rolle: Rolle;
  regionen: string[];
  notiz: string;
  erstelltVon: string;
  erstellt: string;
  ablauf: string;
  genutzt: string;
  gueltig: boolean;
}

export interface Registrierung {
  id: string;
  code: string;
  vorname: string;
  nachname: string;
  telefon: string;
  email: string;
  organisation: string;
  rolle: Rolle;
  regionen: string[];
  nachricht: string;
  erstellt: string;
  status: string;
}

export interface Einstellungen {
  netzwerkName: string;
  info: string;
  notfall: string;
  datenschutz: string;
  anonymMonate: number;
  eskalationAktiv?: boolean;
  eskalationMin?: number;
  eskalationAkutMin?: number;
  alarmMin?: number;
  alarmAkutMin?: number;
  leitungStufeMin?: number;
  leitungStufeAkutMin?: number;
  angebotErinnerungStd?: number;
  angebotVerfallStd?: number;
  helferNachfrageMin?: number;
  helferNachfrageAkutMin?: number;
  rueckgabeMin?: number;
  auftraggeberMail?: boolean;
  /** Notschalter: öffentliches Meldeformular an/aus */
  meldenAktiv?: boolean;
  /** nur Admin: Telefonnummern, deren Meldungen still verworfen werden */
  gesperrteNummern?: string[];
  /** Kosten: Einsätze sind kostenpflichtig, Rechnung an den Melder */
  kostenAktiv?: boolean;
  kostenStunde?: number;
  kostenKm?: number;
  kostenPauschale?: number;
  kostenStundenMin?: number;
  kostenStundenMax?: number;
  kostenHelferMin?: number;
  kostenHelferMax?: number;
  kostenKmSchaetzung?: number;
  kostenLink?: string;
  /** eigener Text des Admins auf der Seite „Kosten“ */
  kostenText?: string;
  /** Link zum Dokument „Ampelsystem und Planung“ */
  ampelLink?: string;
  /** nur Admin: Angaben für die Rechnung */
  rechnungAbsender?: string;
  rechnungFuss?: string;
  rechnungMwst?: number;
  /** Angebot nach der Prüfung: Preisrahmen je Kategorie (€) */
  katEinfachVon?: number; katEinfachBis?: number;
  katMittelVon?: number; katMittelBis?: number;
  katSchwerVon?: number; katSchwerBis?: number;
}

export interface StartDaten {
  einstellungen: Einstellungen;
  /** false: Einführung (Push-Test, Installation) noch nicht abgeschlossen */
  einfuehrung?: boolean;
  p1Frei?: boolean;
  regionen: number;
  offen?: number;
  akut?: number;
  meine?: number;
  /** Kacheln: noch nicht übernommen (ungeprüft, Angebot, offen) / in Bearbeitung / abgeschlossen in den letzten 30 Tagen */
  nochOffen?: number;
  inBearbeitung?: number;
  abgeschlossen?: number;
  ungeprueft?: number;
  /** Leitung: Angebote, die noch auf die Annahme durch den Melder warten */
  angebote?: number;
  registrierungen?: number;
  /** ungelesene Nachrichten zwischen Regionalleitern und Admins */
  nachrichten?: number;
  verfuegbar?: boolean;
  tierheim?: Tierheim;
  /** beendete Einsätze, bei denen die eigene Zeit/km noch fehlen */
  angabenFehlen?: { id: string; nummer: string; beschreibung: string }[];
  /** Leitung: abwesend bis (Datum) – keine Leitungsnachrichten */
  abwesendBis?: string;
}

export interface PushEinstellungen {
  /** neue Anfragen in meinen Regionen (und Eskalationen) */
  sos: boolean;
  /** jemand hat übernommen / hilft mit */
  uebernahme: boolean;
  /** Statusänderungen an Anfragen, an denen ich beteiligt bin */
  status: boolean;
  mitteilungen: boolean;
  /** Leitung: neue Registrierungen und Meldungen zum Prüfen */
  verwaltung?: boolean;
}

export const ROLLEN_NAME: Record<Rolle, string> = {
  mitglied: 'Mitglied',
  regionalleiter: 'Regionalleiter',
  admin: 'Admin',
  behoerde: 'Behörde',
  tierheim: 'Tierheim',
  pflegestelle: 'Pflegestelle',
};

export const STATUS_NAME: Record<Status, string> = {
  ungeprueft: 'ungeprüft',
  angebot: 'Angebot offen',
  offen: 'offen',
  uebernommen: 'übernommen',
  vor_ort: 'vor Ort',
  falle: 'Falle gestellt',
  gesichert: 'gesichert',
  abgeschlossen: 'abgeschlossen',
  abgebrochen: 'abgebrochen',
  verworfen: 'verworfen',
};

export const DRINGLICHKEIT_NAME: Record<Dringlichkeit, string> = { normal: 'normal', dringend: 'dringend', akut: 'akut' };

/** Aufnahmestellen: Tierheime und Notfall-Pflegestellen mit eigenem Zugang */
export const istAufnahme = (rolle?: string) => rolle === 'tierheim' || rolle === 'pflegestelle';
export const istHelfer = (s: Sitzung | null) => !!s && s.rolle !== 'behoerde' && !istAufnahme(s.rolle);
export const istLeitung = (s: Sitzung | null) => !!s && (s.rolle === 'regionalleiter' || s.rolle === 'admin');

export interface Tierheim {
  id: string;
  name: string;
  ansprechpartner: string;
  telefon: string;
  email: string;
  regionen: string[];
  strasse: string;
  plz: string;
  ort: string;
  plaetze: number;
  plaetzeGesamt: number;
  hinweis: string;
  aktualisiert: string;
  /** Tierheim oder Notfall-Pflegestelle */
  art?: 'tierheim' | 'pflegestelle';
  /** nur Pflegestellen */
  maxTage?: number;
  eignung?: string[];
  qualifikation?: string;
}

/** Eignung einer Pflegestelle */
export const EIGNUNG: Record<string, string> = {
  gross: 'große Hunde',
  auffaellig: 'auffällige Hunde',
  zwinger: 'sicherer Zwinger/Auslauf',
  einzeltier: 'keine anderen Tiere im Haushalt',
};

/** Übernahmeprotokoll: wer übernimmt, bis wann eine Endlösung gefunden sein muss, Befund */
export interface Protokoll {
  uebernehmer: string;
  uebernehmerArt: 'helfer' | 'pflegestelle' | 'tierheim';
  uebernehmerTelefon: string;
  uebernehmerAdresse: string;
  uebergebenVon: string;
  zeitpunkt: string;
  fristBis: string;
  typ: string;
  geschlecht: string;
  alter: string;
  chip: string;
  zustand: string;
  verletzungen: string;
  verhalten: string;
  mitgegeben: string;
  bemerkung: string;
  erstelltVon?: string;
  erstelltAm?: string;
}

/** Mögliches Transportziel, per Häkchen auf der Karte „Wer ist wo?“ gezeigt (für das ganze Team) */
export interface KartenZiel {
  /** Tierheim-/Pflegestellen-Id oder „v:“ + Verzeichnis-Id */
  schluessel: string;
  name: string;
  art: 'tierheim' | 'pflegestelle';
  telefon: string;
  strasse: string;
  plz: string;
  ort: string;
  lat: number;
  lon: number;
  von: string;
}

export interface Transport {
  tierheimId: string;
  art?: 'tierheim' | 'pflegestelle';
  /** gesetzt, wenn das Ziel aus dem Tierheim-Verzeichnis stammt (ohne eigenen Zugang) */
  verzeichnisId?: string;
  name: string;
  telefon: string;
  strasse: string;
  plz: string;
  ort: string;
  gewaehltVon: string;
  gewaehltAm: string;
  notiz: string;
  /** Aufnahme-Zusage des Ziels: angefragt → zugesagt / abgelehnt */
  zusage?: Zusage;
  zusageVon?: string;
  zusageAm?: string;
  zusageNotiz?: string;
  /** Zusage telefonisch vom Team eingetragen (Ziel ohne App-Zugang) */
  telefonisch?: boolean;
}

export type Zusage = 'angefragt' | 'zugesagt' | 'abgelehnt' | 'zugeordnet';
export const ZUSAGE_NAME: Record<Zusage, string> = { angefragt: 'Aufnahme angefragt', zugesagt: 'Aufnahme zugesagt', abgelehnt: 'Aufnahme abgelehnt', zugeordnet: 'Zugeordnet (telefonisch geklärt)' };

/** Aufgaben der Leitung je Fall – je Aufgabe genau ein Zuständiger */
export type AufgabeKey = 'pruefen' | 'unterbringung' | 'abrechnung';
export const AUFGABEN: { id: AufgabeKey; titel: string; text: string }[] = [
  { id: 'pruefen', titel: 'Prüfen & Angebot', text: 'Melder anrufen, Ampel, Angebot bzw. Freigabe' },
  { id: 'unterbringung', titel: 'Unterbringung', text: 'Tierheim oder Pflegestelle suchen, anfragen oder zuordnen' },
  { id: 'abrechnung', titel: 'Abrechnung', text: 'Kosten prüfen und abrechnen' },
];
export interface Zustaendig { id: string; name: string; rolle: Rolle; seit: string }
export const ZUSAGE_KLASSE: Record<Zusage, string> = {
  angefragt: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100',
  zugesagt: 'bg-green-100 text-green-900 dark:bg-green-900/40 dark:text-green-100',
  abgelehnt: 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-100',
  zugeordnet: 'bg-green-100 text-green-900 dark:bg-green-900/40 dark:text-green-100',
};

/** Angebot der Regionalleitung nach der Prüfung einer öffentlichen Meldung */
export type Kategorie = 'einfach' | 'mittel' | 'schwer';
export interface Angebot {
  kategorie: Kategorie; von: number; bis: number; saetze: KostenSaetze; erstellt: string; vonName?: string;
  /** angenommen am (ISO), wie: link = Melder über den Status-Link, muendlich = von der Regionalleitung eingetragen */
  angenommen?: string; wie?: 'link' | 'muendlich' | ''; eingetragenVon?: string; abgelehnt?: string;
}

/** Kosten eines Einsatzes (Prognose bei der Meldung, Abrechnung danach) */
export interface KostenSaetze { stunde: number; km: number; pauschale: number; mwst: number }
export interface KostenPosten { id: string; name: string; stunden: number; km: number; stauMin: number; start: string; betrag: number }
export interface Abrechnung {
  nummer: string; datum: string; geaendert: string; posten: KostenPosten[]; saetze: KostenSaetze;
  netto: number; mwst: number; brutto: number; notiz: string; erstelltVon: string; absender: string; fuss: string; netzwerk: string;
  /** Rechnungsempfänger – bei Behördenaufträgen immer die Behörde */
  empfaenger?: { art: 'behoerde' | 'auftraggeber' | 'halter' | 'gemeinde' | 'sonstige'; name: string; zuHaenden?: string; aktenzeichen?: string; organisation?: string; strasse?: string; plz?: string; ort?: string; email?: string };
}
export interface KostenAngabe { stunden: number; km: number; stauMin: number; start: string; zeit: string; name: string }
export interface Kosten {
  /** Angaben der Helfer nach Abschluss: Einsatzzeit, km hin und zurück, Stau */
  angaben?: Record<string, KostenAngabe>;
  akzeptiert?: boolean;
  zeit?: string;
  prognose?: { von: number; bis: number };
  saetze?: KostenSaetze;
  abrechnung?: Abrechnung;
}

/** Sicht auf einen Fall für Hund n (bei mehreren Hunden): Ziel und Protokoll dieses Hundes */
export function fuerHund(a: AnfrageDetail, n: number): AnfrageDetail {
  if (n <= 1) return a;
  return { ...a, details: { ...a.details, transport: a.details.weitereZiele?.[n], protokoll: a.details.weitereProtokolle?.[n] } };
}
