/**
 * SOS Hund – Backend (Google Apps Script)
 * ======================================
 * Läuft als Web-App im Google-Konto des Netzwerks und übernimmt:
 *   - Anmeldung mit persönlichen PINs (nur als Hash gespeichert)
 *   - Einladungen, Registrierungen und Freigaben
 *   - Regionen mit PLZ-Zuordnung
 *   - SOS-Anfragen: anlegen, öffentliche Meldungen prüfen, übernehmen, Helfer, Status, Verlauf
 *   - Push-Nachrichten über Firebase Cloud Messaging, Eskalation an Nachbarregionen
 *   - Datenschutz: Sichtbarkeit je Rolle/Region, Zugriffsprotokoll, automatische Anonymisierung
 *
 * Aufbau und Hilfsfunktionen stammen aus der MGI-Vereins-App (joachimrodler-afk/MGI-App).
 * Einrichtung: siehe README.md. Alle Geheimnisse stehen in den Script Properties, NICHT hier.
 *
 * Script Properties:
 *   SHEET_ID              ID der Google-Tabelle (Datenbank)
 *   ERSTER_ADMIN          "Vorname;Nachname;PIN" – wird bei setup() angelegt, danach löschen!
 *   FCM_SERVICE_ACCOUNT   JSON des Firebase-Service-Accounts (optional, für Push)
 *   APP_URL               Adresse der App (für Links in Push-Nachrichten und E-Mails)
 *   SUPER_ADMIN           Mitglieds-ID des Super-Admins (kann von anderen Admins nicht geändert werden)
 *   FOTO_ORDNER_ID        wird beim ersten Foto automatisch angelegt (Drive-Ordner „SOS Hund – Fotos“)
 */

var TZ = 'Europe/Berlin';
var SITZUNG_UNBEGRENZT = 0;
var MAX_FEHLVERSUCHE = 5;
var SPERRE_MIN = 10;
var HASH_RUNDEN = 300;

var ROLLEN = ['mitglied', 'regionalleiter', 'admin', 'behoerde', 'tierheim', 'pflegestelle'];
/** Aufnahmestellen: Tierheime und Notfall-Pflegestellen (eigener Zugang, nehmen Hunde auf) */
function istAufnahme_(rolle) { return rolle === 'tierheim' || rolle === 'pflegestelle'; }
var ROLLEN_NAME = { mitglied: 'Mitglied', regionalleiter: 'Regionalleiter', admin: 'Admin', behoerde: 'Behörde', tierheim: 'Tierheim', pflegestelle: 'Pflegestelle' };
var STATUS = ['ungeprueft', 'angebot', 'offen', 'uebernommen', 'vor_ort', 'falle', 'gesichert', 'abgeschlossen', 'abgebrochen', 'verworfen'];
var STATUS_NAME = {
  ungeprueft: 'ungeprüft', angebot: 'Angebot offen', offen: 'offen', uebernommen: 'übernommen', vor_ort: 'vor Ort', falle: 'Falle gestellt', gesichert: 'gesichert',
  abgeschlossen: 'abgeschlossen', abgebrochen: 'abgebrochen', verworfen: 'verworfen',
};
var STATUS_ENDE = ['abgeschlossen', 'abgebrochen', 'verworfen'];
/** Laufender Einsatz: übernommen bis gesichert. LAUFEND_FRUEH: noch nicht gesichert (mithelfen, zurückgeben, nachfolgen) */
var LAUFEND = ['uebernommen', 'vor_ort', 'falle', 'gesichert'];
var LAUFEND_FRUEH = ['uebernommen', 'vor_ort', 'falle'];
var DRINGLICHKEIT = ['normal', 'dringend', 'akut'];

var BLAETTER = {
  Mitglieder: ['id', 'vorname', 'nachname', 'rolle', 'regionen', 'telefon', 'email', 'organisation', 'salt', 'hash', 'aktiv',
    'verfuegbar', 'profil', 'erstellt', 'letzteAnmeldung'],
  Sitzungen: ['token', 'mitgliedId', 'ablauf'],
  Einstellungen: ['schluessel', 'wert'],
  Regionen: ['id', 'name', 'plz', 'nachbarn', 'aktiv', 'hauptleitung'],
  Einladungen: ['code', 'rolle', 'regionen', 'notiz', 'erstelltVon', 'erstellt', 'ablauf', 'genutzt'],
  Registrierungen: ['id', 'code', 'vorname', 'nachname', 'telefon', 'email', 'organisation', 'rolle', 'regionen', 'nachricht',
    'erstellt', 'status', 'bearbeitet'],
  Anfragen: ['id', 'nummer', 'region', 'status', 'dringlichkeit', 'quelle', 'erstellt', 'erstelltVon', 'uebernommenVon',
    'uebernommenName', 'uebernommenAm', 'helfer', 'eskaliertAn', 'eskaliertAm', 'geaendert', 'abgeschlossenAm', 'anonymisiert', 'json', 'offenSeit'],
  Verlauf: ['id', 'anfrageId', 'zeit', 'mitgliedId', 'name', 'aktion', 'status', 'notiz'],
  Protokoll: ['zeit', 'mitgliedId', 'name', 'aktion', 'anfrageId'],
  PushAbos: ['fcmToken', 'mitgliedId', 'einstellungen', 'erstellt'],
  // Nachrichten zwischen Regionalleitern und Admins – ein Verlauf je Regionalleiter (leiterId)
  Nachrichten: ['id', 'leiterId', 'vonId', 'vonName', 'betreff', 'text', 'erstellt', 'gelesenAdmin', 'gelesenLeiter'],
  // Live-Standorte der Helfer im Einsatz – nur der letzte Punkt je Person, gelöscht beim Abschluss
  Standorte: ['schluessel', 'anfrageId', 'mitgliedId', 'name', 'lat', 'lon', 'genau', 'zeit'],
};

// =====================================================================
// Einstiegspunkte
// =====================================================================

function doGet() {
  return json_({ ok: true, daten: 'SOS-Hund-API läuft' });
}

/**
 * Alle Anfragen kommen als POST mit Content-Type text/plain (kein CORS-Preflight).
 * Body: { aktion: "...", token: "...", daten: {...} }
 */
function doPost(e) {
  var anfrage;
  try {
    anfrage = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, fehler: 'Ungültige Anfrage' });
  }
  try {
    var aktion = AKTIONEN[anfrage.aktion];
    if (!aktion) throw fehler_('Unbekannte Aktion: ' + anfrage.aktion);
    var sitzung = anfrage.token ? sitzungPruefen_(anfrage.token) : null;
    if (aktion.recht !== 'offen' && !sitzung) throw fehler_('Bitte anmelden', 401);
    if (aktion.recht === 'helfer' && !istHelfer_(sitzung)) throw fehler_('Nur für Mitglieder des Netzwerks', 403);
    if (aktion.recht === 'leitung' && !istLeitung_(sitzung)) throw fehler_('Nur für Regionalleiter und Admins', 403);
    if (aktion.recht === 'admin' && sitzung.rolle !== 'admin') throw fehler_('Nur für Admins', 403);
    var daten = aktion.fn(anfrage.daten || {}, sitzung);
    return json_({ ok: true, daten: daten });
  } catch (err) {
    if (!err.status) console.error(err && err.stack ? err.stack : err);
    return json_({ ok: false, fehler: err.status ? err.message : 'Interner Fehler: ' + err.message, status: err.status || 500 });
  }
}

/**
 * Rechte: offen = ohne Anmeldung · angemeldet = jede Rolle · helfer = Mitglied, Regionalleiter, Admin
 *         leitung = Regionalleiter, Admin · admin = nur Admin
 */
var AKTIONEN = {
  // Anmeldung & Konto
  login: { recht: 'offen', fn: login_ },
  logout: { recht: 'angemeldet', fn: logout_ },
  ich: { recht: 'angemeldet', fn: ich_ },
  pin_aendern: { recht: 'angemeldet', fn: pinAendern_ },
  profil_speichern: { recht: 'angemeldet', fn: profilSpeichern_ },
  // Öffentlich
  start: { recht: 'offen', fn: start_ },
  einstellungen: { recht: 'offen', fn: function (d, s) { return einstellungenFuer_(s); } },
  regionen: { recht: 'offen', fn: regionenOeffentlich_ },
  melden: { recht: 'offen', fn: melden_ },
  melden_aufgabe: { recht: 'offen', fn: meldeAufgabe_ },
  einladung_pruefen: { recht: 'offen', fn: einladungPruefen_ },
  registrieren: { recht: 'offen', fn: registrieren_ },
  // Anfragen
  anfragen_liste: { recht: 'angemeldet', fn: anfragenListe_ },
  anfrage_detail: { recht: 'angemeldet', fn: anfrageDetail_ },
  anfrage_fotos: { recht: 'angemeldet', fn: anfrageFotos_ },
  anfrage_anlegen: { recht: 'angemeldet', fn: anfrageAnlegen_ },
  anfrage_bearbeiten: { recht: 'angemeldet', fn: anfrageBearbeiten_ },
  anfrage_uebernehmen: { recht: 'helfer', fn: anfrageUebernehmen_ },
  anfrage_zurueckgeben: { recht: 'helfer', fn: anfrageZurueckgeben_ },
  anfrage_helfen: { recht: 'helfer', fn: anfrageHelfen_ },
  einsatz_speichern: { recht: 'angemeldet', fn: einsatzSpeichern_ },
  anfrage_fotos_dazu: { recht: 'angemeldet', fn: fotosDazu_ },
  tierheime_liste: { recht: 'angemeldet', fn: tierheimeListe_ },
  tierheim_speichern: { recht: 'angemeldet', fn: tierheimSpeichern_ },
  transport_setzen: { recht: 'angemeldet', fn: transportSetzen_ },
  karte_ziel: { recht: 'angemeldet', fn: karteZiel_ },
  protokoll_speichern: { recht: 'angemeldet', fn: protokollSpeichern_ },
  anfrage_bestaetigen: { recht: 'angemeldet', fn: anfrageBestaetigen_ },
  aufnahme_antworten: { recht: 'angemeldet', fn: aufnahmeAntworten_ },
  aufgabe_setzen: { recht: 'angemeldet', fn: aufgabeSetzen_ },
  helfer_benoetigt: { recht: 'leitung', fn: helferBenoetigtSetzen_ },
  p1_freigabe: { recht: 'leitung', fn: p1Freigabe_ },
  quali_freigabe: { recht: 'leitung', fn: qualiFreigabe_ },
  rechnung_empfaenger: { recht: 'leitung', fn: rechnungEmpfaengerSetzen_ },
  super_vertretung: { recht: 'admin', fn: superVertretung_ },
  falle_kontrolle: { recht: 'angemeldet', fn: falleKontrolle_ },
  verbleib_setzen: { recht: 'angemeldet', fn: verbleibSetzen_ },
  folgefall_anlegen: { recht: 'helfer', fn: folgefallAnlegen_ },
  abbruch_anfragen: { recht: 'angemeldet', fn: abbruchAnfragen_ },
  kosten_abrechnen: { recht: 'angemeldet', fn: kostenAbrechnen_ },
  kosten_angabe: { recht: 'helfer', fn: kostenAngabe_ },
  standort_senden: { recht: 'helfer', fn: standortSenden_ },
  standort_beenden: { recht: 'helfer', fn: standortBeenden_ },
  standorte: { recht: 'angemeldet', fn: standorte_ },
  fall_status: { recht: 'offen', fn: fallStatus_ },
  angebot_antwort: { recht: 'offen', fn: angebotAntwort_ },
  angebot_muendlich: { recht: 'leitung', fn: angebotMuendlich_ },
  status_link: { recht: 'angemeldet', fn: statusLink_ },
  anfrage_status: { recht: 'angemeldet', fn: anfrageStatus_ },
  anfrage_pruefen: { recht: 'leitung', fn: anfragePruefen_ },
  meldungen_verwerfen: { recht: 'leitung', fn: meldungenVerwerfen_ },
  export: { recht: 'angemeldet', fn: export_ },
  // Verwaltung
  einladungen_liste: { recht: 'leitung', fn: einladungenListe_ },
  einladung_erstellen: { recht: 'leitung', fn: einladungErstellen_ },
  einladung_loeschen: { recht: 'leitung', fn: einladungLoeschen_ },
  registrierungen_liste: { recht: 'leitung', fn: registrierungenListe_ },
  registrierung_freigeben: { recht: 'leitung', fn: registrierungFreigeben_ },
  registrierung_ablehnen: { recht: 'leitung', fn: registrierungAblehnen_ },
  mitglieder_liste: { recht: 'leitung', fn: mitgliederListe_ },
  mitglied_anlegen: { recht: 'admin', fn: mitgliedAnlegen_ },
  mitglied_aendern: { recht: 'leitung', fn: mitgliedAendern_ },
  mitglied_loeschen: { recht: 'admin', fn: mitgliedLoeschen_ },
  dubletten_liste: { recht: 'leitung', fn: dublettenListe_ },
  mitglieder_zusammenfuehren: { recht: 'admin', fn: mitgliederZusammenfuehren_ },
  pin_zuruecksetzen: { recht: 'leitung', fn: pinZuruecksetzen_ },
  regionen_verwaltung: { recht: 'leitung', fn: regionenVerwaltung_ },
  region_speichern: { recht: 'admin', fn: regionSpeichern_ },
  einstellungen_speichern: { recht: 'admin', fn: einstellungenSpeichern_ },
  mitteilung_senden: { recht: 'leitung', fn: mitteilungSenden_ },
  admins_kontakt: { recht: 'leitung', fn: adminsKontakt_ },
  nachricht_an_admins: { recht: 'leitung', fn: nachrichtAnAdmins_ },
  nachrichten_uebersicht: { recht: 'admin', fn: nachrichtenUebersicht_ },
  nachrichten_verlauf: { recht: 'leitung', fn: nachrichtenVerlauf_ },
  nachricht_antworten: { recht: 'admin', fn: nachrichtAntworten_ },
  protokoll: { recht: 'admin', fn: protokollListe_ },
  // Push
  push_abo: { recht: 'angemeldet', fn: pushAbo_ },
  push_abo_loeschen: { recht: 'offen', fn: pushAboLoeschen_ },
  push_test: { recht: 'angemeldet', fn: pushTest_ },
};

// =====================================================================
// Setup & Trigger
// =====================================================================

/** Einmalig im Editor ausführen: legt Tabellenblätter, ersten Admin und Trigger an. */
function setup() {
  var ss = SpreadsheetApp.openById(prop_('SHEET_ID', true));
  Object.keys(BLAETTER).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    if (sh.getLastRow() === 0) {
      sh.appendRow(BLAETTER[name]);
      sh.setFrozenRows(1);
      sh.getRange(1, 1, 1, BLAETTER[name].length).setFontWeight('bold');
    }
  });
  var erster = prop_('ERSTER_ADMIN');
  if (erster) {
    var t = erster.split(';');
    if (t.length !== 3 || !/^\d{4,8}$/.test(t[2])) throw new Error('ERSTER_ADMIN muss "Vorname;Nachname;PIN" sein (PIN 4–8 Ziffern)');
    var vorhanden = zeilen_('Mitglieder').some(function (m) { return m.rolle === 'admin'; });
    if (!vorhanden) {
      mitgliedSchreiben_({ vorname: t[0].trim(), nachname: t[1].trim(), rolle: 'admin', regionen: '' }, t[2]);
      console.log('Erster Admin angelegt. Bitte ERSTER_ADMIN jetzt aus den Script Properties löschen!');
    }
  }
  ScriptApp.getProjectTriggers().forEach(function (tr) { ScriptApp.deleteTrigger(tr); });
  ScriptApp.newTrigger('taeglich').timeBased().atHour(3).everyDays(1).inTimezone(TZ).create();
  ScriptApp.newTrigger('alleFuenfMinuten').timeBased().everyMinutes(5).create();
  console.log('Setup fertig.');
}

/** Täglich 3 Uhr: Anonymisieren und Aufräumen */
function taeglich() {
  try { anonymisieren_(); } catch (e) { console.error(e); }
  aufraeumen_();
}

// ---------------------------------------------------------------------
// Einrichtung: Regionen nach den ersten zwei PLZ-Ziffern (Leitbereiche)
// ---------------------------------------------------------------------
// [Bereich, größte Stadt, angrenzende Bereiche] – Stadt = Ort mit den meisten PLZ im Bereich (GeoNames, CC BY 4.0),
// Nachbarn aus der genäherten Bereichskarte berechnet. Namen lassen sich danach in der App ändern.
var PLZ_BEREICHE = [
  ['01', 'Dresden', '02,03,04,09'],
  ['02', 'Görlitz', '01,03'],
  ['03', 'Cottbus', '01,02,04,15'],
  ['04', 'Leipzig', '01,03,06,07,08,09,14,15'],
  ['06', 'Halle', '04,07,14,38,39,99'],
  ['07', 'Gera', '04,06,08,95,96,98,99'],
  ['08', 'Zwickau', '04,07,09,95'],
  ['09', 'Chemnitz', '01,04,08'],
  ['10', 'Berlin', '12,13,14'],
  ['12', 'Berlin', '10,13,14,15,16'],
  ['13', 'Berlin', '10,12,14,16'],
  ['14', 'Potsdam', '04,06,10,12,13,15,16,39'],
  ['15', 'Frankfurt (Oder)', '03,04,12,14,16'],
  ['16', 'Oranienburg', '12,13,14,15,17,19,39'],
  ['17', 'Greifswald', '16,18,19'],
  ['18', 'Rostock', '17,19,23'],
  ['19', 'Schwerin', '16,17,18,21,23,29,39'],
  ['20', 'Hamburg', '21,22'],
  ['21', 'Lüneburg', '19,20,22,23,25,27,29'],
  ['22', 'Hamburg', '20,21,23,24,25'],
  ['23', 'Lübeck', '18,19,21,22,24'],
  ['24', 'Kiel', '22,23,25'],
  ['25', 'Elmshorn', '21,22,24'],
  ['26', 'Oldenburg', '27,28,49'],
  ['27', 'Bremerhaven', '21,26,28,29,31,49'],
  ['28', 'Bremen', '26,27'],
  ['29', 'Celle', '19,21,27,30,31,38,39'],
  ['30', 'Hannover', '29,31'],
  ['31', 'Hildesheim', '27,29,30,32,37,38'],
  ['32', 'Minden', '31,33,37,49'],
  ['33', 'Bielefeld', '32,34,37,48,49,59'],
  ['34', 'Kassel', '33,35,36,37,59'],
  ['35', 'Wetzlar', '34,36,56,57,59,61,63,65'],
  ['36', 'Fulda', '34,35,37,63,97,98,99'],
  ['37', 'Göttingen', '31,32,33,34,36,38,99'],
  ['38', 'Braunschweig', '06,29,31,37,39,99'],
  ['39', 'Magdeburg', '06,14,16,19,29,38'],
  ['40', 'Düsseldorf', '41,42,45,47,50,51'],
  ['41', 'Mönchengladbach', '40,47,50,52'],
  ['42', 'Wuppertal', '40,45,51,58'],
  ['44', 'Dortmund', '45,58,59'],
  ['45', 'Essen', '40,42,44,46,47,48,58,59'],
  ['46', 'Oberhausen', '45,47,48'],
  ['47', 'Duisburg', '40,41,45,46'],
  ['48', 'Münster', '33,45,46,49,59'],
  ['49', 'Osnabrück', '26,27,32,33,48'],
  ['50', 'Köln', '40,41,51,52,53'],
  ['51', 'Köln', '40,42,50,53,57,58'],
  ['52', 'Aachen', '41,50,53'],
  ['53', 'Bonn', '50,51,52,54,56,57'],
  ['54', 'Trier', '53,55,56,66'],
  ['55', 'Mainz', '54,56,64,65,66,67'],
  ['56', 'Koblenz', '35,53,54,55,57,65'],
  ['57', 'Siegen', '35,51,53,56,58,59'],
  ['58', 'Hagen', '42,44,45,51,57,59'],
  ['59', 'Hamm', '33,34,35,44,45,48,57,58'],
  ['60', 'Frankfurt am Main', '61,63,64,65'],
  ['61', 'Bad Homburg vor der Höhe', '35,60,63,65'],
  ['63', 'Hanau', '35,36,60,61,64,69,74,97'],
  ['64', 'Darmstadt', '55,60,63,65,67,68,69'],
  ['65', 'Wiesbaden', '35,55,56,60,61,64'],
  ['66', 'Saarbrücken', '54,55,67,76'],
  ['67', 'Ludwigshafen am Rhein', '55,64,66,68,76'],
  ['68', 'Mannheim', '64,67,69,76'],
  ['69', 'Heidelberg', '63,64,68,74,76'],
  ['70', 'Stuttgart', '71,72,73'],
  ['71', 'Ludwigsburg', '70,72,73,74,75'],
  ['72', 'Reutlingen', '70,71,73,75,76,77,78,88,89'],
  ['73', 'Aalen', '70,71,72,74,86,89,91'],
  ['74', 'Heilbronn', '63,69,71,73,75,76,91,97'],
  ['75', 'Pforzheim', '71,72,74,76'],
  ['76', 'Karlsruhe', '66,67,68,69,72,74,75,77'],
  ['77', 'Offenburg', '72,76,78,79'],
  ['78', 'Villingen-Schwenningen', '72,77,79,88'],
  ['79', 'Freiburg im Breisgau', '77,78'],
  ['80', 'München', '81,82,85'],
  ['81', 'München', '80,82,85'],
  ['82', 'Fürstenfeldbruck', '80,81,83,85,86,87'],
  ['83', 'Rosenheim', '82,84,85'],
  ['84', 'Landshut', '83,85,93,94'],
  ['85', 'Ingolstadt', '80,81,82,83,84,86,91,92,93'],
  ['86', 'Augsburg', '73,82,85,87,89,91'],
  ['87', 'Kempten', '82,86,88,89'],
  ['88', 'Friedrichshafen', '72,78,87,89'],
  ['89', 'Ulm', '72,73,86,87,88'],
  ['90', 'Nürnberg', '91,92'],
  ['91', 'Erlangen', '73,74,85,86,90,92,95,96,97'],
  ['92', 'Amberg', '85,90,91,93,95'],
  ['93', 'Regensburg', '84,85,92,94'],
  ['94', 'Passau', '84,93'],
  ['95', 'Bayreuth', '07,08,91,92,96'],
  ['96', 'Bamberg', '07,91,95,97,98'],
  ['97', 'Würzburg', '36,63,74,91,96,98'],
  ['98', 'Suhl', '07,36,96,97,99'],
  ['99', 'Erfurt', '06,07,36,37,38,98']
];

/**
 * Einmal im Editor ausführen: legt für jeden 2-stelligen PLZ-Bereich eine Region „85 · Ingolstadt“ (PLZ 85*) an
 * und trägt die angrenzenden Bereiche als Nachbarregionen ein. Vorhandene Regionen bleiben unverändert; ein Bereich,
 * für den es schon eine Region mit genau „NN*“ gibt, wird übersprungen. Erneutes Ausführen ist unschädlich.
 */
function regionenNachPlzAnlegen() {
  var erg = regionenNachPlzAnlegen_();
  console.log(erg.neu + ' Regionen angelegt, ' + erg.vorhanden + ' waren schon vorhanden.');
  return erg;
}

function regionenNachPlzAnlegen_() {
  var vorhanden = {};
  regionenAlle_().forEach(function (r) {
    var m = /^(\d\d)\*$/.exec(String(r.plz).trim());
    if (m) vorhanden[m[1]] = r.id;
  });
  var ids = {}, neu = 0, alt = 0;
  PLZ_BEREICHE.forEach(function (b) {
    if (vorhanden[b[0]]) { ids[b[0]] = vorhanden[b[0]]; alt++; return; }
    ids[b[0]] = regionSpeichern_({ name: b[0] + ' · ' + b[1], plz: b[0] + '*' }).id;
    neu++;
  });
  // Nachbarn ergänzen (bestehende Nachbarn bleiben erhalten)
  var alle = regionenAlle_();
  PLZ_BEREICHE.forEach(function (b) {
    var r = alle.filter(function (x) { return x.id === ids[b[0]]; })[0];
    if (!r) return;
    var nachbarn = r.nachbarn.slice();
    b[2].split(',').forEach(function (n) { if (ids[n] && nachbarn.indexOf(ids[n]) < 0) nachbarn.push(ids[n]); });
    regionSpeichern_({ id: r.id, name: r.name, plz: r.plz, nachbarn: nachbarn, aktiv: r.aktiv });
  });
  return { neu: neu, vorhanden: alt, gesamt: PLZ_BEREICHE.length };
}

/** Einmal im Editor ausführen: erteilt die Drive-Freigabe und legt den Foto-Ordner an */
function fotoOrdnerEinrichten() {
  console.log('Foto-Ordner „SOS Hund – Fotos“: ' + fotoOrdner_());
}

/** Alle 5 Minuten: nicht übernommene Anfragen an Nachbarregionen eskalieren */
function alleFuenfMinuten() {
  try { eskalieren_(); } catch (e) { console.error(e); }
  try { alarmieren_(); } catch (e) { console.error(e); }
  try { leitungErinnern_(); } catch (e) { console.error(e); }
  try { angeboteErinnern_(); } catch (e) { console.error(e); }
  try { helferNachfragen_(); } catch (e) { console.error(e); }
  try { rueckgabenAbschliessen_(); } catch (e) { console.error(e); }
  try { falleErinnern_(); } catch (e) { console.error(e); }
  try { nachsorgeErinnern_(); } catch (e) { console.error(e); }
  try { standorteAufraeumen_(); } catch (e) { console.error(e); }
}

function aufraeumen_() {
  var ids = {};
  zeilen_('Mitglieder').forEach(function (m) { if (String(m.aktiv) === 'true') ids[m.id] = true; });
  loescheZeilen_('Sitzungen', function (r) { return !ids[r.mitgliedId]; });
  var jetzt = Date.now();
  // abgelaufene, nicht genutzte Einladungen nach 30 Tagen entfernen
  loescheZeilen_('Einladungen', function (r) { return !r.genutzt && r.ablauf && new Date(r.ablauf).getTime() < jetzt - 30 * 86400000; });
}

// =====================================================================
// Rollen & Rechte
// =====================================================================

function istHelfer_(s) { return !!s && (s.rolle === 'mitglied' || s.rolle === 'regionalleiter' || s.rolle === 'admin'); }
function istLeitung_(s) { return !!s && (s.rolle === 'regionalleiter' || s.rolle === 'admin'); }
function liste_(csv) { return String(csv || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); }
function schnitt_(a, b) { return a.some(function (x) { return b.indexOf(x) >= 0; }); }

/** Leitet die Region: Admin überall, Regionalleiter in seinen Regionen */
function leitetRegion_(s, region) {
  if (!s) return false;
  if (s.rolle === 'admin') return true;
  return s.rolle === 'regionalleiter' && !!region && s.regionen.indexOf(region) >= 0;
}

/**
 * Datenschutz: Helfer außerhalb des Teams (vor der Übernahme alle Helfer der Region) sehen nur Ort, Hund und Ampel.
 * Kontaktdaten, genaue Adresse und genaue Lage bekommen Team, Regionalleitung und wer den Fall angelegt hat.
 */
function kontaktGesperrt_(a, s) {
  return !!s && istHelfer_(s) && !leitetRegion_(s, a.region) && !imTeam_(a, s.mitgliedId) && a.erstelltVon !== s.mitgliedId;
}
function lageGrob_(x) { return x ? Math.round(Number(x) * 100) / 100 : x; }
function kontakteEntfernen_(o) {
  var dt = o.details, ad = dt.adresse || {}, ag = dt.auftraggeber || {};
  dt.adresse = { plz: ad.plz || '', ort: ad.ort || '', lat: lageGrob_(ad.lat), lon: lageGrob_(ad.lon) };
  dt.auftraggeber = { organisation: ag.organisation || '' };
  delete dt.statusToken; delete dt.rechnungAn;
  if (dt.kosten) dt.kosten = { prognose: dt.kosten.prognose, kategorie: dt.kosten.kategorie }; delete dt.protokoll; delete dt.weitereProtokolle;
  if (dt.einsatz) delete dt.einsatz.kontakte;
  o.verlauf.forEach(function (v) { v.notiz = ''; });
  o.lat = lageGrob_(o.lat); o.lon = lageGrob_(o.lon);
  o.kontaktGesperrt = true;
  return o;
}

/** Darf die Sitzung diese Anfrage sehen? (Zeile aus dem Blatt Anfragen) */
function darfSehen_(a, s) {
  if (!s) return false;
  if (s.rolle === 'admin') return true;
  var regionen = [a.region].concat(liste_(a.eskaliertAn));
  var inRegion = !!a.region && s.regionen.indexOf(a.region) >= 0;
  if (istAufnahme_(s.rolle)) return alleZiele_(details_(a)).some(function (x) { return x.z.tierheimId === s.mitgliedId; });
  if (s.rolle === 'behoerde') return gleicheBehoerde_(a, s); // Behörden sehen die Fälle ihrer Behörde (alle Konten gemeinsam)
  if (a.erstelltVon === s.mitgliedId) return true; // eigene Anfrage, auch solange sie ungeprüft ist
  if (s.rolle === 'regionalleiter' && inRegion) return true;
  if (a.status === 'ungeprueft' || a.status === 'angebot' || a.status === 'verworfen') return false;
  return schnitt_(regionen.filter(Boolean), s.regionen);
}

/** Darf die Sitzung Status und Notizen der Anfrage ändern? */
function darfBearbeiten_(a, s) {
  if (leitetRegion_(s, a.region)) return true;
  if (a.uebernommenVon === s.mitgliedId) return true;
  if (helferListe_(a).some(function (h) { return h.id === s.mitgliedId; })) return true;
  return s.rolle === 'behoerde' && gleicheBehoerde_(a, s);
}

/** Gleiche Behörde: selbst angelegt oder von einem Konto mit demselben Behördennamen */
function behoerdeSchluessel_(t) { return String(t || '').toLowerCase().replace(/\s+/g, ' ').trim(); }
function gleicheBehoerde_(a, s) {
  if (a.erstelltVon === s.mitgliedId) return true;
  if (a.quelle !== 'behoerde' || !behoerdeSchluessel_(s.organisation)) return false;
  var j = details_(a);
  return behoerdeSchluessel_(j.behoerde || (j.auftraggeber || {}).organisation) === behoerdeSchluessel_(s.organisation);
}

// =====================================================================
// Anmeldung & Sitzungen
// =====================================================================

function login_(d) {
  var name = String(d.name || '').trim().toLowerCase().replace(/\s+/g, ' ');
  var pin = String(d.pin || '').trim();
  if (!name || !pin) throw fehler_('Name und PIN eingeben', 400);
  var mitglieder = zeilen_('Mitglieder').filter(function (m) { return String(m.aktiv) === 'true'; });
  var treffer = mitglieder.filter(function (m) {
    var voll = (m.vorname + ' ' + m.nachname).toLowerCase();
    return voll === name || (m.nachname + ' ' + m.vorname).toLowerCase() === name;
  });
  if (!treffer.length) {
    treffer = mitglieder.filter(function (m) { return String(m.nachname).toLowerCase() === name; });
    if (treffer.length > 1) throw fehler_('Name nicht eindeutig – bitte Vor- und Nachname eingeben', 400);
  }
  globaleBremse_();
  if (!treffer.length) throw fehler_('Name oder PIN falsch', 401);
  var m = treffer[0];
  var cache = CacheService.getScriptCache();
  var key = 'fehl_' + m.id;
  var fehl = Number(cache.get(key) || 0);
  if (fehl >= MAX_FEHLVERSUCHE) throw fehler_('Zu viele Fehlversuche – bitte in ' + SPERRE_MIN + ' Minuten erneut versuchen', 429);
  if (pinHash_(pin, m.salt) !== m.hash) {
    cache.put(key, String(fehl + 1), SPERRE_MIN * 60);
    throw fehler_('Name oder PIN falsch', 401);
  }
  cache.remove(key);
  var token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
  zeileAnhaengen_('Sitzungen', [token, m.id, SITZUNG_UNBEGRENZT]);
  try {
    aktualisiereZeile_('Mitglieder', 'id', m.id, function (r) { r.letzteAnmeldung = txt_(jetzt_()); return r; });
  } catch (e) { console.error(e); }
  return sitzungObjekt_(token, m, SITZUNG_UNBEGRENZT);
}

function globaleBremse_() {
  var cache = CacheService.getScriptCache();
  var n = Number(cache.get('logins') || 0);
  if (n > 60) throw fehler_('Zu viele Anmeldeversuche – bitte später erneut versuchen', 429);
  cache.put('logins', String(n + 1), 600);
}

function sitzungObjekt_(token, m, ablauf) {
  return {
    token: token, mitgliedId: m.id, name: m.vorname + ' ' + m.nachname, rolle: m.rolle,
    regionen: liste_(m.regionen), organisation: m.organisation || '', ablauf: Number(ablauf),
  };
}

function sitzungPruefen_(token) {
  var cache = CacheService.getScriptCache();
  var c = cache.get('s_' + token);
  if (c) return JSON.parse(c);
  var s = zeilen_('Sitzungen').filter(function (r) { return r.token === token; })[0];
  if (!s) throw fehler_('Abgemeldet – bitte neu anmelden', 401);
  var m = mitgliedNachId_(s.mitgliedId);
  if (!m || String(m.aktiv) !== 'true') throw fehler_('Zugang deaktiviert', 401);
  var obj = sitzungObjekt_(token, m, s.ablauf);
  cache.put('s_' + token, JSON.stringify(obj), 600);
  return obj;
}

function sitzungenEntfernen_(mitgliedId) {
  var cache = CacheService.getScriptCache();
  loescheZeilen_('Sitzungen', function (r) {
    if (r.mitgliedId === mitgliedId) { cache.remove('s_' + r.token); return true; }
    return false;
  });
}

/** Sitzungen behalten, aber zwischengespeicherte Rechte/Regionen neu laden */
function sitzungCacheLeeren_(mitgliedId) {
  var cache = CacheService.getScriptCache();
  zeilen_('Sitzungen').forEach(function (r) { if (r.mitgliedId === mitgliedId) cache.remove('s_' + r.token); });
}

function logout_(d, s) {
  CacheService.getScriptCache().remove('s_' + s.token);
  loescheZeilen_('Sitzungen', function (r) { return r.token === s.token; });
  return true;
}

function ich_(d, s) {
  var m = mitgliedNachId_(s.mitgliedId);
  var o = mitgliedOeffentlich_(m);
  o.token = s.token;
  o.name = s.name;
  o.ablauf = s.ablauf;
  return o;
}

function pinHash_(pin, salt) {
  var h = salt + ':' + pin;
  for (var i = 0; i < HASH_RUNDEN; i++) {
    h = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h + ':' + salt, Utilities.Charset.UTF_8));
  }
  return h;
}

function neuerPin_() {
  var pin = '';
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Date.now());
  for (var i = 0; i < 6; i++) pin += String(((bytes[i] % 256) + 256) % 10);
  if (/^(\d)\1+$/.test(pin) || pin === '123456') return neuerPin_();
  return pin;
}

function pinAendern_(d, s) {
  var m = mitgliedNachId_(s.mitgliedId);
  if (pinHash_(String(d.alt || ''), m.salt) !== m.hash) throw fehler_('Bisheriger PIN ist falsch', 400);
  var neu = String(d.neu || '');
  if (!/^\d{6,8}$/.test(neu)) throw fehler_('Der neue PIN muss 6–8 Ziffern haben', 400);
  setzePin_(m.id, neu);
  return true;
}

/** Eigenes Profil: Kontakt, Verfügbarkeit, Ausstattung; Mitglieder dürfen ihre Regionen selbst wählen */
function profilSpeichern_(d, s) {
  var regionenGueltig = regionenAlle_().map(function (r) { return r.id; });
  mitSperre_(function () {
    aktualisiereZeile_('Mitglieder', 'id', s.mitgliedId, function (r) {
      if (d.telefon !== undefined) r.telefon = txt_(String(d.telefon).slice(0, 40));
      if (d.email !== undefined) r.email = String(d.email).slice(0, 80);
      if (d.verfuegbar !== undefined) r.verfuegbar = d.verfuegbar ? 'true' : 'false';
      // Leitung: abwesend bis (Datum) – getrennt von „Ich bin einsatzbereit“
      if (d.abwesendBis !== undefined) {
        if (s.rolle !== 'regionalleiter' && s.rolle !== 'admin') throw fehler_('Nur für Regionalleiter und Admins', 403);
        var ab = String(d.abwesendBis || '');
        if (ab && !/^\d{4}-\d{2}-\d{2}$/.test(ab)) throw fehler_('Bitte ein gültiges Datum angeben', 400);
        var pa = profil_(r); pa.abwesendBis = ab; r.profil = JSON.stringify(pa);
      }
      if (d.einfuehrungFertig === true) { var pe = profil_(r); pe.einfuehrung = jetzt_(); r.profil = JSON.stringify(pe); }
      if (d.profil !== undefined) {
        var p = d.profil || {}, alt = profil_(r); // zusammenführen: andere Angaben (z. B. eines Tierheims) bleiben erhalten
        alt.qualifikation = String(p.qualifikation || '').slice(0, 300);
        // geänderte Qualifikation muss erneut geprüft werden
        if (alt.qualiGeprueft && alt.qualiGeprueft.text !== alt.qualifikation) delete alt.qualiGeprueft;
        // Ruhezeit (z. B. 22:00–07:00): dann kommen nur Push-Nachrichten zu akuten Fällen durch
        if (p.ruhe !== undefined) {
          var rv = p.ruhe && String(p.ruhe.von || ''), rb = p.ruhe && String(p.ruhe.bis || '');
          if (rv && rb) {
            if (!/^\d{2}:\d{2}$/.test(rv) || !/^\d{2}:\d{2}$/.test(rb) || rv === rb) throw fehler_('Bitte eine gültige Ruhezeit angeben (z. B. 22:00 bis 07:00)', 400);
            alt.ruhe = { von: rv, bis: rb };
          } else delete alt.ruhe;
        }
        alt.fahrzeug = !!p.fahrzeug;
        if (p.ausruestung !== undefined) alt.ausruestung = materialListe_(p.ausruestung);
        // Wohnort-PLZ (freiwillig): Punkt auf der Karte der Regionalleitung, keine genaue Adresse
        if (p.wohnPlz !== undefined) {
          var wp = String(p.wohnPlz || '').trim();
          if (wp && !/^\d{5}$/.test(wp)) throw fehler_('Bitte eine fünfstellige Postleitzahl angeben', 400);
          alt.wohnPlz = wp;
        }
        delete alt.box; delete alt.fanggeraet;
        r.profil = JSON.stringify(alt);
      }
      if (d.regionen !== undefined && s.rolle === 'mitglied') {
        r.regionen = (d.regionen || []).filter(function (x) { return regionenGueltig.indexOf(x) >= 0; }).join(',');
      }
      return r;
    });
  });
  sitzungCacheLeeren_(s.mitgliedId);
  return ich_(d, sitzungObjekt_(s.token, mitgliedNachId_(s.mitgliedId), s.ablauf));
}

// =====================================================================
// Mitglieder (Mitglieder, Regionalleiter, Admins und Behörden-Zugänge)
// =====================================================================

function mitgliedNachId_(id) {
  return zeilen_('Mitglieder').filter(function (m) { return m.id === id; })[0];
}

function profil_(m) {
  try { return JSON.parse(m.profil || '{}'); } catch (e) { return {}; }
}

function mitgliedOeffentlich_(m, mitSitzung) {
  var su = superAdmin_(), sv = superVertretungId_();
  var o = {
    id: m.id, vorname: m.vorname, nachname: m.nachname, rolle: m.rolle, regionen: liste_(m.regionen),
    telefon: zelle_(m.telefon), email: m.email || '', organisation: m.organisation || '',
    aktiv: String(m.aktiv) === 'true', verfuegbar: String(m.verfuegbar) !== 'false', profil: profil_(m),
    superAdmin: !!su && m.id === su, superVertretung: !!sv && m.id === sv, letzteAnmeldung: zelle_(m.letzteAnmeldung),
  };
  if (mitSitzung) o.angemeldet = !!o.letzteAnmeldung || !!mitSitzung[m.id];
  return o;
}

function superAdmin_() { return String(prop_('SUPER_ADMIN') || '').trim(); }
function superVertretungId_() { return String(prop_('SUPER_VERTRETUNG') || '').trim(); }
/** Super-Admin und seine Vertretung (beide nur von sich selbst bzw. gegenseitig änderbar) */
function superAdmins_() { return [superAdmin_(), superVertretungId_()].filter(Boolean); }

/** Super-Admin (oder Vertretung) legt einen Admin als Vertretung fest bzw. nimmt sie zurück (id leer) */
function superVertretung_(d, s) {
  if (superAdmins_().indexOf(s.mitgliedId) < 0) throw fehler_('Die Vertretung legt nur der Super-Admin fest', 403);
  var id = String(d.id || '').trim();
  if (id) {
    var m = mitgliedNachId_(id);
    if (!m || m.rolle !== 'admin' || String(m.aktiv) !== 'true') throw fehler_('Vertretung kann nur ein aktiver Admin sein', 400);
    if (id === superAdmin_()) throw fehler_('Das ist bereits der Super-Admin', 400);
  }
  PropertiesService.getScriptProperties().setProperty('SUPER_VERTRETUNG', id);
  protokoll_(s, id ? 'Super-Admin-Vertretung festgelegt: ' + id : 'Super-Admin-Vertretung entfernt', '');
  if (id) pushSenden_('verwaltung', 'Vertretung des Super-Admins', 'Du bist jetzt Vertretung des Super-Admins.', '#/verwaltung/mitglieder', null, [id]);
  return { vertretung: id };
}

function superSchutz_(zielId, s) {
  var su = superAdmins_();
  if (su.indexOf(zielId) >= 0 && (!s || su.indexOf(s.mitgliedId) < 0)) throw fehler_('Der Super-Admin und seine Vertretung können nur von sich selbst geändert werden', 403);
}

/** Regionalleiter sehen nur Mitglieder und Behörden ihrer Regionen */
function darfMitgliedVerwalten_(m, s) {
  if (s.rolle === 'admin') return true;
  if (m.rolle === 'admin' || m.rolle === 'regionalleiter') return false;
  return schnitt_(liste_(m.regionen), s.regionen);
}

function mitgliederListe_(d, s) {
  var sitzung = {}, push = {};
  zeilen_('Sitzungen').forEach(function (r) { sitzung[r.mitgliedId] = true; });
  zeilen_('PushAbos').forEach(function (r) { push[r.mitgliedId] = (push[r.mitgliedId] || 0) + 1; });
  return zeilen_('Mitglieder')
    .filter(function (m) { return s.rolle === 'admin' || darfMitgliedVerwalten_(m, s) || m.id === s.mitgliedId; })
    .map(function (m) { var o = mitgliedOeffentlich_(m, sitzung); o.pushGeraete = push[m.id] || 0; o.p1Frei = p1Frei_(m); return o; })
    .sort(function (a, b) { return (a.nachname + a.vorname).localeCompare(b.nachname + b.vorname, 'de'); });
}

function mitgliedSchreiben_(m, pin) {
  var salt = Utilities.getUuid();
  var id = 'm' + Utilities.getUuid().slice(0, 8);
  zeileAnhaengen_('Mitglieder', [id, m.vorname, m.nachname, m.rolle, m.regionen || '', txt_(m.telefon || ''), m.email || '',
    m.organisation || '', salt, pinHash_(pin, salt), 'true', 'true', '{}', txt_(jetzt_()), '']);
  return id;
}

function rolleGueltig_(rolle) {
  if (ROLLEN.indexOf(rolle) < 0) throw fehler_('Unbekannte Rolle', 400);
  return rolle;
}

function mitgliedAnlegen_(d) {
  var vorname = String(d.vorname || '').trim();
  var nachname = String(d.nachname || '').trim();
  if (!vorname || !nachname) throw fehler_('Vor- und Nachname angeben', 400);
  var doppelt = zeilen_('Mitglieder').some(function (m) {
    return (m.vorname + ' ' + m.nachname).toLowerCase() === (vorname + ' ' + nachname).toLowerCase();
  });
  if (doppelt) throw fehler_('Ein Zugang mit diesem Namen existiert schon', 400);
  var pin = neuerPin_();
  var id = mitSperre_(function () {
    return mitgliedSchreiben_({
      vorname: vorname, nachname: nachname, rolle: rolleGueltig_(d.rolle || 'mitglied'), regionen: (d.regionen || []).join(','),
      telefon: d.telefon, email: d.email, organisation: d.organisation,
    }, pin);
  });
  return { id: id, pin: pin };
}

function mitgliedAendern_(d, s) {
  superSchutz_(d.id, s);
  var m = mitgliedNachId_(d.id);
  if (!m) throw fehler_('Zugang nicht gefunden', 404);
  if (!darfMitgliedVerwalten_(m, s)) throw fehler_('Keine Berechtigung für diesen Zugang', 403);
  if (d.id === s.mitgliedId && ((d.rolle && d.rolle !== s.rolle) || d.aktiv === false)) {
    throw fehler_('Du kannst dir nicht selbst die Rolle ändern oder dich deaktivieren', 400);
  }
  var admin = s.rolle === 'admin';
  mitSperre_(function () {
    aktualisiereZeile_('Mitglieder', 'id', d.id, function (r) {
      if (admin && d.rolle) r.rolle = rolleGueltig_(d.rolle);
      if (d.regionen) {
        // Regionalleiter dürfen nur ihre eigenen Regionen vergeben oder entziehen
        var neu = d.regionen.slice();
        if (!admin) {
          var fremd = liste_(r.regionen).filter(function (x) { return s.regionen.indexOf(x) < 0; });
          neu = fremd.concat(neu.filter(function (x) { return s.regionen.indexOf(x) >= 0; }));
        }
        r.regionen = neu.join(',');
      }
      if (d.aktiv !== undefined) r.aktiv = d.aktiv ? 'true' : 'false';
      if (d.vorname) r.vorname = d.vorname;
      if (d.nachname) r.nachname = d.nachname;
      if (d.telefon !== undefined) r.telefon = txt_(d.telefon);
      if (d.email !== undefined) r.email = d.email;
      if (d.organisation !== undefined) r.organisation = d.organisation;
      return r;
    });
  });
  if (d.aktiv === false) { sitzungenEntfernen_(d.id); wegfallRueckgabe_(m, s); }
  else sitzungCacheLeeren_(d.id);
  return true;
}

/**
 * Helfer fällt weg (deaktiviert): laufende Fälle, die er als P1 leitet, werden automatisch zurückgegeben –
 * mit Team fragt die App die Mithelfer, sonst ist der Fall wieder offen. Gesicherte Fälle meldet die App der Leitung.
 */
function wegfallRueckgabe_(m, s) {
  var name = m.vorname + ' ' + m.nachname;
  var system = { mitgliedId: '', rolle: 'admin', regionen: [], name: 'Automatisch' };
  zeilen_('Anfragen').filter(function (a) { return a.uebernommenVon === m.id && LAUFEND.indexOf(a.status) >= 0; }).forEach(function (a) {
    if (LAUFEND_FRUEH.indexOf(a.status) >= 0) {
      anfrageZurueckgeben_({ id: a.id, notiz: name + ' wurde deaktiviert (von ' + s.name + ')' }, system);
    } else {
      pushAnLeitung_([a.region], 'P1 weggefallen: ' + a.nummer, name + ' wurde deaktiviert. Der Hund ist gesichert – bitte den Fall einem anderen Helfer übergeben.', '#/anfragen/' + a.id);
    }
  });
}

function mitgliedLoeschen_(d, s) {
  superSchutz_(d.id, s);
  if (d.id === s.mitgliedId) throw fehler_('Du kannst dich nicht selbst löschen', 400);
  var m = mitgliedNachId_(d.id);
  if (!m) throw fehler_('Zugang nicht gefunden', 404);
  if (String(m.aktiv) === 'true') throw fehler_('Bitte den Zugang zuerst deaktivieren', 400);
  mitSperre_(function () {
    loescheZeilen_('Mitglieder', function (r) { return r.id === d.id; });
    loescheZeilen_('Sitzungen', function (r) { return r.mitgliedId === d.id; });
    loescheZeilen_('PushAbos', function (r) { return r.mitgliedId === d.id; });
  });
  return true;
}

// ---------------------------------------------------------------------
// Doppelte Zugänge: dieselbe Person mehrfach registriert (z. B. mit verschiedenen PLZ/Regionen)
// ---------------------------------------------------------------------
function telNorm_(t) {
  var z = nurZiffern_(t);
  if (/^0049/.test(z)) z = '0' + z.slice(4); else if (/^49/.test(z) && z.length > 10) z = '0' + z.slice(2);
  return z;
}

/** Gruppen von Zugängen derselben Person: gleiche Telefonnummer oder E-Mail; gleicher Name nur, wenn eine Nummer fehlt */
function dublettenListe_(d, s) {
  var alle = zeilen_('Mitglieder').filter(function (m) { return s.rolle === 'admin' || darfMitgliedVerwalten_(m, s); });
  var tel = function (m) { var t = telNorm_(m.telefon); return t.length >= 6 ? t : ''; };
  var mail = function (m) { return String(m.email || '').trim().toLowerCase(); };
  var name = function (m) { return (String(m.vorname) + ' ' + String(m.nachname)).trim().toLowerCase().replace(/\s+/g, ' '); };
  var grund = function (x, y) {
    if (tel(x) && tel(x) === tel(y)) return 'gleiche Telefonnummer';
    if (mail(x) && mail(x) === mail(y)) return 'gleiche E-Mail';
    if (name(x) === name(y) && (!tel(x) || !tel(y))) return 'gleicher Name';
    return '';
  };
  var gruppen = [], zugeordnet = {};
  alle.forEach(function (m, i) {
    if (zugeordnet[m.id]) return;
    var gruppe = [m], gruende = [];
    alle.slice(i + 1).forEach(function (x) {
      if (zugeordnet[x.id]) return;
      var g = '';
      gruppe.some(function (y) { g = grund(y, x); return !!g; });
      if (g) { gruppe.push(x); if (gruende.indexOf(g) < 0) gruende.push(g); }
    });
    if (gruppe.length > 1) {
      gruppe.forEach(function (x) { zugeordnet[x.id] = true; });
      gruppen.push({ grund: gruende, zugaenge: gruppe.map(function (x) { return mitgliedOeffentlich_(x); }) });
    }
  });
  return gruppen;
}

/** Zwei Zugänge zusammenführen: „weg“ geht in „behalten“ auf (Regionen, Kontaktdaten, Einsätze, Verlauf) */
function mitgliederZusammenfuehren_(d, s) {
  if (!d.behalten || !d.weg || d.behalten === d.weg) throw fehler_('Bitte zwei verschiedene Zugänge wählen', 400);
  superSchutz_(d.weg, s);
  var b = mitgliedNachId_(d.behalten), w = mitgliedNachId_(d.weg);
  if (!b || !w) throw fehler_('Zugang nicht gefunden', 404);
  if (d.weg === s.mitgliedId) throw fehler_('Den eigenen Zugang bitte behalten, nicht entfernen', 400);
  var ersetze = function (id) { return id === w.id ? b.id : id; };
  mitSperre_(function () {
    aktualisiereZeile_('Mitglieder', 'id', b.id, function (r) {
      var reg = liste_(r.regionen);
      liste_(w.regionen).forEach(function (x) { if (reg.indexOf(x) < 0) reg.push(x); });
      r.regionen = reg.join(',');
      ['telefon', 'email', 'organisation'].forEach(function (k) { if (!String(r[k] || '').replace(/^'/, '') && w[k]) r[k] = k === 'telefon' ? txt_(zelle_(w[k])) : w[k]; });
      if (String(r.aktiv) !== 'true' && String(w.aktiv) === 'true') r.aktiv = 'true';
      var pb = profil_(r), pw = profil_(w);
      Object.keys(pw).forEach(function (k) { if (pb[k] === undefined || pb[k] === '' || pb[k] === false) pb[k] = pw[k]; });
      r.profil = JSON.stringify(pb);
      return r;
    });
    zeilen_('Anfragen').forEach(function (a) {
      if (String(a.erstelltVon) !== w.id && String(a.uebernommenVon) !== w.id && String(a.helfer).indexOf(w.id) < 0 && String(a.json).indexOf(w.id) < 0) return;
      aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
        r.erstelltVon = ersetze(r.erstelltVon);
        if (r.uebernommenVon === w.id) { r.uebernommenVon = b.id; r.uebernommenName = b.vorname + ' ' + b.nachname; }
        var h = helferListe_(r).map(function (x) { return x.id === w.id ? { id: b.id, name: b.vorname + ' ' + b.nachname } : x; })
          .filter(function (x, i, l) { return x.id !== r.uebernommenVon && l.findIndex(function (y) { return y.id === x.id; }) === i; });
        r.helfer = JSON.stringify(h);
        var j = details_(r), e = j.einsatz;
        if (e) ['rollen', 'material'].forEach(function (k) { if (e[k] && e[k][w.id] !== undefined) { if (e[k][b.id] === undefined) e[k][b.id] = e[k][w.id]; delete e[k][w.id]; } });
        alleZiele_(j).forEach(function (x) { if (x.z.tierheimId === w.id) x.z.tierheimId = b.id; });
        if (j.kosten && j.kosten.abrechnung) j.kosten.abrechnung.posten.forEach(function (p) { p.id = ersetze(p.id); });
        r.json = JSON.stringify(j);
        return r;
      });
    });
    zeilen_('Verlauf').forEach(function (v) { if (v.mitgliedId === w.id) aktualisiereZeile_('Verlauf', 'id', v.id, function (r) { r.mitgliedId = b.id; return r; }); });
    zeilen_('Nachrichten').forEach(function (n) {
      if (n.leiterId === w.id || n.vonId === w.id) aktualisiereZeile_('Nachrichten', 'id', n.id, function (r) { r.leiterId = ersetze(r.leiterId); r.vonId = ersetze(r.vonId); return r; });
    });
    zeilen_('PushAbos').forEach(function (p) { if (p.mitgliedId === w.id) aktualisiereZeile_('PushAbos', 'fcmToken', p.fcmToken, function (r) { r.mitgliedId = b.id; return r; }); });
    sitzungCacheLeeren_(w.id);
    loescheZeilen_('Sitzungen', function (r) { return r.mitgliedId === w.id; });
    loescheZeilen_('Mitglieder', function (r) { return r.id === w.id; });
  });
  sitzungCacheLeeren_(b.id);
  protokoll_(s, 'Zugänge zusammengeführt: ' + w.vorname + ' ' + w.nachname + ' → ' + b.vorname + ' ' + b.nachname, '');
  return mitgliedOeffentlich_(mitgliedNachId_(b.id));
}

function setzePin_(id, pin) {
  mitSperre_(function () {
    aktualisiereZeile_('Mitglieder', 'id', id, function (r) {
      r.salt = Utilities.getUuid();
      r.hash = pinHash_(pin, r.salt);
      return r;
    });
  });
}

function pinZuruecksetzen_(d, s) {
  superSchutz_(d.id, s);
  var m = mitgliedNachId_(d.id);
  if (!m || !darfMitgliedVerwalten_(m, s)) throw fehler_('Keine Berechtigung für diesen Zugang', 403);
  var pin = neuerPin_();
  setzePin_(d.id, pin);
  sitzungenEntfernen_(d.id);
  aktualisiereZeile_('Mitglieder', 'id', d.id, function (r) { r.letzteAnmeldung = ''; return r; });
  return { pin: pin, telefon: zelle_(m.telefon), email: m.email || '' };
}

// =====================================================================
// Regionen
// =====================================================================

function regionenAlle_() {
  return zeilen_('Regionen').map(function (r) {
    return { id: r.id, name: r.name, plz: zelle_(r.plz), nachbarn: liste_(r.nachbarn), aktiv: String(r.aktiv) !== 'false', hauptleitung: r.hauptleitung || '' };
  });
}

function regionenOeffentlich_() {
  return regionenAlle_().filter(function (r) { return r.aktiv; }).map(function (r) { return { id: r.id, name: r.name }; })
    .sort(function (a, b) { return a.name.localeCompare(b.name, 'de'); });
}

function regionenVerwaltung_() {
  var mitglieder = zeilen_('Mitglieder').filter(function (m) { return String(m.aktiv) === 'true'; });
  return regionenAlle_().map(function (r) {
    var drin = mitglieder.filter(function (m) { return liste_(m.regionen).indexOf(r.id) >= 0; });
    r.mitglieder = drin.filter(function (m) { return m.rolle !== 'behoerde' && !istAufnahme_(m.rolle); }).length;
    var leiter = drin.filter(function (m) { return m.rolle === 'regionalleiter'; });
    r.leiter = leiter.map(function (m) { return (m.vorname + ' ' + m.nachname).trim(); });
    r.leiterIds = leiter.map(function (m) { return m.id; });
    r.leiterPlz = leiter.map(function (m) { return profil_(m).wohnPlz || ''; });
    r.leiterAbwesend = leiter.map(function (m) { return leitungAbwesend_(m) ? profil_(m).abwesendBis : ''; });
    // Helfer (nur Mitglieder – Regionalleiter zeigt die eigene Ansicht) für die Helfer-Karte; IDs, damit Mehrfach-Regionen nicht doppelt zählen
    var helfer = drin.filter(function (m) { return m.rolle === 'mitglied'; });
    r.helferIds = helfer.map(function (m) { return m.id; });
    r.bereitIds = helfer.filter(function (m) { return String(m.verfuegbar) !== 'false'; }).map(function (m) { return m.id; });
    r.helferListe = helfer.map(function (m) {
      return { id: m.id, name: (m.vorname + ' ' + m.nachname).trim(), bereit: String(m.verfuegbar) !== 'false', leiter: m.rolle === 'regionalleiter', plz: profil_(m).wohnPlz || '' };
    }).sort(function (x, y) { return x.name.localeCompare(y.name, 'de'); });
    return r;
  }).sort(function (a, b) { return a.name.localeCompare(b.name, 'de'); });
}

/** Region speichern (neu, wenn keine id). PLZ: "85737, 857*, 80331-80339" */
function regionSpeichern_(d) {
  var name = String(d.name || '').trim();
  if (!name) throw fehler_('Name der Region fehlt', 400);
  var plz = String(d.plz || '').split(/[,;\s]+/).map(function (x) { return x.trim(); }).filter(Boolean);
  plz.forEach(function (p) {
    if (!/^\d{1,5}\*?$/.test(p) && !/^\d{5}-\d{5}$/.test(p)) throw fehler_('Ungültige PLZ-Angabe: ' + p, 400);
  });
  var nachbarn = (d.nachbarn || []).filter(function (x) { return x && x !== d.id; }).join(',');
  var aktiv = d.aktiv === false ? 'false' : 'true';
  var hl = String(d.hauptleitung || '');
  if (hl) {
    var hm = mitgliedNachId_(hl);
    if (!hm || hm.rolle !== 'regionalleiter' || (d.id && liste_(hm.regionen).indexOf(d.id) < 0)) throw fehler_('Hauptleitung muss Regionalleiter dieser Region sein', 400);
  }
  return mitSperre_(function () {
    if (d.id) {
      var gef = aktualisiereZeile_('Regionen', 'id', d.id, function (r) {
        r.name = name; r.plz = txt_(plz.join(', ')); r.nachbarn = nachbarn; r.aktiv = aktiv;
        if (d.hauptleitung !== undefined) r.hauptleitung = hl;
        return r;
      });
      if (!gef) throw fehler_('Region nicht gefunden', 404);
      return { id: d.id };
    }
    var id = 'r' + Utilities.getUuid().slice(0, 6);
    zeileAnhaengen_('Regionen', [id, name, txt_(plz.join(', ')), nachbarn, aktiv, '']);
    return { id: id };
  });
}

/** Region zu einer PLZ: die genaueste passende Angabe gewinnt (85737 vor 857* vor 8*) */
function regionFuerPlz_(plz) {
  plz = String(plz || '').trim();
  if (!/^\d{5}$/.test(plz)) return '';
  var beste = '', guete = -1;
  regionenAlle_().forEach(function (r) {
    if (!r.aktiv) return;
    liste_(String(r.plz).replace(/[;\s]+/g, ',')).forEach(function (p) {
      var g = -1;
      if (p === plz) g = 10;
      else if (/^\d{5}-\d{5}$/.test(p)) { var t = p.split('-'); if (plz >= t[0] && plz <= t[1]) g = 6; }
      else if (/\*$/.test(p) && plz.indexOf(p.slice(0, -1)) === 0) g = p.length - 1;
      if (g > guete) { guete = g; beste = r.id; }
    });
  });
  return beste;
}

function regionName_(id) {
  var r = regionenAlle_().filter(function (x) { return x.id === id; })[0];
  return r ? r.name : '';
}

// =====================================================================
// Einladungen & Registrierung
// =====================================================================

var CODE_ZEICHEN = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function neuerCode_() {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Date.now());
  var c = '';
  for (var i = 0; i < 8; i++) c += CODE_ZEICHEN.charAt(((bytes[i] % 256) + 256) % CODE_ZEICHEN.length);
  return c;
}

function einladungObjekt_(r) {
  var ablauf = zelle_(r.ablauf);
  return {
    code: r.code, rolle: r.rolle, regionen: liste_(r.regionen), notiz: r.notiz || '', erstelltVon: r.erstelltVon,
    erstellt: zelle_(r.erstellt), ablauf: ablauf, genutzt: r.genutzt || '',
    gueltig: !r.genutzt && (!ablauf || new Date(ablauf).getTime() > Date.now()),
  };
}

function einladungenListe_(d, s) {
  return zeilen_('Einladungen').map(einladungObjekt_)
    .filter(function (e) { return s.rolle === 'admin' || schnitt_(e.regionen, s.regionen) || e.erstelltVon === s.name; })
    .sort(function (a, b) { return b.erstellt.localeCompare(a.erstellt); });
}

function einladungErstellen_(d, s) {
  var rolle = rolleGueltig_(d.rolle || 'mitglied');
  var regionen = (d.regionen || []).filter(Boolean);
  if (s.rolle !== 'admin') {
    if (rolle === 'admin' || rolle === 'regionalleiter') throw fehler_('Regionalleiter können nur Mitglieder, Behörden, Tierheime und Pflegestellen einladen', 403);
    if (!regionen.length || regionen.some(function (r) { return s.regionen.indexOf(r) < 0; })) {
      throw fehler_('Bitte nur eigene Regionen auswählen', 403);
    }
  }
  var tage = Math.min(60, Math.max(1, Number(d.tage) || 14));
  var code = neuerCode_();
  var ablauf = new Date(Date.now() + tage * 86400000).toISOString();
  mitSperre_(function () {
    zeileAnhaengen_('Einladungen', [code, rolle, regionen.join(','), String(d.notiz || '').slice(0, 100), s.name, txt_(jetzt_()), txt_(ablauf), '']);
  });
  var appUrl = prop_('APP_URL') || '';
  return { code: code, ablauf: ablauf, link: appUrl ? appUrl + '#/einladung/' + code : '' };
}

function einladungLoeschen_(d, s) {
  var e = zeilen_('Einladungen').filter(function (r) { return r.code === d.code; })[0];
  if (!e) throw fehler_('Einladung nicht gefunden', 404);
  if (s.rolle !== 'admin' && !schnitt_(liste_(e.regionen), s.regionen)) throw fehler_('Keine Berechtigung', 403);
  mitSperre_(function () { loescheZeilen_('Einladungen', function (r) { return r.code === d.code; }); });
  return true;
}

function gueltigeEinladung_(code) {
  code = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  var cache = CacheService.getScriptCache();
  var n = Number(cache.get('codeversuche') || 0);
  if (n > 50) throw fehler_('Zu viele Versuche – bitte später erneut versuchen', 429);
  cache.put('codeversuche', String(n + 1), 600);
  var e = zeilen_('Einladungen').filter(function (r) { return r.code === code; })[0];
  if (!e) throw fehler_('Einladungscode unbekannt', 404);
  var o = einladungObjekt_(e);
  if (o.genutzt) throw fehler_('Diese Einladung wurde bereits verwendet', 400);
  if (!o.gueltig) throw fehler_('Diese Einladung ist abgelaufen – bitte eine neue anfordern', 400);
  return o;
}

function einladungPruefen_(d) {
  var e = gueltigeEinladung_(d.code);
  return { code: e.code, rolle: e.rolle, rolleName: ROLLEN_NAME[e.rolle], regionen: e.regionen, ablauf: e.ablauf };
}

function registrieren_(d) {
  var e = gueltigeEinladung_(d.code);
  var vorname = String(d.vorname || '').trim().slice(0, 40);
  var nachname = String(d.nachname || '').trim().slice(0, 40);
  var telefon = String(d.telefon || '').trim().slice(0, 40);
  if (!vorname || !nachname) throw fehler_('Bitte Vor- und Nachname angeben', 400);
  if (!telefon) throw fehler_('Bitte eine Telefonnummer angeben – darüber bekommst du deinen PIN', 400);
  if (!d.datenschutz) throw fehler_('Bitte der Datenschutzerklärung zustimmen', 400);
  if (e.rolle === 'behoerde' && !String(d.organisation || '').trim()) throw fehler_('Bitte die Behörde angeben', 400);
  if (e.rolle === 'tierheim' && !String(d.organisation || '').trim()) throw fehler_('Bitte den Namen des Tierheims angeben', 400);
  var gueltig = regionenAlle_().map(function (r) { return r.id; });
  var regionen = (d.regionen && d.regionen.length && e.rolle === 'mitglied' ? d.regionen : e.regionen)
    .filter(function (x) { return gueltig.indexOf(x) >= 0; });
  if (!regionen.length && e.rolle !== 'admin') throw fehler_('Bitte mindestens eine Region wählen', 400);
  var voll = (vorname + ' ' + nachname).toLowerCase();
  if (zeilen_('Mitglieder').some(function (m) { return (m.vorname + ' ' + m.nachname).toLowerCase() === voll; })) {
    throw fehler_('Ein Zugang mit diesem Namen existiert schon. PIN vergessen? Bitte beim Regionalleiter melden.', 400);
  }
  var id = 'g' + Utilities.getUuid().slice(0, 8);
  mitSperre_(function () {
    if (zeilen_('Einladungen').some(function (r) { return r.code === e.code && r.genutzt; })) throw fehler_('Diese Einladung wurde bereits verwendet', 400);
    zeileAnhaengen_('Registrierungen', [id, e.code, vorname, nachname, txt_(telefon), String(d.email || '').trim().slice(0, 80),
      String(d.organisation || '').trim().slice(0, 80), e.rolle, regionen.join(','), String(d.nachricht || '').slice(0, 300),
      txt_(jetzt_()), 'offen', '']);
    aktualisiereZeile_('Einladungen', 'code', e.code, function (r) { r.genutzt = id; return r; });
  });
  pushAnLeitung_(regionen, 'Neue Registrierung', vorname + ' ' + nachname + ' (' + ROLLEN_NAME[e.rolle] + ') wartet auf Freigabe.', '#/verwaltung/zugaenge');
  return { ok: true };
}

function registrierungObjekt_(r) {
  return {
    id: r.id, code: r.code, vorname: r.vorname, nachname: r.nachname, telefon: zelle_(r.telefon), email: r.email || '',
    organisation: r.organisation || '', rolle: r.rolle, regionen: liste_(r.regionen), nachricht: r.nachricht || '',
    erstellt: zelle_(r.erstellt), status: r.status,
  };
}

function registrierungenListe_(d, s) {
  return zeilen_('Registrierungen').filter(function (r) {
    return r.status === 'offen' && (s.rolle === 'admin' || schnitt_(liste_(r.regionen), s.regionen));
  }).map(registrierungObjekt_);
}

function registrierungHolen_(id, s) {
  var r = zeilen_('Registrierungen').filter(function (x) { return x.id === id && x.status === 'offen'; })[0];
  if (!r) throw fehler_('Registrierung nicht gefunden', 404);
  if (s.rolle !== 'admin' && !schnitt_(liste_(r.regionen), s.regionen)) throw fehler_('Keine Berechtigung', 403);
  if (s.rolle !== 'admin' && (r.rolle === 'admin' || r.rolle === 'regionalleiter')) throw fehler_('Nur Admins können diese Rolle freigeben', 403);
  return r;
}

function registrierungFreigeben_(d, s) {
  var r = registrierungHolen_(d.id, s);
  var erg = mitgliedAnlegen_({
    vorname: r.vorname, nachname: r.nachname, rolle: r.rolle, regionen: liste_(r.regionen),
    telefon: zelle_(r.telefon), email: r.email, organisation: r.organisation,
  });
  mitSperre_(function () {
    aktualisiereZeile_('Registrierungen', 'id', r.id, function (x) { x.status = 'freigegeben'; x.bearbeitet = s.name + ' ' + jetzt_(); return x; });
  });
  return { id: erg.id, pin: erg.pin, vorname: r.vorname, nachname: r.nachname, telefon: zelle_(r.telefon), email: r.email || '' };
}

function registrierungAblehnen_(d, s) {
  var r = registrierungHolen_(d.id, s);
  mitSperre_(function () {
    aktualisiereZeile_('Registrierungen', 'id', r.id, function (x) { x.status = 'abgelehnt'; x.bearbeitet = s.name + ' ' + jetzt_(); return x; });
  });
  return true;
}

// =====================================================================
// Einstellungen
// =====================================================================

var STANDARD_EINSTELLUNGEN = {
  netzwerkName: 'SOS Hund',
  info:
    '## Wer wir sind\nSOS Hund ist ein Netzwerk erfahrener Hundeleute, die **auffällige, entlaufene oder herrenlose Hunde** sichern – auf Anfrage von Veterinärämtern, Polizei, Tierheimen und Privatpersonen.\n\n## Was tun, wenn ein Hund auffällig ist?\n- **Abstand halten**, den Hund nicht bedrängen, nicht anstarren und nicht hinterherlaufen\n- Kinder und andere Hunde in Sicherheit bringen\n- Bei Gefahr für Menschen sofort **112** oder **110** anrufen\n- Ort, Uhrzeit und Aussehen des Hundes merken\n- Danach über **„Hund melden“** eine Meldung schicken',
  notfall: '- **Notruf:** [112](tel:112)\n- **Polizei:** [110](tel:110)',
  datenschutz:
    'Wir verarbeiten die Angaben einer Meldung nur, um den Hund zu sichern. Sie sind nur für die zuständigen Mitglieder des Netzwerks und die zuständige Behörde sichtbar. Namen, Adressen und Telefonnummern werden nach Abschluss automatisch gelöscht (anonymisiert).',
  eskalationAktiv: true,
  eskalationMin: 30,
  eskalationAkutMin: 10,
  // zweite Stufe: auch nach der Weitergabe an die Nachbarregionen niemand übernommen → Leitung und Admins alarmieren
  alarmMin: 30, alarmAkutMin: 10,
  // Leitung: reagiert die Hauptleitung nicht, gehen ungeprüfte Meldungen an die Stellvertretung, danach an die Admins
  leitungStufeMin: 15, leitungStufeAkutMin: 5,
  // Team unvollständig: nach dieser Zeit seit der Übernahme werden weitere Helfer gesucht
  helferNachfrageMin: 15, helferNachfrageAkutMin: 5,
  // Angebot: Hinweis an die Leitung nach … Stunden, Verfall nach … Stunden
  angebotErinnerungStd: 2, angebotVerfallStd: 24,
  // Fall zurückgegeben: so lange können die Mithelfer übernehmen, danach ist der Fall wieder offen
  rueckgabeMin: 10,
  anonymMonate: 12,
  auftraggeberMail: true,
  meldenAktiv: true, // Notschalter: öffentliches Meldeformular an/aus
  gesperrteNummern: [], // Telefonnummern (nur Ziffern), deren Meldungen still verworfen werden
  // Kosten: Einsätze sind kostenpflichtig, die Rechnung geht an den Melder (Auftraggeber)
  kostenAktiv: true,
  kostenStunde: 85, // € je Helfer und Stunde
  kostenKm: 0.4, // € je km, Fahrt jedes Helfers hin und zurück
  kostenPauschale: 0, // € Fahrtpauschale je Helfer
  kostenStundenMin: 1, kostenStundenMax: 3, // Prognose: Dauer des Einsatzes
  kostenHelferMin: 2, kostenHelferMax: 4, // Prognose: Zahl der Helfer
  kostenKmSchaetzung: 30, // Prognose: einfache Strecke je Helfer in km
  kostenLink: '', // Link auf ein Dokument mit der ausführlichen Preiserklärung
  // Angebot nach der Prüfung: Kategorie der Regionalleitung → Preisrahmen von–bis (in €)
  katEinfachVon: 150, katEinfachBis: 300, katMittelVon: 300, katMittelBis: 600, katSchwerVon: 600, katSchwerBis: 1200,
  kostenText: '', // eigener Text auf der Seite „Kosten“ (z. B. Zahlungsweise, Ermäßigungen)
  // Dokument zum Ampelsystem (Handout „Ampelsystem und Planung“) – bei der Ampel verlinkt
  ampelLink: 'https://drive.google.com/file/d/12VClscnUJ6gJ7mF7SBnq2FoaGoStn0_7/view',
  rechnungAbsender: '', // Name und Anschrift des Netzwerks (mehrzeilig)
  rechnungFuss: '', // Bankverbindung, Steuernummer, Zahlungsziel …
  rechnungMwst: 0, // Umsatzsteuer in %, 0 = ohne
};
var ZEIT_ZAHLEN = ['eskalationMin', 'eskalationAkutMin', 'alarmMin', 'alarmAkutMin', 'leitungStufeMin', 'leitungStufeAkutMin',
  'helferNachfrageMin', 'helferNachfrageAkutMin', 'angebotErinnerungStd', 'angebotVerfallStd', 'rueckgabeMin'];
var KOSTEN_ZAHLEN = ['kostenStunde', 'kostenKm', 'kostenPauschale', 'kostenStundenMin', 'kostenStundenMax', 'kostenHelferMin', 'kostenHelferMax', 'kostenKmSchaetzung', 'rechnungMwst',
  'katEinfachVon', 'katEinfachBis', 'katMittelVon', 'katMittelBis', 'katSchwerVon', 'katSchwerBis'];
var OEFFENTLICHE_EINSTELLUNGEN = ['netzwerkName', 'info', 'notfall', 'datenschutz', 'anonymMonate', 'meldenAktiv', 'kostenAktiv', 'kostenStunde', 'kostenKm',
  'kostenPauschale', 'kostenStundenMin', 'kostenStundenMax', 'kostenHelferMin', 'kostenHelferMax', 'kostenKmSchaetzung', 'kostenLink', 'kostenText', 'rechnungMwst', 'ampelLink',
  'katEinfachVon', 'katEinfachBis', 'katMittelVon', 'katMittelBis', 'katSchwerVon', 'katSchwerBis'];

function einstellungenLesen_() {
  var erg = JSON.parse(JSON.stringify(STANDARD_EINSTELLUNGEN));
  zeilen_('Einstellungen').forEach(function (r) {
    try { erg[r.schluessel] = JSON.parse(r.wert); } catch (e) { erg[r.schluessel] = r.wert; }
  });
  return erg;
}

function einstellungenFuer_(s) {
  var alle = einstellungenLesen_();
  if (s && s.rolle === 'admin') return alle;
  var o = {};
  OEFFENTLICHE_EINSTELLUNGEN.forEach(function (k) { o[k] = alle[k]; });
  return o;
}

function einstellungenSpeichern_(d) {
  if (d.gesperrteNummern !== undefined) {
    var liste = (Array.isArray(d.gesperrteNummern) ? d.gesperrteNummern : String(d.gesperrteNummern).split(/[\n,;]+/))
      .map(nurZiffern_).filter(function (t) { return t.length >= 6; });
    d.gesperrteNummern = liste.filter(function (t, i) { return liste.indexOf(t) === i; });
  }
  if (d.meldenAktiv !== undefined) d.meldenAktiv = d.meldenAktiv !== false;
  if (d.kostenAktiv !== undefined) d.kostenAktiv = d.kostenAktiv !== false;
  if (d.kostenText !== undefined) d.kostenText = String(d.kostenText || '').slice(0, 4000);
  if (d.ampelLink !== undefined) { d.ampelLink = String(d.ampelLink || '').trim(); if (d.ampelLink && !/^https:\/\//.test(d.ampelLink)) throw fehler_('Der Link zum Ampel-Dokument muss mit https:// beginnen', 400); }
  KOSTEN_ZAHLEN.forEach(function (k) { if (d[k] !== undefined) d[k] = Math.max(0, Math.round((Number(String(d[k]).replace(',', '.')) || 0) * 100) / 100); });
  ZEIT_ZAHLEN.forEach(function (k) { if (d[k] !== undefined) d[k] = Math.max(1, Math.min(10000, Math.round(Number(String(d[k]).replace(',', '.')) || 1))); });
  if (d.kostenLink !== undefined && d.kostenLink && !/^https:\/\//.test(String(d.kostenLink))) throw fehler_('Der Link zur Preiserklärung muss mit https:// beginnen', 400);
  mitSperre_(function () {
    Object.keys(STANDARD_EINSTELLUNGEN).forEach(function (k) {
      if (d[k] === undefined) return;
      var wert = JSON.stringify(d[k]);
      var gefunden = aktualisiereZeile_('Einstellungen', 'schluessel', k, function (r) { r.wert = wert; return r; });
      if (!gefunden) zeileAnhaengen_('Einstellungen', [k, wert]);
    });
  });
  return einstellungenLesen_();
}

// =====================================================================
// Startseite
// =====================================================================

function start_(d, s) {
  var einst = einstellungenFuer_(s);
  var o = { einstellungen: einst, regionen: regionenOeffentlich_().length };
  if (!s) return o;
  var anfragen = zeilen_('Anfragen').filter(function (a) { return darfSehen_(a, s); });
  o.offen = anfragen.filter(function (a) { return a.status === 'offen'; }).length;
  // beendete Einsätze, bei denen die eigene Zeit/km noch fehlen
  o.angabenFehlen = anfragen.filter(function (a) {
    return KOSTEN_ANGABE_STATUS.indexOf(a.status) >= 0 && imTeam_(a, s.mitgliedId) && !((details_(a).kosten || {}).angaben || {})[s.mitgliedId];
  }).map(function (a) { return { id: a.id, nummer: a.nummer, beschreibung: String(details_(a).beschreibung || '').slice(0, 80) }; });
  o.akut = anfragen.filter(function (a) { return a.status === 'offen' && a.dringlichkeit === 'akut'; }).length;
  // Kacheln der Startseite: Offen (noch nicht übernommen), In Bearbeitung, Abgeschlossen (letzte 30 Tage)
  o.nochOffen = anfragen.filter(function (a) { return ['ungeprueft', 'angebot', 'offen'].indexOf(a.status) >= 0; }).length;
  o.inBearbeitung = anfragen.filter(function (a) { return LAUFEND.indexOf(a.status) >= 0; }).length;
  var vor30 = Date.now() - 30 * 24 * 3600e3;
  o.abgeschlossen = anfragen.filter(function (a) {
    var t = new Date(zelle_(a.geaendert) || zelle_(a.erstellt)).getTime();
    return (a.status === 'abgeschlossen' || a.status === 'abgebrochen') && (!isFinite(t) || t >= vor30);
  }).length;
  o.meine = anfragen.filter(function (a) {
    return STATUS_ENDE.indexOf(a.status) < 0 && (a.uebernommenVon === s.mitgliedId || a.erstelltVon === s.mitgliedId ||
      helferListe_(a).some(function (h) { return h.id === s.mitgliedId; }));
  }).length;
  if (istLeitung_(s)) {
    o.ungeprueft = anfragen.filter(function (a) { return a.status === 'ungeprueft'; }).length;
    o.angebote = anfragen.filter(function (a) { return a.status === 'angebot'; }).length;
    o.registrierungen = registrierungenListe_(d, s).length;
    o.nachrichten = nachrichtenUngelesen_(s);
  }
  var m = mitgliedNachId_(s.mitgliedId);
  o.verfuegbar = m ? String(m.verfuegbar) !== 'false' : true;
  if (istLeitung_(s) && m) o.abwesendBis = leitungAbwesend_(m) ? profil_(m).abwesendBis : '';
  // Einführung nach der ersten Anmeldung (Helfer und Leitung): Push-Test, App installieren
  if (m && !istAufnahme_(s.rolle) && s.rolle !== 'behoerde') {
    o.einfuehrung = !!profil_(m).einfuehrung;
    o.p1Frei = p1Frei_(m);
  }
  if (istAufnahme_(s.rolle) && m) {
    o.tierheim = tierheimDaten_(m);
    o.meine = anfragen.filter(function (a) { return STATUS_ENDE.indexOf(a.status) < 0; }).length;
  }
  return o;
}

// =====================================================================
// SOS-Anfragen
// =====================================================================

function helferListe_(a) {
  try { return JSON.parse(a.helfer || '[]'); } catch (e) { return []; }
}

/**
 * Mehrere Hunde in einem Fall: Transportziel und Übernahmeprotokoll je Hund.
 * Hund 1 steht wie bisher in j.transport / j.protokoll, weitere in j.weitereZiele[nr] / j.weitereProtokolle[nr].
 */
function hundZahl_(j) { return Math.max(1, Math.min(20, Number((j.hund || {}).anzahl) || 1)); }
function hundNr_(j, v) {
  var n = v === undefined || v === null || v === '' ? 1 : Math.round(Number(v));
  if (!(n >= 1 && n <= hundZahl_(j))) throw fehler_('Diesen Hund gibt es in der Meldung nicht', 400);
  return n;
}
function zielVon_(j, n) { return n === 1 ? (j.transport || null) : ((j.weitereZiele || {})[n] || null); }
function zielSetzen_(j, n, z) {
  if (n === 1) { j.transport = z; return; }
  j.weitereZiele = j.weitereZiele || {};
  if (z) j.weitereZiele[n] = z; else delete j.weitereZiele[n];
}
function alleZiele_(j) {
  var l = j.transport ? [{ nr: 1, z: j.transport }] : [];
  Object.keys(j.weitereZiele || {}).forEach(function (k) { if (j.weitereZiele[k]) l.push({ nr: Number(k), z: j.weitereZiele[k] }); });
  return l;
}
function protokollVon_(j, n) { return n === 1 ? (j.protokoll || null) : ((j.weitereProtokolle || {})[n] || null); }
function alleProtokolle_(j) {
  var l = j.protokoll ? [{ nr: 1, p: j.protokoll }] : [];
  Object.keys(j.weitereProtokolle || {}).forEach(function (k) { if (j.weitereProtokolle[k]) l.push({ nr: Number(k), p: j.weitereProtokolle[k] }); });
  return l;
}

/** P1 (Übernehmen) nur mit Freigabe der Regionalleitung; Regionalleiter und Admins sind immer freigegeben */
function p1Frei_(m) {
  if (!m) return false;
  if (m.rolle === 'regionalleiter' || m.rolle === 'admin') return true;
  return m.rolle === 'mitglied' && !!profil_(m).p1;
}

/** Seit wann der Fall offen ist (Freigabe, Annahme des Angebots, Rückgabe) – ältere Fälle: Erstelldatum */
function offenSeit_(a) { return zelle_(a.offenSeit) || zelle_(a.erstellt); }

/** Benötigte Helferzahl (1–5, legt die Regionalleitung fest) – 0 = nicht festgelegt */
function helferBenoetigt_(a) { var n = Number(details_(a).helferBenoetigt) || 0; return n >= 1 && n <= 5 ? n : 0; }
function helferZahlPruefen_(v) {
  if (v === undefined || v === null || v === '') return 0;
  var n = Math.round(Number(v));
  if (!(n >= 1 && n <= 5)) throw fehler_('Die benötigte Helferzahl muss zwischen 1 und 5 liegen', 400);
  return n;
}
/** Teamgröße: Verantwortlicher (P1) und Mithelfer */
function teamGroesse_(a) { return (a.uebernommenVon ? 1 : 0) + helferListe_(a).length; }
function teamVoll_(a) { var n = helferBenoetigt_(a); return !!n && teamGroesse_(a) >= n; }
function minuten_(e, a, normal, akut) { return a.dringlichkeit === 'akut' ? Number(e[akut]) || 5 : Number(e[normal]) || 15; }

function details_(a) {
  try { return JSON.parse(a.json || '{}'); } catch (e) { return {}; }
}

function txtFeld_(v, max) { return String(v === undefined || v === null ? '' : v).trim().slice(0, max || 200); }

/** Eingaben einer Anfrage prüfen und säubern */
function anfrageDaten_(d) {
  var h = d.hund || {}, ad = d.adresse || {}, ag = d.auftraggeber || {};
  var o = {
    beschreibung: txtFeld_(d.beschreibung, 200),
    vorfall: txtFeld_(d.vorfall, 2000),
    hund: {
      rasse: txtFeld_(h.rasse, 80), groesse: txtFeld_(h.groesse, 20), farbe: txtFeld_(h.farbe, 80),
      alter: txtFeld_(h.alter, 30), geschlecht: txtFeld_(h.geschlecht, 20), merkmale: txtFeld_(h.merkmale, 300),
      name: txtFeld_(h.name, 40), anzahl: Math.max(1, Math.min(20, Number(h.anzahl) || 1)),
      chip: String(h.chip || '').replace(/\D/g, '').slice(0, 15),
      impfstatus: ['geimpft', 'nicht geimpft'].indexOf(h.impfstatus) >= 0 ? h.impfstatus : '',
      bezugsperson: ['ja', 'nein'].indexOf(h.bezugsperson) >= 0 ? h.bezugsperson : '',
      bezugspersonInfo: h.bezugsperson === 'ja' ? txtFeld_(h.bezugspersonInfo, 120) : '',
    },
    adresse: {
      halter: txtFeld_(ad.halter, 80), halterTelefon: txtFeld_(ad.halterTelefon, 40), halterEmail: txtFeld_(ad.halterEmail, 80),
      strasse: txtFeld_(ad.strasse, 100), plz: txtFeld_(ad.plz, 5), ort: txtFeld_(ad.ort, 60),
      hinweis: txtFeld_(ad.hinweis, 300), lat: Number(ad.lat) || null, lon: Number(ad.lon) || null,
    },
    auftraggeber: {
      name: txtFeld_(ag.name, 80), organisation: txtFeld_(ag.organisation, 80), telefon: txtFeld_(ag.telefon, 40),
      email: txtFeld_(ag.email, 80), erreichbar: txtFeld_(ag.erreichbar, 120),
      strasse: txtFeld_(ag.strasse, 100), plz: txtFeld_(ag.plz, 5), ort: txtFeld_(ag.ort, 60),
      istHalter: ag.istHalter === true,
      aktenzeichen: txtFeld_(ag.aktenzeichen, 60), ansprechpartner: txtFeld_(ag.ansprechpartner, 80),
    },
  };
  // Melder ist selbst der Hundehalter: Name, Telefon und E-Mail des Halters gelten auch als Kontakt
  // (fehlende Angaben auf einer Seite werden von der anderen ergänzt), die Adresse gilt für beide
  if (o.auftraggeber.istHalter) {
    var ag2 = o.auftraggeber, ad2 = o.adresse;
    ag2.name = ad2.halter || ag2.name; ag2.telefon = ad2.halterTelefon || ag2.telefon; ag2.email = ad2.halterEmail || ag2.email;
    ad2.halter = ag2.name; ad2.halterTelefon = ag2.telefon; ad2.halterEmail = ag2.email;
    ag2.strasse = ad2.strasse; ag2.plz = ad2.plz; ag2.ort = ad2.ort;
  }
  if (o.auftraggeber.plz && !/^\d{5}$/.test(o.auftraggeber.plz)) throw fehler_('Bitte eine gültige Postleitzahl des Auftraggebers angeben', 400);
  if (o.hund.chip && o.hund.chip.length !== 15) throw fehler_('Die Chipnummer hat 15 Ziffern – bitte prüfen oder leer lassen', 400);
  if (!o.beschreibung) throw fehler_('Bitte kurz beschreiben, was los ist', 400);
  if (!/^\d{5}$/.test(o.adresse.plz)) throw fehler_('Bitte eine gültige Postleitzahl angeben', 400);
  if (!o.adresse.ort) throw fehler_('Bitte den Ort angeben', 400);
  if (!o.auftraggeber.name || !o.auftraggeber.telefon) throw fehler_('Bitte Name und Telefonnummer des Auftraggebers angeben', 400);
  return o;
}

/** Koordinaten für die Karte (Google Maps Geocoder, falls verfügbar) */
function geokodieren_(adr) {
  if (adr.lat && adr.lon) return adr;
  try {
    var text = [adr.strasse, adr.plz + ' ' + adr.ort, 'Deutschland'].filter(Boolean).join(', ');
    var r = Maps.newGeocoder().setRegion('de').setLanguage('de').geocode(text);
    if (r && r.status === 'OK' && r.results.length) {
      adr.lat = r.results[0].geometry.location.lat;
      adr.lon = r.results[0].geometry.location.lng;
    }
  } catch (e) { console.warn('Geokodierung fehlgeschlagen: ' + e); }
  return adr;
}

function naechsteNummer_() {
  var jahr = String(new Date().getFullYear());
  var max = 0;
  zeilen_('Anfragen').forEach(function (a) {
    var m = /^SOS-(\d{4})-(\d+)$/.exec(a.nummer || '');
    if (m && m[1] === jahr) max = Math.max(max, Number(m[2]));
  });
  return 'SOS-' + jahr + '-' + ('000' + (max + 1)).slice(-4);
}

/** Kurzfassung für Liste und Karte */
function anfrageKurz_(a, s) {
  var d = details_(a);
  var o = {
    id: a.id, nummer: a.nummer, region: a.region, regionName: regionName_(a.region), status: a.status, dringlichkeit: a.dringlichkeit,
    quelle: a.quelle, erstellt: zelle_(a.erstellt), geaendert: zelle_(a.geaendert), beschreibung: d.beschreibung || '',
    ort: d.adresse ? (d.adresse.plz + ' ' + d.adresse.ort) : '', lat: d.adresse && d.adresse.lat, lon: d.adresse && d.adresse.lon,
    hund: d.hund ? [d.hund.rasse, d.hund.groesse, d.hund.farbe].filter(Boolean).join(', ') : '',
    uebernommenVon: a.uebernommenVon || '', uebernommenName: a.uebernommenName || '', uebernommenAm: zelle_(a.uebernommenAm),
    helfer: helferListe_(a), eskaliert: !!a.eskaliertAm, eskaliertBeiMir: !!s && liste_(a.eskaliertAn).some(function (r) { return s.regionen.indexOf(r) >= 0; }),
    meine: !!s && (a.uebernommenVon === s.mitgliedId || a.erstelltVon === s.mitgliedId || helferListe_(a).some(function (h) { return h.id === s.mitgliedId; })),
    anonymisiert: String(a.anonymisiert) === 'true',
    fotos: (d.fotos || []).length,
    ziel: d.transport ? { name: d.transport.name, art: d.transport.art || 'tierheim', zusage: d.transport.zusage || '' } : null,
    weitereZiele: alleZiele_(d).length - (d.transport ? 1 : 0),
    ampel: s && (s.rolle === 'behoerde' || istAufnahme_(s.rolle)) ? '' : ampelGesamt_((d.einsatz || {}).ampel),
    bestaetigt: istBestaetigt_(a, d),
    offenSeit: offenSeit_(a),
    helferBenoetigt: helferBenoetigt_(a), teamZahl: teamGroesse_(a),
    rueckgabe: d.rueckgabe && !a.uebernommenVon ? d.rueckgabe : null,
    abbruchAnfrage: d.abbruchAnfrage || null,
    angabeFehlt: !!s && KOSTEN_ANGABE_STATUS.indexOf(a.status) >= 0 && imTeam_(a, s.mitgliedId) && !((d.kosten || {}).angaben || {})[s.mitgliedId],
  };
  if (kontaktGesperrt_(a, s)) { o.lat = lageGrob_(o.lat); o.lon = lageGrob_(o.lon); }
  return o;
}

// Behörden sehen das Einsatz-Team mit Namen, Rollen und Telefonnummern (keine Anonymisierung mehr).
// Nur interne Arbeitsdaten des Teams bleiben verborgen: Einsatzplanung außer Ampel und Rollen, Angaben der Helfer zur Abrechnung.
function behoerdenSicht_(o) {
  var e = o.details.einsatz;
  if (e) o.details.einsatz = { ampel: e.ampel, rollen: e.rollen };
  if (o.details.kosten) delete o.details.kosten.angaben;
  var ab = o.details.kosten && o.details.kosten.abrechnung;
  if (ab) ab.posten.forEach(function (p) { p.start = ''; });
  o.verlauf.forEach(function (v) { delete v.mitgliedId; });
  return o;
}

function anfragenListe_(d, s) {
  var filter = d.filter || 'aktiv';
  return zeilen_('Anfragen').filter(function (a) { return darfSehen_(a, s); })
    .filter(function (a) {
      var ende = STATUS_ENDE.indexOf(a.status) >= 0;
      if (filter === 'aktiv') return !ende;
      if (filter === 'erledigt') return ende;
      return true;
    })
    .map(function (a) { return anfrageKurz_(a, s); })
    .sort(function (a, b) {
      var rang = function (x) { return x.status === 'ungeprueft' ? 0 : x.status === 'angebot' ? 0.5 : x.status === 'offen' ? (x.dringlichkeit === 'akut' ? 1 : x.dringlichkeit === 'dringend' ? 2 : 3) : 4; };
      return rang(a) - rang(b) || b.erstellt.localeCompare(a.erstellt);
    });
}

function anfrageHolen_(id) {
  var a = zeilen_('Anfragen').filter(function (x) { return x.id === id; })[0];
  if (!a) throw fehler_('Anfrage nicht gefunden', 404);
  return a;
}

function anfrageDetail_(d, s) {
  var a = anfrageHolen_(d.id);
  if (!darfSehen_(a, s)) throw fehler_('Keine Berechtigung für diese Anfrage', 403);
  protokoll_(s, 'angesehen', a.id);
  var o = anfrageKurz_(a, s);
  o.details = details_(a);
  o.verlauf = zeilen_('Verlauf').filter(function (v) { return v.anfrageId === a.id; }).map(function (v) {
    return { zeit: zelle_(v.zeit), name: v.name, aktion: v.aktion, status: v.status, notiz: v.notiz, mitgliedId: v.mitgliedId };
  }).sort(function (x, y) { return x.zeit.localeCompare(y.zeit); });
  o.rechte = {
    bearbeiten: darfBearbeiten_(a, s),
    leiten: leitetRegion_(s, a.region),
    uebernehmen: istHelfer_(s) && (a.status === 'offen' || (!!o.rueckgabe && imTeam_(a, s.mitgliedId))) && p1Frei_(mitgliedNachId_(s.mitgliedId)),
    p1Fehlt: istHelfer_(s) && (a.status === 'offen' || (!!o.rueckgabe && imTeam_(a, s.mitgliedId))) && !p1Frei_(mitgliedNachId_(s.mitgliedId)),
    helfen: istHelfer_(s) && LAUFEND_FRUEH.indexOf(a.status) >= 0 && a.uebernommenVon !== s.mitgliedId && (imTeam_(a, s.mitgliedId) || !teamVoll_(a)),
    zurueckgeben: !!a.uebernommenVon && (a.uebernommenVon === s.mitgliedId || leitetRegion_(s, a.region)) && LAUFEND_FRUEH.indexOf(a.status) >= 0,
    helferZahl: leitetRegion_(s, a.region) && STATUS_ENDE.indexOf(a.status) < 0,
    // Behörde: selbst zurückziehen nur bis zur Übernahme, danach Abbruch anfragen
    zurueckziehen: s.rolle === 'behoerde' && gleicheBehoerde_(a, s) && ['ungeprueft', 'angebot', 'offen'].indexOf(a.status) >= 0,
    abbruchAnfragen: s.rolle === 'behoerde' && gleicheBehoerde_(a, s) && LAUFEND.indexOf(a.status) >= 0 && !o.details.abbruchAnfrage,
    aendern: leitetRegion_(s, a.region) || (a.erstelltVon === s.mitgliedId && ['ungeprueft', 'angebot', 'offen'].indexOf(a.status) >= 0),
    eigene: a.erstelltVon === s.mitgliedId,
    imTeam: imTeam_(a, s.mitgliedId),
    aufnahmeAntworten: !!s && alleZiele_(o.details).some(function (x) { return x.z.tierheimId === s.mitgliedId && x.z.zusage !== 'zugeordnet'; }) && STATUS_ENDE.indexOf(a.status) < 0,
    aufgaben: leitetRegion_(s, a.region) && s.rolle !== 'behoerde',
    bestaetigen: leitetRegion_(s, a.region) && !istBestaetigt_(a, details_(a)) && ['offen'].concat(LAUFEND).indexOf(a.status) >= 0,
    abrechnen: leitetRegion_(s, a.region) && KOSTEN_ANGABE_STATUS.indexOf(a.status) >= 0,
    kostenAngabe: imTeam_(a, s.mitgliedId) && KOSTEN_ANGABE_STATUS.indexOf(a.status) >= 0,
  };
  // Kontakte des Teams für die Zusammenarbeit
  var team = [a.uebernommenVon].concat(helferListe_(a).map(function (h) { return h.id; })).filter(Boolean);
  o.team = zeilen_('Mitglieder').filter(function (m) { return team.indexOf(m.id) >= 0; }).map(function (m) {
    var e = o.details.einsatz || {};
    return { id: m.id, name: m.vorname + ' ' + m.nachname, telefon: zelle_(m.telefon), rolle: m.id === a.uebernommenVon ? 'verantwortlich' : 'Helfer',
      einsatzRolle: (e.rollen || {})[m.id] || '', material: (e.material || {})[m.id] || [] };
  });
  if (istAufnahme_(s.rolle)) delete o.details.statusToken;
  if (s.rolle === 'behoerde') return behoerdenSicht_(o);
  o.verlauf.forEach(function (v) { delete v.mitgliedId; });
  if (kontaktGesperrt_(a, s)) kontakteEntfernen_(o);
  return o;
}

function verlauf_(anfrageId, s, aktion, status, notiz) {
  zeileAnhaengen_('Verlauf', ['v' + Utilities.getUuid().slice(0, 8), anfrageId, txt_(jetzt_()), s ? s.mitgliedId : '',
    s ? s.name : aktion === 'Meldung eingegangen' ? 'Öffentliche Meldung' : 'Automatisch', aktion, status || '', String(notiz || '').slice(0, 500)]);
}

function protokoll_(s, aktion, anfrageId) {
  try {
    zeileAnhaengen_('Protokoll', [txt_(jetzt_()), s ? s.mitgliedId : '', s ? s.name : 'öffentlich', aktion, anfrageId || '']);
  } catch (e) { console.error(e); }
}

/** Neue Anfrage speichern (gemeinsam für Mitglieder, Behörden und öffentliche Meldungen) */
function anfrageSpeichern_(daten, dringlichkeit, quelle, status, s, fotos) {
  daten.adresse = geokodieren_(daten.adresse);
  var region = regionFuerPlz_(daten.adresse.plz);
  var id = 'a' + Utilities.getUuid().slice(0, 8);
  var nummer;
  // Fotos vor der Sperre hochladen (Drive ist langsam), Dateiname = interne ID
  daten.fotos = fotosSpeichern_(fotosPruefen_(fotos), id);
  daten.statusToken = statusTokenNeu_();
  mitSperre_(function () {
    nummer = naechsteNummer_();
    zeileAnhaengen_('Anfragen', [id, nummer, region, status, dringlichkeit, quelle, txt_(jetzt_()), s ? s.mitgliedId : '',
      '', '', '', '[]', '', '', txt_(jetzt_()), '', 'false', JSON.stringify(daten), status === 'offen' ? txt_(jetzt_()) : '']);
    verlauf_(id, s, quelle === 'oeffentlich' ? 'Meldung eingegangen' : 'Anfrage angelegt', status);
  });
  protokoll_(s, 'angelegt', id);
  return { id: id, nummer: nummer, region: region, statusToken: daten.statusToken };
}

function dringlichkeit_(v) { return DRINGLICHKEIT.indexOf(v) >= 0 ? v : 'normal'; }

function anfrageAnlegen_(d, s) {
  if (istAufnahme_(s.rolle)) throw fehler_('Tierheime und Pflegestellen können keine Anfragen anlegen', 403);
  var daten = anfrageDaten_(d);
  if (s.rolle === 'behoerde' && !daten.auftraggeber.organisation) daten.auftraggeber.organisation = s.organisation;
  if (s.rolle === 'behoerde' || d.kostenAkzeptiert) daten.kosten = kostenBestaetigung_(d);
  // Behörden: erst Prüfung durch die Regionalleitung; die Behörde wählt beim Anlegen, ob sie vorher ein Angebot
  // möchte oder sofort beauftragt (Kosten nach Aufwand). Die Rechnung geht immer an die Behörde.
  if (s.rolle === 'behoerde') {
    daten.beauftragung = d.beauftragung === 'sofort' ? 'sofort' : 'angebot';
    daten.behoerde = s.organisation || daten.auftraggeber.organisation;
    var b = anfrageSpeichern_(daten, dringlichkeit_(d.dringlichkeit), 'behoerde', 'ungeprueft', s, d.fotos);
    b.benachrichtigt = 0;
    b.status = 'ungeprueft';
    if (b.region) meldungPushAnLeitung_(b, daten);
    else pushAnLeitung_([], 'Anfrage ohne Region', b.nummer + ': PLZ ' + daten.adresse.plz + ' gehört zu keiner Region.', '#/anfragen/' + b.id);
    return b;
  }
  // legt die Regionalleitung der Region (oder ein Admin) selbst an, ist es sofort ein bestätigter Auftrag;
  // Anfragen von Mitgliedern prüft erst die Regionalleitung – vorher werden keine Helfer benachrichtigt
  var leitung = leitetRegion_(s, regionFuerPlz_(daten.adresse.plz));
  if (leitung) {
    daten.bestaetigt = { von: s.name, am: jetzt_() };
    daten.helferBenoetigt = helferZahlPruefen_(d.helferBenoetigt) || undefined;
  }
  var erg = anfrageSpeichern_(daten, dringlichkeit_(d.dringlichkeit), 'mitglied', leitung ? 'offen' : 'ungeprueft', s, d.fotos);
  erg.status = leitung ? 'offen' : 'ungeprueft';
  if (leitung) erg.benachrichtigt = sosPush_(anfrageHolen_(erg.id), 'neu', s.mitgliedId);
  else { erg.benachrichtigt = 0; if (erg.region) meldungPushAnLeitung_(erg, daten); }
  if (!erg.region) pushAnLeitung_([], 'Anfrage ohne Region', erg.nummer + ': PLZ ' + daten.adresse.plz + ' gehört zu keiner Region.', '#/anfragen/' + erg.id);
  return erg;
}

// ---------------------------------------------------------------------
// Schutz des öffentlichen Meldeformulars
// ---------------------------------------------------------------------
// 1. Rechenaufgabe (Prinzip wie ALTCHA): Das Formular holt beim Öffnen eine signierte Aufgabe, der
//    Browser sucht eine Zahl n mit sha256(salt + n) = challenge. Kostet ein Handy ~1 s, macht Massen-
//    meldungen teuer. Jede Aufgabe gilt einmal, frühestens nach MELDE_MINDESTZEIT Sekunden (Bots füllen
//    in Millisekunden aus) und höchstens 30 Minuten.
// 2. Plausibilität: PLZ muss zu einer Region gehören, gleiche Meldung und mehr als 3 Meldungen je
//    Telefonnummer in 6 Stunden werden abgewiesen, gesperrte Nummern still verworfen.
// 3. Notschalter meldenAktiv in den Einstellungen, Obergrenze für alle zusammen pro Stunde.
var MELDE_MAX_ZAHL = 50000;
var MELDE_GUELTIG_MIN = 30;

function hex_(bytes) {
  return bytes.map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
}

function meldeSchluessel_() {
  var props = PropertiesService.getScriptProperties();
  var k = props.getProperty('MELDE_SCHLUESSEL');
  if (!k) { k = Utilities.getUuid() + Utilities.getUuid(); props.setProperty('MELDE_SCHLUESSEL', k); }
  return k;
}

function meldeAufgabe_() {
  var salt = Utilities.getUuid().replace(/-/g, '').slice(0, 16) + '.' + Date.now();
  var zahl = Math.floor(Math.random() * MELDE_MAX_ZAHL);
  var challenge = hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + zahl, Utilities.Charset.UTF_8));
  var signatur = hex_(Utilities.computeHmacSha256Signature(challenge, meldeSchluessel_()));
  return { algorithm: 'SHA-256', challenge: challenge, salt: salt, maxnumber: MELDE_MAX_ZAHL, signature: signatur };
}

function meldeAufgabePruefen_(p) {
  p = p || {};
  var falsch = fehler_('Die Sicherheitsprüfung ist abgelaufen – bitte das Formular neu laden und erneut senden', 400);
  if (!p.challenge || !p.salt || p.number === undefined || !p.signature) throw falsch;
  if (hex_(Utilities.computeHmacSha256Signature(String(p.challenge), meldeSchluessel_())) !== p.signature) throw falsch;
  var ausgestellt = Number(String(p.salt).split('.')[1]) || 0;
  var alter = (Date.now() - ausgestellt) / 1000;
  if (alter > MELDE_GUELTIG_MIN * 60) throw falsch;
  var mindest = Number(prop_('MELDE_MINDESTZEIT') || 8);
  if (alter < mindest) throw fehler_('Bitte die Angaben kurz prüfen und dann noch einmal senden', 400);
  var probe = hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(p.salt) + Number(p.number), Utilities.Charset.UTF_8));
  if (probe !== p.challenge) throw falsch;
  if (CacheService.getScriptCache().get('pow_' + p.challenge)) throw fehler_('Diese Meldung wurde bereits gesendet', 409);
}

/** Erst nach erfolgreichem Speichern verbrauchen – bei einem Eingabefehler darf der Melder korrigieren und erneut senden */
function meldeAufgabeVerbrauchen_(p) {
  CacheService.getScriptCache().put('pow_' + p.challenge, '1', 21600);
}

function nurZiffern_(t) { return String(t || '').replace(/\D/g, ''); }

/** Öffentliche Meldung: landet als „ungeprüft“ bei Regionalleitung und Admins */
function melden_(d) {
  if (d.website) return { ok: true }; // Honigtopf-Feld: von Bots ausgefüllt, still verwerfen
  var einst = einstellungenLesen_();
  if (einst.meldenAktiv === false) {
    throw fehler_('Das Meldeformular ist gerade abgeschaltet. Bei Gefahr bitte 112 oder 110 anrufen.', 503);
  }
  if (!d.datenschutz) throw fehler_('Bitte der Datenschutzerklärung zustimmen', 400);
  meldeAufgabePruefen_(d.aufgabe);
  var daten = anfrageDaten_(d);
  var tel = nurZiffern_(daten.auftraggeber.telefon);
  if (tel.length < 6) throw fehler_('Bitte eine vollständige Telefonnummer angeben – wir rufen zurück', 400);
  if ((einst.gesperrteNummern || []).indexOf(tel) >= 0) return { ok: true }; // gesperrt: still verwerfen
  var region = regionFuerPlz_(daten.adresse.plz);
  if (!region) {
    throw fehler_('Für die PLZ ' + daten.adresse.plz + ' gibt es noch kein Netzwerk. Bitte wenden Sie sich an das örtliche Tierheim oder Ordnungsamt, bei Gefahr 112 oder 110.', 400);
  }
  var cache = CacheService.getScriptCache();
  var n = Number(cache.get('meldungen') || 0);
  if (n > 60) throw fehler_('Gerade gehen sehr viele Meldungen ein – bitte später erneut versuchen oder 112 anrufen', 429);
  var kTel = 'meldtel_' + tel, nTel = Number(cache.get(kTel) || 0);
  if (nTel >= 3) throw fehler_('Von dieser Telefonnummer sind schon mehrere Meldungen eingegangen – die Regionalleitung meldet sich', 429);
  var kGleich = 'meldgl_' + hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
    daten.adresse.plz + '|' + daten.beschreibung.toLowerCase().replace(/\s+/g, ' '), Utilities.Charset.UTF_8)).slice(0, 24);
  if (cache.get(kGleich)) throw fehler_('Diese Meldung ist bereits bei uns eingegangen', 409);
  cache.put('meldungen', String(n + 1), 3600);
  cache.put(kTel, String(nTel + 1), 21600);
  cache.put(kGleich, '1', 21600);
  daten.kosten = kostenBestaetigung_(d);
  var erg = anfrageSpeichern_(daten, dringlichkeit_(d.dringlichkeit), 'oeffentlich', 'ungeprueft', null, d.fotos);
  meldeAufgabeVerbrauchen_(d.aufgabe);
  meldungPushAnLeitung_(erg, daten);
  return { nummer: erg.nummer, statusToken: erg.statusToken };
}

/**
 * Sammel-Push: höchstens eine Push-Nachricht „Meldung prüfen“ je Region alle 10 Minuten.
 * Weitere Meldungen in dieser Zeit stehen in der Liste; die nächste Push-Nachricht nennt die Gesamtzahl.
 */
function meldungPushAnLeitung_(erg, daten) {
  var cache = CacheService.getScriptCache();
  var k = 'leitpush_' + (erg.region || '-');
  if (cache.get(k)) return 0;
  cache.put(k, '1', 600);
  var offen = zeilen_('Anfragen').filter(function (a) { return a.status === 'ungeprueft' && a.region === erg.region; }).length;
  daten = daten || {}; daten.adresse = daten.adresse || {};
  var text = erg.nummer + ' · ' + daten.adresse.ort + ': ' + daten.beschreibung + (offen > 1 ? ' (insgesamt ' + offen + ' ungeprüft)' : '');
  return pushAnLeitung_(erg.region ? [erg.region] : [], offen > 1 ? offen + ' Meldungen prüfen' : 'Neue Meldung prüfen', text, offen > 1 ? '#/anfragen' : '#/anfragen/' + erg.id);
}

/**
 * Mehrere ungeprüfte Meldungen auf einmal verwerfen (ids oder alle:true = alle in den eigenen Regionen),
 * optional die Telefonnummern der Melder sperren.
 */
function meldungenVerwerfen_(d, s) {
  var ids = d.alle ? null : (Array.isArray(d.ids) ? d.ids.map(String) : []);
  var treffer = zeilen_('Anfragen').filter(function (a) {
    return a.status === 'ungeprueft' && a.quelle === 'oeffentlich' && (ids ? ids.indexOf(a.id) >= 0 : true) &&
      (s.rolle === 'admin' || leitetRegion_(s, a.region));
  });
  if (!treffer.length) return { verworfen: 0, gesperrt: 0 };
  var nummern = [];
  mitSperre_(function () {
    treffer.forEach(function (a) {
      aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
        r.status = 'verworfen'; r.abgeschlossenAm = txt_(jetzt_()); r.geaendert = txt_(jetzt_()); return r;
      });
      verlauf_(a.id, s, d.sperren ? 'Meldung verworfen, Telefonnummer gesperrt' : 'Meldung verworfen', 'verworfen', d.notiz);
      var t = nurZiffern_((details_(a).auftraggeber || {}).telefon);
      if (d.sperren && t.length >= 6 && nummern.indexOf(t) < 0) nummern.push(t);
    });
    if (nummern.length) {
      var liste = einstellungenLesen_().gesperrteNummern || [];
      nummern.forEach(function (t) { if (liste.indexOf(t) < 0) liste.push(t); });
      var wert = JSON.stringify(liste.slice(-2000));
      var gefunden = aktualisiereZeile_('Einstellungen', 'schluessel', 'gesperrteNummern', function (r) { r.wert = wert; return r; });
      if (!gefunden) zeileAnhaengen_('Einstellungen', ['gesperrteNummern', wert]);
    }
  });
  treffer.forEach(function (a) { protokoll_(s, d.sperren ? 'verworfen + gesperrt' : 'verworfen', a.id); });
  return { verworfen: treffer.length, gesperrt: nummern.length };
}

function anfrageBearbeiten_(d, s) {
  var a = anfrageHolen_(d.id);
  var leitung = leitetRegion_(s, a.region);
  if (!leitung && !(a.erstelltVon === s.mitgliedId && ['ungeprueft', 'offen'].indexOf(a.status) >= 0)) throw fehler_('Keine Berechtigung', 403);
  var daten = anfrageDaten_(d);
  var alt = details_(a);
  daten.fotos = alt.fotos || []; // Fotos bleiben beim Bearbeiten erhalten
  if (alt.adresse && alt.adresse.plz === daten.adresse.plz && alt.adresse.strasse === daten.adresse.strasse && !daten.adresse.lat) {
    daten.adresse.lat = alt.adresse.lat; daten.adresse.lon = alt.adresse.lon;
  }
  daten.adresse = geokodieren_(daten.adresse);
  var neueRegion = a.region;
  if (leitung && d.region !== undefined) {
    neueRegion = d.region;
    if (s.rolle !== 'admin' && neueRegion && s.regionen.indexOf(neueRegion) < 0) throw fehler_('Nur eigene Regionen auswählbar', 403);
  } else if (alt.adresse && alt.adresse.plz !== daten.adresse.plz) {
    neueRegion = regionFuerPlz_(daten.adresse.plz) || a.region;
  }
  mitSperre_(function () {
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
      var aktuell = details_(r);
      ZUSATZ_DATEN.forEach(function (k) { if (aktuell[k] !== undefined) daten[k] = aktuell[k]; });
      r.json = JSON.stringify(daten);
      r.dringlichkeit = dringlichkeit_(d.dringlichkeit || r.dringlichkeit);
      r.region = neueRegion;
      r.geaendert = txt_(jetzt_());
      return r;
    });
    verlauf_(a.id, s, neueRegion !== a.region ? 'Region geändert: ' + (regionName_(neueRegion) || 'keine') : 'Angaben geändert', '');
  });
  protokoll_(s, 'bearbeitet', a.id);
  if (neueRegion !== a.region && a.status === 'offen') sosPush_(anfrageHolen_(a.id), 'neu', s.mitgliedId);
  return anfrageDetail_({ id: a.id }, s);
}

function anfragePruefen_(d, s) {
  var a = anfrageHolen_(d.id);
  if (!leitetRegion_(s, a.region)) throw fehler_('Nur die Leitung der Region kann Meldungen prüfen', 403);
  if (a.status !== 'ungeprueft' && a.status !== 'angebot') throw fehler_('Die Meldung wurde bereits geprüft', 409);
  aufgabeSichern_(a, s, 'pruefen');
  var freigeben = !!d.freigeben;
  if (freigeben && !a.region) throw fehler_('Bitte zuerst eine Region zuordnen', 400);
  // Gefahrenbeurteilung (Ampel) ist Pflicht vor der Freigabe – neu mitgeschickt oder schon gespeichert
  var ampel = d.ampel !== undefined ? ampelPruefen_(d.ampel) : ((details_(a).einsatz || {}).ampel || null);
  if (freigeben && !ampelVollstaendig_(ampel)) throw fehler_('Bitte vor der Freigabe die Ampel für Hund, Mensch und Gelände einschätzen', 400);
  // Öffentliche Meldungen mit Kosten: erst ein Angebot, das der Melder annimmt – dann erst gehen die Helfer los.
  // Behörden ohne Angebot, wenn sie „sofort beauftragen“ gewählt haben; Mitglieder-Anfragen nur auf Wunsch der Leitung.
  var e = einstellungenLesen_();
  var jd = details_(a);
  var helferZahl = freigeben ? helferZahlPruefen_(d.helferBenoetigt) : 0;
  var mitAngebot = freigeben && e.kostenAktiv !== false && (a.quelle === 'oeffentlich' || (a.quelle === 'behoerde' && jd.beauftragung !== 'sofort') || (a.quelle === 'mitglied' && d.mitAngebot === true));
  var angebot = null;
  if (mitAngebot) {
    if (!KATEGORIEN[d.kategorie]) throw fehler_('Bitte die Kategorie (einfach, mittel oder schwer) wählen', 400);
    angebot = angebotErstellen_(d.kategorie, e, s);
  }
  var neuStatus = !freigeben ? 'verworfen' : mitAngebot ? 'angebot' : 'offen';
  var vorher = a.status;
  mitSperre_(function () {
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
      var j = details_(r);
      if (ampel && d.ampel !== undefined) { j.einsatz = j.einsatz || {}; j.einsatz.ampel = ampel; }
      if (angebot) { j.angebot = angebot; if (!j.statusToken) j.statusToken = statusTokenNeu_(); }
      if (helferZahl) j.helferBenoetigt = helferZahl;
      if (freigeben && a.quelle === 'mitglied') j.bestaetigt = { von: s.name, am: jetzt_() };
      r.json = JSON.stringify(j);
      r.status = neuStatus;
      if (!freigeben) r.abgeschlossenAm = txt_(jetzt_());
      if (neuStatus === 'offen') r.offenSeit = txt_(jetzt_()); // Eskalationszeit ab Freigabe – das Meldedatum bleibt
      r.geaendert = txt_(jetzt_());
      return r;
    });
    verlauf_(a.id, s, !freigeben ? 'Meldung verworfen' : mitAngebot
      ? (vorher === 'angebot' ? 'Angebot geändert' : 'Meldung geprüft, Angebot erstellt') + ' – Kategorie ' + KATEGORIEN[d.kategorie] + ', ' + angebot.von + '–' + angebot.bis + ' €'
      : 'Meldung geprüft und freigegeben', neuStatus, d.notiz);
    if (helferZahl) verlauf_(a.id, s, 'Benötigte Helfer: ' + helferZahl, '', '');
  });
  protokoll_(s, !freigeben ? 'verworfen' : mitAngebot ? 'Angebot erstellt' : 'freigegeben', a.id);
  var erg = { status: neuStatus };
  if (neuStatus === 'offen') erg.benachrichtigt = sosPush_(anfrageHolen_(a.id), 'neu', s.mitgliedId);
  if (mitAngebot) {
    var neuA = anfrageHolen_(a.id);
    erg.mail = angebotMail_(neuA);
    // Behörde hat ein Konto: zusätzlich Push mit dem Link zum Angebot
    if (a.quelle === 'behoerde' && a.erstelltVon) {
      pushSenden_('status', 'Angebot zu ' + a.nummer, 'Bitte prüfen und annehmen – erst dann werden die Helfer informiert.', '#/stand/' + details_(neuA).statusToken, '', [a.erstelltVon]);
    }
  }
  return erg;
}

// ---------------------------------------------------------------------
// Angebot: Die Regionalleitung stuft die öffentliche Meldung ein (einfach / mittel / schwer), daraus wird
// ein Preisrahmen. Der Melder nimmt das Angebot über seinen Status-Link an (oder lehnt es ab); die
// Regionalleitung kann eine telefonische Zusage eintragen. Erst nach der Annahme bekommen die Helfer Push.
// ---------------------------------------------------------------------
var KATEGORIEN = { einfach: 'einfach', mittel: 'mittel', schwer: 'schwer' };
var KATEGORIE_SCHLUESSEL = { einfach: 'Einfach', mittel: 'Mittel', schwer: 'Schwer' };

function angebotErstellen_(kategorie, e, s) {
  var k = KATEGORIE_SCHLUESSEL[kategorie];
  var von = Number(e['kat' + k + 'Von']) || 0, bis = Number(e['kat' + k + 'Bis']) || 0;
  if (bis < von) { var t = von; von = bis; bis = t; }
  return { kategorie: kategorie, von: von, bis: bis, saetze: kostenSaetze_(e), erstellt: jetzt_(), vonName: s.name };
}

/** E-Mail mit dem Link zum Angebot, falls der Melder eine Adresse angegeben hat. Gibt true zurück, wenn verschickt. */
function angebotMail_(a) {
  try {
    var j = details_(a), mail = (j.auftraggeber || {}).email, an = j.angebot;
    if (!an || !mail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) return false;
    var e = einstellungenLesen_(), name = e.netzwerkName;
    var link = (prop_('APP_URL') || '') + '#/stand/' + j.statusToken;
    var sa = an.saetze || {};
    MailApp.sendEmail({
      to: mail,
      subject: name + ': Angebot zu Ihrer Meldung ' + a.nummer + ' – bitte bestätigen',
      body: 'Guten Tag ' + ((j.auftraggeber || {}).name || '') + ',\n\nwir haben Ihre Meldung ' + a.nummer + ' (' + (j.beschreibung || '') + ') geprüft.\n\n'
        + 'Einstufung: ' + KATEGORIEN[an.kategorie] + '\nVoraussichtliche Kosten: ' + an.von + ' bis ' + an.bis + ' €\n'
        + 'Abgerechnet wird nach Aufwand: ' + sa.stunde + ' € je Helfer und Stunde, ' + sa.km + ' € je km (Fahrt hin und zurück)'
        + (sa.pauschale ? ', ' + sa.pauschale + ' € Fahrtpauschale je Helfer' : '') + (sa.mwst ? ', zzgl. ' + sa.mwst + ' % USt.' : '') + '.\n\n'
        + 'Bitte nehmen Sie das Angebot hier an – erst dann machen sich unsere Helfer auf den Weg:\n' + link + '\n\n'
        + 'Viele Grüße\n' + name + '\n\n(Diese Nachricht wurde automatisch erstellt.)',
    });
    return true;
  } catch (err) { console.warn('Angebots-Mail fehlgeschlagen: ' + err); return false; }
}

function anfrageZuToken_(token) {
  token = String(token || '');
  if (!/^[0-9a-f]{32}$/.test(token)) throw fehler_('Dieser Link ist ungültig', 404);
  var a = zeilen_('Anfragen').filter(function (x) { return String(x.json).indexOf(token) >= 0 && details_(x).statusToken === token; })[0];
  if (!a) throw fehler_('Zu diesem Link gibt es keine Meldung (mehr)', 404);
  return a;
}

/** Angebot angenommen: Fall freigeben und die Helfer benachrichtigen */
function angebotAnnehmen_(a, s, wie, notiz) {
  var ok = mitSperre_(function () {
    var r0 = anfrageHolen_(a.id);
    if (r0.status !== 'angebot') return false;
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
      var j = details_(r);
      j.angebot = j.angebot || {};
      j.angebot.angenommen = jetzt_();
      j.angebot.wie = wie;
      if (s) j.angebot.eingetragenVon = s.name;
      r.json = JSON.stringify(j);
      r.status = 'offen';
      r.offenSeit = txt_(jetzt_()); // Eskalationszeit ab Annahme
      r.geaendert = txt_(jetzt_());
      return r;
    });
    verlauf_(a.id, s || { mitgliedId: '', name: 'Auftraggeber' }, wie === 'muendlich' ? 'Angebot mündlich angenommen (telefonische Zusage eingetragen)' : 'Angebot vom Auftraggeber angenommen', 'offen', notiz);
    return true;
  });
  if (!ok) throw fehler_('Das Angebot ist nicht mehr offen', 409);
  protokoll_(s, 'Angebot angenommen', a.id);
  var neu = anfrageHolen_(a.id);
  var n = sosPush_(neu, 'neu', s ? s.mitgliedId : '');
  if (wie !== 'muendlich') pushAnLeitung_(neu.region ? [neu.region] : [], 'Angebot angenommen', neu.nummer + ': Die Helfer sind informiert.', '#/anfragen/' + neu.id);
  return n;
}

/** Melder nimmt das Angebot über seinen Status-Link an oder lehnt es ab */
function angebotAntwort_(d) {
  var a = anfrageZuToken_(d.token);
  if (a.status !== 'angebot') throw fehler_('Zu dieser Meldung ist kein Angebot offen', 409);
  if (d.annehmen === true) {
    angebotAnnehmen_(a, null, 'link');
  } else if (d.annehmen === false) {
    var ok = mitSperre_(function () {
      if (anfrageHolen_(a.id).status !== 'angebot') return false;
      aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
        var j = details_(r); j.angebot = j.angebot || {}; j.angebot.abgelehnt = jetzt_(); r.json = JSON.stringify(j);
        r.status = 'abgebrochen'; r.abgeschlossenAm = txt_(jetzt_()); r.geaendert = txt_(jetzt_()); return r;
      });
      verlauf_(a.id, { mitgliedId: '', name: 'Auftraggeber' }, 'Angebot abgelehnt – Fall abgebrochen', 'abgebrochen', txtFeld_(d.grund, 300));
      return true;
    });
    if (!ok) throw fehler_('Das Angebot ist nicht mehr offen', 409);
    protokoll_(null, 'Angebot abgelehnt', a.id);
    pushAnLeitung_(a.region ? [a.region] : [], 'Angebot abgelehnt', a.nummer + ': Der Auftraggeber hat das Angebot abgelehnt, der Fall ist abgebrochen.', '#/anfragen/' + a.id);
  } else {
    throw fehler_('Bitte annehmen oder ablehnen', 400);
  }
  return fallStatus_({ token: d.token });
}

/** Regionalleitung trägt eine telefonische Zusage des Melders ein */
function angebotMuendlich_(d, s) {
  var a = anfrageHolen_(d.id);
  if (!leitetRegion_(s, a.region)) throw fehler_('Nur die Leitung der Region kann das eintragen', 403);
  if (a.status !== 'angebot') throw fehler_('Zu dieser Meldung ist kein Angebot offen', 409);
  aufgabeSichern_(a, s, 'pruefen');
  var n = angebotAnnehmen_(a, s, 'muendlich', d.notiz);
  var o = anfrageDetail_({ id: a.id }, s);
  o.benachrichtigt = n;
  return o;
}

/**
 * „Ich übernehme“ – mit Sperre, damit nie zwei Personen gleichzeitig übernehmen.
 * Wer übernimmt, ist P1 (Einsatzleitung vor Ort). Nach einer Rückgabe können die Mithelfer den Fall
 * übernehmen, solange er noch nicht wieder offen ist.
 */
function anfrageUebernehmen_(d, s) {
  var nachfolge = false;
  mitSperre_(function () {
    var a = anfrageHolen_(d.id);
    if (!darfSehen_(a, s)) throw fehler_('Keine Berechtigung für diese Anfrage', 403);
    nachfolge = !a.uebernommenVon && !!details_(a).rueckgabe && LAUFEND_FRUEH.indexOf(a.status) >= 0 && imTeam_(a, s.mitgliedId);
    if (!p1Frei_(mitgliedNachId_(s.mitgliedId))) throw fehler_('Übernehmen (P1) erst mit Freigabe der Regionalleitung – du kannst aber mithelfen', 403);
    if (a.status !== 'offen' && !nachfolge) {
      throw fehler_(a.uebernommenName ? 'Schon übernommen von ' + a.uebernommenName : 'Die Anfrage ist nicht mehr offen', 409);
    }
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
      if (!nachfolge) r.status = 'uebernommen';
      r.uebernommenVon = s.mitgliedId;
      r.uebernommenName = s.name;
      r.uebernommenAm = txt_(jetzt_());
      r.helfer = JSON.stringify(helferListe_(r).filter(function (h) { return h.id !== s.mitgliedId; }));
      var j = details_(r); delete j.rueckgabe; r.json = JSON.stringify(j);
      rolleSetzen_(r, s.mitgliedId, 'P1');
      materialSetzen_(r, s.mitgliedId, d.material);
      r.geaendert = txt_(jetzt_());
      return r;
    });
    verlauf_(a.id, s, nachfolge ? 'übernimmt nach der Rückgabe als P1' : 'übernommen als P1', nachfolge ? '' : 'uebernommen', d.notiz);
  });
  protokoll_(s, 'übernommen', d.id);
  var a = anfrageHolen_(d.id);
  if (nachfolge) {
    var team = helferListe_(a).map(function (h) { return h.id; });
    pushSenden_('uebernahme', 'Neue Einsatzleitung: ' + a.nummer, s.name + ' ist jetzt P1 und verantwortlich.', '#/anfragen/' + a.id, null, team);
    pushAnLeitung_([a.region], 'Neue Einsatzleitung: ' + a.nummer, s.name + ' hat nach der Rückgabe übernommen.', '#/anfragen/' + a.id, s.mitgliedId);
  } else {
    sosPush_(a, 'uebernommen', s.mitgliedId);
    auftraggeberInformieren_(a, s);
  }
  return anfrageDetail_({ id: d.id }, s);
}

/**
 * Fall zurückgeben: Der Verantwortliche (P1) wird ausgetragen, seine Rolle und sein Material ebenso.
 * Sind noch Mithelfer im Team, bekommen sie eine Push-Nachricht und können mit einem Tipp übernehmen;
 * übernimmt niemand innerhalb von „rueckgabeMin“ Minuten, wird der Fall wieder offen (rueckgabenAbschliessen_).
 * Ohne Mithelfer ist der Fall sofort wieder offen. Das Meldedatum bleibt erhalten.
 */
function anfrageZurueckgeben_(d, s) {
  var mitTeam = false, alterP1 = '';
  mitSperre_(function () {
    var a = anfrageHolen_(d.id);
    if (!a.uebernommenVon || !(a.uebernommenVon === s.mitgliedId || leitetRegion_(s, a.region))) throw fehler_('Keine Berechtigung', 403);
    if (LAUFEND_FRUEH.indexOf(a.status) < 0) throw fehler_('Die Anfrage ist gerade nicht übernommen', 409);
    alterP1 = a.uebernommenVon;
    mitTeam = helferListe_(a).length > 0;
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
      var j = details_(r), e = j.einsatz || {};
      if (e.rollen) delete e.rollen[alterP1];
      if (e.material) delete e.material[alterP1];
      if (mitTeam) j.rueckgabe = { von: a.uebernommenName, am: jetzt_() };
      else delete j.alarmiertAm;
      r.json = JSON.stringify(j);
      r.uebernommenVon = ''; r.uebernommenName = ''; r.uebernommenAm = '';
      if (!mitTeam) { r.status = 'offen'; r.offenSeit = txt_(jetzt_()); r.eskaliertAm = ''; r.eskaliertAn = ''; }
      r.geaendert = txt_(jetzt_());
      return r;
    });
    verlauf_(a.id, s, mitTeam ? 'Fall zurückgegeben – Mithelfer können übernehmen' : 'wieder freigegeben', mitTeam ? '' : 'offen', d.notiz);
    standorteLoeschen_(function (r) { return r.anfrageId === a.id && r.mitgliedId === alterP1; });
  });
  protokoll_(s, 'zurückgegeben', d.id);
  var a = anfrageHolen_(d.id);
  if (mitTeam) {
    var min = Number(einstellungenLesen_().rueckgabeMin) || 10;
    pushSenden_('uebernahme', 'Fall zurückgegeben: ' + a.nummer, 'Möchtest du als P1 übernehmen? Sonst wird der Fall in ' + min + ' Min. wieder offen.', '#/anfragen/' + a.id, s.mitgliedId,
      helferListe_(a).map(function (h) { return h.id; }).filter(function (id) { return p1Frei_(mitgliedNachId_(id)); }));
  } else {
    sosPush_(a, 'wieder', s.mitgliedId);
  }
  // Nach der Rückgabe aus einer Nachbarregion ist die Anfrage dort evtl. nicht mehr sichtbar
  return darfSehen_(a, s) ? anfrageDetail_({ id: d.id }, s) : { id: a.id, status: a.status, nichtMehrSichtbar: true };
}

/** Alle 5 Minuten: zurückgegebene Fälle, die kein Mithelfer übernommen hat, wieder öffnen */
function rueckgabenAbschliessen_() {
  var e = einstellungenLesen_(), grenze = Date.now() - (Number(e.rueckgabeMin) || 10) * 60000;
  zeilen_('Anfragen').forEach(function (a) {
    var rg = details_(a).rueckgabe;
    if (!rg || a.uebernommenVon || LAUFEND_FRUEH.indexOf(a.status) < 0) return;
    if (new Date(rg.am).getTime() > grenze) return;
    var ok = mitSperre_(function () {
      var x = anfrageHolen_(a.id);
      if (x.uebernommenVon || !details_(x).rueckgabe) return false;
      aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
        var j = details_(r); delete j.rueckgabe; delete j.alarmiertAm; r.json = JSON.stringify(j);
        r.status = 'offen'; r.offenSeit = txt_(jetzt_()); r.eskaliertAm = ''; r.eskaliertAn = ''; r.geaendert = txt_(jetzt_());
        return r;
      });
      verlauf_(a.id, null, 'Kein Mithelfer hat übernommen – wieder offen', 'offen', '');
      return true;
    });
    if (ok) sosPush_(anfrageHolen_(a.id), 'wieder', '');
  });
}

/** Als Helfer eintragen oder austragen */
function anfrageHelfen_(d, s) {
  mitSperre_(function () {
    var a = anfrageHolen_(d.id);
    if (!darfSehen_(a, s)) throw fehler_('Keine Berechtigung für diese Anfrage', 403);
    if (a.uebernommenVon === s.mitgliedId) throw fehler_('Du bist bereits verantwortlich', 400);
    var liste = helferListe_(a);
    var dabei = liste.some(function (h) { return h.id === s.mitgliedId; });
    if (d.dabei === false) {
      if (!dabei) return;
      liste = liste.filter(function (h) { return h.id !== s.mitgliedId; });
    } else {
      if (dabei) return;
      if (LAUFEND_FRUEH.indexOf(a.status) < 0) throw fehler_('Helfen ist möglich, sobald jemand die Anfrage übernommen hat', 409);
      if (teamVoll_(a)) throw fehler_('Das Team ist vollständig (' + helferBenoetigt_(a) + ' Helfer)', 409);
      if (d.rolle === 'P1') throw fehler_('P1 ist die Einsatzleitung – das ist, wer den Fall übernommen hat', 400);
      liste.push({ id: s.mitgliedId, name: s.name });
    }
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
      r.helfer = JSON.stringify(liste);
      if (d.dabei !== false) {
        if (einsatzRolleGueltig_(d.rolle)) rollenReihenfolgePruefen_(r, s.mitgliedId, d.rolle);
        rolleSetzen_(r, s.mitgliedId, d.rolle); materialSetzen_(r, s.mitgliedId, d.material);
      }
      r.geaendert = txt_(jetzt_());
      return r;
    });
    verlauf_(a.id, s, d.dabei === false ? 'hilft nicht mehr mit' : 'hilft mit' + (einsatzRolleGueltig_(d.rolle) ? ' als ' + d.rolle : ''), '', d.notiz);
    if (d.dabei !== false && a.uebernommenVon) {
      pushSenden_('uebernahme', 'Hilfe kommt', s.name + ' hilft bei ' + a.nummer + ' mit.', '#/anfragen/' + a.id, null, [a.uebernommenVon]);
    }
  });
  return anfrageDetail_({ id: d.id }, s);
}

// ---------------------------------------------------------------------
// Einsatzplanung (nach Handout „Ampelsystem und Planung“)
// ---------------------------------------------------------------------
// Gespeichert im JSON der Anfrage unter „einsatz“:
//   ampel:       { hund|mensch|umgebung: { farbe: rot|gelb|gruen, notiz } }  (umgebung = „Gelände“ laut Handout)
//   rollen:      { mitgliedId: P1…P5 }  – jeder Helfer wählt seine Rolle beim Übernehmen/Mithelfen
//   material:    { mitgliedId: [{ name, anzahl }] } – jeder Helfer trägt sein Material ein
//   kontakte:    [{ funktion, name, telefon }] – wichtige Ansprechpartner (Veterinäramt, Tierheim, Polizei …)
//   besprechung: { punkt: true|false …, abbruch: 'Amsel', ziel: '…' }
var ZUSATZ_DATEN = ['einsatz', 'transport', 'kosten', 'statusToken'];
var EINSATZ_ROLLEN = ['P1', 'P2', 'P3', 'P4', 'P5'];
var AMPEL_BEREICHE = ['hund', 'mensch', 'umgebung']; // Hund, Mensch, Gelände – wie im Handout
var AMPEL_FARBEN = ['rot', 'gelb', 'gruen'];
var BESPRECHUNG_PUNKTE = ['rollen', 'halter', 'hund', 'gelaende', 'abbruch', 'behoerden', 'ziel'];

function ampelPruefen_(eingabe) {
  var amp = {};
  AMPEL_BEREICHE.forEach(function (b) {
    var x = (eingabe || {})[b] || {};
    amp[b] = { farbe: AMPEL_FARBEN.indexOf(x.farbe) >= 0 ? x.farbe : '', notiz: txtFeld_(x.notiz, 300) };
  });
  return amp;
}
function ampelVollstaendig_(amp) { return !!amp && AMPEL_BEREICHE.every(function (b) { return amp[b] && AMPEL_FARBEN.indexOf(amp[b].farbe) >= 0; }); }
/** Gesamtampel = höchste Gefahr der vier Bereiche */
function ampelGesamt_(amp) {
  if (!amp) return '';
  var f = AMPEL_BEREICHE.map(function (b) { return (amp[b] || {}).farbe || ''; });
  return f.indexOf('rot') >= 0 ? 'rot' : f.indexOf('gelb') >= 0 ? 'gelb' : f.indexOf('gruen') >= 0 ? 'gruen' : '';
}

function einsatzRolleGueltig_(r) { return EINSATZ_ROLLEN.indexOf(r) >= 0; }

/** Rollen werden der Reihe nach vergeben: P2 erst, wenn P1 vergeben ist, P3 erst nach P1 und P2 usw.
 *  Gilt beim Übernehmen, Mithelfen und Rolle ändern. Zählt nur die Rollen der anderen im aktuellen Team. */
function rollenFehlen_(r, mitgliedId, rolle) {
  var k = EINSATZ_ROLLEN.indexOf(rolle);
  if (k <= 0) return [];
  var rollen = (details_(r).einsatz || {}).rollen || {};
  var team = [r.uebernommenVon].concat(helferListe_(r).map(function (h) { return h.id; })).filter(function (id) { return id && id !== mitgliedId; });
  var vergeben = team.map(function (id) { return rollen[id]; });
  return EINSATZ_ROLLEN.slice(0, k).filter(function (x) { return vergeben.indexOf(x) < 0; });
}
function rollenReihenfolgePruefen_(r, mitgliedId, rolle) {
  var fehlt = rollenFehlen_(r, mitgliedId, rolle);
  if (!fehlt.length) return;
  var liste = fehlt.length === 1 ? fehlt[0] : fehlt.slice(0, -1).join(', ') + ' und ' + fehlt[fehlt.length - 1];
  throw fehler_('Zuerst ' + (fehlt.length === 1 ? 'muss ' : 'müssen ') + liste + ' vergeben werden – die Rollen werden der Reihe nach besetzt', 409);
}

/** Rolle P1–P5 eines Mitglieds in der Zeile setzen (r = Zeile der Anfrage) */
function rolleSetzen_(r, mitgliedId, rolle) {
  if (!einsatzRolleGueltig_(rolle)) return;
  var j = details_(r);
  j.einsatz = j.einsatz || {};
  j.einsatz.rollen = j.einsatz.rollen || {};
  j.einsatz.rollen[mitgliedId] = rolle;
  r.json = JSON.stringify(j);
}

/** Ausrüstung bereinigen: [{ name, anzahl }], höchstens 40 Posten */
function materialListe_(liste) {
  return (Array.isArray(liste) ? liste : []).slice(0, 40).map(function (m) {
    return { name: txtFeld_(m && m.name, 60), anzahl: Math.max(1, Math.min(999, Math.round(Number(m && m.anzahl) || 1))) };
  }).filter(function (m) { return m.name; });
}

/** Mitgenommenes Equipment eines Helfers in der Zeile der Anfrage setzen */
function materialSetzen_(r, mitgliedId, liste) {
  if (liste === undefined) return;
  var j = details_(r);
  j.einsatz = j.einsatz || {};
  j.einsatz.material = j.einsatz.material || {};
  j.einsatz.material[mitgliedId] = materialListe_(liste);
  r.json = JSON.stringify(j);
}

function imTeam_(a, id) {
  return a.uebernommenVon === id || helferListe_(a).some(function (h) { return h.id === id; });
}

var AMPEL_NAME = { hund: 'Hund', mensch: 'Mensch', umgebung: 'Gelände' };
var FARB_NAME = { rot: 'rot', gelb: 'gelb', gruen: 'grün' };

function einsatzSpeichern_(d, s) {
  var hochgestuft = [], fall = null;
  mitSperre_(function () {
    var a = anfrageHolen_(d.id);
    if (!darfBearbeiten_(a, s)) throw fehler_('Keine Berechtigung', 403);
    var team = imTeam_(a, s.mitgliedId);
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
      var j = details_(r);
      var e = j.einsatz = j.einsatz || {};
      if (d.rolle !== undefined) {
        if (!team) throw fehler_('Eine Rolle wählen kann nur, wer im Einsatz-Team ist', 403);
        if (!einsatzRolleGueltig_(d.rolle)) throw fehler_('Unbekannte Rolle', 400);
        if ((d.rolle === 'P1') !== (a.uebernommenVon === s.mitgliedId)) throw fehler_(d.rolle === 'P1' ? 'P1 ist die Einsatzleitung – das ist, wer den Fall übernommen hat' : 'Als Verantwortlicher bist du P1', 400);
        rollenReihenfolgePruefen_(r, s.mitgliedId, d.rolle);
        e.rollen = e.rollen || {};
        e.rollen[s.mitgliedId] = d.rolle;
      }
      if (d.material !== undefined) {
        if (!team) throw fehler_('Material eintragen kann nur, wer im Einsatz-Team ist', 403);
        e.material = e.material || {};
        e.material[s.mitgliedId] = materialListe_(d.material);
      }
      if (d.ampel !== undefined) {
        var neuAmp = ampelPruefen_(d.ampel);
        if (!leitetRegion_(s, a.region)) {
          // P1 darf im Einsatz hochstufen (nie herab); die Leitung wird informiert
          if (a.uebernommenVon !== s.mitgliedId || LAUFEND.indexOf(a.status) < 0) throw fehler_('Die Gefahrenbeurteilung kann nur die Regionalleitung ändern – im Einsatz darf P1 hochstufen', 403);
          var rang = function (f) { return f === 'rot' ? 3 : f === 'gelb' ? 2 : f === 'gruen' ? 1 : 0; };
          var altAmp = e.ampel || {};
          AMPEL_BEREICHE.forEach(function (b) {
            var vorher = (altAmp[b] || {}).farbe || '', nachher = neuAmp[b].farbe;
            if (rang(nachher) < rang(vorher)) throw fehler_('Im Einsatz kann P1 die Ampel nur hochstufen – herabstufen darf die Regionalleitung', 403);
            if (rang(nachher) > rang(vorher)) hochgestuft.push(AMPEL_NAME[b] + ' ' + (FARB_NAME[vorher] || '–') + ' → ' + FARB_NAME[nachher]);
          });
        }
        e.ampel = neuAmp;
      }
      if (d.kontakte !== undefined) {
        e.kontakte = (Array.isArray(d.kontakte) ? d.kontakte : []).slice(0, 12).map(function (k) {
          return { funktion: txtFeld_(k && k.funktion, 40), name: txtFeld_(k && k.name, 80), telefon: txtFeld_(k && k.telefon, 40) };
        }).filter(function (k) { return k.funktion || k.name || k.telefon; });
      }
      if (d.besprechung !== undefined) {
        var b = d.besprechung || {}, neu = {};
        BESPRECHUNG_PUNKTE.forEach(function (k) { neu[k] = b[k] === true; });
        neu.abbruchwort = txtFeld_(b.abbruchwort, 40);
        neu.zielText = txtFeld_(b.zielText, 200);
        e.besprechung = neu;
      }
      r.json = JSON.stringify(j);
      r.geaendert = txt_(jetzt_());
      return r;
    });
  });
  if (hochgestuft.length) {
    fall = anfrageHolen_(d.id);
    verlauf_(fall.id, s, 'Ampel im Einsatz hochgestuft: ' + hochgestuft.join(', '), '', '');
    pushAnLeitung_([fall.region], 'Ampel hochgestuft: ' + fall.nummer, s.name + ' (P1): ' + hochgestuft.join(', '), '#/anfragen/' + fall.id, s.mitgliedId);
  }
  return anfrageDetail_({ id: d.id }, s);
}

// ---------------------------------------------------------------------
// Tierheime: eigener Zugang (Rolle „tierheim“, Einladung durch die Regionalleitung),
// pflegen selbst Adresse und freie Plätze. Im Fall wählt das Team ein Tierheim als Transportziel.
// Angaben stehen im Profil des Zugangs: { strasse, plz, ort, plaetze, plaetzeGesamt, hinweis, aktualisiert }
// ---------------------------------------------------------------------
function tierheimDaten_(m) {
  var p = profil_(m);
  return {
    id: m.id, name: m.organisation || (m.vorname + ' ' + m.nachname), ansprechpartner: m.vorname + ' ' + m.nachname,
    telefon: zelle_(m.telefon), email: m.email || '', regionen: liste_(m.regionen),
    strasse: p.strasse || '', plz: p.plz || '', ort: p.ort || '', plaetze: Number(p.plaetze) || 0, plaetzeGesamt: Number(p.plaetzeGesamt) || 0,
    hinweis: p.hinweis || '', aktualisiert: p.aktualisiert || '',
    art: m.rolle === 'pflegestelle' ? 'pflegestelle' : 'tierheim',
    // nur Pflegestellen: höchste Aufenthaltsdauer (Tage), Eignung, Qualifikation
    maxTage: Number(p.maxTage) || 0, eignung: liste_(p.eignung), qualifikation: p.qualifikation || '',
  };
}

var EIGNUNG = ['gross', 'auffaellig', 'zwinger', 'einzeltier'];

/** Tierheime für eine Anfrage (Region und Nachbarregionen) oder für die eigenen Regionen der Leitung */
function tierheimeListe_(d, s) {
  if (s.rolle === 'behoerde') throw fehler_('Keine Berechtigung', 403);
  var regionen;
  if (d.anfrageId) {
    var a = anfrageHolen_(d.anfrageId);
    if (!darfSehen_(a, s)) throw fehler_('Keine Berechtigung für diese Anfrage', 403);
    var reg = regionenAlle_().filter(function (r) { return r.id === a.region; })[0];
    regionen = [a.region].concat(reg ? liste_(reg.nachbarn) : []).concat(liste_(a.eskaliertAn)).filter(Boolean);
  } else if (s.rolle === 'admin') {
    regionen = null;
  } else {
    regionen = s.regionen;
  }
  return zeilen_('Mitglieder').filter(function (m) {
    return istAufnahme_(m.rolle) && String(m.aktiv) === 'true' && (!d.art || m.rolle === d.art) && (!regionen || schnitt_(liste_(m.regionen), regionen));
  }).map(tierheimDaten_).sort(function (x, y) { return (y.plaetze > 0) - (x.plaetze > 0) || x.name.localeCompare(y.name, 'de'); });
}

/** Tierheim pflegt Adresse und freie Plätze selbst; die Regionalleitung darf ebenfalls ändern */
function tierheimSpeichern_(d, s) {
  var id = d.id || s.mitgliedId;
  var m = mitgliedNachId_(id);
  if (!m || !istAufnahme_(m.rolle)) throw fehler_('Kein Tierheim- oder Pflegestellen-Zugang', 404);
  if (!(id === s.mitgliedId || (istLeitung_(s) && darfMitgliedVerwalten_(m, s)))) throw fehler_('Keine Berechtigung', 403);
  if (d.plz && !/^\d{5}$/.test(String(d.plz))) throw fehler_('Bitte eine gültige Postleitzahl angeben', 400);
  mitSperre_(function () {
    aktualisiereZeile_('Mitglieder', 'id', id, function (r) {
      var p = profil_(r);
      ['strasse', 'plz', 'ort', 'hinweis'].forEach(function (k) { if (d[k] !== undefined) p[k] = txtFeld_(d[k], k === 'hinweis' ? 300 : 100); });
      if (d.plaetzeGesamt !== undefined) p.plaetzeGesamt = Math.max(0, Math.min(999, Math.round(Number(d.plaetzeGesamt) || 0)));
      if (d.plaetze !== undefined) p.plaetze = Math.max(0, Math.min(999, Math.round(Number(d.plaetze) || 0)));
      if (d.maxTage !== undefined) p.maxTage = Math.max(0, Math.min(365, Math.round(Number(d.maxTage) || 0)));
      if (d.eignung !== undefined) p.eignung = (d.eignung || []).filter(function (x) { return EIGNUNG.indexOf(x) >= 0; }).join(',');
      if (d.qualifikation !== undefined) p.qualifikation = txtFeld_(d.qualifikation, 200);
      p.aktualisiert = jetzt_();
      r.profil = JSON.stringify(p);
      if (d.name !== undefined && txtFeld_(d.name, 80)) r.organisation = txtFeld_(d.name, 80);
      return r;
    });
  });
  return tierheimDaten_(mitgliedNachId_(id));
}

/**
 * Freie Plätze automatisch zählen: bei der Zusage (oder telefonisch zugeordnet) einen Platz abziehen,
 * wird das Ziel wieder entfernt, gewechselt oder abgelehnt, den Platz zurückgeben. Gilt nur für Ziele mit App-Zugang.
 */
function platzZaehlen_(tierheimId, delta) {
  if (!tierheimId) return null;
  var ergebnis = null;
  aktualisiereZeile_('Mitglieder', 'id', tierheimId, function (r) {
    var p = profil_(r);
    var vorher = Math.max(0, Number(p.plaetze) || 0);
    var max = Number(p.plaetzeGesamt) || 999;
    p.plaetze = Math.max(0, Math.min(max, vorher + delta));
    ergebnis = { vorher: vorher, nachher: p.plaetze, name: r.organisation || (r.vorname + ' ' + r.nachname) };
    r.profil = JSON.stringify(p); return r;
  });
  return ergebnis;
}
function platzVermerk_(a, s, e) {
  if (e && e.vorher !== e.nachher) verlauf_(a.id, s, 'Freie Plätze ' + e.name + ': ' + e.vorher + ' → ' + e.nachher + ' (automatisch)', '', '');
}

/** Transportziel einer Anfrage setzen oder entfernen (Team und Regionalleitung) */
function transportSetzen_(d, s) {
  var a = anfrageHolen_(d.id);
  if (!darfBearbeiten_(a, s) || s.rolle === 'behoerde' || istAufnahme_(s.rolle)) throw fehler_('Keine Berechtigung', 403);
  var th = null;
  if (d.verzeichnis) {
    // Tierheim aus dem öffentlichen Verzeichnis (ohne eigenen Zugang): Angaben übernehmen, keine Push-Nachricht
    var v = d.verzeichnis;
    if (!txtFeld_(v.name, 120)) throw fehler_('Tierheim nicht gefunden', 404);
    if (v.plz && !/^\d{5}$/.test(String(v.plz))) throw fehler_('Bitte eine gültige Postleitzahl angeben', 400);
    th = { id: '', verzeichnisId: txtFeld_(v.id, 80), name: txtFeld_(v.name, 120), telefon: txtFeld_(v.telefon, 40), strasse: txtFeld_(v.strasse, 120), plz: txtFeld_(v.plz, 5), ort: txtFeld_(v.ort, 80) };
  } else if (d.tierheimId) {
    var m = mitgliedNachId_(d.tierheimId);
    if (!m || !istAufnahme_(m.rolle) || String(m.aktiv) !== 'true') throw fehler_('Tierheim oder Pflegestelle nicht gefunden', 404);
    th = tierheimDaten_(m);
  }
  // „direkt“ = telefonisch geklärt und ohne Rückmeldung aus der App zugeordnet; Verzeichnis-Ziele immer direkt
  var direkt = !!th && (d.modus === 'direkt' || !th.id);
  var nr = hundNr_(details_(a), d.hund);
  var mehrere = hundZahl_(details_(a)) > 1;
  aufgabeSichern_(a, s, 'unterbringung');
  var platzAlt = '', platzNeu = '';
  mitSperre_(function () {
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
      var j = details_(r);
      var alt = zielVon_(j, nr);
      if (alt && alt.platzGezaehlt) platzAlt = alt.tierheimId;
      zielSetzen_(j, nr, th ? { tierheimId: th.id, art: th.art || 'tierheim', verzeichnisId: th.verzeichnisId || '', name: th.name, telefon: th.telefon, strasse: th.strasse, plz: th.plz, ort: th.ort,
        gewaehltVon: s.name, gewaehltAm: jetzt_(), notiz: txtFeld_(d.notiz, 200),
        zusage: direkt ? 'zugeordnet' : 'angefragt', zusageVon: direkt ? s.name : '', zusageAm: direkt ? jetzt_() : '', telefonisch: direkt, hund: nr } : null);
      if (th) j.kartenZiele = []; // Vorauswahl auf der Karte ist erledigt, sobald ein Ziel feststeht
      var neuZ = zielVon_(j, nr);
      if (neuZ && direkt && th.id) { neuZ.platzGezaehlt = true; platzNeu = th.id; }
      r.json = JSON.stringify(j);
      r.geaendert = txt_(jetzt_());
      return r;
    });
    verlauf_(a.id, s, (mehrere ? 'Hund ' + nr + ' – ' : '') + (th ? 'Transportziel: ' + th.name + (direkt ? ' (telefonisch geklärt, zugeordnet)' : ' (in der App angefragt)') : 'Transportziel entfernt'), '', d.notiz);
    platzVermerk_(a, s, platzZaehlen_(platzAlt, +1));
    platzVermerk_(a, s, platzZaehlen_(platzNeu, -1));
  });
  var pfad = '#/anfragen/' + a.id, kurz = a.nummer + (mehrere ? ' (Hund ' + nr + ')' : '') + ': ' + (details_(a).beschreibung || '');
  if (th && th.id) {
    if (direkt) pushSenden_('uebernahme', 'Hund kommt zu Ihnen', kurz + ' – telefonisch abgesprochen.', pfad, null, [th.id]);
    else pushSenden_('uebernahme', 'Aufnahme angefragt', kurz + ' – bitte in der App zusagen oder ablehnen.', pfad, null, [th.id]);
  }
  return anfrageDetail_({ id: d.id }, s);
}

/**
 * Mögliche Transportziele für die Karte „Wer ist wo?“ markieren (Häkchen in der Tierheim-Liste).
 * Gilt für das ganze Team; Lage kommt aus dem Verzeichnis bzw. dem PLZ-Mittelpunkt.
 */
function karteZiel_(d, s) {
  var a = anfrageHolen_(d.id);
  if (!darfBearbeiten_(a, s) || s.rolle === 'behoerde' || istAufnahme_(s.rolle)) throw fehler_('Keine Berechtigung', 403);
  aufgabeSichern_(a, s, 'unterbringung');
  var z = d.ziel || {};
  var schluessel = txtFeld_(z.schluessel, 90);
  if (!schluessel) throw fehler_('Tierheim oder Pflegestelle fehlt', 400);
  var lat = Number(z.lat), lon = Number(z.lon);
  var an = d.an === true || d.an === 'true';
  if (an && (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180)) throw fehler_('Lage unbekannt', 400);
  mitSperre_(function () {
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
      var j = details_(r);
      var l = (j.kartenZiele || []).filter(function (x) { return x.schluessel !== schluessel; });
      if (an) {
        if (l.length >= 30) throw fehler_('Höchstens 30 Ziele auf der Karte', 400);
        l.push({ schluessel: schluessel, name: txtFeld_(z.name, 120), art: z.art === 'pflegestelle' ? 'pflegestelle' : 'tierheim', telefon: txtFeld_(z.telefon, 40),
          strasse: txtFeld_(z.strasse, 120), plz: txtFeld_(z.plz, 5), ort: txtFeld_(z.ort, 80), lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5, von: s.name });
      }
      j.kartenZiele = l;
      r.json = JSON.stringify(j);
      r.geaendert = txt_(jetzt_());
      return r;
    });
  });
  return anfrageDetail_({ id: d.id }, s);
}

/**
 * Übernahmeprotokoll: wer den Hund übernimmt (Helfer, Pflegestelle oder Tierheim), bis wann eine Endlösung
 * gefunden sein muss, kurzer Befund zu Typ und Zustand. Druckbar als PDF (Seite /anfragen/:id/protokoll).
 */
/** Vom Netzwerk bestätigt = Auftrag: freigegebene Meldungen (öffentlich, Behörde) oder von der Regionalleitung bestätigte Mitglieder-Anfragen */
function istBestaetigt_(a, d) {
  if (['ungeprueft', 'angebot', 'verworfen'].indexOf(a.status) >= 0) return false;
  return a.quelle !== 'mitglied' || !!(d && d.bestaetigt);
}

/** Regionalleitung bestätigt eine von einem Mitglied angelegte Anfrage als Auftrag */
/**
 * Aufnahme-Zusage zum Transportziel: das Tierheim / die Pflegestelle antwortet selbst in der App.
 * Ziele aus dem Verzeichnis (ohne App-Zugang) trägt das Team nach dem Anruf ein (telefonisch).
 */
function aufnahmeAntworten_(d, s) {
  var a = anfrageHolen_(d.id);
  var ja = details_(a);
  // welcher Hund: angegeben, sonst der erste, dessen Ziel diese Aufnahmestelle ist, sonst Hund 1
  var nr = d.hund !== undefined && d.hund !== null && d.hund !== '' ? hundNr_(ja, d.hund)
    : ((alleZiele_(ja).filter(function (x) { return x.z.tierheimId === s.mitgliedId; })[0] || { nr: 1 }).nr);
  var tr = zielVon_(ja, nr);
  if (!tr) throw fehler_('Noch kein Transportziel gewählt', 400);
  var mehrere = hundZahl_(ja) > 1;
  var zusage = d.zusage === 'zugesagt' ? 'zugesagt' : d.zusage === 'abgelehnt' ? 'abgelehnt' : '';
  if (!zusage) throw fehler_('Bitte zusagen oder ablehnen', 400);
  var selbst = !!tr.tierheimId && tr.tierheimId === s.mitgliedId;
  var telefonisch = !tr.tierheimId && darfBearbeiten_(a, s) && s.rolle !== 'behoerde' && !istAufnahme_(s.rolle);
  if (!selbst && !telefonisch) throw fehler_('Keine Berechtigung', 403);
  if (telefonisch) aufgabeSichern_(a, s, 'unterbringung');
  if (['abgeschlossen', 'abgebrochen', 'verworfen'].indexOf(a.status) >= 0) throw fehler_('Der Fall ist bereits beendet', 400);
  var notiz = txtFeld_(d.notiz, 200);
  var platzDelta = 0;
  mitSperre_(function () {
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
      var j = details_(r), z = zielVon_(j, nr);
      if (!z) throw fehler_('Noch kein Transportziel gewählt', 400);
      z.zusage = zusage; z.zusageVon = s.name; z.zusageAm = jetzt_();
      z.zusageNotiz = notiz; z.telefonisch = telefonisch;
      if (z.tierheimId && zusage === 'zugesagt' && !z.platzGezaehlt) { z.platzGezaehlt = true; platzDelta = -1; }
      else if (z.tierheimId && zusage === 'abgelehnt' && z.platzGezaehlt) { z.platzGezaehlt = false; platzDelta = +1; }
      r.json = JSON.stringify(j); r.geaendert = txt_(jetzt_()); return r;
    });
    verlauf_(a.id, s, (mehrere ? 'Hund ' + nr + ' – ' : '') + (zusage === 'zugesagt' ? 'Aufnahme zugesagt: ' : 'Aufnahme abgelehnt: ') + tr.name + (telefonisch ? ' (telefonisch)' : ''), '', notiz);
    if (platzDelta) platzVermerk_(a, s, platzZaehlen_(tr.tierheimId, platzDelta));
  });
  if (selbst) {
    var team = [a.uebernommenVon].concat(helferListe_(a).map(function (h) { return h.id; })).filter(Boolean);
    var titel = zusage === 'zugesagt' ? 'Aufnahme zugesagt' : 'Aufnahme abgelehnt – bitte anderes Ziel wählen';
    var text = a.nummer + (mehrere ? ' (Hund ' + nr + ')' : '') + ': ' + tr.name + (notiz ? ' – ' + notiz : '');
    if (team.length) pushSenden_('uebernahme', titel, text, '#/anfragen/' + a.id, null, team);
    pushSenden_('verwaltung', titel, text, '#/anfragen/' + a.id, null, leitung_([a.region]).filter(function (id) { return team.indexOf(id) < 0; }));
  }
  return anfrageDetail_({ id: d.id }, s);
}

var AUFGABEN = { pruefen: 'Prüfen & Angebot', unterbringung: 'Unterbringung', abrechnung: 'Abrechnung' };

/** Hat jemand anderes die Aufgabe übernommen, ist der Bereich gesperrt – erst selbst übernehmen. Ist niemand zuständig, wird man es automatisch. */
function aufgabeSichern_(a, s, k) {
  var z = (details_(a).aufgaben || {})[k];
  if (z && z.id !== s.mitgliedId) throw fehler_(z.name + ' kümmert sich um „' + AUFGABEN[k] + '“ – bitte die Aufgabe zuerst selbst übernehmen', 409);
  if (!z) mitSperre_(function () {
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
      var j = details_(r); j.aufgaben = j.aufgaben || {};
      if (!j.aufgaben[k]) j.aufgaben[k] = zustaendig_(s);
      r.json = JSON.stringify(j); return r;
    });
  });
}

function zustaendig_(s) {
  return { id: s.mitgliedId, name: s.name, rolle: s.rolle, seit: jetzt_() };
}

/**
 * Aufgaben der Leitung (Unterbringung, Prüfen & Angebot, Kontakt Behörden, Abrechnung):
 * Regionalleitung der Region oder Admin übernimmt bzw. gibt zurück. Je Aufgabe genau ein Zuständiger.
 * Hat ein Admin übernommen, kann nur ein Admin sie wieder zurückgeben oder neu vergeben.
 */
function aufgabeSetzen_(d, s) {
  var a = anfrageHolen_(d.id);
  var k = String(d.aufgabe || '');
  if (!AUFGABEN[k]) throw fehler_('Unbekannte Aufgabe', 400);
  // Leitung: alle Aufgaben; Helfer im Team: nur die Unterbringung
  var team = k === 'unterbringung' && imTeam_(a, s.mitgliedId) && s.rolle !== 'behoerde' && !istAufnahme_(s.rolle);
  if (!leitetRegion_(s, a.region) && !team) throw fehler_('Keine Berechtigung', 403);
  var an = d.an === true || d.an === 'true';
  var vorher = (details_(a).aufgaben || {})[k] || null;
  if (!an && vorher && vorher.id !== s.mitgliedId && s.rolle !== 'admin') throw fehler_('Nur ' + vorher.name + ' kann diese Aufgabe zurückgeben', 403);
  mitSperre_(function () {
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
      var j = details_(r); j.aufgaben = j.aufgaben || {};
      if (an) j.aufgaben[k] = zustaendig_(s); else delete j.aufgaben[k];
      r.json = JSON.stringify(j); r.geaendert = txt_(jetzt_()); return r;
    });
    verlauf_(a.id, s, AUFGABEN[k] + (an ? ' übernommen' : ' zurückgegeben') + (an && vorher && vorher.id !== s.mitgliedId ? ' (vorher: ' + vorher.name + ')' : ''), '', '');
  });
  // Wer einem anderen die Aufgabe abnimmt: der bisher Zuständige erfährt es per Push
  if (an && vorher && vorher.id !== s.mitgliedId) {
    pushSenden_('verwaltung', AUFGABEN[k] + ' übernommen von ' + s.name, a.nummer + ': ' + (details_(a).beschreibung || ''), '#/anfragen/' + a.id, null, [vorher.id]);
  }
  // Admin übernimmt/gibt zurück: Regionalleitung der Region erfährt es per Push
  if (s.rolle === 'admin') {
    var rl = zeilen_('Mitglieder').filter(function (m) { return String(m.aktiv) === 'true' && m.rolle === 'regionalleiter' && liste_(m.regionen).indexOf(a.region) >= 0; }).map(function (m) { return m.id; });
    pushSenden_('verwaltung', AUFGABEN[k] + (an ? ' übernommen von ' : ' zurückgegeben von ') + s.name, a.nummer + ': ' + (details_(a).beschreibung || ''), '#/anfragen/' + a.id, null, rl.filter(function (id) { return !vorher || id !== vorher.id; }));
  }
  // Regionalleitung gibt ab: Admins und die übrige Regionalleitung der Region erfahren es per Push
  if (!an && vorher && s.rolle === 'regionalleiter') {
    var leitung = zeilen_('Mitglieder').filter(function (m) {
      return String(m.aktiv) === 'true' && m.id !== s.mitgliedId && (m.rolle === 'admin' || (m.rolle === 'regionalleiter' && liste_(m.regionen).indexOf(a.region) >= 0));
    }).map(function (m) { return m.id; });
    pushSenden_('verwaltung', AUFGABEN[k] + ' zurückgegeben von ' + s.name, a.nummer + ': ' + (details_(a).beschreibung || ''), '#/anfragen/' + a.id, null, leitung);
  }
  return anfrageDetail_({ id: d.id }, s);
}

/** Regionalleitung gibt ein Mitglied für P1 (Übernehmen) frei oder nimmt die Freigabe zurück */
function p1Freigabe_(d, s) {
  var m = mitgliedNachId_(d.id);
  if (!m || m.rolle !== 'mitglied') throw fehler_('Freigabe gibt es nur für Mitglieder – Regionalleiter und Admins sind immer freigegeben', 400);
  if (!darfMitgliedVerwalten_(m, s)) throw fehler_('Keine Berechtigung', 403);
  var an = d.an === true || d.an === 'true';
  mitSperre_(function () {
    aktualisiereZeile_('Mitglieder', 'id', m.id, function (r) {
      var p = profil_(r);
      if (an) p.p1 = { von: s.name, am: jetzt_() }; else delete p.p1;
      r.profil = JSON.stringify(p); return r;
    });
  });
  protokoll_(s, an ? 'P1-Freigabe erteilt: ' + m.vorname + ' ' + m.nachname : 'P1-Freigabe entzogen: ' + m.vorname + ' ' + m.nachname, '');
  if (an) pushSenden_('mitteilungen', 'Freigabe für P1', 'Du kannst jetzt Einsätze übernehmen (P1 – am Hund und Einsatzleitung).', '#/', null, [m.id]);
  sitzungCacheLeeren_(m.id);
  return mitgliedOeffentlich_(mitgliedNachId_(m.id));
}

/** Regionalleitung prüft die selbst eingetragene Qualifikation eines Helfers und gibt sie frei (oder nimmt die Freigabe zurück) */
function qualiFreigabe_(d, s) {
  var m = mitgliedNachId_(d.id);
  if (!m || ['mitglied', 'regionalleiter', 'admin'].indexOf(m.rolle) < 0) throw fehler_('Qualifikationen gibt es nur für Helfer', 400);
  if (!darfMitgliedVerwalten_(m, s) || m.id === s.mitgliedId) throw fehler_('Keine Berechtigung', 403);
  var an = d.an === true || d.an === 'true';
  var text = profil_(m).qualifikation || '';
  if (an && !text) throw fehler_('Der Helfer hat noch keine Qualifikation eingetragen', 400);
  mitSperre_(function () {
    aktualisiereZeile_('Mitglieder', 'id', m.id, function (r) {
      var p = profil_(r);
      if (an) p.qualiGeprueft = { text: p.qualifikation || '', von: s.name, am: jetzt_() }; else delete p.qualiGeprueft;
      r.profil = JSON.stringify(p); return r;
    });
  });
  protokoll_(s, (an ? 'Qualifikation geprüft: ' : 'Qualifikation-Freigabe entzogen: ') + m.vorname + ' ' + m.nachname, '');
  if (an) pushSenden_('mitteilungen', 'Qualifikation geprüft', 'Deine Qualifikation wurde von ' + s.name + ' geprüft und steht jetzt in deinem Profil.', '#/konto', null, [m.id]);
  sitzungCacheLeeren_(m.id);
  return mitgliedOeffentlich_(mitgliedNachId_(m.id));
}

/** Falle gestellt: Kontrolle eintragen (setzt die Erinnerung zurück) und/oder das Kontrollintervall ändern */
function falleKontrolle_(d, s) {
  var a = anfrageHolen_(d.id);
  if (!darfBearbeiten_(a, s) || s.rolle === 'behoerde' || istAufnahme_(s.rolle)) throw fehler_('Keine Berechtigung', 403);
  if (a.status !== 'falle') throw fehler_('Es ist gerade keine Falle gestellt', 409);
  var intervall = d.intervallStd !== undefined ? Math.max(1, Math.min(48, Math.round(Number(d.intervallStd) || 4))) : 0;
  var kontrolle = d.kontrolliert !== false;
  var notiz = txtFeld_(d.notiz, 300);
  mitSperre_(function () {
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
      var j = details_(r);
      j.falle = j.falle || { gestelltAm: jetzt_(), intervallStd: 4, kontrollen: [] };
      if (intervall) j.falle.intervallStd = intervall;
      if (kontrolle) {
        j.falle.letzteKontrolle = jetzt_();
        j.falle.kontrollen = (j.falle.kontrollen || []).concat([{ am: jetzt_(), von: s.name, notiz: notiz }]).slice(-50);
      }
      r.json = JSON.stringify(j); r.geaendert = txt_(jetzt_()); return r;
    });
    if (kontrolle) verlauf_(a.id, s, 'Falle kontrolliert', '', notiz);
    if (intervall) verlauf_(a.id, s, 'Kontrollintervall: alle ' + intervall + ' Std.', '', '');
  });
  return anfrageDetail_({ id: d.id }, s);
}

/** Alle 5 Minuten: ist eine Falle überfällig, das Team (sonst die Leitung) an die Kontrolle erinnern – einmal je Intervall */
function falleErinnern_() {
  zeilen_('Anfragen').forEach(function (a) {
    if (a.status !== 'falle') return;
    var j = details_(a), f = j.falle;
    if (!f) return;
    var min = (Number(f.intervallStd) || 4) * 60;
    var basis = [f.letzteKontrolle, f.erinnertAm, f.gestelltAm].filter(Boolean).sort().pop();
    if (!vorbei_(basis, min)) return;
    jsonSetzen_(a.id, function (x) { if (x.falle) x.falle.erinnertAm = jetzt_(); });
    var team = [a.uebernommenVon].concat(helferListe_(a).map(function (h) { return h.id; })).filter(Boolean);
    var text = 'Letzte Kontrolle vor mehr als ' + (Number(f.intervallStd) || 4) + ' Std. – bitte kontrollieren und eintragen.';
    if (team.length) pushSenden_('status', 'Falle kontrollieren: ' + a.nummer, text, '#/anfragen/' + a.id, null, team);
    else pushAnLeitung_([a.region], 'Falle kontrollieren: ' + a.nummer, text, '#/anfragen/' + a.id);
  });
}

var VERBLEIB = { halter: 'zurück an den Halter', vermittelt: 'vermittelt', tierheim: 'dauerhaft im Tierheim', pflegestelle: 'bleibt in der Pflegestelle', verstorben: 'verstorben', sonstiges: 'sonstiges' };

/** Nachsorge: Verbleib des Hundes eintragen (Regionalleitung oder Team) – je Hund */
function verbleibSetzen_(d, s) {
  var a = anfrageHolen_(d.id);
  if (!(leitetRegion_(s, a.region) || imTeam_(a, s.mitgliedId))) throw fehler_('Den Verbleib tragen die Regionalleitung oder das Team ein', 403);
  var j0 = details_(a), nr = hundNr_(j0, d.hund);
  if (!VERBLEIB[d.art]) throw fehler_('Bitte den Verbleib wählen', 400);
  var notiz = txtFeld_(d.notiz, 300);
  mitSperre_(function () {
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
      var j = details_(r); j.verbleib = j.verbleib || {};
      j.verbleib[nr] = { art: d.art, notiz: notiz, von: s.name, am: jetzt_() };
      r.json = JSON.stringify(j); r.geaendert = txt_(jetzt_()); return r;
    });
    verlauf_(a.id, s, (hundZahl_(j0) > 1 ? 'Hund ' + nr + ' – ' : '') + 'Verbleib: ' + VERBLEIB[d.art], '', notiz);
  });
  return anfrageDetail_({ id: d.id }, s);
}

/** Alle 5 Minuten (ab 8 Uhr): Frist der Endlösung naht – Regionalleitung einen Tag vorher und am Fristtag erinnern, bis der Verbleib eingetragen ist */
function nachsorgeErinnern_() {
  var jetzt = new Date();
  if (Number(Utilities.formatDate(jetzt, TZ, 'H')) < 8) return;
  var heute = Utilities.formatDate(jetzt, TZ, 'yyyy-MM-dd');
  var morgen = Utilities.formatDate(new Date(jetzt.getTime() + 864e5), TZ, 'yyyy-MM-dd');
  zeilen_('Anfragen').forEach(function (a) {
    if (a.status === 'verworfen' || String(a.anonymisiert) === 'true') return;
    var j = details_(a);
    alleProtokolle_(j).forEach(function (x) {
      var frist = x.p.fristBis;
      if (!frist || (j.verbleib || {})[x.nr]) return;
      var stufe = frist <= heute ? 2 : frist === morgen ? 1 : 0;
      if (!stufe || (j.nachsorge || {})[x.nr + '_' + stufe]) return;
      jsonSetzen_(a.id, function (y) { y.nachsorge = y.nachsorge || {}; y.nachsorge[x.nr + '_' + stufe] = jetzt_(); if (stufe === 2) y.nachsorge[x.nr + '_1'] = y.nachsorge[x.nr + '_1'] || jetzt_(); });
      var hund = hundZahl_(j) > 1 ? ' (Hund ' + x.nr + ')' : '';
      pushAnLeitung_([a.region], (stufe === 2 ? 'Frist abgelaufen: ' : 'Frist morgen: ') + a.nummer + hund,
        'Endlösung bei ' + x.p.uebernehmer + ' bis ' + frist + ' – bitte den Verbleib des Hundes eintragen.', '#/anfragen/' + a.id);
    });
  });
}

/** Folgefall: ein beendeter Fall wird nicht wieder geöffnet, sondern es entsteht ein neuer Fall mit Verweis auf den alten */
function folgefallAnlegen_(d, s) {
  var a = anfrageHolen_(d.id);
  if (!darfSehen_(a, s)) throw fehler_('Keine Berechtigung für diese Anfrage', 403);
  if (['abgeschlossen', 'abgebrochen'].indexOf(a.status) < 0) throw fehler_('Ein Folgefall ist nur bei beendeten Fällen möglich', 409);
  if (!(leitetRegion_(s, a.region) || imTeam_(a, s.mitgliedId) || a.erstelltVon === s.mitgliedId)) throw fehler_('Keine Berechtigung', 403);
  var alt = details_(a);
  if (alt.nachfolger) throw fehler_('Es gibt schon den Folgefall ' + alt.nachfolger.nummer, 409);
  var daten = JSON.parse(JSON.stringify({ beschreibung: alt.beschreibung, vorfall: alt.vorfall, hund: alt.hund, adresse: alt.adresse, auftraggeber: alt.auftraggeber,
    kosten: alt.kosten && alt.kosten.akzeptiert ? { akzeptiert: true, zeit: alt.kosten.zeit, prognose: alt.kosten.prognose, saetze: alt.kosten.saetze } : undefined,
    beauftragung: alt.beauftragung, behoerde: alt.behoerde }));
  daten.vorgaenger = { id: a.id, nummer: a.nummer };
  var grund = txtFeld_(d.grund, 300);
  if (grund) daten.vorfall = ('Folgefall zu ' + a.nummer + ': ' + grund + (daten.vorfall ? '\n\n' + daten.vorfall : '')).slice(0, 2000);
  var leitung = leitetRegion_(s, a.region);
  if (leitung) daten.bestaetigt = { von: s.name, am: jetzt_() };
  if (leitung && helferBenoetigt_(a)) daten.helferBenoetigt = helferBenoetigt_(a);
  var erg = anfrageSpeichern_(daten, a.dringlichkeit, a.quelle, leitung ? 'offen' : 'ungeprueft', s, []);
  mitSperre_(function () {
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) { var j = details_(r); j.nachfolger = { id: erg.id, nummer: erg.nummer }; r.json = JSON.stringify(j); return r; });
    // die neue Region gilt wie beim Original (falls von Hand zugeordnet)
    if (a.region && a.region !== erg.region) aktualisiereZeile_('Anfragen', 'id', erg.id, function (r) { r.region = a.region; return r; });
    verlauf_(a.id, s, 'Folgefall angelegt: ' + erg.nummer, '', grund);
    verlauf_(erg.id, s, 'Folgefall zu ' + a.nummer, '', grund);
  });
  var neu = anfrageHolen_(erg.id);
  if (leitung) sosPush_(neu, 'neu', s.mitgliedId);
  else meldungPushAnLeitung_({ id: neu.id, nummer: neu.nummer, region: neu.region }, daten);
  return { id: erg.id, nummer: erg.nummer, status: neu.status };
}

/** Regionalleitung ändert die benötigte Helferzahl (1–5) */
function helferBenoetigtSetzen_(d, s) {
  var a = anfrageHolen_(d.id);
  if (!leitetRegion_(s, a.region)) throw fehler_('Nur die Regionalleitung kann die Helferzahl festlegen', 403);
  if (STATUS_ENDE.indexOf(a.status) >= 0) throw fehler_('Der Fall ist bereits beendet', 409);
  var n = helferZahlPruefen_(d.anzahl);
  if (!n) throw fehler_('Bitte 1 bis 5 Helfer angeben', 400);
  mitSperre_(function () {
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
      var j = details_(r); j.helferBenoetigt = n; delete j.nachgefragtAm; r.json = JSON.stringify(j); r.geaendert = txt_(jetzt_()); return r;
    });
    verlauf_(a.id, s, 'Benötigte Helfer: ' + n, '', '');
  });
  return anfrageDetail_({ id: d.id }, s);
}

/** Behörde bittet um Abbruch eines laufenden Einsatzes – P1 oder die Regionalleitung bestätigen */
function abbruchAnfragen_(d, s) {
  var a = anfrageHolen_(d.id);
  if (s.rolle !== 'behoerde' || !gleicheBehoerde_(a, s)) throw fehler_('Keine Berechtigung', 403);
  if (LAUFEND.indexOf(a.status) < 0) throw fehler_('Der Einsatz läuft nicht – bitte direkt zurückziehen', 409);
  var grund = txtFeld_(d.grund, 300);
  mitSperre_(function () {
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
      var j = details_(r); j.abbruchAnfrage = { von: s.name, am: jetzt_(), grund: grund }; r.json = JSON.stringify(j); r.geaendert = txt_(jetzt_()); return r;
    });
    verlauf_(a.id, s, 'Behörde bittet um Abbruch', '', grund);
  });
  var titel = a.nummer + ': Behörde bittet um Abbruch', text = (s.organisation || s.name) + (grund ? ' – ' + grund : '') + '. Bitte bestätigen.';
  pushSenden_('status', titel, text, '#/anfragen/' + a.id, null, [a.uebernommenVon].filter(Boolean));
  pushAnLeitung_([a.region], titel, text, '#/anfragen/' + a.id);
  return anfrageDetail_({ id: d.id }, s);
}

function anfrageBestaetigen_(d, s) {
  var a = anfrageHolen_(d.id);
  if (!leitetRegion_(s, a.region)) throw fehler_('Nur die Regionalleitung kann bestätigen', 403);
  if (istBestaetigt_(a, details_(a))) return anfrageDetail_({ id: d.id }, s);
  if (['offen'].concat(LAUFEND).indexOf(a.status) < 0) throw fehler_('Diese Anfrage kann nicht mehr bestätigt werden', 400);
  mitSperre_(function () {
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
      var j = details_(r); j.bestaetigt = { von: s.name, am: jetzt_() }; r.json = JSON.stringify(j); r.geaendert = txt_(jetzt_()); return r;
    });
    verlauf_(a.id, s, 'Als Auftrag bestätigt', '', '');
  });
  protokoll_(s, 'als Auftrag bestätigt', a.id);
  return anfrageDetail_({ id: d.id }, s);
}

function protokollSpeichern_(d, s) {
  var a = anfrageHolen_(d.id);
  if (!darfBearbeiten_(a, s) || s.rolle === 'behoerde' || istAufnahme_(s.rolle)) throw fehler_('Keine Berechtigung', 403);
  var p = d.protokoll || {};
  var datum = function (x) { var t = String(x || '').slice(0, 16); return /^\d{4}-\d{2}-\d{2}/.test(t) ? t : ''; };
  var pr = {
    uebernehmer: txtFeld_(p.uebernehmer, 120), uebernehmerArt: ['helfer', 'pflegestelle', 'tierheim'].indexOf(p.uebernehmerArt) >= 0 ? p.uebernehmerArt : 'helfer',
    uebernehmerTelefon: txtFeld_(p.uebernehmerTelefon, 40), uebernehmerAdresse: txtFeld_(p.uebernehmerAdresse, 160),
    uebergebenVon: txtFeld_(p.uebergebenVon, 120), zeitpunkt: datum(p.zeitpunkt), fristBis: datum(p.fristBis).slice(0, 10),
    typ: txtFeld_(p.typ, 120), geschlecht: txtFeld_(p.geschlecht, 30), alter: txtFeld_(p.alter, 30), chip: txtFeld_(p.chip, 40),
    zustand: txtFeld_(p.zustand, 400), verletzungen: txtFeld_(p.verletzungen, 300), verhalten: txtFeld_(p.verhalten, 300),
    mitgegeben: txtFeld_(p.mitgegeben, 200), bemerkung: txtFeld_(p.bemerkung, 400),
  };
  if (!pr.uebernehmer) throw fehler_('Bitte angeben, wer den Hund übernimmt', 400);
  if (!pr.fristBis) throw fehler_('Bitte eine Frist für die Endlösung angeben', 400);
  pr.erstelltVon = s.name; pr.erstelltAm = jetzt_();
  var nr = hundNr_(details_(a), d.hund);
  var mehrere = hundZahl_(details_(a)) > 1;
  pr.hund = nr;
  mitSperre_(function () {
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
      var j = details_(r);
      if (nr === 1) j.protokoll = pr; else { j.weitereProtokolle = j.weitereProtokolle || {}; j.weitereProtokolle[nr] = pr; }
      // neue Frist: Nachsorge-Erinnerungen für diesen Hund neu starten
      if (j.nachsorge) { delete j.nachsorge[nr + '_1']; delete j.nachsorge[nr + '_2']; }
      r.json = JSON.stringify(j); r.geaendert = txt_(jetzt_()); return r;
    });
    verlauf_(a.id, s, (mehrere ? 'Hund ' + nr + ' – ' : '') + 'Übernahmeprotokoll: ' + pr.uebernehmer + ' bis ' + pr.fristBis, '', '');
  });
  return anfrageDetail_({ id: d.id }, s);
}

// ---------------------------------------------------------------------
// Kosten: Prognose bei der Meldung, Abrechnung und Rechnung nach dem Einsatz
// ---------------------------------------------------------------------
function rund2_(x) { return Math.round(x * 100) / 100; }

function kostenSaetze_(e) {
  return { stunde: Number(e.kostenStunde) || 0, km: Number(e.kostenKm) || 0, pauschale: Number(e.kostenPauschale) || 0, mwst: Number(e.rechnungMwst) || 0 };
}

/** Grobe Spanne: Helfer × (Stunden × Satz + Fahrt hin und zurück + Pauschale) */
function kostenPrognose_(e) {
  var k = kostenSaetze_(e);
  var fahrt = 2 * (Number(e.kostenKmSchaetzung) || 0) * k.km + k.pauschale;
  var von = (Number(e.kostenHelferMin) || 1) * ((Number(e.kostenStundenMin) || 1) * k.stunde + fahrt);
  var bis = (Number(e.kostenHelferMax) || 1) * ((Number(e.kostenStundenMax) || 1) * k.stunde + fahrt);
  return { von: Math.round(von), bis: Math.round(bis) };
}

/** Melder bestätigt vor dem Absenden, dass der Einsatz kostenpflichtig ist */
function kostenBestaetigung_(d) {
  var e = einstellungenLesen_();
  if (e.kostenAktiv === false) return undefined;
  if (d.kostenAkzeptiert !== true) throw fehler_('Bitte bestätigen, dass Sie die Informationen zu den Kosten gelesen haben', 400);
  return { akzeptiert: true, zeit: jetzt_(), prognose: kostenPrognose_(e), saetze: kostenSaetze_(e) };
}

var KOSTEN_ANGABE_STATUS = ['abgeschlossen', 'abgebrochen'];

/** Nach Abschluss: jeder Helfer trägt seine Einsatzzeit, km (hin und zurück) und Stauzeit selbst ein */
function kostenAngabe_(d, s) {
  mitSperre_(function () {
    var a = anfrageHolen_(d.id);
    if (!imTeam_(a, s.mitgliedId)) throw fehler_('Eintragen kann nur, wer im Einsatz-Team war', 403);
    if (KOSTEN_ANGABE_STATUS.indexOf(a.status) < 0) throw fehler_('Zeit und km werden nach Abschluss des Einsatzes eingetragen', 409);
    var zahl = function (v, max) { return Math.max(0, Math.min(max, rund2_(Number(String(v === undefined ? 0 : v).replace(',', '.')) || 0))); };
    var angabe = { stunden: zahl(d.stunden, 48), km: zahl(d.km, 3000), stauMin: Math.round(zahl(d.stauMin, 600)), start: txtFeld_(d.start, 80), zeit: jetzt_(), name: s.name };
    if (!angabe.stunden) throw fehler_('Bitte die Einsatzzeit in Stunden angeben', 400);
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
      var j = details_(r);
      j.kosten = j.kosten || {};
      j.kosten.angaben = j.kosten.angaben || {};
      j.kosten.angaben[s.mitgliedId] = angabe;
      r.json = JSON.stringify(j);
      return r;
    });
  });
  return anfrageDetail_({ id: d.id }, s);
}

var RECHNUNG_AN = ['auftraggeber', 'halter', 'gemeinde', 'sonstige'];

/** Rechnungsempfänger: bei Behördenaufträgen immer die Behörde, sonst wie von der Leitung festgelegt (Standard: Auftraggeber) */
function rechnungEmpfaenger_(a, j) {
  var ag = j.auftraggeber || {};
  var fest = a.quelle !== 'behoerde' && j.rechnungAn;
  if (fest && fest.art === 'halter') {
    var ad = j.adresse || {};
    return { art: 'halter', name: fest.name || ad.halter || '', zuHaenden: '', organisation: '', strasse: fest.strasse || ad.strasse || '', plz: fest.plz || ad.plz || '', ort: fest.ort || ad.ort || '', email: fest.email || ad.halterEmail || '' };
  }
  if (fest && fest.art !== 'auftraggeber') {
    return { art: fest.art, name: fest.name || '', zuHaenden: fest.zuHaenden || '', organisation: '', aktenzeichen: fest.aktenzeichen || '', strasse: fest.strasse || '', plz: fest.plz || '', ort: fest.ort || '', email: fest.email || '' };
  }
  if (a.quelle === 'behoerde') {
    return { art: 'behoerde', name: j.behoerde || ag.organisation || ag.name || '', zuHaenden: ag.ansprechpartner || ag.name || '', aktenzeichen: ag.aktenzeichen || '',
      strasse: ag.strasse || '', plz: ag.plz || '', ort: ag.ort || '' };
  }
  return { art: 'auftraggeber', name: ag.name || '', zuHaenden: '', organisation: ag.organisation || '', strasse: ag.strasse || '', plz: ag.plz || '', ort: ag.ort || '', email: ag.email || '' };
}

/** Leitung legt fest, an wen die Rechnung geht (z. B. bei Fundhunden: Halter, Gemeinde). Behördenaufträge: immer die Behörde. */
function rechnungEmpfaengerSetzen_(d, s) {
  var a = anfrageHolen_(d.id);
  if (!leitetRegion_(s, a.region)) throw fehler_('Den Rechnungsempfänger legt die Regionalleitung fest', 403);
  if (a.quelle === 'behoerde') throw fehler_('Bei Behördenaufträgen geht die Rechnung immer an die Behörde', 400);
  var art = RECHNUNG_AN.indexOf(d.art) >= 0 ? d.art : '';
  if (!art) throw fehler_('Bitte einen Rechnungsempfänger wählen', 400);
  var e = { art: art, name: txtFeld_(d.name, 100), zuHaenden: txtFeld_(d.zuHaenden, 80), aktenzeichen: txtFeld_(d.aktenzeichen, 60),
    strasse: txtFeld_(d.strasse, 100), plz: txtFeld_(d.plz, 5), ort: txtFeld_(d.ort, 60), email: txtFeld_(d.email, 80), von: s.name, am: jetzt_() };
  if (e.plz && !/^\d{5}$/.test(e.plz)) throw fehler_('Bitte eine gültige Postleitzahl angeben', 400);
  if ((art === 'gemeinde' || art === 'sonstige') && !e.name) throw fehler_('Bitte den Namen des Rechnungsempfängers angeben', 400);
  var namen = { auftraggeber: 'Auftraggeber', halter: 'Halter', gemeinde: 'Gemeinde/Behörde', sonstige: 'Sonstige' };
  mitSperre_(function () {
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
      var j = details_(r);
      if (art === 'auftraggeber') delete j.rechnungAn; else j.rechnungAn = e;
      // eine schon erstellte Rechnung bekommt den neuen Empfänger
      if (j.kosten && j.kosten.abrechnung) j.kosten.abrechnung.empfaenger = rechnungEmpfaenger_(a, j);
      r.json = JSON.stringify(j); r.geaendert = txt_(jetzt_()); return r;
    });
    verlauf_(a.id, s, 'Rechnungsempfänger: ' + namen[art] + (e.name ? ' – ' + e.name : ''), '', '');
  });
  return anfrageDetail_({ id: d.id }, s);
}

/** Abrechnung nach dem Einsatz: je Helfer Stunden, gefahrene km (hin und zurück) und Stauzeit */
function kostenAbrechnen_(d, s) {
  var e = einstellungenLesen_();
  var a0 = anfrageHolen_(d.id);
  if (leitetRegion_(s, a0.region)) aufgabeSichern_(a0, s, 'abrechnung');
  mitSperre_(function () {
    var a = anfrageHolen_(d.id);
    if (!leitetRegion_(s, a.region)) throw fehler_('Abrechnen darf die Regionalleitung', 403);
    if (KOSTEN_ANGABE_STATUS.indexOf(a.status) < 0) throw fehler_('Abrechnen ist erst nach Abschluss des Einsatzes möglich', 409);
    var k = kostenSaetze_(e);
    var zahl = function (v, max) { return Math.max(0, Math.min(max, rund2_(Number(String(v === undefined ? 0 : v).replace(',', '.')) || 0))); };
    var posten = (Array.isArray(d.helfer) ? d.helfer : []).slice(0, 20).map(function (h) {
      var p = { id: txtFeld_(h && h.id, 20), name: txtFeld_(h && h.name, 80), stunden: zahl(h && h.stunden, 48), km: zahl(h && h.km, 3000), stauMin: Math.round(zahl(h && h.stauMin, 600)),
        start: txtFeld_(h && h.start, 80) };
      p.betrag = rund2_(p.stunden * k.stunde + p.stauMin / 60 * k.stunde + p.km * k.km + k.pauschale);
      return p;
    }).filter(function (p) { return p.name; });
    if (!posten.length) throw fehler_('Bitte mindestens einen Helfer abrechnen', 400);
    var netto = rund2_(posten.reduce(function (n, p) { return n + p.betrag; }, 0));
    var mwst = rund2_(netto * k.mwst / 100);
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
      var j = details_(r);
      var alt = (j.kosten || {}).abrechnung;
      j.kosten = j.kosten || {};
      j.kosten.abrechnung = {
        nummer: 'R-' + String(a.nummer).replace(/^SOS-/, ''), datum: alt ? alt.datum : jetzt_(), geaendert: jetzt_(),
        posten: posten, saetze: k, netto: netto, mwst: mwst, brutto: rund2_(netto + mwst), notiz: txtFeld_(d.notiz, 500), erstelltVon: s.name,
        absender: String(e.rechnungAbsender || ''), fuss: String(e.rechnungFuss || ''), netzwerk: e.netzwerkName,
        empfaenger: rechnungEmpfaenger_(a, j),
      };
      r.json = JSON.stringify(j);
      r.geaendert = txt_(jetzt_());
      return r;
    });
    verlauf_(a.id, s, 'Abrechnung erstellt: ' + rund2_(netto + mwst).toFixed(2).replace('.', ',') + ' €', '', '');
  });
  return anfrageDetail_({ id: d.id }, s);
}

// ---------------------------------------------------------------------
// Live-Standorte im Einsatz: Helfer schalten „Standort teilen“ im Fall ein. Gespeichert wird nur der letzte
// Punkt je Person; sichtbar für Team, Regionalleitung und Admins. Gelöscht beim Abschluss des Falls, beim
// Verlassen des Teams, beim Ausschalten und spätestens nach STANDORT_MAX_STUNDEN.
// ---------------------------------------------------------------------
var STANDORT_AKTIV = LAUFEND;
var STANDORT_MAX_STUNDEN = 12;
var STANDORT_MIN_ABSTAND_S = 10;

function standorteLoeschen_(pruef) {
  if (!_ss) _ss = SpreadsheetApp.openById(prop_('SHEET_ID', true));
  if (!_ss.getSheetByName('Standorte')) return;
  loescheZeilen_('Standorte', pruef);
}

function standortSenden_(d, s) {
  var lat = Number(d.lat), lon = Number(d.lon);
  if (!(lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) || (!lat && !lon)) throw fehler_('Ungültiger Standort', 400);
  var cache = CacheService.getScriptCache(), sperre = 'stand_' + s.mitgliedId + '_' + d.id;
  if (cache.get(sperre)) return { ok: true, gedrosselt: true };
  var a = anfrageHolen_(d.id);
  if (!imTeam_(a, s.mitgliedId)) throw fehler_('Standort teilen kann nur, wer im Einsatz-Team ist', 403);
  if (STANDORT_AKTIV.indexOf(a.status) < 0) throw fehler_('Der Einsatz ist nicht mehr aktiv', 409);
  var schluessel = a.id + '|' + s.mitgliedId;
  var werte = [schluessel, a.id, s.mitgliedId, s.name, Math.round(lat * 1e5) / 1e5, Math.round(lon * 1e5) / 1e5,
    Math.round(Math.min(99999, Number(d.genau) || 0)), txt_(jetzt_())];
  mitSperre_(function () {
    var da = aktualisiereZeile_('Standorte', 'schluessel', schluessel, function (r) {
      r.name = werte[3]; r.lat = werte[4]; r.lon = werte[5]; r.genau = werte[6]; r.zeit = werte[7]; return r;
    });
    if (!da) zeileAnhaengen_('Standorte', werte);
  });
  cache.put(sperre, '1', STANDORT_MIN_ABSTAND_S);
  return { ok: true };
}

function standortBeenden_(d, s) {
  mitSperre_(function () {
    standorteLoeschen_(function (r) { return r.anfrageId === d.id && r.mitgliedId === s.mitgliedId; });
  });
  return { ok: true };
}

/** Standorte eines Falls: für Team, Regionalleitung der Region und Admins */
function standorte_(d, s) {
  var a = anfrageHolen_(d.id);
  if (!(imTeam_(a, s.mitgliedId) || leitetRegion_(s, a.region))) throw fehler_('Keine Berechtigung', 403);
  if (STANDORT_AKTIV.indexOf(a.status) < 0) return [];
  if (!_ss) _ss = SpreadsheetApp.openById(prop_('SHEET_ID', true));
  if (!_ss.getSheetByName('Standorte')) return [];
  var rollen = (details_(a).einsatz || {}).rollen || {};
  var grenze = Date.now() - STANDORT_MAX_STUNDEN * 3600000;
  return zeilen_('Standorte').filter(function (r) {
    return r.anfrageId === a.id && imTeam_(a, r.mitgliedId) && new Date(zelle_(r.zeit)).getTime() > grenze;
  }).map(function (r) {
    return { mitgliedId: r.mitgliedId, name: r.name, lat: Number(r.lat), lon: Number(r.lon), genau: Number(r.genau) || 0,
      zeit: zelle_(r.zeit), rolle: rollen[r.mitgliedId] || '', ich: r.mitgliedId === s.mitgliedId };
  });
}

/** Alle 5 Minuten: Standorte beendeter Fälle, ausgeschiedener Helfer und zu alte Punkte löschen */
function standorteAufraeumen_() {
  if (!_ss) _ss = SpreadsheetApp.openById(prop_('SHEET_ID', true));
  if (!_ss.getSheetByName('Standorte')) return;
  var liste = zeilen_('Standorte');
  if (!liste.length) return;
  var anfragen = {};
  zeilen_('Anfragen').forEach(function (a) { anfragen[a.id] = a; });
  var grenze = Date.now() - STANDORT_MAX_STUNDEN * 3600000;
  mitSperre_(function () {
    standorteLoeschen_(function (r) {
      var a = anfragen[r.anfrageId];
      return !a || STANDORT_AKTIV.indexOf(a.status) < 0 || !imTeam_(a, r.mitgliedId) || !(new Date(zelle_(r.zeit)).getTime() > grenze);
    });
  });
}

// ---------------------------------------------------------------------
// Stand der Bearbeitung für den Auftraggeber: persönlicher Link mit geheimem Schlüssel, ohne Konto.
// Zeigt Status, Verlauf (ohne Namen und Notizen), Kostenschätzung und Rechnung – Helfer bleiben anonym.
// ---------------------------------------------------------------------
var STATUS_TEXT_AUFTRAGGEBER = {
  ungeprueft: 'Meldung eingegangen – wird geprüft',
  angebot: 'Geprüft – bitte bestätigen Sie das Angebot',
  offen: 'Freigegeben – Helfer in der Nähe sind informiert',
  uebernommen: 'Ein Einsatz-Team hat den Fall übernommen',
  vor_ort: 'Das Einsatz-Team ist vor Ort',
  falle: 'Eine Falle ist gestellt – das Team kontrolliert sie regelmäßig',
  gesichert: 'Der Hund ist gesichert',
  abgeschlossen: 'Einsatz abgeschlossen',
  abgebrochen: 'Einsatz abgebrochen',
  verworfen: 'Meldung geprüft – sie wird nicht weiterverfolgt',
};

function statusTokenNeu_() { return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 32); }

function fallStatus_(d) {
  var a = anfrageZuToken_(d.token);
  var j = details_(a), ad = j.adresse || {};
  var verlauf = zeilen_('Verlauf').filter(function (v) { return v.anfrageId === a.id && v.status; })
    .sort(function (x, y) { return String(zelle_(x.zeit)).localeCompare(String(zelle_(y.zeit))); })
    .map(function (v) { return { zeit: zelle_(v.zeit), status: v.status, text: STATUS_TEXT_AUFTRAGGEBER[v.status] || STATUS_NAME[v.status] || v.status }; })
    .filter(function (v, i, l) { return i === 0 || v.status !== l[i - 1].status; });
  var ab = j.kosten && j.kosten.abrechnung;
  var rollen = (j.einsatz || {}).rollen || {};
  var anonym = String(a.anonymisiert) === 'true';
  return {
    nummer: a.nummer, status: a.status,
    statusText: (j.angebot && j.angebot.abgelehnt && a.status === 'abgebrochen') ? 'Angebot abgelehnt – es findet kein Einsatz statt'
      : (j.angebot && j.angebot.verfallen && a.status === 'abgebrochen') ? 'Angebot nicht angenommen – es findet kein Einsatz statt'
      : (a.status === 'offen' && a.eskaliertAm) ? 'Freigegeben – wir suchen noch Helfer'
      : (STATUS_TEXT_AUFTRAGGEBER[a.status] || STATUS_NAME[a.status]), erstellt: zelle_(a.erstellt),
    ende: STATUS_ENDE.indexOf(a.status) >= 0, anonymisiert: anonym,
    beschreibung: anonym ? '' : String(j.beschreibung || '').slice(0, 300), ort: [ad.plz, ad.ort].filter(Boolean).join(' '),
    verlauf: verlauf,
    angebot: j.angebot ? {
      kategorie: j.angebot.kategorie, von: j.angebot.von, bis: j.angebot.bis, saetze: j.angebot.saetze, erstellt: j.angebot.erstellt,
      angenommen: j.angebot.angenommen || '', wie: j.angebot.wie || '', abgelehnt: j.angebot.abgelehnt || '', offen: a.status === 'angebot',
    } : null,
    kosten: j.kosten ? { prognose: j.kosten.prognose || null, akzeptiert: !!j.kosten.akzeptiert } : null,
    // geht die Rechnung an jemand anderen (z. B. Halter oder Gemeinde), sieht der Melder sie nicht
    rechnungAnAndere: !!ab && !!ab.empfaenger && ['auftraggeber', 'behoerde'].indexOf(ab.empfaenger.art) < 0,
    rechnung: ab && !(ab.empfaenger && ['auftraggeber', 'behoerde'].indexOf(ab.empfaenger.art) < 0) ? {
      nummer: ab.nummer, datum: ab.datum, netto: ab.netto, mwst: ab.mwst, brutto: ab.brutto, saetze: ab.saetze, notiz: ab.notiz,
      absender: ab.absender, fuss: ab.fuss, netzwerk: ab.netzwerk,
      empfaenger: anonym ? {} : { name: (j.auftraggeber || {}).name || '', organisation: (j.auftraggeber || {}).organisation || '' },
      posten: ab.posten.map(function (p, i) { return { name: rollen[p.id] || 'Einsatzkraft ' + (i + 1), stunden: p.stunden, km: p.km, stauMin: p.stauMin, betrag: p.betrag }; }),
    } : null,
  };
}

/** Link für den Auftraggeber anzeigen (Team, Regionalleitung); ältere Fälle bekommen ihn hier nachträglich */
function statusLink_(d, s) {
  var a = anfrageHolen_(d.id);
  if (!darfBearbeiten_(a, s) || istAufnahme_(s.rolle)) throw fehler_('Keine Berechtigung', 403);
  var token = details_(a).statusToken;
  if (!token) {
    token = statusTokenNeu_();
    mitSperre_(function () {
      aktualisiereZeile_('Anfragen', 'id', a.id, function (r) { var j = details_(r); if (!j.statusToken) j.statusToken = token; else token = j.statusToken; r.json = JSON.stringify(j); return r; });
    });
  }
  return { token: token };
}

/** Weitere Fotos nachreichen, z. B. eine Skizze oder ein Foto als Lageplan (Team und Regionalleitung) */
var FOTO_MAX_GESAMT = 10;
function fotosDazu_(d, s) {
  var a = anfrageHolen_(d.id);
  if (!darfBearbeiten_(a, s)) throw fehler_('Keine Berechtigung', 403);
  var vorher = (details_(a).fotos || []).length;
  var neu = fotosPruefen_(d.fotos);
  if (!neu.length) throw fehler_('Bitte ein Foto auswählen', 400);
  if (vorher + neu.length > FOTO_MAX_GESAMT) throw fehler_('Höchstens ' + FOTO_MAX_GESAMT + ' Fotos je Anfrage', 400);
  var ids = fotosSpeichern_(neu, a.id + '-n' + Date.now());
  mitSperre_(function () {
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
      var j = details_(r);
      j.fotos = (j.fotos || []).concat(ids);
      r.json = JSON.stringify(j);
      r.geaendert = txt_(jetzt_());
      return r;
    });
    verlauf_(a.id, s, ids.length === 1 ? 'Foto hinzugefügt' : ids.length + ' Fotos hinzugefügt', '', d.notiz);
  });
  return anfrageDetail_({ id: d.id }, s);
}

var STATUS_SETZBAR = ['vor_ort', 'falle', 'gesichert', 'abgeschlossen', 'abgebrochen'];

/** Status ändern und/oder Notiz zum Verlauf hinzufügen */
function anfrageStatus_(d, s) {
  var neu = d.status || '';
  var a = anfrageHolen_(d.id);
  if (!darfBearbeiten_(a, s)) throw fehler_('Keine Berechtigung', 403);
  if (neu && STATUS_SETZBAR.indexOf(neu) < 0) throw fehler_('Ungültiger Status', 400);
  if (s.rolle === 'behoerde' && neu && neu !== 'abgebrochen' && !leitetRegion_(s, a.region)) throw fehler_('Behörden können eine Anfrage nur zurückziehen', 403);
  if (s.rolle === 'behoerde' && neu === 'abgebrochen' && ['ungeprueft', 'angebot', 'offen'].indexOf(a.status) < 0) {
    throw fehler_('Der Einsatz läuft bereits – bitte den Abbruch beim Team anfragen', 409);
  }
  var unvollstaendig = (neu === 'vor_ort' || neu === 'falle') && a.status === 'uebernommen' && helferBenoetigt_(a) && teamGroesse_(a) < helferBenoetigt_(a);
  var intervall = Math.max(1, Math.min(48, Math.round(Number(d.intervallStd) || 4)));
  if (neu && STATUS_ENDE.indexOf(a.status) >= 0) throw fehler_('Die Anfrage ist bereits beendet', 409);
  if ((neu === 'vor_ort' || neu === 'falle' || neu === 'gesichert') && LAUFEND.indexOf(a.status) < 0) {
    throw fehler_('Bitte die Anfrage zuerst übernehmen', 409);
  }
  if (!neu && !String(d.notiz || '').trim()) throw fehler_('Bitte eine Notiz eingeben', 400);
  mitSperre_(function () {
    aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
      if (neu) r.status = neu;
      // Falle gestellt: Kontrollintervall (Stunden), Erinnerung an das Team; beim Verlassen des Standes endet die Falle
      if (neu === 'falle' && a.status !== 'falle') {
        var jf = details_(r);
        jf.falle = { gestelltAm: jetzt_(), von: s.name, intervallStd: intervall, letzteKontrolle: jetzt_(), kontrollen: [] };
        r.json = JSON.stringify(jf);
      } else if (neu && neu !== 'falle' && a.status === 'falle') {
        var je = details_(r);
        if (je.falle) je.falle.endeAm = jetzt_();
        r.json = JSON.stringify(je);
      }
      if (neu && STATUS_ENDE.indexOf(neu) >= 0) {
        r.abgeschlossenAm = txt_(jetzt_());
        var j = details_(r);
        // Abschlussbericht: Notiz beim Abschluss – sieht auch die Behörde
        if (String(d.notiz || '').trim()) j.abschluss = { text: txtFeld_(d.notiz, 2000), von: s.name, am: jetzt_(), status: neu };
        delete j.rueckgabe;
        r.json = JSON.stringify(j);
      }
      r.geaendert = txt_(jetzt_());
      return r;
    });
    verlauf_(a.id, s, neu ? 'Status: ' + STATUS_NAME[neu] + (neu === 'falle' && a.status !== 'falle' ? ' (Kontrolle alle ' + intervall + ' Std.)' : '') : 'Notiz', neu, d.notiz);
    if (unvollstaendig) verlauf_(a.id, s, 'Start mit unvollständigem Team (' + teamGroesse_(a) + ' von ' + helferBenoetigt_(a) + ')', '', '');
    if (neu && STATUS_ENDE.indexOf(neu) >= 0) standorteLoeschen_(function (r) { return r.anfrageId === a.id; });
  });
  protokoll_(s, neu ? 'Status ' + neu : 'Notiz', a.id);
  if (neu) {
    var a2 = anfrageHolen_(a.id);
    var beteiligte = [a2.erstelltVon, a2.uebernommenVon].concat(helferListe_(a2).map(function (h) { return h.id; }))
      .filter(function (x) { return x && x !== s.mitgliedId; });
    if (beteiligte.length) {
      pushSenden_('status', a2.nummer + ': ' + STATUS_NAME[neu], s.name + (d.notiz ? ': ' + String(d.notiz).slice(0, 120) : ''), '#/anfragen/' + a2.id, null, beteiligte);
    }
    if (unvollstaendig) {
      pushAnLeitung_([a2.region], a2.nummer + ': Start mit unvollständigem Team', s.name + ' ist mit ' + teamGroesse_(a2) + ' von ' + helferBenoetigt_(a2) + ' Helfern vor Ort.', '#/anfragen/' + a2.id, s.mitgliedId);
    }
    // Einsatz beendet: jeder Helfer im Team soll seine Zeit und km eintragen
    if (KOSTEN_ANGABE_STATUS.indexOf(neu) >= 0) {
      var team = [a2.uebernommenVon].concat(helferListe_(a2).map(function (h) { return h.id; })).filter(Boolean);
      if (team.length) pushSenden_('status', a2.nummer + ': Zeit und km eintragen', 'Bitte trage deine Einsatzzeit und die gefahrenen Kilometer für die Abrechnung ein.', '#/anfragen/' + a2.id, null, team);
    }
  }
  return anfrageDetail_({ id: a.id }, s);
}

/** Export für Behörden, Regionalleiter und Admins (alle sichtbaren Anfragen im Zeitraum) */
function export_(d, s) {
  if (!(istLeitung_(s) || s.rolle === 'behoerde')) throw fehler_('Export nur für Behörden, Regionalleiter und Admins', 403);
  var von = String(d.von || '0000'), bis = String(d.bis || '9999') + 'T99';
  var zeilen = zeilen_('Anfragen').filter(function (a) { return darfSehen_(a, s); }).filter(function (a) {
    var e = zelle_(a.erstellt);
    return e >= von && e <= bis;
  }).map(function (a) {
    var k = anfrageKurz_(a, s), dt = details_(a);
    return {
      nummer: k.nummer, erstellt: k.erstellt, region: k.regionName, status: STATUS_NAME[k.status] || k.status, dringlichkeit: k.dringlichkeit,
      quelle: k.quelle, beschreibung: k.beschreibung, hund: k.hund, alter: (dt.hund || {}).alter || '', ort: k.ort,
      strasse: (dt.adresse || {}).strasse || '',
      halter: [(dt.adresse || {}).halter, (dt.adresse || {}).halterTelefon, (dt.adresse || {}).halterEmail].filter(Boolean).join(', '),
      auftraggeber: [(dt.auftraggeber || {}).name, (dt.auftraggeber || {}).organisation, (dt.auftraggeber || {}).strasse,
        [(dt.auftraggeber || {}).plz, (dt.auftraggeber || {}).ort].filter(Boolean).join(' '), (dt.auftraggeber || {}).istHalter ? 'Hundehalter' : ''].filter(Boolean).join(', '),
      uebernommen: k.uebernommenName, helfer: k.helfer.map(function (h) { return h.name; }).join(', '),
      abgeschlossen: zelle_(a.abgeschlossenAm),
    };
  });
  protokoll_(s, 'Export ' + zeilen.length + ' Anfragen', '');
  return zeilen;
}

/** E-Mail an den Auftraggeber, wenn jemand die Anfrage übernimmt (falls eingeschaltet und E-Mail vorhanden) */
function auftraggeberInformieren_(a, s) {
  try {
    if (!einstellungenLesen_().auftraggeberMail) return;
    var dt = details_(a);
    var mail = (dt.auftraggeber || {}).email;
    if (!mail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) return;
    var name = einstellungenLesen_().netzwerkName;
    MailApp.sendEmail({
      to: mail,
      subject: name + ': Ihre Anfrage ' + a.nummer + ' wurde übernommen',
      body: 'Guten Tag ' + (dt.auftraggeber.name || '') + ',\n\nIhre Anfrage ' + a.nummer + ' (' + (dt.beschreibung || '') + ') wurde von '
        + (a.quelle === 'behoerde' ? 'unserem Einsatz-Team' : s.name) + ' übernommen. Wir melden uns bei Ihnen unter ' + (dt.auftraggeber.telefon || 'der angegebenen Nummer') + '.\n\n'
        + 'Viele Grüße\n' + name + '\n\n(Diese Nachricht wurde automatisch erstellt.)',
    });
  } catch (e) { console.warn('Mail an Auftraggeber fehlgeschlagen: ' + e); }
}

// =====================================================================
// Fotos (Google Drive, Ordner „SOS Hund – Fotos“, nicht öffentlich)
// =====================================================================

var FOTO_MAX = 5;
var FOTO_MAX_BYTES = 3 * 1024 * 1024;
var FOTO_TYPEN = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** Prüft die mitgeschickten Fotos ({mime, data: Base64}) und wandelt sie in Bytes */
function fotosPruefen_(fotos) {
  if (!fotos || !fotos.length) return [];
  if (fotos.length > FOTO_MAX) throw fehler_('Bitte höchstens ' + FOTO_MAX + ' Fotos anhängen', 400);
  return fotos.map(function (f) {
    var mime = String((f && f.mime) || '');
    if (!FOTO_TYPEN[mime]) throw fehler_('Fotos bitte als JPG, PNG oder WebP', 400);
    var bytes;
    try { bytes = Utilities.base64Decode(String(f.data || '')); } catch (e) { throw fehler_('Ein Foto ist beschädigt', 400); }
    if (!bytes.length || bytes.length > FOTO_MAX_BYTES) throw fehler_('Ein Foto ist zu groß (höchstens 3 MB)', 400);
    return { mime: mime, bytes: bytes };
  });
}

/*
 * Drive-Zugriff über die Drive-API (erweiterter Dienst „Drive“, v3) mit dem Scope drive.file:
 * Das Script sieht nur Ordner und Dateien, die es selbst angelegt hat – nicht das übrige Drive.
 */
function fotoOrdner_() {
  var id = prop_('FOTO_ORDNER_ID');
  if (id) {
    try {
      var f = Drive.Files.get(id, { fields: 'id,trashed' });
      if (f && !f.trashed) return f.id;
    } catch (e) { console.warn('Foto-Ordner nicht gefunden, lege neu an'); }
  }
  var ordner = Drive.Files.create({ name: 'SOS Hund – Fotos', mimeType: 'application/vnd.google-apps.folder' });
  PropertiesService.getScriptProperties().setProperty('FOTO_ORDNER_ID', ordner.id);
  return ordner.id;
}

function fotosSpeichern_(geprueft, name) {
  if (!geprueft.length) return [];
  var ordnerId = fotoOrdner_();
  return geprueft.map(function (f, i) {
    var dateiname = name + '-' + (i + 1) + '.' + FOTO_TYPEN[f.mime];
    var blob = Utilities.newBlob(f.bytes, f.mime, dateiname);
    return Drive.Files.create({ name: dateiname, mimeType: f.mime, parents: [ordnerId] }, blob, { fields: 'id' }).id;
  });
}

function fotoLaden_(fid) {
  var r = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fid) + '?alt=media', {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true,
  });
  if (r.getResponseCode() !== 200) throw new Error('Foto ' + fid + ': HTTP ' + r.getResponseCode());
  return r.getBlob();
}

/** Fotos einer Anfrage – nur für alle, die die Anfrage sehen dürfen */
function anfrageFotos_(d, s) {
  var a = anfrageHolen_(d.id);
  if (!darfSehen_(a, s)) throw fehler_('Keine Berechtigung für diese Anfrage', 403);
  var ids = details_(a).fotos || [];
  if (ids.length) protokoll_(s, 'Fotos angesehen', a.id);
  return ids.map(function (fid) {
    try {
      var b = fotoLaden_(fid);
      return { id: fid, mime: b.getContentType(), data: Utilities.base64Encode(b.getBytes()) };
    } catch (e) {
      return { id: fid, fehlt: true };
    }
  });
}

function fotosLoeschen_(ids) {
  (ids || []).forEach(function (fid) {
    try { Drive.Files.update({ trashed: true }, fid); } catch (e) { console.warn('Foto ' + fid + ' nicht gelöscht: ' + e); }
  });
}

// =====================================================================
// Eskalation & Anonymisierung (zeitgesteuert)
// =====================================================================

function eskalieren_() {
  var e = einstellungenLesen_();
  if (!e.eskalationAktiv) return 0;
  var regionen = regionenAlle_();
  var jetzt = Date.now();
  var anzahl = 0;
  zeilen_('Anfragen').forEach(function (a) {
    if (a.status !== 'offen' || a.eskaliertAm || !a.region) return;
    var minuten = a.dringlichkeit === 'akut' ? Number(e.eskalationAkutMin) || 10 : Number(e.eskalationMin) || 30;
    if (jetzt - new Date(offenSeit_(a)).getTime() < minuten * 60000) return;
    var r = regionen.filter(function (x) { return x.id === a.region; })[0];
    var nachbarn = r ? r.nachbarn.filter(function (n) { return regionen.some(function (x) { return x.id === n && x.aktiv; }); }) : [];
    mitSperre_(function () {
      aktualisiereZeile_('Anfragen', 'id', a.id, function (z) {
        if (z.status !== 'offen') return z;
        z.eskaliertAn = nachbarn.join(','); z.eskaliertAm = txt_(jetzt_()); return z;
      });
      verlauf_(a.id, null, 'Nach ' + minuten + ' Min. nicht übernommen – ' + (nachbarn.length ? 'Nachbarregionen benachrichtigt' : 'Regionalleitung benachrichtigt'), '');
    });
    var a2 = anfrageHolen_(a.id);
    var dt = details_(a2);
    var text = (a2.dringlichkeit === 'akut' ? 'AKUT · ' : '') + (dt.adresse ? dt.adresse.ort : '') + ': ' + (dt.beschreibung || '');
    if (nachbarn.length) pushSenden_('sos', 'Hilfe gesucht: ' + a2.nummer, text, '#/anfragen/' + a2.id, null, regionsHelfer_(nachbarn));
    pushAnLeitung_([a2.region], 'Noch nicht übernommen: ' + a2.nummer, text, '#/anfragen/' + a2.id);
    anzahl++;
  });
  return anzahl;
}

/** Wartezeit-Hilfe: Ereignis + Minuten vorbei? */
function vorbei_(zeit, minuten) { var t = new Date(zeit).getTime(); return isFinite(t) && Date.now() - t >= minuten * 60000; }

/** Zeile per Funktion auf dem JSON aktualisieren (mit Sperre) */
function jsonSetzen_(id, fn) {
  mitSperre_(function () {
    aktualisiereZeile_('Anfragen', 'id', id, function (r) { var j = details_(r); fn(j, r); r.json = JSON.stringify(j); return r; });
  });
}

/**
 * Zweite Stufe der Eskalation: auch nach der Weitergabe an die Nachbarregionen hat niemand übernommen.
 * Dringende Push-Nachricht an Regionalleitung und Admins („bitte Melder anrufen“); der Melder sieht
 * auf seinem Status-Link „Wir suchen noch Helfer“.
 */
function alarmieren_() {
  var e = einstellungenLesen_();
  if (!e.eskalationAktiv) return 0;
  var n = 0;
  zeilen_('Anfragen').forEach(function (a) {
    if (a.status !== 'offen' || !a.eskaliertAm || details_(a).alarmiertAm) return;
    var min = minuten_(e, a, 'alarmMin', 'alarmAkutMin');
    if (!vorbei_(zelle_(a.eskaliertAm), min)) return;
    jsonSetzen_(a.id, function (j) { j.alarmiertAm = jetzt_(); });
    verlauf_(a.id, null, 'Auch nach der Weitergabe nicht übernommen – Leitung und Admins alarmiert', '', '');
    var dt = details_(a);
    pushAnLeitung_([a.region], '⚠ Niemand übernimmt: ' + a.nummer, 'Bitte den Melder anrufen' + ((dt.auftraggeber || {}).telefon ? ' (' + dt.auftraggeber.telefon + ')' : '') + ' · ' + (dt.beschreibung || ''), '#/anfragen/' + a.id, null, 3);
    n++;
  });
  return n;
}

/**
 * Ungeprüfte Meldungen: Reagiert die Hauptleitung nicht (niemand hat „Prüfen & Angebot“ übernommen),
 * geht nach leitungStufe(Akut)Min eine Erinnerung an alle Regionalleiter der Region (Stellvertretung),
 * nach derselben Zeit noch einmal zusätzlich an die Admins.
 */
function leitungErinnern_() {
  var e = einstellungenLesen_();
  var n = 0;
  zeilen_('Anfragen').forEach(function (a) {
    if (a.status !== 'ungeprueft') return;
    var j = details_(a);
    if ((j.aufgaben || {}).pruefen) return;
    var stufe = Number(j.leitStufe) || 1;
    if (stufe >= 3) return;
    var min = minuten_(e, a, 'leitungStufeMin', 'leitungStufeAkutMin');
    if (!vorbei_(j.leitStufeAm || zelle_(a.erstellt), min)) return;
    var neu = stufe + 1;
    jsonSetzen_(a.id, function (x) { x.leitStufe = neu; x.leitStufeAm = jetzt_(); });
    verlauf_(a.id, null, neu === 2 ? 'Noch nicht geprüft – Erinnerung an die Stellvertretung' : 'Noch nicht geprüft – Admins benachrichtigt', '', '');
    pushAnLeitung_([a.region], 'Meldung wartet auf Prüfung: ' + a.nummer, (a.dringlichkeit === 'akut' ? 'AKUT · ' : '') + (j.beschreibung || ''), '#/anfragen/' + a.id, null, neu);
    n++;
  });
  return n;
}

/** Angebote: nach angebotErinnerungStd Hinweis an die Leitung, nach angebotVerfallStd verfällt das Angebot */
function angeboteErinnern_() {
  var e = einstellungenLesen_();
  zeilen_('Anfragen').forEach(function (a) {
    if (a.status !== 'angebot') return;
    var j = details_(a), an = j.angebot || {};
    if (!an.erstellt) return;
    var zustaendig = ((j.aufgaben || {}).pruefen || {}).id;
    var empf = zustaendig ? [zustaendig] : leitung_([a.region]);
    if (vorbei_(an.erstellt, (Number(e.angebotVerfallStd) || 24) * 60)) {
      var ok = mitSperre_(function () {
        if (anfrageHolen_(a.id).status !== 'angebot') return false;
        aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
          var x = details_(r); x.angebot = x.angebot || {}; x.angebot.verfallen = jetzt_(); r.json = JSON.stringify(x);
          r.status = 'abgebrochen'; r.abgeschlossenAm = txt_(jetzt_()); r.geaendert = txt_(jetzt_()); return r;
        });
        verlauf_(a.id, null, 'Angebot nicht angenommen – verfallen, Fall abgebrochen', 'abgebrochen', '');
        return true;
      });
      if (ok) pushSenden_('verwaltung', 'Angebot verfallen: ' + a.nummer, 'Nicht angenommen – der Fall ist abgebrochen.', '#/anfragen/' + a.id, null, empf);
      return;
    }
    if (!an.erinnert && vorbei_(an.erstellt, (Number(e.angebotErinnerungStd) || 2) * 60)) {
      jsonSetzen_(a.id, function (x) { x.angebot = x.angebot || {}; x.angebot.erinnert = jetzt_(); });
      verlauf_(a.id, null, 'Angebot noch nicht angenommen – Leitung erinnert', '', '');
      pushSenden_('verwaltung', 'Angebot noch offen: ' + a.nummer, 'Bitte den Auftraggeber anrufen' + ((j.auftraggeber || {}).telefon ? ' (' + j.auftraggeber.telefon + ')' : '') + '.', '#/anfragen/' + a.id, null, empf);
    }
  });
}

/** Team unvollständig: einmal automatisch weitere Helfer suchen (Push an verfügbare Helfer der Region, die nicht dabei sind) */
function helferNachfragen_() {
  var e = einstellungenLesen_();
  zeilen_('Anfragen').forEach(function (a) {
    if (LAUFEND_FRUEH.indexOf(a.status) < 0 || !a.uebernommenVon) return;
    var soll = helferBenoetigt_(a), ist = teamGroesse_(a), j = details_(a);
    if (!soll || ist >= soll || j.nachgefragtAm) return;
    if (!vorbei_(zelle_(a.uebernommenAm), minuten_(e, a, 'helferNachfrageMin', 'helferNachfrageAkutMin'))) return;
    jsonSetzen_(a.id, function (x) { x.nachgefragtAm = jetzt_(); });
    var fehlt = soll - ist;
    verlauf_(a.id, null, 'Team unvollständig (' + ist + ' von ' + soll + ') – weitere Helfer angefragt', '', '');
    var regionen = [a.region].concat(liste_(a.eskaliertAn)).filter(Boolean);
    var empf = regionsHelfer_(regionen).filter(function (id) { return !imTeam_(a, id); });
    var ort = j.adresse ? j.adresse.plz + ' ' + j.adresse.ort : '';
    pushSenden_('sos', 'Noch ' + fehlt + ' Helfer gesucht: ' + ort, (j.beschreibung || '') + ' – bitte mithelfen.', '#/anfragen/' + a.id, null, empf);
  });
}

/** Braucht der Fall noch eine Abrechnung? (Kosten aktiv, jemand hat den Fall übernommen, noch keine Rechnung) */
function abrechnungOffen_(a, kostenAn) {
  if (!kostenAn || KOSTEN_ANGABE_STATUS.indexOf(a.status) < 0 || !a.uebernommenAm) return false;
  return !((details_(a).kosten || {}).abrechnung);
}

function anonymisieren_() {
  var kostenAn = einstellungenLesen_().kostenAktiv !== false;
  var monate = Number(einstellungenLesen_().anonymMonate) || 12;
  var grenze = Date.now() - monate * 30.4 * 86400000;
  var ids = [];
  mitSperre_(function () {
    zeilen_('Anfragen').forEach(function (a) {
      if (String(a.anonymisiert) === 'true' || STATUS_ENDE.indexOf(a.status) < 0) return;
      var ende = new Date(zelle_(a.abgeschlossenAm) || zelle_(a.geaendert)).getTime();
      if (!(ende < grenze)) return;
      if (abrechnungOffen_(a, kostenAn)) return; // erst nach erledigter Abrechnung
      aktualisiereZeile_('Anfragen', 'id', a.id, function (r) {
        var d = details_(r);
        d.beschreibung = '[anonymisiert]';
        d.vorfall = '';
        d.hund = { rasse: (d.hund || {}).rasse || '', groesse: (d.hund || {}).groesse || '', alter: (d.hund || {}).alter || '' };
        d.adresse = { plz: (d.adresse || {}).plz || '', ort: (d.adresse || {}).ort || '' };
        d.auftraggeber = { organisation: (d.auftraggeber || {}).organisation || '' };
        if (d.einsatz) { d.einsatz.kontakte = []; if (d.einsatz.ampel) AMPEL_BEREICHE.forEach(function (b) { if (d.einsatz.ampel[b]) d.einsatz.ampel[b].notiz = ''; }); }
        fotosLoeschen_(d.fotos);
        d.fotos = [];
        r.json = JSON.stringify(d);
        r.anonymisiert = 'true';
        return r;
      });
      ids.push(a.id);
    });
    if (ids.length) {
      // Notizen im Verlauf können Namen und Adressen enthalten
      var sh = blatt_('Verlauf');
      var werte = sh.getDataRange().getValues();
      var kopf = werte[0], iA = kopf.indexOf('anfrageId'), iN = kopf.indexOf('notiz');
      for (var i = 1; i < werte.length; i++) {
        if (ids.indexOf(String(werte[i][iA])) >= 0 && werte[i][iN]) sh.getRange(i + 1, iN + 1).setValue('');
      }
    }
    loescheZeilen_('Protokoll', function (r) { return new Date(r.zeit).getTime() < grenze; });
  });
  return ids.length;
}

function protokollListe_(d) {
  var alle = zeilen_('Protokoll').map(function (r) {
    return { zeit: zelle_(r.zeit), name: r.name, aktion: r.aktion, anfrageId: r.anfrageId };
  });
  if (d.anfrageId) alle = alle.filter(function (r) { return r.anfrageId === d.anfrageId; });
  return alle.reverse().slice(0, 500);
}

// =====================================================================
// Push-Nachrichten (Firebase Cloud Messaging, HTTP v1)
// =====================================================================

/** Aktive, verfügbare Helfer (Mitglieder, Regionalleiter, Admins) in den Regionen */
function regionsHelfer_(regionen) {
  return zeilen_('Mitglieder').filter(function (m) {
    return String(m.aktiv) === 'true' && String(m.verfuegbar) !== 'false' && m.rolle !== 'behoerde' && !istAufnahme_(m.rolle) && schnitt_(liste_(m.regionen), regionen);
  }).map(function (m) { return m.id; });
}

/** Leitung abwesend (Urlaub): bis einschließlich „abwesendBis“ keine Leitungsnachrichten */
function leitungAbwesend_(m) {
  var bis = String(profil_(m).abwesendBis || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(bis)) return false;
  var heute = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  return bis >= heute;
}

/**
 * Empfänger von Leitungsnachrichten, abgestuft:
 *   stufe 1 (Standard): je Region die Hauptleitung; ist keine eingetragen oder sie ist abwesend, die übrigen
 *                       Regionalleiter (Stellvertretung); ist niemand da, die Admins
 *   stufe 2: alle anwesenden Regionalleiter der Regionen (Hauptleitung und Stellvertretung), sonst die Admins
 *   stufe 3: wie Stufe 2 und zusätzlich alle anwesenden Admins
 * Ohne Region gehen Leitungsnachrichten an die Admins.
 */
function leitung_(regionen, stufe) {
  stufe = stufe || 1;
  regionen = (regionen || []).filter(Boolean);
  var alle = zeilen_('Mitglieder').filter(function (m) { return String(m.aktiv) === 'true'; });
  var admins = alle.filter(function (m) { return m.rolle === 'admin' && !leitungAbwesend_(m); }).map(function (m) { return m.id; });
  if (!admins.length) admins = alle.filter(function (m) { return m.rolle === 'admin'; }).map(function (m) { return m.id; });
  var haupt = {};
  regionenAlle_().forEach(function (r) { haupt[r.id] = r.hauptleitung; });
  var ids = [];
  var dazu = function (id) { if (id && ids.indexOf(id) < 0) ids.push(id); };
  regionen.forEach(function (reg) {
    var rl = alle.filter(function (m) { return m.rolle === 'regionalleiter' && liste_(m.regionen).indexOf(reg) >= 0 && !leitungAbwesend_(m); });
    var h = rl.filter(function (m) { return m.id === haupt[reg]; })[0];
    var wahl = stufe === 1 && h ? [h] : rl;
    if (wahl.length) wahl.forEach(function (m) { dazu(m.id); });
    else admins.forEach(dazu);
  });
  if (!regionen.length || stufe >= 3) admins.forEach(dazu);
  return ids;
}

function pushAnLeitung_(regionen, titel, text, pfad, ausser, stufe) {
  return pushSenden_('verwaltung', titel, text, pfad, ausser, leitung_(regionen, stufe));
}

/**
 * Push zu einer Anfrage an die Helfer der Region (und eskalierter Nachbarregionen).
 * art: neu | wieder | uebernommen. Gibt die Zahl der benachrichtigten Personen zurück.
 */
function sosPush_(a, art, ausser) {
  var dt = details_(a);
  var regionen = [a.region].concat(liste_(a.eskaliertAn)).filter(Boolean);
  var empfaenger = regionsHelfer_(regionen).filter(function (id) { return id !== ausser; });
  var ort = dt.adresse ? dt.adresse.plz + ' ' + dt.adresse.ort : '';
  var pfad = '#/anfragen/' + a.id;
  if (art === 'uebernommen') {
    var mit = empfaenger.concat([a.erstelltVon]).filter(function (x) { return x && x !== ausser; });
    pushSenden_('uebernahme', 'Übernommen: ' + a.nummer, a.uebernommenName + ' kümmert sich · ' + ort, pfad, null, mit);
    return mit.length;
  }
  var titel = (a.dringlichkeit === 'akut' ? '🚨 AKUT: ' : a.dringlichkeit === 'dringend' ? 'Dringend: ' : 'SOS: ') + ort;
  var text = (art === 'wieder' ? 'Wieder offen – ' : '') + (dt.beschreibung || '') + (dt.hund && dt.hund.rasse ? ' · ' + dt.hund.rasse : '');
  pushSenden_('sos', titel, text, pfad, null, empfaenger);
  return empfaenger.length;
}

function pushAbo_(d, s) {
  if (!d.fcmToken) throw fehler_('Kein Push-Token', 400);
  var einst = JSON.stringify(d.einstellungen || {});
  mitSperre_(function () {
    var gef = aktualisiereZeile_('PushAbos', 'fcmToken', d.fcmToken, function (r) { r.mitgliedId = s.mitgliedId; r.einstellungen = einst; return r; });
    if (!gef) zeileAnhaengen_('PushAbos', [d.fcmToken, s.mitgliedId, einst, txt_(jetzt_())]);
  });
  return true;
}

function pushTest_(d, s) {
  if (!prop_('FCM_SERVICE_ACCOUNT')) throw fehler_('Push ist im Backend nicht eingerichtet', 400);
  return { gesendet: pushSenden_('test', 'SOS Hund – Test', 'Push-Nachrichten funktionieren auf diesem Gerät.', '#/konto', null, s.mitgliedId) };
}

function pushAboLoeschen_(d) {
  if (d.fcmToken) mitSperre_(function () { loescheZeilen_('PushAbos', function (r) { return r.fcmToken === d.fcmToken; }); });
  return true;
}

/** Mitteilung an alle oder an Regionen (Regionalleiter nur an eigene Regionen) */
function mitteilungSenden_(d, s) {
  var titel = String(d.titel || '').trim();
  if (!titel) throw fehler_('Titel fehlt', 400);
  var regionen = (d.regionen || []).filter(Boolean);
  if (s.rolle !== 'admin') {
    if (!regionen.length) regionen = s.regionen.slice();
    if (regionen.some(function (r) { return s.regionen.indexOf(r) < 0; })) throw fehler_('Nur an eigene Regionen', 403);
  }
  var nur = regionen.length
    ? zeilen_('Mitglieder').filter(function (m) { return String(m.aktiv) === 'true' && schnitt_(liste_(m.regionen), regionen); }).map(function (m) { return m.id; })
    : null;
  return { gesendet: pushSenden_('mitteilungen', titel, String(d.text || ''), '#/', null, nur), empfaenger: nur ? nur.length : -1 };
}

/** Kontaktdaten aller aktiven Admins – für Regionalleiter, damit sie den Admin erreichen */
function adminsKontakt_(d, s) {
  return zeilen_('Mitglieder')
    .filter(function (m) { return m.rolle === 'admin' && String(m.aktiv) === 'true' && m.id !== s.mitgliedId; })
    .map(function (m) { return { id: m.id, name: (m.vorname + ' ' + m.nachname).trim(), telefon: zelle_(m.telefon), email: m.email || '' }; })
    .sort(function (a, b) { return a.name.localeCompare(b.name, 'de'); });
}

/** Nachricht eines Regionalleiters an alle Admins: Push und – falls hinterlegt – E-Mail */
function nachrichtAnAdmins_(d, s) {
  if (s.rolle !== 'regionalleiter') throw fehler_('Nur für Regionalleiter', 403);
  var text = String(d.text || '').trim().slice(0, 2000);
  var betreff = String(d.titel || '').trim().slice(0, 80) || text.slice(0, 60);
  if (!betreff) throw fehler_('Nachricht fehlt', 400);
  var ich = mitgliedNachId_(s.mitgliedId) || {};
  var regionen = s.regionen.map(regionName_).filter(Boolean).join(', ');
  var absender = s.name + (regionen ? ' (' + regionen + ')' : '');
  var admins = zeilen_('Mitglieder').filter(function (m) { return m.rolle === 'admin' && String(m.aktiv) === 'true' && m.id !== s.mitgliedId; });
  if (!admins.length) throw fehler_('Kein Admin gefunden', 404);
  mitSperre_(function () {
    zeileAnhaengen_('Nachrichten', ['n' + Utilities.getUuid().slice(0, 10), s.mitgliedId, s.mitgliedId, txt_(s.name), txt_(d.titel ? betreff : ''),
      txt_(text), txt_(jetzt_()), 'false', 'true']);
  });
  var push = pushSenden_('verwaltung', 'Nachricht von ' + s.name + ': ' + betreff, text, '#/nachrichten?leiter=' + s.mitgliedId, null, admins.map(function (m) { return m.id; }));
  var mails = 0;
  var netz = einstellungenLesen_().netzwerkName;
  admins.forEach(function (m) {
    if (!m.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m.email)) return;
    try {
      var o = {
        to: m.email,
        subject: netz + ': Nachricht von ' + s.name + ' – ' + betreff,
        body: 'Nachricht von ' + absender + ':\n\n' + betreff + '\n\n' + (text || '(kein weiterer Text)') + '\n\n'
          + 'Telefon: ' + (zelle_(ich.telefon) || '–') + '\nE-Mail: ' + (ich.email || '–') + '\n\n(Gesendet aus der App ' + netz + '.)',
      };
      if (ich.email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(ich.email)) o.replyTo = ich.email;
      MailApp.sendEmail(o);
      mails++;
    } catch (e) { console.warn('Mail an Admin fehlgeschlagen: ' + e); }
  });
  protokoll_(s, 'Nachricht an Admins: ' + betreff, '');
  return { push: push, mails: mails, admins: admins.length };
}

function nachrichtOeffentlich_(n) {
  return {
    id: n.id, leiterId: n.leiterId, vonId: n.vonId, vonName: zelle_(n.vonName), betreff: zelle_(n.betreff), text: zelle_(n.text),
    erstellt: zelle_(n.erstellt), vonAdmin: n.vonId !== n.leiterId,
  };
}

/** Admin: alle Verläufe mit Regionalleitern, neueste zuerst, mit Zahl der ungelesenen Nachrichten */
function nachrichtenUebersicht_(d, s) {
  var verlaeufe = {};
  zeilen_('Nachrichten').forEach(function (n) {
    var v = verlaeufe[n.leiterId] || (verlaeufe[n.leiterId] = { leiterId: n.leiterId, ungelesen: 0, anzahl: 0, letzte: null });
    v.anzahl++;
    if (n.vonId === n.leiterId && String(n.gelesenAdmin) !== 'true') v.ungelesen++;
    if (!v.letzte || zelle_(n.erstellt) > v.letzte.erstellt) v.letzte = nachrichtOeffentlich_(n);
  });
  return Object.keys(verlaeufe).map(function (id) {
    var v = verlaeufe[id];
    var m = mitgliedNachId_(id) || {};
    v.name = m.vorname ? (m.vorname + ' ' + m.nachname).trim() : (v.letzte && !v.letzte.vonAdmin ? v.letzte.vonName : 'unbekannt');
    v.regionen = liste_(m.regionen).map(regionName_).filter(Boolean);
    v.telefon = zelle_(m.telefon); v.email = m.email || '';
    return v;
  }).sort(function (a, b) { return a.letzte.erstellt < b.letzte.erstellt ? 1 : -1; });
}

/** Verlauf mit einem Regionalleiter. Admin: d.leiterId; Regionalleiter: immer der eigene. Markiert als gelesen. */
function nachrichtenVerlauf_(d, s) {
  var admin = s.rolle === 'admin';
  if (!admin && s.rolle !== 'regionalleiter') throw fehler_('Keine Berechtigung', 403);
  var leiterId = admin ? String(d.leiterId || '') : s.mitgliedId;
  if (!leiterId) throw fehler_('Regionalleiter fehlt', 400);
  var spalte = admin ? 'gelesenAdmin' : 'gelesenLeiter';
  var liste = zeilen_('Nachrichten').filter(function (n) { return n.leiterId === leiterId; });
  var ungelesen = liste.filter(function (n) { return String(n[spalte]) !== 'true'; });
  if (ungelesen.length) {
    mitSperre_(function () {
      ungelesen.forEach(function (n) { aktualisiereZeile_('Nachrichten', 'id', n.id, function (z) { z[spalte] = 'true'; return z; }); });
    });
  }
  var m = mitgliedNachId_(leiterId) || {};
  return {
    leiterId: leiterId,
    name: m.vorname ? (m.vorname + ' ' + m.nachname).trim() : '',
    regionen: liste_(m.regionen).map(regionName_).filter(Boolean),
    telefon: zelle_(m.telefon), email: m.email || '',
    nachrichten: liste.map(nachrichtOeffentlich_).sort(function (a, b) { return a.erstellt < b.erstellt ? -1 : 1; }),
  };
}

/** Admin antwortet einem Regionalleiter: wird gespeichert, Push und E-Mail an den Regionalleiter */
function nachrichtAntworten_(d, s) {
  var text = String(d.text || '').trim().slice(0, 2000);
  if (!text) throw fehler_('Nachricht fehlt', 400);
  var leiter = mitgliedNachId_(String(d.leiterId || ''));
  if (!leiter || leiter.rolle !== 'regionalleiter') throw fehler_('Regionalleiter nicht gefunden', 404);
  mitSperre_(function () {
    zeileAnhaengen_('Nachrichten', ['n' + Utilities.getUuid().slice(0, 10), leiter.id, s.mitgliedId, txt_(s.name), '', txt_(text), txt_(jetzt_()), 'true', 'false']);
  });
  var push = pushSenden_('verwaltung', 'Antwort von ' + s.name, text, '#/verwaltung/admin-kontakt', null, [leiter.id]);
  var mail = 0;
  if (leiter.email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(leiter.email)) {
    try {
      var netz = einstellungenLesen_().netzwerkName;
      MailApp.sendEmail({ to: leiter.email, subject: netz + ': Antwort von ' + s.name, body: text + '\n\n(Antwort aus der App ' + netz + ' – dort unter Verwaltung → Admin kontaktieren.)' });
      mail = 1;
    } catch (e) { console.warn('Mail an Regionalleiter fehlgeschlagen: ' + e); }
  }
  return { push: push, mails: mail };
}

/** Ungelesene Nachrichten für die Startseite */
function nachrichtenUngelesen_(s) {
  if (s.rolle !== 'admin' && s.rolle !== 'regionalleiter') return 0;
  return zeilen_('Nachrichten').filter(function (n) {
    if (s.rolle === 'admin') return n.vonId === n.leiterId && String(n.gelesenAdmin) !== 'true';
    return n.leiterId === s.mitgliedId && n.vonId !== n.leiterId && String(n.gelesenLeiter) !== 'true';
  }).length;
}

/**
 * Sendet eine Push-Nachricht an alle Abos, die den Anlass eingeschaltet haben.
 * ausser: Mitglied-ID, die nichts bekommt; nur: Mitglied-ID oder Liste von IDs.
 */
/**
 * Ruhezeiten: Helfer stellen z. B. 22:00–07:00 ein. Dann kommen nur Push-Nachrichten zu akuten Fällen,
 * persönliche Mitteilungen der Leitung und der Push-Test durch. Liefert eine Prüffunktion je Mitglied.
 */
function ruheSperre_(anlass, pfad) {
  if (anlass === 'test' || anlass === 'mitteilungen') return function () { return false; };
  var m = /#\/anfragen\/([a-z0-9]+)/.exec(String(pfad || ''));
  if (m) {
    var a = zeilen_('Anfragen').filter(function (x) { return x.id === m[1]; })[0];
    if (a && a.dringlichkeit === 'akut') return function () { return false; };
  }
  var jetzt = Utilities.formatDate(new Date(), TZ, 'HH:mm');
  var ruhig = {};
  zeilen_('Mitglieder').forEach(function (x) {
    var r = profil_(x).ruhe;
    if (r && r.von && r.bis) ruhig[x.id] = r.von < r.bis ? (jetzt >= r.von && jetzt < r.bis) : (jetzt >= r.von || jetzt < r.bis);
  });
  return function (id) { return !!ruhig[id]; };
}

function pushSenden_(anlass, titel, text, pfad, ausser, nur) {
  var sa = prop_('FCM_SERVICE_ACCOUNT');
  if (!sa) return 0;
  if (Array.isArray(nur) && !nur.length) return 0;
  var konto = JSON.parse(sa);
  var zugriff = fcmZugriffstoken_(konto);
  var appUrl = prop_('APP_URL') || '';
  var ungueltig = [];
  var gesendet = 0;
  var ruhe = ruheSperre_(anlass, pfad);
  zeilen_('PushAbos').forEach(function (r) {
    if (ausser && r.mitgliedId === ausser) return;
    if (nur && (Array.isArray(nur) ? nur.indexOf(r.mitgliedId) < 0 : r.mitgliedId !== nur)) return;
    if (ruhe(r.mitgliedId)) return;
    var e = {};
    try { e = JSON.parse(r.einstellungen || '{}'); } catch (x) { /* leer */ }
    if (e[anlass] === false) return;
    var dringend = anlass === 'sos' || anlass === 'mitteilungen' || anlass === 'test' || anlass === 'verwaltung';
    var nachricht = {
      message: {
        token: r.fcmToken,
        data: { titel: titel, text: text, url: appUrl + pfad, anlass: anlass },
        webpush: {
          headers: { Urgency: dringend ? 'high' : 'normal', TTL: anlass === 'sos' ? '7200' : '86400' },
          notification: { title: titel, body: text },
        },
      },
    };
    if (/^https:\/\//.test(appUrl)) nachricht.message.webpush.fcm_options = { link: appUrl + pfad };
    var res = UrlFetchApp.fetch('https://fcm.googleapis.com/v1/projects/' + konto.project_id + '/messages:send', {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + zugriff },
      payload: JSON.stringify(nachricht),
      muteHttpExceptions: true,
    });
    var code = res.getResponseCode();
    if (code === 200) gesendet++;
    else if (code === 404 || (code === 400 && /registration token|UNREGISTERED/i.test(res.getContentText()))) ungueltig.push(r.fcmToken);
    else console.warn('FCM ' + code + ': ' + res.getContentText().slice(0, 200));
  });
  if (ungueltig.length) loescheZeilen_('PushAbos', function (r) { return ungueltig.indexOf(r.fcmToken) >= 0; });
  return gesendet;
}

function fcmZugriffstoken_(konto) {
  var cache = CacheService.getScriptCache();
  var c = cache.get('fcm_token');
  if (c) return c;
  var jetzt = Math.floor(Date.now() / 1000);
  var b64 = function (o) { return Utilities.base64EncodeWebSafe(JSON.stringify(o)).replace(/=+$/, ''); };
  var kopf = b64({ alg: 'RS256', typ: 'JWT' });
  var inhalt = b64({
    iss: konto.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: jetzt,
    exp: jetzt + 3600,
  });
  var sig = Utilities.base64EncodeWebSafe(Utilities.computeRsaSha256Signature(kopf + '.' + inhalt, konto.private_key)).replace(/=+$/, '');
  var res = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', {
    method: 'post',
    payload: { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: kopf + '.' + inhalt + '.' + sig },
  });
  var token = JSON.parse(res.getContentText()).access_token;
  cache.put('fcm_token', token, 3000);
  return token;
}

// =====================================================================
// Hilfsfunktionen: Tabelle (aus der MGI-App)
// =====================================================================

var _ss = null;
function blatt_(name) {
  if (!_ss) _ss = SpreadsheetApp.openById(prop_('SHEET_ID', true));
  var sh = _ss.getSheetByName(name);
  if (!sh && BLAETTER[name]) {
    sh = _ss.insertSheet(name);
    sh.appendRow(BLAETTER[name]);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, BLAETTER[name].length).setFontWeight('bold');
  }
  if (!sh) throw new Error('Tabellenblatt "' + name + '" fehlt – bitte setup() ausführen');
  spaltenErgaenzen_(sh, name);
  return sh;
}

var _spaltenGeprueft = {};
function spaltenErgaenzen_(sh, name) {
  if (_spaltenGeprueft[name] || !BLAETTER[name]) return;
  _spaltenGeprueft[name] = true;
  var breite = sh.getLastColumn();
  var kopf = breite ? sh.getRange(1, 1, 1, breite).getValues()[0].map(String) : [];
  BLAETTER[name].forEach(function (k) {
    if (kopf.indexOf(k) < 0) {
      kopf.push(k);
      sh.getRange(1, kopf.length).setValue(k);
      sh.getRange(1, kopf.length).setFontWeight('bold');
    }
  });
}

function zeileAnhaengen_(name, werte) {
  var sh = blatt_(name);
  var soll = BLAETTER[name];
  var breite = sh.getLastColumn();
  var kopf = breite ? sh.getRange(1, 1, 1, breite).getValues()[0].map(String) : soll;
  var zeile = kopf.map(function () { return ''; });
  soll.forEach(function (k, i) {
    var j = kopf.indexOf(k);
    if (j >= 0 && i < werte.length) zeile[j] = werte[i] === undefined || werte[i] === null ? '' : werte[i];
  });
  sh.appendRow(zeile);
}

function zeilen_(name) {
  var sh = blatt_(name);
  var werte = sh.getDataRange().getValues();
  var kopf = werte.shift() || BLAETTER[name];
  return werte.map(function (z) {
    var o = {};
    kopf.forEach(function (k, i) { o[k] = z[i] instanceof Date ? z[i] : z[i] === '' ? '' : String(z[i]); });
    return o;
  });
}

function aktualisiereZeile_(name, spalte, wert, fn) {
  var sh = blatt_(name);
  var werte = sh.getDataRange().getValues();
  var kopf = werte[0];
  var idx = kopf.indexOf(spalte);
  for (var i = 1; i < werte.length; i++) {
    if (String(werte[i][idx]) === String(wert)) {
      var o = {}, alt = {};
      kopf.forEach(function (k, j) { o[k] = werte[i][j]; alt[k] = werte[i][j]; });
      var neu = fn(o);
      kopf.forEach(function (k, j) {
        var v = neu[k] === undefined ? '' : neu[k];
        if (v !== alt[k]) sh.getRange(i + 1, j + 1).setValue(v);
      });
      return true;
    }
  }
  return false;
}

function loescheZeilen_(name, pruef) {
  var sh = blatt_(name);
  var werte = sh.getDataRange().getValues();
  var kopf = werte[0];
  for (var i = werte.length - 1; i >= 1; i--) {
    var o = {};
    kopf.forEach(function (k, j) { o[k] = werte[i][j] instanceof Date ? werte[i][j].toISOString() : String(werte[i][j]); });
    if (pruef(o)) sh.deleteRow(i + 1);
  }
}

var _sperreAktiv = false;
function mitSperre_(fn) {
  if (_sperreAktiv) return fn(); // verschachtelt: Sperre wird schon gehalten
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw fehler_('Server ist gerade beschäftigt – bitte nochmal versuchen', 503);
  _sperreAktiv = true;
  try { return fn(); } finally { _sperreAktiv = false; lock.releaseLock(); }
}

// =====================================================================
// Sonstiges
// =====================================================================

function zelle_(v) {
  if (v instanceof Date) return v.toISOString();
  return v === undefined || v === null ? '' : String(v);
}
function txt_(v) { return "'" + String(v === undefined || v === null ? '' : v); } // als Text speichern (keine Datums-Umwandlung)
function jetzt_() { return new Date().toISOString(); }

function prop_(name, pflicht) {
  var v = PropertiesService.getScriptProperties().getProperty(name);
  if (pflicht && !v) throw new Error('Script Property "' + name + '" fehlt – siehe README');
  return v;
}

function fehler_(msg, status) {
  var e = new Error(msg);
  e.status = status || 400;
  return e;
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
