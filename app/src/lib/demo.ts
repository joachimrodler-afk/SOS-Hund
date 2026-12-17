/**
 * DEMO-MODUS
 * ==========
 * Solange in config.ts keine apiUrl steht, läuft das ECHTE Backend (apps-script/Code.gs)
 * hier im Browser – mit nachgebildeten Google-Diensten (gasMock.js). Die Tabelle liegt im
 * localStorage dieses Geräts. So verhält sich die Demo genau wie die echte App.
 *
 * Demo-Zugänge (Name / PIN):
 *   Demo Admin       123456   Admin
 *   Rita Regional    222222   Regionalleiterin LK München
 *   Rolf Zweitleiter 223223   zweiter Regionalleiter (Stellvertretung; Rita ist Hauptleitung)
 *   Max Muster       111111   Mitglied LK München
 *   Mia Helfer       333333   Mitglied LK München + LK Freising
 *   Vera Veterinär   444444   Veterinäramt LK München
 *   Tina Tierheim    666666   Tierheim München-Riem
 */
import { sicherSchreiben } from './api';
import code from '../../../apps-script/Code.gs?raw';
import { backendLaden, gasDienste, neueTabelle, sha256 } from './gasMock.js';
import { MELDUNGEN_KEY } from './statuslink';

const KEY = 'sos.demo.v30';
const KEY_DATEIEN = 'sos.demo.dateien';

export const DEMO_ZUGAENGE = [
  { name: 'Demo Admin', pin: '123456', rolle: 'Admin' },
  { name: 'Rita Regional', pin: '222222', rolle: 'Regionalleiterin' },
  { name: 'Max Muster', pin: '111111', rolle: 'Mitglied' },
  { name: 'Vera Veterinär', pin: '444444', rolle: 'Behörde' },
  { name: 'Tina Tierheim', pin: '666666', rolle: 'Tierheim' },
  { name: 'Petra Pflege', pin: '777777', rolle: 'Pflegestelle' },
  { name: 'Rolf Zweitleiter', pin: '223223', rolle: 'Regionalleiter' },
];

/** Ungefähre Koordinaten für die Demo-Karte */
const ORTE: Record<string, [number, number]> = {
  '85737': [48.2262, 11.6745], '85748': [48.2497, 11.6513], '85716': [48.2807, 11.5772], '85774': [48.1876, 11.7107],
  '85540': [48.1381, 11.7266], '80331': [48.1374, 11.5755], '81675': [48.1351, 11.6014], '85354': [48.4029, 11.7488],
  '85356': [48.3874, 11.7621], '85560': [48.0777, 11.9706], '85567': [48.0436, 11.9442],
};

function geocoder(text: string) {
  const plz = /\b(\d{5})\b/.exec(text)?.[1];
  const p = plz && ORTE[plz];
  if (!p) return null;
  // kleine Abweichung je Straße, damit Marker nicht übereinanderliegen
  let h = 0;
  for (const c of text) h = (h * 31 + c.charCodeAt(0)) % 1000;
  return { lat: p[0] + (h - 500) / 60000, lon: p[1] + ((h * 7) % 1000 - 500) / 40000 };
}

type Zustand = Record<string, unknown[][]>;
let backend: ReturnType<typeof backendLaden> | null = null;
let zustand: Zustand = {};
let dateien: Record<string, { name: string; mime: string; data: string; ordner: string; papierkorb?: boolean }> = {};

function speichern() {
  // Fotos zuerst opfern: Sind Fotos und Daten zusammen zu groß, bleiben die Daten (und die Anmeldung) erhalten
  if (!sicherSchreiben(KEY, JSON.stringify(zustand))) {
    try { localStorage.removeItem(KEY_DATEIEN); } catch { /* ignorieren */ }
    sicherSchreiben(KEY, JSON.stringify(zustand));
  }
  sicherSchreiben(KEY_DATEIEN, JSON.stringify(dateien));
}

function laden() {
  // ältere Stände v18–v27 entfernen
  try { for (let v = 18; v <= 29; v++) localStorage.removeItem('sos.demo.v' + v); } catch { /* ignorieren */ }
  try { localStorage.removeItem('sos.demo.v1'); localStorage.removeItem('sos.demo.v2'); localStorage.removeItem('sos.demo.v3'); localStorage.removeItem('sos.demo.v4'); localStorage.removeItem('sos.demo.v5'); localStorage.removeItem('sos.demo.v6'); localStorage.removeItem('sos.demo.v7'); localStorage.removeItem('sos.demo.v8'); localStorage.removeItem('sos.demo.v9'); localStorage.removeItem('sos.demo.v10'); localStorage.removeItem('sos.demo.v11'); localStorage.removeItem('sos.demo.v12'); localStorage.removeItem('sos.demo.v13'); localStorage.removeItem('sos.demo.v14'); localStorage.removeItem('sos.demo.v15'); localStorage.removeItem('sos.demo.v16'); localStorage.removeItem('sos.demo.v17'); } catch { /* alte Demo-Daten */ }
  let gespeichert: Zustand | null = null;
  try {
    gespeichert = JSON.parse(localStorage.getItem(KEY) || 'null');
  } catch {
    gespeichert = null;
  }
  // Neue Beispieldaten: gemerkte Status-Links der alten Demo zeigen ins Leere – Liste leeren
  if (!gespeichert) { try { localStorage.removeItem(MELDUNGEN_KEY); } catch { /* ignorieren */ } }
  zustand = gespeichert ?? {};
  try {
    dateien = (gespeichert && JSON.parse(localStorage.getItem(KEY_DATEIEN) || '{}')) || {};
  } catch {
    dateien = {};
  }
  const tabelle = neueTabelle(zustand);
  const props: Record<string, string> = { SHEET_ID: 'demo', ERSTER_ADMIN: 'Demo;Admin;123456' };
  backend = backendLaden(code, gasDienste({ tabelle, props, geocoder, dateien }));
  if (!gespeichert) {
    props.MELDE_MINDESTZEIT = '0'; // Beispielmeldung ohne Wartezeit anlegen
    beispieldaten();
    delete props.MELDE_MINDESTZEIT;
  }
  speichern();
}

function ok<T>(r: { ok: boolean; daten?: unknown; fehler?: string }): T {
  if (!r.ok) throw new Error('Demo-Daten: ' + r.fehler);
  return r.daten as T;
}

/** Rechenaufgabe des Meldeformulars für die Beispielmeldung lösen */
function aufgabe(aufruf: (a: string, d: Record<string, unknown>) => { ok: boolean; daten?: unknown; fehler?: string }) {
  const a = ok<{ challenge: string; salt: string; maxnumber: number }>(aufruf('melden_aufgabe', {}));
  const hex = (b: number[]) => b.map((x) => x.toString(16).padStart(2, '0')).join('');
  for (let n = 0; n <= a.maxnumber; n++) if (hex(sha256(a.salt + n)) === a.challenge) return { ...a, number: n };
  throw new Error('Demo-Daten: Aufgabe nicht lösbar');
}

type Zeile = Record<string, unknown>;
const vorMin = (m: number) => new Date(Date.now() - m * 60000).toISOString();

/**
 * Stimmige Zeitleiste eines Demo-Falls: Die Aktionen laufen beim Aufbau alle in derselben Sekunde ab.
 * Hier bekommen die Verlaufseinträge der Reihe nach ihre Zeit („vor … Minuten“), und alle Zeitfelder des
 * Falls (Meldedatum, offen seit, Übernahme, Abschluss, Angebot, Zuständigkeiten, Transportziel …) folgen ihnen.
 */
function zeitleiste(id: string, minuten: number[]) {
  const intern = backend!.intern;
  const eintraege = (intern.zeilen_('Verlauf') as Zeile[]).filter((v) => v.anfrageId === id);
  if (eintraege.length !== minuten.length) throw new Error(`Demo-Zeitleiste: ${eintraege.length} Einträge, aber ${minuten.length} Zeiten`);
  const zeit = eintraege.map((v, i) => {
    const t = vorMin(minuten[i]);
    intern.aktualisiereZeile_('Verlauf', 'id', String(v.id), (r: Zeile) => { r.zeit = t; return r; });
    return { aktion: String(v.aktion), status: String(v.status), t };
  });
  const erst = (f: (x: (typeof zeit)[0]) => boolean) => zeit.find(f)?.t;
  const letzt = (f: (x: (typeof zeit)[0]) => boolean) => [...zeit].reverse().find(f)?.t;
  intern.aktualisiereZeile_('Anfragen', 'id', id, (r: Zeile) => {
    const j = JSON.parse(String(r.json));
    const offen = letzt((x) => x.status === 'offen');
    const ueb = erst((x) => x.status === 'uebernommen');
    const ende = erst((x) => ['abgeschlossen', 'abgebrochen'].includes(x.status));
    const pruef = erst((x) => /geprüft/.test(x.aktion));
    const ziel = erst((x) => x.aktion.startsWith('Transportziel'));
    r.erstellt = zeit[0].t;
    if (r.offenSeit) r.offenSeit = offen ?? zeit[0].t;
    if (r.uebernommenAm && ueb) r.uebernommenAm = ueb;
    if (r.abgeschlossenAm && ende) r.abgeschlossenAm = ende;
    r.geaendert = zeit[zeit.length - 1].t;
    if (j.kosten?.zeit) j.kosten.zeit = zeit[0].t;
    if (j.angebot) { j.angebot.erstellt = erst((x) => x.status === 'angebot') ?? j.angebot.erstellt; if (j.angebot.angenommen) j.angebot.angenommen = offen; }
    if (j.bestaetigt && pruef) j.bestaetigt.am = pruef;
    const a = j.aufgaben ?? {};
    if (a.pruefen && pruef) a.pruefen.seit = pruef;
    const unt = erst((x) => x.aktion.startsWith('Unterbringung übernommen')) ?? ziel;
    if (a.unterbringung && unt) a.unterbringung.seit = unt;
    const abr = erst((x) => x.aktion.startsWith('Abrechnung übernommen'));
    if (a.abrechnung && abr) a.abrechnung.seit = abr;
    if (j.transport && ziel) { j.transport.gewaehltAm = ziel; const zu = erst((x) => x.aktion.startsWith('Aufnahme zugesagt')); if (zu) j.transport.zusageAm = zu; }
    if (j.abschluss && ende) j.abschluss.am = ende;
    if (j.kosten?.angaben && ende) Object.values(j.kosten.angaben as Record<string, { zeit: string }>).forEach((k) => { k.zeit = new Date(new Date(ende).getTime() + 40 * 60000).toISOString(); });
    r.json = JSON.stringify(j);
    return r;
  });
}

/** Nummern in der Reihenfolge des Meldedatums vergeben (wie im echten Betrieb fortlaufend) */
function nummernNachZeit() {
  const intern = backend!.intern;
  const liste = (intern.zeilen_('Anfragen') as Zeile[]).slice().sort((x, y) => String(x.erstellt).localeCompare(String(y.erstellt)));
  const jahr = new Date().getFullYear();
  liste.forEach((a, i) => intern.aktualisiereZeile_('Anfragen', 'id', String(a.id), (r: Zeile) => { r.nummer = `SOS-${jahr}-${String(i + 1).padStart(4, '0')}`; return r; }));
}

/** Beispieldaten: 95 Regionen nach PLZ-Leitbereich, rund 20 % mit Regionalleitung, Helfer verteilt, fünf Zugänge, einige Anfragen in verschiedenen Zuständen */
function beispieldaten() {
  const { aufruf, intern } = backend!;
  intern.setup();
  const admin = ok<{ token: string }>(aufruf('login', { name: 'Demo Admin', pin: '123456' }));
  const t = admin.token;
  // Regionen nach den ersten zwei PLZ-Ziffern (95 Leitbereiche, mit Nachbarn) – wie im echten Betrieb
  intern.regionenNachPlzAnlegen_();
  const regs = ok<{ id: string; plz: string }[]>(aufruf('regionen_verwaltung', {}, t));
  const bereich = (b: string) => regs.find((r) => r.plz === b + '*')!.id;
  const muc = bereich('85'); // Ismaning, Freising, Erding, Ebersberg …
  const fs = bereich('80'); // München Stadt – Nachbar von 85
  const ebe = bereich('83'); // Rosenheim – Nachbar von 85 (für die Eskalation)
  const adminId = ok<{ id: string }>(aufruf('ich', {}, t)).id;
  ok(aufruf('mitglied_aendern', { id: adminId, regionen: [muc] }, t));
  intern.aktualisiereZeile_('Mitglieder', 'id', adminId, (r: Record<string, unknown>) => {
    r.telefon = "'0170 9999999"; r.email = 'admin@example.org'; return r;
  });

  const neu = (vorname: string, nachname: string, rolle: string, regionen: string[], pin: string, extra: Record<string, string> = {}) =>
    intern.mitgliedSchreiben_({ vorname, nachname, rolle, regionen: regionen.join(','), telefon: extra.telefon ?? '0170 0000000', email: extra.email ?? '', organisation: extra.organisation ?? '' }, pin);
  neu('Rita', 'Regional', 'regionalleiter', [muc], '222222', { telefon: '0170 2222222' });
  neu('Rolf', 'Zweitleiter', 'regionalleiter', [muc], '223223', { telefon: '0170 2232232' }); // zweite Regionalleitung derselben Region
  // Rita ist Hauptleitung, Rolf Stellvertretung
  intern.aktualisiereZeile_('Regionen', 'id', muc, (r: Record<string, unknown>) => {
    r.hauptleitung = (intern.zeilen_('Mitglieder') as { id: string; vorname: string }[]).find((m) => m.vorname === 'Rita')!.id; return r;
  });
  neu('Max', 'Muster', 'mitglied', [muc], '111111', { telefon: '0171 1111111' });
  neu('Maximilian', 'Muster', 'mitglied', [fs], '119119', { telefon: '+49 171 1111111' }); // doppelt registriert – zum Ausprobieren „Zusammenführen“
  neu('Mia', 'Helfer', 'mitglied', [muc, fs], '333333', { telefon: '0172 3333333' });
  neu('Erik', 'Ebersberger', 'mitglied', [ebe], '555555', { telefon: '0173 5555555' });
  neu('Vera', 'Veterinär', 'behoerde', [muc], '444444', { organisation: 'Veterinäramt Freising', telefon: '089 6221-0', email: 'veterinaeramt@example.org' });
  // Tierheime mit eigenem Zugang: pflegen ihre freien Plätze selbst
  const tierheim = (vorname: string, nachname: string, regionen: string[], pin: string, name: string, tel: string, profil: Record<string, unknown>) => {
    const id = neu(vorname, nachname, 'tierheim', regionen, pin, { organisation: name, telefon: tel });
    intern.aktualisiereZeile_('Mitglieder', 'id', id, (r: Record<string, unknown>) => { r.profil = JSON.stringify({ ...profil, aktualisiert: new Date(Date.now() - 2 * 3600e3).toISOString() }); return r; });
    return id;
  };
  const riem = tierheim('Tina', 'Tierheim', [muc, fs], '666666', 'Tierheim München-Riem', '089 921000-0', { strasse: 'Brukenthalstraße 6', plz: '81829', ort: 'München', plaetze: 3, plaetzeGesamt: 40, hinweis: 'Aufnahme rund um die Uhr, bitte vorher anrufen' });
  tierheim('Frank', 'Freisinger', [fs], '677777', 'Tierheim Freising', '08161 63666', { strasse: 'Erdinger Straße 89', plz: '85356', ort: 'Freising', plaetze: 0, plaetzeGesamt: 18, hinweis: 'Quarantänebox vorhanden' });
  tierheim('Erna', 'Erding', [muc], '688888', 'Tierschutzhof Erding', '08122 99999', { strasse: 'Am Hof 3', plz: '85435', ort: 'Erding', plaetze: 1, plaetzeGesamt: 8, hinweis: 'nur kleine und mittlere Hunde' });
  // Notfall-Pflegestellen: nehmen einen Hund vorübergehend auf, wenn kein Tierheim frei ist
  const pflegestelle = (vorname: string, nachname: string, regionen: string[], pin: string, name: string, tel: string, profil: Record<string, unknown>) => {
    const id = neu(vorname, nachname, 'pflegestelle', regionen, pin, { organisation: name, telefon: tel });
    intern.aktualisiereZeile_('Mitglieder', 'id', id, (r: Record<string, unknown>) => { r.profil = JSON.stringify({ ...profil, aktualisiert: new Date(Date.now() - 5 * 3600e3).toISOString() }); return r; });
    return id;
  };
  pflegestelle('Petra', 'Pflege', [muc], '777777', 'Notfall-Pflegestelle Pflege', '0176 7777777', { strasse: 'Lindenweg 4', plz: '85748', ort: 'Garching', plaetze: 1, plaetzeGesamt: 2, maxTage: 21, eignung: 'gross,zwinger', qualifikation: 'Sachkunde § 11 TierSchG, 15 Jahre Erfahrung mit Herdenschutzhunden', hinweis: 'Bitte vorher anrufen, abends gut erreichbar' });
  pflegestelle('Hans', 'Hof', [fs, muc], '788888', 'Pflegehof Hallbergmoos', '0811 888888', { strasse: 'Moosstraße 12', plz: '85399', ort: 'Hallbergmoos', plaetze: 2, plaetzeGesamt: 3, maxTage: 14, eignung: 'auffaellig,zwinger,einzeltier', qualifikation: 'Hundetrainer (IHK), Erfahrung mit Beißvorfällen', hinweis: '' });
  // Pflegestellen in anderen Teilen Deutschlands für die Karte
  pflegestelle('Lena', 'Lübeck', [], '799991', 'Pflegestelle an der Trave', '0451 999991', { strasse: 'Am Hafen 2', plz: '23552', ort: 'Lübeck', plaetze: 1, plaetzeGesamt: 1, maxTage: 10, eignung: 'gross', qualifikation: 'Tierpflegerin' });
  pflegestelle('Kurt', 'Köln', [], '799992', 'Notpflege Rheinland', '0221 999992', { strasse: 'Rheinufer 9', plz: '50667', ort: 'Köln', plaetze: 0, plaetzeGesamt: 2, maxTage: 28, eignung: 'auffaellig', qualifikation: 'Sachkunde § 11' });

  // Verteilung für die Deutschlandkarte: rund 20 % der 95 Regionen mit Regionalleitung (Rita in 85 + 18 weitere),
  // davon einige ohne Helfer; dazu einige Regionen nur mit Helfern ohne Regionalleitung.
  // [Bereich, Vorname, Nachname der Regionalleitung oder '', Zahl der Helfer]
  const DEMO_VERTEILUNG: [string, string, string, number][] = [
    ['20', 'Hanna', 'Hansen', 9], ['24', 'Kai', 'Kröger', 5], ['10', 'Bettina', 'Brandt', 14], ['28', 'Jan', 'Janssen', 4],
    ['30', 'Nina', 'Niemeyer', 6], ['39', 'Maik', 'Möller', 3], ['01', 'Doreen', 'Dietrich', 7], ['04', 'Lars', 'Lehmann', 5],
    ['48', 'Greta', 'Hölscher', 8], ['44', 'Dennis', 'Kowalski', 11], ['50', 'Sabine', 'Krämer', 9], ['60', 'Felix', 'Fischer', 10],
    ['70', 'Stefan', 'Schwab', 12], ['90', 'Norbert', 'Neubauer', 6],
    // nur Regionalleitung, noch keine Helfer
    ['17', 'Ole', 'Ostermann', 0], ['34', 'Tobias', 'Kessler', 0], ['99', 'Ines', 'Engel', 0], ['79', 'Franziska', 'Faller', 0],
    // nur Helfer, keine Regionalleitung
    ['93', '', '', 5], ['66', '', '', 3], ['89', '', '', 4], ['26', '', '', 2], ['55', '', '', 3],
  ];
  // Helfer ohne Anmeldung (nur für die Karten): einige nicht einsatzbereit
  const VORNAMEN = ['Anna', 'Ben', 'Clara', 'David', 'Eva', 'Finn', 'Gabi', 'Hannes', 'Ida', 'Jonas', 'Kerstin', 'Lukas', 'Marie', 'Nils', 'Paula', 'Robert'];
  const NACHNAMEN = ['Bauer', 'Becker', 'Hoffmann', 'Koch', 'Lang', 'Meyer', 'Neumann', 'Richter', 'Schulz', 'Vogel', 'Weber', 'Wolf'];
  let nr = 0;
  // Erste Nachbarregion – jeder fünfte Helfer hilft auch dort (eine Person, ein Eintrag, eine Nummer, mehrere Regionen)
  const nachbar = (regionId: string) => {
    const r = intern.zeilen_('Regionen').find((x) => x.id === regionId);
    return String(r?.nachbarn ?? '').split(',').map((x) => x.trim()).filter(Boolean)[0] ?? '';
  };
  const PLZ_85 = ['85737', '85748', '85716', '85540', '85354', '85221', '85049', '85435', '85399', '85386'];
  const helferDazu = (regionId: string, anzahl: number, bereichNr: string) => {
    for (let k = 0; k < anzahl; k++, nr++) {
      const regionen = nr % 5 === 0 && nachbar(regionId) ? [regionId, nachbar(regionId)] : [regionId];
      // 16 Vornamen × 12 Nachnamen = 192 verschiedene Namen, jeder mit einer eigenen Nummer
      const vorname = VORNAMEN[nr % VORNAMEN.length], nachname = NACHNAMEN[Math.floor(nr / VORNAMEN.length) % NACHNAMEN.length];
      intern.zeileAnhaengen_('Mitglieder', ['mh' + nr, vorname, nachname, 'mitglied', regionen.join(','),
        "'0160 " + String(5000000 + nr), '', '', '', '', 'true', nr % 4 === 3 ? 'false' : 'true',
        // Wohnort-PLZ für die Karte der Regionalleitung; jeder sechste hat keine eingetragen
        JSON.stringify(nr % 6 === 5 ? {} : { wohnPlz: bereichNr === '85' ? PLZ_85[nr % PLZ_85.length] : `${bereichNr}${String(100 + ((nr * 37) % 800)).padStart(3, '0')}` }),
        new Date().toISOString(), '']);
    }
  };
  DEMO_VERTEILUNG.forEach(([b, vorname, nachname, helfer], i) => {
    const id = bereich(b);
    if (vorname) neu(vorname, nachname, 'regionalleiter', [id], String(700000 + i), { telefon: `0151 ${String(4000000 + i * 1111)}` });
    helferDazu(id, helfer, b);
  });
  helferDazu(muc, 4, '85'); // 85: zu Max und Mia noch einige Helfer
  // Wohnort-PLZ der Demo-Zugänge im Landkreis München
  const wohnPlz = (name: string, plz: string) => intern.aktualisiereZeile_('Mitglieder', 'vorname', name, (r: Record<string, unknown>) => {
    let p: Record<string, unknown> = {}; try { p = JSON.parse(String(r.profil || '{}')); } catch { /* leer */ }
    r.profil = JSON.stringify({ ...p, wohnPlz: plz }); return r;
  });
  wohnPlz('Rita', '85737'); wohnPlz('Rolf', '85386'); wohnPlz('Max', '85748'); wohnPlz('Mia', '85716');
  // P1-Freigabe durch die Regionalleitung: alle Helfer außer Erik und dem Doppel-Eintrag Maximilian; Einführung bei allen erledigt
  (intern.zeilen_('Mitglieder') as { id: string; vorname: string; rolle: string }[]).forEach((m) => intern.aktualisiereZeile_('Mitglieder', 'id', m.id, (r: Record<string, unknown>) => {
    let p: Record<string, unknown> = {}; try { p = JSON.parse(String(r.profil || '{}')); } catch { /* leer */ }
    if (m.rolle === 'mitglied' && !['Erik', 'Maximilian'].includes(m.vorname)) p.p1 = { von: 'Rita Regional', am: new Date(Date.now() - 30 * 864e5).toISOString() };
    p.einfuehrung = new Date(Date.now() - 30 * 864e5).toISOString();
    r.profil = JSON.stringify(p); return r;
  }));

  const login = (name: string, pin: string) => ok<{ token: string }>(aufruf('login', { name, pin })).token;
  const vera = login('Vera Veterinär', '444444');
  const max = login('Max Muster', '111111');
  const mia = login('Mia Helfer', '333333');
  // Eigene Ausrüstung im Konto (Auswahl beim Übernehmen)
  ok(aufruf('profil_speichern', { profil: { fahrzeug: true, qualifikation: 'Sachkunde §11', ausruestung: [
    { name: 'Moxon', anzahl: 2 }, { name: 'Cat Grabber', anzahl: 1 }, { name: 'Handschuhe', anzahl: 2 }, { name: 'Sicherheitsschuhe', anzahl: 1 },
    { name: 'Vollschutzanzug', anzahl: 1 }, { name: 'Helm', anzahl: 1 }, { name: 'Kabelbinder', anzahl: 20 }, { name: 'Funkgeräte', anzahl: 2 }, { name: 'Lebendfalle', anzahl: 1 }] } }, max));
  ok(aufruf('profil_speichern', { profil: { fahrzeug: false, qualifikation: 'Hundetrainerin in Ausbildung', ausruestung: [
    { name: 'Moxon', anzahl: 2 }, { name: 'Polizeischild', anzahl: 1 }, { name: 'Sicherheitsschuhe', anzahl: 1 }, { name: 'Abwehrspray', anzahl: 1 },
    { name: 'Maulkorb', anzahl: 2 }, { name: 'Schlingstange', anzahl: 1 }, { name: 'Funkgeräte', anzahl: 1 }] } }, mia));
  // Qualifikation: Max von Rita geprüft (erscheint in seinem Profil), Mias Angabe noch ungeprüft
  ok(aufruf('quali_freigabe', { id: (intern.zeilen_('Mitglieder') as { id: string; vorname: string }[]).find((m) => m.vorname === 'Max')!.id, an: true }, login('Rita Regional', '222222')));
  const rita = login('Rita Regional', '222222');

  const basis = (plz: string, ort: string, strasse: string) => ({ halter: '', strasse, plz, ort, hinweis: '' });
  // 1) Behörde: dringend, offen
  const a1 = ok<{ id: string }>(aufruf('anfrage_anlegen', {
    kostenAkzeptiert: true,
    dringlichkeit: 'dringend',
    beschreibung: 'Hund nach Beißvorfall in Wohnung, Halter im Krankenhaus',
    vorfall: 'Die Halterin wurde am Vormittag ins Krankenhaus gebracht. Der Rüde verteidigt die Wohnung und lässt niemanden hinein. Nachbarn versorgen ihn bisher durch den Türspalt mit Wasser.',
    hund: { rasse: 'Malinois', groesse: 'groß', farbe: 'falb, schwarze Maske', alter: 'ca. 4 Jahre', geschlecht: 'Rüde, unkastriert', merkmale: 'rotes Halsband', name: 'Rocky', anzahl: 1, chip: '276098106012345', impfstatus: 'geimpft', bezugsperson: 'ja', bezugspersonInfo: 'Schwester des Halters, Tel. 0171 2223334' },
    adresse: { ...basis('85737', 'Ismaning', 'Schlossstraße 12'), halter: 'Frau B.', hinweis: '2. OG links, Schlüssel bei Nachbar Müller (EG)' },
    auftraggeber: { name: 'Vera Veterinär', organisation: '', telefon: '089 6221-0', email: 'veterinaeramt@example.org', erreichbar: 'Mo–Fr 8–16 Uhr' },
  }, vera)).id;
  // Gefahrenbeurteilung der Regionalleitung – Helfer sehen sie vor dem Übernehmen
  // Behördenanfragen wie Privatmeldungen: Regionalleitung prüft (Ampel + Kategorie), Behörde nimmt das Angebot über ihren Link an
  const behoerdeFreigeben = (id: string, kategorie: string, ampel: Record<string, { farbe: string; notiz?: string }>) => {
    ok(aufruf('anfrage_pruefen', { id, freigeben: true, kategorie, ampel, helferBenoetigt: 2 }, rita));
    const token = ok<{ details: { statusToken: string } }>(aufruf('anfrage_detail', { id }, rita)).details.statusToken;
    ok(aufruf('angebot_antwort', { token, annehmen: true }));
  };
  behoerdeFreigeben(a1, 'schwer', { hund: { farbe: 'rot', notiz: 'hat bereits gebissen' }, mensch: { farbe: 'gelb', notiz: 'Halter aufgebracht' }, umgebung: { farbe: 'gelb', notiz: 'Hinterhof, Hoftor nur von innen zu öffnen' } });
  // 2) Öffentliche Meldung: akut, ungeprüft
  ok(aufruf('melden', {
    kostenAkzeptiert: true,
    dringlichkeit: 'akut', datenschutz: true, aufgabe: aufgabe(aufruf),
    beschreibung: 'Großer Hund ohne Halter läuft auf der Staatsstraße',
    vorfall: 'Seit etwa 20 Minuten, Autos müssen bremsen. Der Hund lässt sich nicht anfassen.',
    hund: { rasse: 'Schäferhund-Mix', groesse: 'groß', farbe: 'schwarz-braun', alter: '', geschlecht: '', merkmale: 'kein Halsband', name: '', anzahl: 1 },
    adresse: basis('85748', 'Garching', 'Höhe Ortsausgang Richtung Ismaning'),
    auftraggeber: { name: 'Peter Passant', organisation: '', telefon: '0151 2345678', email: '', erreichbar: 'jederzeit' },
  }));
  // 2b) Öffentliche Meldung: geprüft, Angebot wartet auf die Annahme durch die Melderin
  const mA = ok<{ nummer: string }>(aufruf('melden', {
    kostenAkzeptiert: true,
    dringlichkeit: 'dringend', datenschutz: true, aufgabe: aufgabe(aufruf),
    beschreibung: 'Hund des verstorbenen Nachbarn bellt seit gestern in der Wohnung',
    vorfall: 'Der Nachbar ist ins Krankenhaus gekommen und dort verstorben. Der Hund ist allein, die Hausverwaltung hat einen Schlüssel.',
    hund: { rasse: 'Labrador', groesse: 'groß', farbe: 'blond', alter: 'ca. 8 Jahre', geschlecht: 'Rüde', merkmale: '', name: 'Balu', anzahl: 1 },
    adresse: basis('85737', 'Ismaning', 'Schlüssel bei der Hausverwaltung'),
    auftraggeber: { name: 'Anna Anwohnerin', organisation: '', telefon: '0176 5554433', email: 'anna@example.org', erreichbar: 'ab 16 Uhr' },
  }));
  const aA = ok<{ id: string; nummer: string }[]>(aufruf('anfragen_liste', {}, rita)).find((x) => x.nummer === mA.nummer)!.id;
  ok(aufruf('anfrage_pruefen', { id: aA, freigeben: true, kategorie: 'mittel',
    ampel: { hund: { farbe: 'gelb', notiz: 'seit gestern allein, gestresst' }, mensch: { farbe: 'gruen', notiz: 'Hausverwaltung kooperativ' }, umgebung: { farbe: 'gruen', notiz: 'Wohnung, 2. Stock' } } }, rita));
  // Regionalleitung kümmert sich schon beim Angebot um die Unterbringung
  ok(aufruf('aufgabe_setzen', { id: aA, aufgabe: 'unterbringung', an: true }, rita));
  // 3) Mitglied: übernommen mit Helferin, vor Ort
  const a3 = ok<{ id: string }>(aufruf('anfrage_anlegen', {
    kostenAkzeptiert: true,
    dringlichkeit: 'normal',
    beschreibung: 'Ängstliche Hündin aus Tierschutz entlaufen',
    vorfall: 'Seit zwei Tagen unterwegs, wird abends am Feldrand gesichtet. Lebendfalle wird benötigt.',
    hund: { rasse: 'Podenco', groesse: 'mittel', farbe: 'rot-weiß', alter: '2 Jahre', geschlecht: 'Hündin', merkmale: 'Sicherheitsgeschirr', name: 'Luna', anzahl: 1, chip: '642093400123456', impfstatus: 'geimpft', bezugsperson: 'nein' },
    adresse: basis('85716', 'Unterschleißheim', 'Feldweg am Lohhofer See'),
    auftraggeber: { name: 'Tierschutzverein Nord', organisation: 'Tierschutzverein', telefon: '089 3333333', email: '', erreichbar: '' },
  }, max)).id; // von einem Mitglied angelegt – die Regionalleitung prüft und gibt frei (danach ein Auftrag)
  ok(aufruf('anfrage_pruefen', { id: a3, freigeben: true, helferBenoetigt: 3,
    ampel: { hund: { farbe: 'gelb', notiz: 'sehr ängstlich, flüchtet, beißt nur in die Enge getrieben' }, mensch: { farbe: 'gruen', notiz: '' },
      umgebung: { farbe: 'rot', notiz: 'Staatsstraße 300 m entfernt' } } }, rita));
  ok(aufruf('anfrage_uebernehmen', { id: a3, notiz: 'Falle ist im Auto' }, max));
  ok(aufruf('anfrage_helfen', { id: a3, rolle: 'P2' }, mia));
  // Einsatzplanung wie im Handout: Ampel und Material je Helfer
  ok(aufruf('einsatz_speichern', { id: a3,
    material: [{ name: 'Lebendfalle', anzahl: 1 }, { name: 'Moxon', anzahl: 2 }, { name: 'Handschuhe', anzahl: 2 }, { name: 'Helm', anzahl: 1 }, { name: 'Funkgeräte', anzahl: 1 }],
  }, max));
  ok(aufruf('einsatz_speichern', { id: a3, material: [{ name: 'Sicherheitsschuhe', anzahl: 1 }, { name: 'Moxon', anzahl: 2 }, { name: 'Schlingstange', anzahl: 1 }, { name: 'Funkgeräte', anzahl: 1 }] }, mia));
  ok(aufruf('transport_setzen', { id: a3, tierheimId: riem }, max));
  ok(aufruf('aufnahme_antworten', { id: a3, zusage: 'zugesagt', notiz: 'ab 16 Uhr, Zwinger 4 ist frei' }, login('Tina Tierheim', '666666')));
  // Live-Standorte des Teams (in der Demo fest; im echten Einsatz sendet die App alle 20 s)
  ok(aufruf('standort_senden', { id: a3, lat: 48.2824, lon: 11.5738, genau: 8 }, max));
  ok(aufruf('standort_senden', { id: a3, lat: 48.2788, lon: 11.5813, genau: 15 }, mia));
  ok(aufruf('anfrage_status', { id: a3, status: 'vor_ort', notiz: 'Futterstelle eingerichtet' }, max));
  // Falle gestellt: Kontrolle alle 4 Stunden, Mia hat zuletzt kontrolliert
  ok(aufruf('anfrage_status', { id: a3, status: 'falle', notiz: 'Lebendfalle am Feldrand, Futter ausgelegt', intervallStd: 4 }, max));
  ok(aufruf('falle_kontrolle', { id: a3, notiz: 'Futter angenommen, Falle noch leer' }, mia));
  // Laufender Fall: alle Aufgaben der Leitung sind besetzt (Prüfen hat Rita bei der Freigabe, Unterbringung Max über das Transportziel)
  ok(aufruf('aufgabe_setzen', { id: a3, aufgabe: 'abrechnung', an: true }, rita));
  // 4) Abgeschlossen
  const a4 = ok<{ id: string }>(aufruf('anfrage_anlegen', {
    kostenAkzeptiert: true,
    dringlichkeit: 'dringend',
    beschreibung: 'Zwei Hunde in verwahrloster Wohnung',
    vorfall: 'Sicherstellung durch das Veterinäramt angeordnet.',
    hund: { rasse: 'Labrador', groesse: 'groß', farbe: 'schwarz', alter: '8 und 10 Jahre', geschlecht: '', merkmale: '', name: '', anzahl: 2 },
    adresse: basis('85774', 'Unterföhring', 'Bahnhofstraße 5'),
    auftraggeber: { name: 'Vera Veterinär', organisation: '', telefon: '089 6221-0', email: '', erreichbar: '' },
  }, vera)).id;
  behoerdeFreigeben(a4, 'mittel', { hund: { farbe: 'gruen', notiz: 'alt und ruhig' }, mensch: { farbe: 'gruen' }, umgebung: { farbe: 'gelb', notiz: 'vermüllte Wohnung' } });
  ok(aufruf('anfrage_uebernehmen', { id: a4, rolle: 'P1' }, mia));
  ok(aufruf('anfrage_helfen', { id: a4, dabei: true, rolle: 'P2' }, max));
  // Abgeschlossener Fall: alle Aufgaben besetzt – Mia fragt Riem an, Riem sagt zu, Hunde abgegeben, danach übernimmt Rita die Abrechnung
  ok(aufruf('transport_setzen', { id: a4, tierheimId: riem }, mia));
  ok(aufruf('aufnahme_antworten', { id: a4, zusage: 'zugesagt', notiz: 'zwei Zwinger frei' }, login('Tina Tierheim', '666666')));
  ok(aufruf('anfrage_status', { id: a4, status: 'gesichert', notiz: 'Beide Hunde ruhig gesichert' }, mia));
  ok(aufruf('anfrage_status', { id: a4, status: 'abgeschlossen', notiz: 'Im Tierheim Riem abgegeben' }, mia));
  ok(aufruf('aufgabe_setzen', { id: a4, aufgabe: 'abrechnung', an: true }, rita));
  // Kosten- und Rechnungsangaben
  const adminR = login('Demo Admin', '123456');
  ok(aufruf('einstellungen_speichern', { kostenPauschale: 10, rechnungAbsender: 'SOS Hund – Netzwerk zur Sicherung auffälliger Hunde\nMusterstraße 1\n85737 Ismaning', rechnungFuss: 'Bitte überweisen Sie den Betrag innerhalb von 14 Tagen unter Angabe der Rechnungsnummer.\nIBAN DE00 1234 5678 9000 0000 00 · Demo-Bank' }, adminR));
  // Nach Abschluss: Mia hat Zeit und km eingetragen, bei Max fehlt es noch (Hinweis auf seiner Startseite);
  // Rita (Regionalleitung) erstellt daraus die Abrechnung
  ok(aufruf('kosten_angabe', { id: a4, stunden: 2.5, km: 38.4, stauMin: 20, start: '85748 Garching' }, mia));

  // Stimmige Zeitleisten (Minuten vor jetzt, je Verlaufseintrag der Reihe nach):
  // abgeschlossener Fall gestern, laufender Fall seit heute Morgen, Behördenfall vor 40 Min., Angebot vor 25 Min., akute Meldung vor 3 Min.
  // a4: angelegt, Angebot, Helferzahl, angenommen, übernommen, hilft mit, Transportziel, Zusage, freie Plätze gezählt, gesichert, abgeschlossen, Abrechnung übernommen
  zeitleiste(a4, [1620, 1595, 1595, 1570, 1555, 1548, 1540, 1532, 1532, 1440, 1405, 1380]);
  // a3: angelegt, freigegeben, Helferzahl, übernommen, hilft mit, Transportziel, Zusage, freie Plätze gezählt, vor Ort, unvollständiges Team, Falle gestellt, Falle kontrolliert, Abrechnung übernommen
  zeitleiste(a3, [300, 285, 285, 270, 262, 250, 235, 235, 200, 200, 190, 150, 120]);
  backend!.intern.aktualisiereZeile_('Anfragen', 'id', a3, (r: Zeile) => {
    const j = JSON.parse(String(r.json));
    j.falle.gestelltAm = vorMin(190); j.falle.letzteKontrolle = vorMin(150);
    j.falle.kontrollen = j.falle.kontrollen.map((k: Record<string, string>) => ({ ...k, am: vorMin(150) }));
    r.json = JSON.stringify(j); return r;
  });
  // Team unvollständig: die App hat 15 Min. nach der Übernahme weitere Helfer gesucht
  backend!.intern.aktualisiereZeile_('Anfragen', 'id', a3, (r: Zeile) => { const j = JSON.parse(String(r.json)); j.nachgefragtAm = vorMin(255); r.json = JSON.stringify(j); return r; });
  backend!.intern.zeileAnhaengen_('Verlauf', ['vdemo1', a3, vorMin(255), '', 'Automatisch', 'Team unvollständig (2 von 3) – weitere Helfer angefragt', '', '']);
  // a1: angelegt, Angebot, Helferzahl, angenommen
  zeitleiste(a1, [40, 30, 30, 22]);
  // aA: eingegangen, Angebot, Unterbringung übernommen
  zeitleiste(aA, [25, 15, 10]);
  const akut = (backend!.intern.zeilen_('Anfragen') as Zeile[]).find((x) => String(x.json).includes('Staatsstraße'))!.id as string;
  zeitleiste(akut, [3]);
  nummernNachZeit();

  // Nachrichten zwischen Regionalleitern und Admin
  ok(aufruf('nachricht_an_admins', { titel: 'Transportbox gesucht', text: 'Unsere große Box ist kaputt. Kann das Netzwerk eine neue anschaffen?' }, rita));
  const adminT = login('Demo Admin', '123456');
  ok(aufruf('nachrichten_verlauf', { leiterId: ok<{ id: string }>(aufruf('ich', {}, rita)).id }, adminT));
  ok(aufruf('nachricht_antworten', { leiterId: ok<{ id: string }>(aufruf('ich', {}, rita)).id, text: 'Ja, bitte schick mir zwei Angebote, dann entscheiden wir.' }, adminT));
  const hanna = login('Hanna Hansen', '700000');
  ok(aufruf('nachricht_an_admins', { titel: 'Zweite Regionalleitung für Hamburg?', text: 'Die Region wächst, ich würde gern Kai als Vertretung vorschlagen.' }, hanna));

  // Offene Registrierung zum Ausprobieren
  const code = ok<{ code: string }>(aufruf('einladung_erstellen', { rolle: 'mitglied', regionen: [muc], notiz: 'Hundetrainerin Sandra' }, rita)).code;
  ok(aufruf('registrieren', { code, vorname: 'Sandra', nachname: 'Neu', telefon: '0176 1234567', email: 'sandra@example.org', datenschutz: true, nachricht: 'Hundetrainerin, habe eine Transportbox.' }));
  ok(aufruf('einladung_erstellen', { rolle: 'mitglied', regionen: [muc], notiz: 'zum Ausprobieren' }, rita));
}

export async function demoAufruf<T>(aktion: string, daten: Record<string, unknown>, token?: string) {
  if (!backend) laden();
  await new Promise((r) => setTimeout(r, 120)); // wie im Netz: kurz warten
  try {
    backend!.intern.alleFuenfMinuten(); // Eskalation wie der Zeit-Trigger
  } catch {
    /* ignorieren */
  }
  const r = backend!.aufruf(aktion, daten, token) as { ok: boolean; daten?: T; fehler?: string; status?: number };
  speichern();
  return r;
}

export function demoZuruecksetzen() {
  localStorage.removeItem(KEY);
  localStorage.removeItem(KEY_DATEIEN);
  backend = null;
}
