// Ablauftest des Apps-Script-Backends mit nachgebildeten Google-Diensten.
// Start (vom Repo-Hauptordner): node apps-script/test/backend.test.mjs
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { backendLaden, gasDienste, neueTabelle, sha256 } from '../../app/src/lib/gasMock.js';
import crypto from 'node:crypto';

// SHA-256 der Nachbildung gegen Node prüfen
for (const t of ['', 'abc', 'äöü – SOS Hund', 'x'.repeat(200)]) {
  assert.equal(Buffer.from(sha256(t)).toString('hex'), crypto.createHash('sha256').update(t).digest('hex'), 'sha256: ' + t.slice(0, 10));
}

const code = fs.readFileSync(new URL('../Code.gs', import.meta.url), 'utf8');
const tabelle = neueTabelle();
const props = { MELDE_MINDESTZEIT: '0', SHEET_ID: 'x', ERSTER_ADMIN: 'Ada;Admin;654321', FCM_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'p', client_email: 'a@b', private_key: 'k' }) };
const mails = [];
const pushes = [];
const dateien = {};
const cache = {};
const dienste = gasDienste({ tabelle, props, mails, pushes, dateien, cache, geocoder: (t) => (t.includes('85737') ? { lat: 48.22, lon: 11.68 } : null) });
dienste.Utilities.computeRsaSha256Signature = () => [1, 2, 3];
const { aufruf, intern } = backendLaden(code, dienste);

const ok = (r) => { assert.ok(r.ok, r.fehler); return r.daten; };
const nein = (r, text) => { assert.equal(r.ok, false, text); return r; };
/** Rechenaufgabe des Meldeformulars lösen wie der Browser */
const loesen = (a) => {
  for (let n = 0; n <= a.maxnumber; n++) if (crypto.createHash('sha256').update(a.salt + n).digest('hex') === a.challenge) return { ...a, number: n };
  throw new Error('nicht lösbar');
};
/** Öffentliche Meldung mit gelöster Aufgabe; Mehrfach-Sperren (gleicher Text, gleiche Nummer) für Tests zurücksetzen */
const melden = (d, { frisch = true, aufgabe } = {}) => {
  if (frisch) Object.keys(cache).filter((k) => /^meld(tel|gl)_|^meldungen$|^leitpush_/.test(k)).forEach((k) => delete cache[k]);
  return aufruf('melden', { kostenAkzeptiert: true, ...d, aufgabe: aufgabe ?? loesen(ok(aufruf('melden_aufgabe', {}))) });
};
const pushText = () => pushes.filter((p) => p.url.includes('fcm')).map((p) => JSON.parse(p.o.payload).message);
const pushAn = (token) => pushText().filter((m) => m.token === token);

// ---------------------------------------------------------------- Setup & Admin
intern.setup();
assert.equal(tabelle.blaetter.Mitglieder.rows.length, 2, 'erster Admin angelegt');
const admin = ok(aufruf('login', { name: 'Ada Admin', pin: '654321' }));
assert.equal(admin.rolle, 'admin');
nein(aufruf('login', { name: 'Ada Admin', pin: '000000' }), 'falscher PIN');

// ---------------------------------------------------------------- Regionen
const muc = ok(aufruf('region_speichern', { name: 'LK München', plz: '85737, 857*, 80331-80339' }, admin.token)).id;
const ebe = ok(aufruf('region_speichern', { name: 'LK Ebersberg', plz: '855*', nachbarn: [muc] }, admin.token)).id;
ok(aufruf('region_speichern', { id: muc, name: 'LK München', plz: '85737, 857*, 80331-80339', nachbarn: [ebe] }, admin.token));
nein(aufruf('region_speichern', { name: 'Kaputt', plz: '12a' }, admin.token), 'ungültige PLZ');
assert.equal(intern.regionFuerPlz_('85737'), muc);
assert.equal(intern.regionFuerPlz_('85748'), muc);
assert.equal(intern.regionFuerPlz_('80335'), muc);
assert.equal(intern.regionFuerPlz_('85560'), ebe);
assert.equal(intern.regionFuerPlz_('10115'), '');
assert.equal(ok(aufruf('regionen', {})).length, 2, 'öffentliche Regionenliste');

// ---------------------------------------------------------------- Einladungen & Registrierung
const einl = ok(aufruf('einladung_erstellen', { rolle: 'regionalleiter', regionen: [muc], notiz: 'Rita' }, admin.token));
assert.match(einl.code, /^[A-Z2-9]{8}$/);
nein(aufruf('einladung_pruefen', { code: 'FALSCH12' }), 'unbekannter Code');
const pr = ok(aufruf('einladung_pruefen', { code: einl.code.toLowerCase() }));
assert.equal(pr.rolle, 'regionalleiter');
nein(aufruf('registrieren', { code: einl.code, vorname: 'Rita', nachname: 'Leiter', telefon: '0170 1', datenschutz: false }), 'Datenschutz fehlt');
ok(aufruf('registrieren', { code: einl.code, vorname: 'Rita', nachname: 'Leiter', telefon: '0170 1111', datenschutz: true }));
nein(aufruf('registrieren', { code: einl.code, vorname: 'X', nachname: 'Y', telefon: '1', datenschutz: true }), 'Code nur einmal');
let reg = ok(aufruf('registrierungen_liste', {}, admin.token));
assert.equal(reg.length, 1);
const ritaFrei = ok(aufruf('registrierung_freigeben', { id: reg[0].id }, admin.token));
assert.match(ritaFrei.pin, /^\d{6}$/);
assert.equal(ritaFrei.telefon, '0170 1111');
const rita = ok(aufruf('login', { name: 'Rita Leiter', pin: ritaFrei.pin }));
assert.equal(rita.rolle, 'regionalleiter');
assert.deepEqual(rita.regionen, [muc]);
const rMuc = ok(aufruf('regionen_verwaltung', {}, admin.token)).find((r) => r.id === muc);
assert.deepEqual(rMuc.leiter, ['Rita Leiter'], 'Regionalleiter je Region');
assert.deepEqual(rMuc.leiterIds, [rita.mitgliedId], 'IDs der Regionalleiter');
assert.ok(!rMuc.helferIds.includes(rita.mitgliedId), 'Regionalleiter zählen nicht als Helfer');
assert.ok(rMuc.bereitIds.every((id) => rMuc.helferIds.includes(id)), 'einsatzbereite Helfer');
assert.equal(rMuc.helferListe.length, rMuc.helferIds.length, 'Helfer mit Namen');

const kontakt = ok(aufruf('admins_kontakt', {}, rita.token));
assert.equal(kontakt.length, 1, 'Regionalleiter sieht den Admin');
assert.equal(kontakt[0].id, admin.mitgliedId);
nein(aufruf('nachricht_an_admins', { titel: '' }, rita.token), 'Betreff Pflicht');
const nAdmin = ok(aufruf('nachricht_an_admins', { titel: 'Neue Helfer', text: 'Bitte Rückruf' }, rita.token));
assert.equal(nAdmin.admins, 1);
// Nachrichten-Verlauf
assert.equal(ok(aufruf('start', {}, admin.token)).nachrichten, 1, 'Admin hat 1 ungelesene Nachricht');
const ueb = ok(aufruf('nachrichten_uebersicht', {}, admin.token));
assert.equal(ueb.length, 1); assert.equal(ueb[0].leiterId, rita.mitgliedId); assert.equal(ueb[0].ungelesen, 1);
nein(aufruf('nachrichten_uebersicht', {}, rita.token), 'Übersicht nur für Admins');
const v1 = ok(aufruf('nachrichten_verlauf', { leiterId: rita.mitgliedId }, admin.token));
assert.equal(v1.nachrichten.length, 1); assert.equal(v1.nachrichten[0].betreff, 'Neue Helfer');
assert.equal(ok(aufruf('start', {}, admin.token)).nachrichten, 0, 'nach dem Lesen 0');
ok(aufruf('nachricht_antworten', { leiterId: rita.mitgliedId, text: 'Rufe morgen an' }, admin.token));
nein(aufruf('nachricht_antworten', { leiterId: rita.mitgliedId, text: 'x' }, rita.token), 'Antworten nur Admin');
assert.equal(ok(aufruf('start', {}, rita.token)).nachrichten, 1, 'Regionalleiter sieht ungelesene Antwort');
const v2 = ok(aufruf('nachrichten_verlauf', { leiterId: 'egal' }, rita.token));
assert.equal(v2.leiterId, rita.mitgliedId, 'Regionalleiter nur eigener Verlauf');
assert.equal(v2.nachrichten.length, 2); assert.ok(v2.nachrichten[1].vonAdmin);
ok(aufruf('nachricht_an_admins', { text: 'Danke!' }, rita.token));
assert.equal(ok(aufruf('nachrichten_verlauf', {}, rita.token)).nachrichten.length, 3, 'Antwort ohne Betreff');


// Regionalleiterin lädt Mitglieder und eine Behörde ein – nur für eigene Regionen
nein(aufruf('einladung_erstellen', { rolle: 'mitglied', regionen: [ebe] }, rita.token), 'fremde Region');
nein(aufruf('einladung_erstellen', { rolle: 'admin', regionen: [muc] }, rita.token), 'keine Admins einladen');
const neu = (rolle, regionen, vorname, nachname, extra = {}) => {
  const c = ok(aufruf('einladung_erstellen', { rolle, regionen }, regionen[0] === ebe ? admin.token : rita.token)).code;
  ok(aufruf('registrieren', { code: c, vorname, nachname, telefon: '0171 ' + vorname, datenschutz: true, ...extra }));
  const r = ok(aufruf('registrierungen_liste', {}, admin.token)).find((x) => x.vorname === vorname);
  const f = ok(aufruf('registrierung_freigeben', { id: r.id }, regionen[0] === ebe ? admin.token : rita.token));
  const sitzung = ok(aufruf('login', { name: vorname + ' ' + nachname, pin: f.pin }));
  if (rolle === 'mitglied') ok(aufruf('p1_freigabe', { id: sitzung.mitgliedId, an: true }, admin.token)); // P1-Freigabe für die bestehenden Tests
  return sitzung;
};
const max = neu('mitglied', [muc], 'Max', 'Muster');
const mia = neu('mitglied', [muc], 'Mia', 'Helfer');
const eva = neu('mitglied', [ebe], 'Eva', 'Ebers');
nein(aufruf('registrieren', { code: ok(aufruf('einladung_erstellen', { rolle: 'behoerde', regionen: [muc] }, rita.token)).code, vorname: 'Vera', nachname: 'Amt', telefon: '1', datenschutz: true }), 'Behörde braucht Organisation');
const vet = neu('behoerde', [muc], 'Vera', 'Veterinär', { organisation: 'Veterinäramt LK München' });
assert.equal(vet.organisation, 'Veterinäramt LK München');

// Rita sieht nur Zugänge ihrer Region
const ritasListe = ok(aufruf('mitglieder_liste', {}, rita.token)).map((m) => m.vorname).sort();
assert.deepEqual(ritasListe, ['Max', 'Mia', 'Rita', 'Vera']);
nein(aufruf('pin_zuruecksetzen', { id: eva.mitgliedId }, rita.token), 'fremde Region');

// Push-Abos (Geräte)
for (const [s, t] of [[admin, 'T-admin'], [rita, 'T-rita'], [max, 'T-max'], [mia, 'T-mia'], [eva, 'T-eva'], [vet, 'T-vet']]) {
  ok(aufruf('push_abo', { fcmToken: t, einstellungen: { sos: true, uebernahme: true, status: true, verwaltung: true, mitteilungen: true } }, s.token));
}

// ---------------------------------------------------------------- Anfrage einer Behörde
const AMPEL_VOLL = { hund: { farbe: 'gelb' }, mensch: { farbe: 'gruen' }, umgebung: { farbe: 'gruen' } };
const anfrage = {
  kostenAkzeptiert: true,
  dringlichkeit: 'dringend',
  beschreibung: 'Hund nach Beißvorfall sichern',
  vorfall: 'Halter ins Krankenhaus, Hund bewacht die Wohnung.',
  hund: { rasse: 'Malinois', groesse: 'groß', farbe: 'falb', alter: '4 Jahre', geschlecht: 'Rüde' },
  adresse: { halter: 'Herr Beispiel', strasse: 'Musterweg 1', plz: '85737', ort: 'Ismaning' },
  auftraggeber: { name: 'Vera Veterinär', telefon: '089 123', email: 'vet@example.org' },
};
nein(aufruf('anfrage_anlegen', { ...anfrage, adresse: { ...anfrage.adresse, plz: '857' } }, vet.token), 'PLZ prüfen');
/** Behördenanfrage anlegen, prüfen (Rita) und das Angebot über den Link annehmen → Status offen */
function behoerdeAnlegen(d, token = vet.token) {
  const r = ok(aufruf('anfrage_anlegen', d, token));
  ok(aufruf('anfrage_pruefen', { id: r.id, freigeben: true, kategorie: 'mittel', ampel: AMPEL_VOLL }, rita.token));
  ok(aufruf('angebot_antwort', { token: r.statusToken, annehmen: true }));
  return r;
}
pushes.length = 0;
const a1 = ok(aufruf('anfrage_anlegen', anfrage, vet.token));
assert.match(a1.nummer, /^SOS-\d{4}-0001$/);
assert.equal(a1.region, muc);
// Behörden wie Privatpersonen: ungeprüft → Angebot → Annahme über den Link
assert.equal(a1.status, 'ungeprueft'); assert.equal(a1.benachrichtigt, 0);
assert.equal(pushAn('T-max').length, 0, 'vor der Annahme kein Push an Helfer');
assert.equal(pushAn('T-rita').length, 1, 'Regionalleitung soll prüfen');
assert.equal(ok(aufruf('anfragen_liste', {}, max.token)).length, 0, 'Helfer sehen die ungeprüfte Behördenanfrage nicht');
assert.equal(ok(aufruf('anfrage_detail', { id: a1.id }, vet.token)).status, 'ungeprueft', 'Behörde sieht ihre Anfrage');
nein(aufruf('anfrage_pruefen', { id: a1.id, freigeben: true, ampel: AMPEL_VOLL }, rita.token), 'Kategorie Pflicht auch bei Behörden');
mails.length = 0; pushes.length = 0;
assert.equal(ok(aufruf('anfrage_pruefen', { id: a1.id, freigeben: true, kategorie: 'schwer', ampel: AMPEL_VOLL }, rita.token)).status, 'angebot');
assert.equal(mails.filter((x) => x.to === 'vet@example.org' && /Angebot/.test(x.subject)).length, 1, 'Angebots-Mail an die Behörde');
assert.ok(pushAn('T-vet').some((m) => /Angebot/.test(m.data.titel) && m.data.url.includes('#/stand/' + a1.statusToken)), 'Push mit Link an die Behörde');
pushes.length = 0;
const a1st = ok(aufruf('angebot_antwort', { token: a1.statusToken, annehmen: true }));
assert.equal(a1st.status, 'offen');
assert.equal(pushAn('T-max').length, 1, 'Max bekommt Push nach Annahme');
assert.equal(pushAn('T-mia').length, 1);
assert.equal(pushAn('T-eva').length, 0, 'Eva (andere Region) nicht');
assert.ok(!JSON.stringify(pushAn('T-max')).includes('Musterweg'), 'keine Adresse im Push');

// Sichtbarkeit
assert.equal(ok(aufruf('anfragen_liste', {}, max.token)).length, 1);
assert.equal(ok(aufruf('anfragen_liste', {}, eva.token)).length, 0, 'andere Region sieht nichts');
nein(aufruf('anfrage_detail', { id: a1.id }, eva.token), 'Detail für fremde Region gesperrt');
nein(aufruf('anfrage_detail', { id: a1.id }), 'nicht öffentlich');
const det = ok(aufruf('anfrage_detail', { id: a1.id }, max.token));
// Datenschutz (Entscheidung 8.1): vor der Übernahme nur Ort, Hund und Ampel – keine Kontaktdaten, Lage nur grob
assert.equal(det.kontaktGesperrt, true);
assert.equal(det.details.adresse.strasse, undefined, 'keine Straße vor der Übernahme');
assert.equal(det.details.adresse.halter, undefined, 'kein Halter vor der Übernahme');
assert.equal(det.details.auftraggeber.telefon, undefined, 'kein Telefon vor der Übernahme');
assert.equal(det.details.adresse.ort, 'Ismaning');
assert.equal(det.details.hund.rasse, 'Malinois');
assert.equal(det.details.statusToken, undefined);
assert.equal(det.details.auftraggeber.organisation, 'Veterinäramt LK München', 'Behörde automatisch eingetragen');
const detRita = ok(aufruf('anfrage_detail', { id: a1.id }, rita.token));
assert.equal(detRita.details.adresse.strasse, 'Musterweg 1', 'Leitung sieht alles');
assert.equal(detRita.details.adresse.lat, 48.22, 'geokodiert');
assert.ok(!detRita.kontaktGesperrt);
assert.equal(det.rechte.uebernehmen, true);

// ---------------------------------------------------------------- Übernehmen
nein(aufruf('anfrage_uebernehmen', { id: a1.id }, vet.token), 'Behörde übernimmt nicht');
pushes.length = 0;
const u = ok(aufruf('anfrage_uebernehmen', { id: a1.id }, max.token));
assert.equal(u.status, 'uebernommen');
assert.equal(u.uebernommenName, 'Max Muster');
assert.equal(u.details.adresse.strasse, 'Musterweg 1', 'nach der Übernahme sieht P1 die Adresse');
assert.equal(u.details.auftraggeber.telefon, '089 123');
const zweiter = nein(aufruf('anfrage_uebernehmen', { id: a1.id }, mia.token), 'nicht doppelt übernehmen');
assert.match(zweiter.fehler, /Max Muster/);
assert.equal(zweiter.status, 409);
assert.ok(pushAn('T-vet').some((m) => m.data.titel.startsWith('Übernommen')), 'Behörde erfährt Übernahme');
assert.equal(mails.filter((x) => /übernommen/.test(x.subject)).length, 1, 'Mail an Auftraggeber');

// Helfer
const h = ok(aufruf('anfrage_helfen', { id: a1.id }, mia.token));
assert.deepEqual(h.helfer.map((x) => x.name), ['Mia Helfer']);
assert.equal(h.team.length, 2);
ok(aufruf('anfrage_helfen', { id: a1.id }, mia.token)); // doppelt ändert nichts
assert.equal(ok(aufruf('anfrage_detail', { id: a1.id }, max.token)).helfer.length, 1);

// Status
nein(aufruf('anfrage_status', { id: a1.id, status: 'gesichert' }, eva.token), 'fremde Region');
nein(aufruf('anfrage_status', { id: a1.id, status: 'offen' }, max.token), 'ungültiger Status');
ok(aufruf('anfrage_status', { id: a1.id, status: 'vor_ort', notiz: 'Bin da' }, max.token));
ok(aufruf('anfrage_status', { id: a1.id, notiz: 'Hund ruhig, Futter hilft' }, mia.token));
nein(aufruf('anfrage_status', { id: a1.id, status: 'gesichert' }, vet.token), 'Behörde kann nur zurückziehen');
const fertig = ok(aufruf('anfrage_status', { id: a1.id, status: 'abgeschlossen', notiz: 'Im Tierheim' }, max.token));
assert.equal(fertig.status, 'abgeschlossen');
assert.ok(fertig.verlauf.length >= 6);
nein(aufruf('anfrage_status', { id: a1.id, status: 'abgebrochen' }, max.token), 'beendet bleibt beendet');
assert.equal(ok(aufruf('anfragen_liste', {}, max.token)).length, 0, 'aktiv-Liste leer');
assert.equal(ok(aufruf('anfragen_liste', { filter: 'erledigt' }, max.token)).length, 1);

// ---------------------------------------------------------------- Öffentliche Meldung
nein(melden({ ...anfrage, datenschutz: false }), 'Datenschutz');
assert.deepEqual(ok(melden({ ...anfrage, website: 'spam' })), { ok: true }, 'Honigtopf');
pushes.length = 0;
const m = ok(melden({ ...anfrage, dringlichkeit: 'akut', beschreibung: 'Streunender Hund am Spielplatz', adresse: { strasse: '', plz: '85748', ort: 'Garching' }, auftraggeber: { name: 'Petra Passant', telefon: '0151 2222222' }, datenschutz: true }));
assert.match(m.nummer, /0002$/);
assert.equal(pushAn('T-max').length, 0, 'ungeprüft: noch kein Push an Helfer');
assert.equal(pushAn('T-rita').length, 1, 'Regionalleitung wird informiert');
assert.equal(pushAn('T-admin').length, 0, 'Admins erst, wenn die Leitung nicht reagiert');
const liste = ok(aufruf('anfragen_liste', {}, rita.token));
const meldung = liste.find((x) => x.status === 'ungeprueft');
assert.ok(meldung);
assert.equal(ok(aufruf('anfragen_liste', {}, max.token)).length, 0, 'Mitglieder sehen Ungeprüftes nicht');
nein(aufruf('anfrage_pruefen', { id: meldung.id, freigeben: true }, max.token), 'nur Leitung');
pushes.length = 0;
nein(aufruf('anfrage_pruefen', { id: meldung.id, freigeben: true }, rita.token), 'Ampel Pflicht');
nein(aufruf('anfrage_pruefen', { id: meldung.id, freigeben: true, ampel: { ...AMPEL_VOLL, umgebung: { farbe: '' } } }, rita.token), 'Ampel unvollständig');
nein(aufruf('anfrage_pruefen', { id: meldung.id, freigeben: true, ampel: { ...AMPEL_VOLL, hund: { farbe: 'rot', notiz: 'beißt' } } }, rita.token), 'Kategorie Pflicht');
nein(aufruf('anfrage_pruefen', { id: meldung.id, freigeben: true, kategorie: 'riesig', ampel: AMPEL_VOLL }, rita.token), 'Kategorie ungültig');
// öffentliche Meldung → erst Angebot, die Helfer warten noch
const angeb = ok(aufruf('anfrage_pruefen', { id: meldung.id, freigeben: true, kategorie: 'mittel', ampel: { ...AMPEL_VOLL, hund: { farbe: 'rot', notiz: 'beißt' } } }, rita.token));
assert.equal(angeb.status, 'angebot');
assert.equal(pushAn('T-max').length, 0, 'Angebot: noch kein Push an Helfer');
assert.equal(ok(aufruf('anfragen_liste', {}, max.token)).length, 0, 'Helfer sehen offene Angebote nicht');
{ const det = ok(aufruf('anfrage_detail', { id: meldung.id }, rita.token));
  assert.equal(det.details.angebot.kategorie, 'mittel'); assert.equal(det.details.angebot.von, 300); assert.equal(det.details.angebot.bis, 600);
  assert.equal(ok(aufruf('start', {}, rita.token)).angebote, 1, 'Zähler offene Angebote'); }
// Angebot ändern geht, solange es offen ist
assert.equal(ok(aufruf('anfrage_pruefen', { id: meldung.id, freigeben: true, kategorie: 'schwer' }, rita.token)).status, 'angebot');
assert.equal(ok(aufruf('anfrage_detail', { id: meldung.id }, rita.token)).details.angebot.von, 600);
nein(aufruf('angebot_muendlich', { id: meldung.id }, max.token), 'mündlich nur Leitung');
const gepr = ok(aufruf('angebot_muendlich', { id: meldung.id, notiz: 'am Telefon zugesagt' }, rita.token));
assert.equal(gepr.details.angebot.wie, 'muendlich'); assert.equal(gepr.details.angebot.eingetragenVon, 'Rita Leiter');
assert.ok(gepr.verlauf.some((v) => /mündlich angenommen/.test(v.aktion)));
nein(aufruf('angebot_muendlich', { id: meldung.id }, rita.token), 'nicht doppelt annehmen');
{ const k = ok(aufruf('anfragen_liste', {}, max.token)).find((x) => x.id === meldung.id);
  assert.equal(k.ampel, 'rot', 'Gesamtampel für Helfer in der Liste');
  assert.equal(ok(aufruf('anfrage_detail', { id: meldung.id }, max.token)).details.einsatz.ampel.hund.notiz, 'beißt', 'Helfer sehen die Ampel vor der Übernahme'); }
assert.equal(gepr.status, 'offen');
assert.equal(pushAn('T-max').length, 1, 'nach Freigabe Push an Helfer');
assert.match(pushAn('T-max')[0].data.titel, /AKUT/);
nein(aufruf('anfrage_pruefen', { id: meldung.id, freigeben: true }, rita.token), 'nicht doppelt prüfen');

// ---------------------------------------------------------------- Eskalation
pushes.length = 0;
assert.equal(intern.eskalieren_(), 0, 'noch zu früh');
assert.ok(ok(aufruf('anfrage_detail', { id: meldung.id }, rita.token)).offenSeit, 'offen seit gesetzt');
{ const vorher = ok(aufruf('anfrage_detail', { id: meldung.id }, rita.token)).erstellt;
  assert.ok(vorher < ok(aufruf('anfrage_detail', { id: meldung.id }, rita.token)).offenSeit || vorher === ok(aufruf('anfrage_detail', { id: meldung.id }, rita.token)).offenSeit, 'Meldedatum bleibt'); }
intern.aktualisiereZeile_('Anfragen', 'id', meldung.id, (r) => { r.erstellt = new Date(Date.now() - 60 * 60000).toISOString(); return r; });
assert.equal(intern.eskalieren_(), 0, 'Wartezeit zählt ab „offen seit“, nicht ab der Meldung');
intern.aktualisiereZeile_('Anfragen', 'id', meldung.id, (r) => { r.offenSeit = new Date(Date.now() - 11 * 60000).toISOString(); return r; });
assert.equal(intern.eskalieren_(), 1, 'akut nach 10 Min.');
assert.equal(pushAn('T-eva').length, 1, 'Nachbarregion benachrichtigt');
assert.equal(intern.eskalieren_(), 0, 'nur einmal eskalieren');
const evaSieht = ok(aufruf('anfragen_liste', {}, eva.token));
assert.equal(evaSieht.length, 1, 'Nachbarregion sieht eskalierte Anfrage');
assert.equal(evaSieht[0].eskaliertBeiMir, true);
ok(aufruf('anfrage_uebernehmen', { id: meldung.id }, eva.token));
ok(aufruf('anfrage_zurueckgeben', { id: meldung.id, notiz: 'Auto kaputt' }, eva.token));
const wieder = ok(aufruf('anfrage_detail', { id: meldung.id }, rita.token));
assert.equal(wieder.status, 'offen');
assert.equal(wieder.eskaliert, false, 'Eskalation beginnt neu');

// ---------------------------------------------------------------- Melder ist Hundehalter
nein(melden({ ...anfrage, adresse: { plz: '85737', ort: 'Ismaning' }, auftraggeber: { istHalter: true }, datenschutz: true }), 'Halter ohne Name/Telefon');
const mh = ok(melden({ ...anfrage, beschreibung: 'Mein Hund ist weggelaufen', adresse: { strasse: 'Lindenweg 3', plz: '85737', ort: 'Ismaning', halter: 'Hans Halter', halterTelefon: '0170 5555555', halterEmail: 'hans@example.org' }, auftraggeber: { name: '', telefon: '', istHalter: true }, datenschutz: true }));
const mhId = ok(aufruf('anfragen_liste', {}, rita.token)).find((x) => x.nummer === mh.nummer).id;
const mhDet = ok(aufruf('anfrage_detail', { id: mhId }, rita.token));
assert.equal(mhDet.details.auftraggeber.istHalter, true);
assert.equal(mhDet.details.adresse.halter, 'Hans Halter', 'Halter = Melder');
assert.equal(mhDet.details.auftraggeber.name, 'Hans Halter', 'Name nach unten übernommen');
assert.equal(mhDet.details.auftraggeber.telefon, '0170 5555555', 'Telefon nach unten übernommen');
assert.equal(mhDet.details.auftraggeber.email, 'hans@example.org', 'E-Mail nach unten übernommen');
assert.equal(mhDet.details.adresse.halterTelefon, '0170 5555555');
assert.equal(mhDet.details.auftraggeber.strasse, 'Lindenweg 3', 'Straße nach unten übernommen');
assert.equal(mhDet.details.auftraggeber.plz, '85737', 'PLZ nach unten übernommen');
assert.equal(mhDet.details.auftraggeber.ort, 'Ismaning', 'Ort nach unten übernommen');
nein(melden({ ...anfrage, auftraggeber: { name: 'X', telefon: '1', plz: '12' }, datenschutz: true }), 'PLZ Auftraggeber prüfen');
ok(aufruf('anfrage_pruefen', { id: mhId, freigeben: false }, rita.token));

// ---------------------------------------------------------------- Fotos
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex').toString('base64');
nein(melden({ ...anfrage, fotos: [{ mime: 'text/plain', data: PNG }], datenschutz: true }), 'nur Bilder');
nein(melden({ ...anfrage, fotos: Array(6).fill({ mime: 'image/png', data: PNG }), datenschutz: true }), 'höchstens 5');
nein(melden({ ...anfrage, fotos: [{ mime: 'image/jpeg', data: '###' }], datenschutz: true }), 'kaputtes Base64');
const mf = ok(melden({ ...anfrage, beschreibung: 'Hund mit Foto', fotos: [{ mime: 'image/png', data: PNG }, { mime: 'image/jpeg', data: PNG }], datenschutz: true }));
const mfId = ok(aufruf('anfragen_liste', {}, rita.token)).find((x) => x.nummer === mf.nummer).id;
assert.equal(ok(aufruf('anfragen_liste', {}, rita.token)).find((x) => x.id === mfId).fotos, 2, 'Fotoanzahl in der Liste');
assert.ok(props.FOTO_ORDNER_ID, 'Foto-Ordner angelegt');
assert.equal(Object.keys(dateien).length, 2);
const fotos = ok(aufruf('anfrage_fotos', { id: mfId }, rita.token));
assert.equal(fotos.length, 2);
assert.equal(fotos[0].data, PNG, 'Foto kommt unverändert zurück');
assert.equal(fotos[1].mime, 'image/jpeg');
nein(aufruf('anfrage_fotos', { id: mfId }, max.token), 'ungeprüft: Mitglied sieht keine Fotos');
nein(aufruf('anfrage_fotos', { id: mfId }), 'Fotos nicht öffentlich');
ok(aufruf('anfrage_bearbeiten', { ...anfrage, id: mfId }, rita.token));
assert.equal(ok(aufruf('anfrage_fotos', { id: mfId }, rita.token)).length, 2, 'Fotos bleiben beim Bearbeiten');
ok(aufruf('anfrage_pruefen', { id: mfId, freigeben: false }, rita.token));
intern.aktualisiereZeile_('Anfragen', 'id', mfId, (r) => { r.abgeschlossenAm = new Date(Date.now() - 400 * 86400000).toISOString(); return r; });
intern.anonymisieren_();
assert.equal(ok(aufruf('anfrage_fotos', { id: mfId }, rita.token)).length, 0, 'Fotos nach Anonymisierung weg');
assert.ok(Object.values(dateien).every((f) => f.papierkorb), 'Fotos im Papierkorb');

// ---------------------------------------------------------------- Meldung verwerfen
const m2 = ok(melden({ ...anfrage, beschreibung: 'Test', auftraggeber: { name: 'X', telefon: '0171 1111111' }, datenschutz: true }));
const m2id = ok(aufruf('anfragen_liste', {}, rita.token)).find((x) => x.nummer === m2.nummer).id;
assert.equal(ok(aufruf('anfrage_pruefen', { id: m2id, freigeben: false, notiz: 'Doppelt' }, rita.token)).status, 'verworfen');

// ---------------------------------------------------------------- Ohne Region
const ohne = ok(aufruf('anfrage_anlegen', { ...anfrage, adresse: { plz: '10115', ort: 'Berlin' } }, max.token));
assert.equal(ohne.region, '');
assert.equal(ok(aufruf('anfragen_liste', {}, rita.token)).some((x) => x.id === ohne.id), false, 'ohne Region nur für Admins');
assert.equal(ok(aufruf('anfragen_liste', {}, max.token)).some((x) => x.id === ohne.id), true, 'eigene Anfrage sieht der Ersteller');
assert.equal(ohne.status, 'ungeprueft', 'Mitglieder-Anfrage startet ungeprüft');
assert.equal(ok(aufruf('anfragen_liste', {}, admin.token)).some((x) => x.id === ohne.id), true);
const zugeordnet = ok(aufruf('anfrage_bearbeiten', { ...anfrage, id: ohne.id, adresse: { plz: '10115', ort: 'Berlin' }, region: muc }, admin.token));
assert.equal(zugeordnet.region, muc);

// ---------------------------------------------------------------- Startseite, Export, Profil
const st = ok(aufruf('start', {}, rita.token));
assert.equal(st.offen, 1, 'Mitglieder-Anfrage ohne Region ist noch ungeprüft');
assert.equal(st.akut, 1);
assert.equal(ok(aufruf('start', {})).offen, undefined, 'öffentlich keine Zahlen');
assert.equal(ok(aufruf('einstellungen', {})).eskalationMin, undefined, 'interne Einstellungen nicht öffentlich');
const exp = ok(aufruf('export', {}, vet.token));
assert.ok(exp.length >= 1); // Behörden exportieren nur ihre eigenen Fälle
nein(aufruf('export', {}, max.token), 'Mitglieder exportieren nicht');
ok(aufruf('profil_speichern', { verfuegbar: false, telefon: '0170 9', profil: { fahrzeug: true, box: true } }, mia.token));
pushes.length = 0;
const ohneMia = behoerdeAnlegen(anfrage, vet.token);
assert.equal(pushAn('T-mia').length, 0, 'nicht verfügbar: kein Push');
assert.ok(pushAn('T-max').length >= 1, 'verfügbare Helfer bekommen Push');
ok(aufruf('profil_speichern', { regionen: [muc, ebe] }, max.token));
assert.deepEqual(ok(aufruf('ich', {}, max.token)).regionen, [muc, ebe], 'Mitglied wählt Regionen selbst');
ok(aufruf('profil_speichern', { regionen: [] }, rita.token));
assert.deepEqual(ok(aufruf('ich', {}, rita.token)).regionen, [muc], 'Regionalleiter ändert Regionen nicht selbst');
// Wohnort-PLZ: freiwillig, fünfstellig, erscheint für die Regionalleitung
nein(aufruf('profil_speichern', { profil: { wohnPlz: '857' } }, max.token), 'PLZ fünfstellig');
ok(aufruf('profil_speichern', { profil: { wohnPlz: '85748', fahrzeug: true } }, max.token));
ok(aufruf('profil_speichern', { profil: { wohnPlz: '85737' } }, rita.token));
{
  const r = ok(aufruf('regionen_verwaltung', {}, rita.token)).find((x) => x.id === muc);
  assert.equal(r.helferListe.find((h) => h.name.startsWith('Max')).plz, '85748');
  assert.equal(r.leiterPlz[r.leiterIds.indexOf(rita.mitgliedId ?? ok(aufruf('ich', {}, rita.token)).id)], '85737');
}

// Mitteilung
pushes.length = 0;
const mit = ok(aufruf('mitteilung_senden', { titel: 'Treffen', text: 'Samstag 10 Uhr' }, rita.token));
assert.ok(mit.gesendet >= 3);
assert.equal(pushAn('T-eva').length, 0, 'Rita schreibt nur an ihre Region');

// ---------------------------------------------------------------- Deaktivieren
ok(aufruf('mitglied_aendern', { id: mia.mitgliedId, aktiv: false }, rita.token));
nein(aufruf('ich', {}, mia.token), 'deaktiviert');
nein(aufruf('mitglied_aendern', { id: admin.mitgliedId, aktiv: false }, rita.token), 'Admins nicht durch Regionalleiter');

// ---------------------------------------------------------------- Anonymisierung
intern.aktualisiereZeile_('Anfragen', 'id', a1.id, (r) => { r.abgeschlossenAm = new Date(Date.now() - 400 * 86400000).toISOString(); return r; });
assert.equal(intern.anonymisieren_(), 0, 'erst nach erledigter Abrechnung anonymisieren');
ok(aufruf('kosten_abrechnen', { id: a1.id, helfer: [{ id: max.mitgliedId, name: 'Max Muster', stunden: 1, km: 10 }] }, rita.token));
{ const ab = ok(aufruf('anfrage_detail', { id: a1.id }, rita.token)).details.kosten.abrechnung;
  assert.equal(ab.empfaenger.art, 'behoerde', 'Rechnung an die Behörde'); assert.equal(ab.empfaenger.name, 'Veterinäramt LK München'); }
assert.equal(intern.anonymisieren_(), 1);
const anon = ok(aufruf('anfrage_detail', { id: a1.id }, admin.token));
assert.equal(anon.anonymisiert, true);
assert.equal(anon.details.adresse.strasse, undefined);
assert.equal(anon.details.auftraggeber.name, undefined);
assert.equal(anon.details.adresse.plz, '85737', 'PLZ bleibt für Statistik');
assert.ok(anon.verlauf.every((v) => !v.notiz), 'Notizen gelöscht');
assert.ok(anon.details.kosten.abrechnung.nummer && anon.details.kosten.abrechnung.brutto > 0, 'Rechnungsnummer und Betrag bleiben');
assert.equal(intern.anonymisieren_(), 0, 'nur einmal');

// Protokoll
assert.ok(ok(aufruf('protokoll', {}, admin.token)).some((p) => p.aktion === 'angesehen'));
nein(aufruf('protokoll', {}, rita.token), 'Protokoll nur Admins');

// ---------------------------------------------------------------- Schutz des Meldeformulars
{
  const basis = { ...anfrage, datenschutz: true };
  const zahl = () => tabelle.blaetter.Anfragen.rows.length;
  nein(aufruf('melden', { ...basis, beschreibung: 'ohne Aufgabe' }), 'Aufgabe fehlt');
  const auf = ok(aufruf('melden_aufgabe', {}));
  assert.equal(auf.algorithm, 'SHA-256');
  nein(melden({ ...basis, beschreibung: 'falsche Zahl' }, { aufgabe: { ...loesen(auf), number: -1 } }), 'falsche Lösung');
  nein(melden({ ...basis, beschreibung: 'falsche Signatur' }, { aufgabe: { ...loesen(auf), signature: 'ab' } }), 'falsche Signatur');
  const geloest = loesen(auf);
  ok(melden({ ...basis, beschreibung: 'Einmal gültig', auftraggeber: { name: 'A', telefon: '0160 1000001' } }, { aufgabe: geloest }));
  assert.equal(nein(melden({ ...basis, beschreibung: 'Zweimal', auftraggeber: { name: 'A', telefon: '0160 1000002' } }, { aufgabe: geloest })).status, 409, 'Aufgabe nur einmal');
  props.MELDE_MINDESTZEIT = '60';
  nein(melden({ ...basis, beschreibung: 'Zu schnell' }), 'Mindestzeit');
  props.MELDE_MINDESTZEIT = '0';
  nein(melden({ ...basis, beschreibung: 'Berlin', adresse: { plz: '10115', ort: 'Berlin' } }), 'PLZ ohne Region');
  nein(melden({ ...basis, beschreibung: 'Kurze Nummer', auftraggeber: { name: 'A', telefon: '123' } }), 'Telefon zu kurz');
  // gleiche Meldung zweimal
  ok(melden({ ...basis, beschreibung: 'Doppelt gemeldet', auftraggeber: { name: 'B', telefon: '0160 2000001' } }));
  assert.equal(nein(melden({ ...basis, beschreibung: 'Doppelt  GEMELDET', auftraggeber: { name: 'C', telefon: '0160 2000002' } }, { frisch: false })).status, 409, 'Dublette');
  // höchstens 3 je Telefonnummer
  for (const i of [1, 2, 3]) ok(melden({ ...basis, beschreibung: 'Nummer ' + i, auftraggeber: { name: 'D', telefon: '0160 3000000' } }, { frisch: i === 1 }));
  assert.equal(nein(melden({ ...basis, beschreibung: 'Nummer 4', auftraggeber: { name: 'D', telefon: '0160 3000000' } }, { frisch: false })).status, 429, 'max 3 je Nummer');
  // Sammel-Push: zweite Meldung in 10 Minuten löst keinen weiteren Push an die Leitung aus
  const vorher = pushAn('T-rita').length;
  delete cache['leitpush_' + muc];
  ok(melden({ ...basis, beschreibung: 'Flut 1', auftraggeber: { name: 'E', telefon: '0160 4000001' } }));
  ok(melden({ ...basis, beschreibung: 'Flut 2', auftraggeber: { name: 'E', telefon: '0160 4000002' } }, { frisch: false }));
  assert.equal(pushAn('T-rita').length - vorher, 1, 'Sammel-Push: nur eine Push-Nachricht');
  // Notschalter
  ok(aufruf('einstellungen_speichern', { meldenAktiv: false }, admin.token));
  assert.equal(ok(aufruf('einstellungen', {})).meldenAktiv, false, 'öffentlich sichtbar');
  assert.equal(nein(melden({ ...basis, beschreibung: 'Schalter aus' })).status, 503, 'Notschalter');
  ok(aufruf('einstellungen_speichern', { meldenAktiv: true }, admin.token));
  // Massen-Verwerfen mit Sperre
  const vorSperre = ok(aufruf('anfragen_liste', { filter: 'alle' }, rita.token)).filter((x) => x.status === 'ungeprueft' && x.quelle === 'oeffentlich').length;
  assert.ok(vorSperre >= 3);
  const v = ok(aufruf('meldungen_verwerfen', { alle: true, sperren: true }, rita.token));
  assert.equal(v.verworfen, vorSperre, 'alle ungeprüften verworfen');
  assert.ok(v.gesperrt >= 3, 'Nummern gesperrt');
  assert.ok(ok(aufruf('einstellungen', {}, admin.token)).gesperrteNummern.includes('01603000000'), 'Sperrliste');
  const z = zahl();
  assert.deepEqual(ok(melden({ ...basis, beschreibung: 'Gesperrt', auftraggeber: { name: 'D', telefon: '0160-300 0000' } })), { ok: true }, 'gesperrt: still verworfen');
  assert.equal(zahl(), z, 'nichts gespeichert');
  nein(aufruf('meldungen_verwerfen', { alle: true }, vet.token), 'Behörde darf nicht verwerfen');
  ok(aufruf('einstellungen_speichern', { gesperrteNummern: [] }, admin.token));
}

// ---------------------------------------------------------------- Regionen nach PLZ-Leitbereichen
{
  const vorher = ok(aufruf('regionen_verwaltung', {}, admin.token)).length;
  const e1 = intern.regionenNachPlzAnlegen_();
  assert.equal(e1.gesamt, 95, '95 Leitbereiche');
  assert.equal(e1.neu + e1.vorhanden, 95);
  const regs = ok(aufruf('regionen_verwaltung', {}, admin.token));
  assert.equal(regs.length, vorher + e1.neu, 'neue Regionen angelegt');
  const b85 = regs.find((r) => r.plz === '85*');
  assert.equal(b85.name, '85 · Ingolstadt');
  const b80 = regs.find((r) => r.plz === '80*');
  assert.ok(b85.nachbarn.includes(b80.id) && b80.nachbarn.includes(b85.id), 'Nachbarn gegenseitig');
  assert.equal(intern.regionFuerPlz_('85737'), muc, 'genauere vorhandene Region gewinnt');
  assert.equal(intern.regionFuerPlz_('10115'), regs.find((r) => r.plz === '10*').id, 'Berlin über 10*');
  assert.equal(intern.regionenNachPlzAnlegen_().neu, 0, 'zweites Ausführen legt nichts an');
}

// Hundefelder: Chipnummer, Impfstatus, Bezugsperson
nein(aufruf('anfrage_anlegen', { ...anfrage, hund: { ...anfrage.hund, chip: '27609' } }, vet.token), 'Chipnummer 15 Ziffern');
const mitChip = behoerdeAnlegen({ ...anfrage, hund: { ...anfrage.hund, chip: '276 098 106 012 345', impfstatus: 'geimpft', bezugsperson: 'ja', bezugspersonInfo: 'Nachbarin' } }, vet.token);
{ const det = ok(aufruf('anfrage_detail', { id: mitChip.id }, vet.token)).details.hund;
  if (det.chip !== '276098106012345' || det.impfstatus !== 'geimpft' || det.bezugspersonInfo !== 'Nachbarin') throw new Error('Hundefelder nicht gespeichert: ' + JSON.stringify(det)); }
// Einsatzplanung: Rolle beim Übernehmen/Mithelfen, Material je Helfer, Ampel, Ansprechpartner, Besprechung
{
  const tom = neu('mitglied', [muc], 'Tom', 'Team');
  const e1 = behoerdeAnlegen({ ...anfrage, beschreibung: 'Einsatz-Test' }, vet.token);
  ok(aufruf('anfrage_uebernehmen', { id: e1.id, rolle: 'P1' }, max.token));
  ok(aufruf('anfrage_helfen', { id: e1.id, dabei: true, rolle: 'P2' }, tom.token));
  nein(aufruf('einsatz_speichern', { id: e1.id, rolle: 'P7' }, tom.token), 'unbekannte Rolle');
  ok(aufruf('einsatz_speichern', { id: e1.id, material: [{ name: 'Moxon', anzahl: 2 }, { name: '', anzahl: 1 }] }, tom.token));
  assert.match(nein(aufruf('einsatz_speichern', { id: e1.id, ampel: { hund: { farbe: 'gruen' } } }, max.token), 'Helfer ändern die Ampel nicht').fehler, /Regionalleitung/);
  ok(aufruf('einsatz_speichern', { id: e1.id, ampel: { hund: { farbe: 'rot', notiz: 'beißt' }, mensch: { farbe: 'lila' } } }, rita.token));
  ok(aufruf('einsatz_speichern', { id: e1.id, kontakte: [{ funktion: 'Polizei', name: 'Hr. Foley', telefon: '110' }, {}] }, max.token));
  let det = ok(aufruf('einsatz_speichern', { id: e1.id, besprechung: { rollen: true, abbruchwort: 'Amsel', fremd: true } }, max.token));
  const ein = det.details.einsatz;
  assert.equal(ein.rollen[max.mitgliedId], 'P1');
  assert.equal(det.team.find((t) => t.id === tom.mitgliedId).einsatzRolle, 'P2');
  assert.deepEqual(det.team.find((t) => t.id === tom.mitgliedId).material, [{ name: 'Moxon', anzahl: 2 }]);
  assert.equal(ein.ampel.hund.farbe, 'rot'); assert.equal(ein.ampel.mensch.farbe, '', 'ungültige Farbe verworfen');
  assert.equal(ein.kontakte.length, 1); assert.equal(ein.besprechung.abbruchwort, 'Amsel'); assert.equal(ein.besprechung.fremd, undefined);
  nein(aufruf('einsatz_speichern', { id: e1.id, ampel: {} }, eva.token), 'nicht im Team, keine Leitung');
  // Bearbeiten der Anfrage erhält die Einsatzplanung
  ok(aufruf('anfrage_bearbeiten', { ...anfrage, id: e1.id, beschreibung: 'Einsatz-Test geändert' }, rita.token));
  det = ok(aufruf('anfrage_detail', { id: e1.id }, max.token));
  assert.equal(det.details.einsatz.ampel.hund.farbe, 'rot', 'Einsatz bleibt beim Bearbeiten erhalten');
}

// Tierheime: Einladung durch Regionalleitung, eigene Plätze pflegen, Transportziel im Fall
{
  nein(aufruf('registrieren', { code: ok(aufruf('einladung_erstellen', { rolle: 'tierheim', regionen: [muc] }, rita.token)).code, vorname: 'Ohne', nachname: 'Name', telefon: '0171 9', datenschutz: true }), 'Name des Tierheims Pflicht');
  const th = neu('tierheim', [muc], 'Tina', 'Tierheim', { organisation: 'Tierheim Riem' });
  const th2 = neu('tierheim', [ebe], 'Ebbi', 'Heim', { organisation: 'Tierheim Ebersberg' });
  nein(aufruf('tierheim_speichern', { plz: '123' }, th.token), 'PLZ prüfen');
  let t = ok(aufruf('tierheim_speichern', { plaetze: 3, plaetzeGesamt: 40, strasse: 'Riemer Str. 1', plz: '81829', ort: 'München' }, th.token));
  assert.equal(t.plaetze, 3); assert.equal(t.name, 'Tierheim Riem');
  nein(aufruf('tierheim_speichern', { id: th.mitgliedId, plaetze: 9 }, max.token), 'fremdes Tierheim');
  ok(aufruf('tierheim_speichern', { id: th.mitgliedId, plaetze: 2 }, rita.token));
  assert.equal(ok(aufruf('start', {}, th.token)).tierheim.plaetze, 2);
  nein(aufruf('anfrage_anlegen', anfrage, th.token), 'Tierheim legt keine Anfragen an');
  const tA = behoerdeAnlegen({ ...anfrage, beschreibung: 'Transport-Test' }, vet.token);
  assert.equal(ok(aufruf('anfragen_liste', {}, th.token)).length, 0, 'Tierheim sieht nichts ohne Transport');
  ok(aufruf('anfrage_uebernehmen', { id: tA.id, rolle: 'P1' }, max.token));
  const wahl = ok(aufruf('tierheime_liste', { anfrageId: tA.id }, max.token));
  assert.ok(wahl.some((x) => x.id === th.mitgliedId), 'Tierheim der Region');
  assert.ok(wahl.some((x) => x.id === th2.mitgliedId), 'Tierheim der Nachbarregion');
  // Vorauswahl auf der Karte „Wer ist wo?“ (für das ganze Team), verschwindet mit der Zielwahl
  const kz = { schluessel: th.mitgliedId, name: 'Tierheim Riem', art: 'tierheim', strasse: 'Brukenthalstr. 6', plz: '81829', ort: 'München', telefon: '', lat: 48.13, lon: 11.69 };
  nein(aufruf('karte_ziel', { id: tA.id, an: true, ziel: kz }, vet.token), 'Behörde markiert nichts');
  nein(aufruf('karte_ziel', { id: tA.id, an: true, ziel: { ...kz, lat: 'x' } }, max.token), 'Lage ist Pflicht');
  ok(aufruf('karte_ziel', { id: tA.id, an: true, ziel: kz }, max.token));
  const kz2 = ok(aufruf('karte_ziel', { id: tA.id, an: true, ziel: { ...kz, schluessel: 'v:x', name: 'Tierheim X' } }, max.token)).details.kartenZiele;
  assert.equal(kz2.length, 2);
  assert.equal(kz2[0].von, 'Max Muster');
  assert.equal(ok(aufruf('karte_ziel', { id: tA.id, an: true, ziel: kz }, max.token)).details.kartenZiele.length, 2, 'kein Doppel');
  assert.deepEqual(ok(aufruf('karte_ziel', { id: tA.id, an: false, ziel: { schluessel: 'v:x' } }, max.token)).details.kartenZiele.map((z) => z.schluessel), [th.mitgliedId]);
  nein(aufruf('transport_setzen', { id: tA.id, tierheimId: th.mitgliedId }, vet.token), 'Behörde setzt kein Transportziel');
  const det = ok(aufruf('transport_setzen', { id: tA.id, tierheimId: th.mitgliedId }, max.token));
  assert.equal(det.details.transport.name, 'Tierheim Riem');
  assert.deepEqual(det.details.kartenZiele, [], 'Vorauswahl verschwindet mit der Zielwahl');
  assert.equal(ok(aufruf('anfragen_liste', {}, th.token)).length, 1, 'Tierheim sieht den Hund, der kommt');
  ok(aufruf('anfrage_bearbeiten', { ...anfrage, id: tA.id }, rita.token));
  assert.equal(ok(aufruf('anfrage_detail', { id: tA.id }, th.token)).details.transport.tierheimId, th.mitgliedId, 'Transport bleibt beim Bearbeiten');
  assert.equal(ok(aufruf('regionen_verwaltung', {}, admin.token)).find((r) => r.id === muc).helferIds.includes(th.mitgliedId), false, 'Tierheim ist kein Helfer');
  // Tierheim aus dem Verzeichnis (ohne Zugang) als Ziel
  const vz = { id: 'v-85221-tierheim-dachau', name: 'Tierheim Dachau', strasse: 'Roßwachtstr. 33', plz: '85221', ort: 'Dachau', telefon: '08131 53610' };
  nein(aufruf('transport_setzen', { id: tA.id, verzeichnis: { ...vz, plz: '852' } }, max.token), 'PLZ wird geprüft');
  nein(aufruf('transport_setzen', { id: tA.id, verzeichnis: { ...vz, name: '' } }, max.token), 'Name ist Pflicht');
  const vd = ok(aufruf('transport_setzen', { id: tA.id, verzeichnis: vz }, max.token)).details.transport;
  assert.equal(vd.name, 'Tierheim Dachau');
  assert.equal(vd.tierheimId, '');
  assert.equal(vd.verzeichnisId, vz.id);
  nein(aufruf('aufnahme_antworten', { id: tA.id, zusage: 'zugesagt' }, th.token), 'fremdes Tierheim sagt nicht zu');
  const tel = ok(aufruf('aufnahme_antworten', { id: tA.id, zusage: 'zugesagt', notiz: 'Frau Huber am Telefon' }, max.token)).details.transport;
  assert.equal(tel.zusage, 'zugesagt', 'Team trägt telefonische Zusage ein');
  assert.equal(tel.telefonisch, true);
  assert.equal(ok(aufruf('anfragen_liste', {}, th.token)).length, 0, 'bisheriges Tierheim sieht den Hund nicht mehr');
  // Notfall-Pflegestelle: eigener Zugang, Angaben, als Transportziel wählbar, kein Helfer
  const ps = neu('pflegestelle', [muc], 'Petra', 'Pflege', { organisation: 'Pflegestelle Pflege' });
  const pd = ok(aufruf('tierheim_speichern', { plaetze: 1, plaetzeGesamt: 2, maxTage: 21, eignung: ['gross', 'zwinger', 'quatsch'], qualifikation: 'Sachkunde', strasse: 'Lindenweg 4', plz: '85748', ort: 'Garching' }, ps.token));
  assert.equal(pd.art, 'pflegestelle');
  assert.deepEqual(pd.eignung, ['gross', 'zwinger'], 'nur bekannte Eignungen');
  assert.equal(pd.maxTage, 21);
  const wahl2 = ok(aufruf('tierheime_liste', { anfrageId: tA.id }, max.token));
  assert.ok(wahl2.some((x) => x.id === ps.mitgliedId && x.art === 'pflegestelle'), 'Pflegestelle in der Zielauswahl');
  assert.ok(ok(aufruf('tierheime_liste', { art: 'pflegestelle' }, admin.token)).every((x) => x.art === 'pflegestelle'), 'Filter nach Art');
  const pt = ok(aufruf('transport_setzen', { id: tA.id, tierheimId: ps.mitgliedId }, max.token)).details.transport;
  assert.equal(pt.art, 'pflegestelle');
  assert.equal(ok(aufruf('anfragen_liste', {}, ps.token)).length, 1, 'Pflegestelle sieht den Hund, der kommt');
  // Aufnahme-Zusage
  assert.equal(pt.zusage, 'angefragt', 'neues Ziel ist angefragt');
  const psSicht = ok(aufruf('anfrage_detail', { id: tA.id }, ps.token));
  assert.equal(psSicht.rechte.aufnahmeAntworten, true, 'Pflegestelle darf antworten');
  assert.equal(ok(aufruf('anfrage_detail', { id: tA.id }, max.token)).rechte.aufnahmeAntworten, false, 'Helfer antwortet nicht für die Pflegestelle');
  nein(aufruf('aufnahme_antworten', { id: tA.id, zusage: 'zugesagt' }, max.token), 'Helfer sagt nicht für eine App-Pflegestelle zu');
  nein(aufruf('aufnahme_antworten', { id: tA.id, zusage: 'vielleicht' }, ps.token), 'nur zugesagt/abgelehnt');
  const zu = ok(aufruf('aufnahme_antworten', { id: tA.id, zusage: 'abgelehnt', notiz: 'heute voll' }, ps.token));
  assert.equal(zu.details.transport.zusage, 'abgelehnt');
  assert.equal(zu.details.transport.zusageNotiz, 'heute voll');
  assert.ok(zu.verlauf.some((v) => v.aktion.startsWith('Aufnahme abgelehnt')));
  assert.equal(ok(aufruf('aufnahme_antworten', { id: tA.id, zusage: 'zugesagt' }, ps.token)).details.transport.zusage, 'zugesagt');
  const imListe = ok(aufruf('anfragen_liste', {}, max.token)).find((x) => x.id === tA.id);
  assert.deepEqual(imListe.ziel, { name: imListe.ziel.name, art: 'pflegestelle', zusage: 'zugesagt' }, 'Ziel und Zusage in der Liste');
  nein(aufruf('anfrage_anlegen', { ...anfrage }, ps.token), 'Pflegestelle legt keine Anfragen an');
  assert.equal(ok(aufruf('regionen_verwaltung', {}, admin.token)).find((r) => r.id === muc).helferIds.includes(ps.mitgliedId), false, 'Pflegestelle ist kein Helfer');
  // Übernahmeprotokoll
  nein(aufruf('protokoll_speichern', { id: tA.id, protokoll: { uebernehmer: '', fristBis: '2026-12-15' } }, max.token), 'Übernehmer Pflicht');
  nein(aufruf('protokoll_speichern', { id: tA.id, protokoll: { uebernehmer: 'Petra', fristBis: '' } }, max.token), 'Frist Pflicht');
  nein(aufruf('protokoll_speichern', { id: tA.id, protokoll: { uebernehmer: 'Petra', fristBis: '2026-12-15' } }, ps.token), 'Pflegestelle schreibt kein Protokoll');
  nein(aufruf('protokoll_speichern', { id: tA.id, protokoll: { uebernehmer: 'Petra', fristBis: '2026-12-15' } }, vet.token), 'Behörde schreibt kein Protokoll');
  const pr = ok(aufruf('protokoll_speichern', { id: tA.id, protokoll: { uebernehmer: 'Pflegestelle Pflege', uebernehmerArt: 'pflegestelle', fristBis: '2026-12-15T00:00', zeitpunkt: '2026-12-01T18:30', zustand: 'mager, sonst gut', uebernehmerArtX: 1 } }, max.token)).details.protokoll;
  assert.equal(pr.fristBis, '2026-12-15');
  assert.equal(pr.uebernehmerArt, 'pflegestelle');
  assert.equal(pr.zustand, 'mager, sonst gut');
  assert.ok(pr.erstelltVon && pr.erstelltAm);
  assert.equal(ok(aufruf('anfrage_detail', { id: tA.id }, ps.token)).details.protokoll.uebernehmer, 'Pflegestelle Pflege', 'Pflegestelle sieht das Protokoll');
}

// Anfrage → Auftrag: freigegebene Meldungen sind bestätigt, Mitglieder-Anfragen erst nach Bestätigung durch die Regionalleitung
{
  const behoerdenFall = ok(aufruf('anfragen_liste', {}, admin.token)).find((x) => x.quelle === 'behoerde' && !['ungeprueft', 'angebot', 'verworfen'].includes(x.status));
  if (behoerdenFall) assert.equal(behoerdenFall.bestaetigt, true, 'freigegebene Behörden-Meldung ist ein Auftrag');
  pushes.length = 0; Object.keys(cache).filter((k) => k.startsWith('leitpush_')).forEach((k) => delete cache[k]);
  const mA = ok(aufruf('anfrage_anlegen', { ...anfrage, beschreibung: 'Bestätigungs-Test' }, max.token));
  assert.equal(mA.status, 'ungeprueft', 'Mitglieder-Anfrage wird erst geprüft');
  assert.equal(pushAn('T-mia').length + pushAn('T-tom').length, 0, 'vor der Prüfung kein Push an Helfer');
  assert.equal(pushAn('T-rita').length, 1, 'Regionalleitung soll prüfen');
  const vorher = ok(aufruf('anfrage_detail', { id: mA.id }, rita.token));
  assert.equal(vorher.bestaetigt, false, 'Mitglieder-Anfrage ist noch kein Auftrag');
  assert.equal(ok(aufruf('anfrage_detail', { id: mA.id }, max.token)).status, 'ungeprueft', 'Ersteller sieht seine ungeprüfte Anfrage');
  nein(aufruf('anfrage_uebernehmen', { id: mA.id }, mia.token ?? max.token), 'ungeprüft nicht übernehmbar');
  nein(aufruf('anfrage_pruefen', { id: mA.id, freigeben: true, ampel: AMPEL_VOLL }, max.token), 'Mitglied prüft nicht');
  nein(aufruf('anfrage_pruefen', { id: mA.id, freigeben: true, ampel: AMPEL_VOLL, helferBenoetigt: 7 }, rita.token), 'Helferzahl 1–5');
  const nachher = ok(aufruf('anfrage_pruefen', { id: mA.id, freigeben: true, ampel: AMPEL_VOLL, helferBenoetigt: 2 }, rita.token));
  assert.equal(nachher.status, 'offen', 'ohne Angebot direkt offen');
  const nd = ok(aufruf('anfrage_detail', { id: mA.id }, max.token));
  assert.equal(nd.bestaetigt, true, 'nach der Prüfung ein Auftrag');
  assert.equal(nd.helferBenoetigt, 2);
  assert.ok(nd.verlauf.some((v) => v.aktion === 'Meldung geprüft und freigegeben'));
  // Angebot auf Wunsch der Leitung
  const mB = ok(aufruf('anfrage_anlegen', { ...anfrage, beschreibung: 'Mit Angebot' }, max.token));
  assert.equal(ok(aufruf('anfrage_pruefen', { id: mB.id, freigeben: true, ampel: AMPEL_VOLL, mitAngebot: true, kategorie: 'einfach' }, rita.token)).status, 'angebot', 'Angebot an den Auftraggeber');
  const rA = ok(aufruf('anfrage_anlegen', { ...anfrage, beschreibung: 'von der Regionalleitung' }, rita.token));
  assert.equal(ok(aufruf('anfrage_detail', { id: rA.id }, max.token)).bestaetigt, true, 'von der Regionalleitung angelegt = sofort Auftrag');
}

// Behörden: nur eigene Fälle, Aktenzeichen, Helfer anonym
{
  const vet2 = neu('behoerde', [muc], 'Otto', 'Ordnung', { organisation: 'Ordnungsamt' });
  const b1 = behoerdeAnlegen({ ...anfrage, beschreibung: 'Behörden-Test', auftraggeber: { ...anfrage.auftraggeber, aktenzeichen: 'OA-7', ansprechpartner: 'PHK Meier' } }, vet2.token);
  assert.equal(ok(aufruf('anfragen_liste', { filter: 'alle' }, vet2.token)).every((x) => x.id === b1.id), true, 'nur eigene Fälle');
  nein(aufruf('anfrage_detail', { id: b1.id }, vet.token), 'andere Behörde sieht den Fall nicht');
  ok(aufruf('anfrage_uebernehmen', { id: b1.id, rolle: 'P1' }, max.token));
  const tom2 = neu('mitglied', [muc], 'Paul', 'Vier');
  const zwei = neu('mitglied', [muc], 'Zora', 'Zwei'), drei = neu('mitglied', [muc], 'Dirk', 'Drei');
  // Rollen der Reihe nach: P4 erst, wenn P1–P3 vergeben sind
  const zuFrueh = nein(aufruf('anfrage_helfen', { id: b1.id, dabei: true, rolle: 'P4' }, tom2.token), 'P4 vor P2/P3');
  assert.match(zuFrueh.fehler, /Zuerst müssen P2 und P3 vergeben werden/);
  nein(aufruf('anfrage_helfen', { id: b1.id, dabei: true, rolle: 'P3' }, drei.token), 'P3 vor P2');
  ok(aufruf('anfrage_helfen', { id: b1.id, dabei: true, rolle: 'P2' }, zwei.token));
  ok(aufruf('anfrage_helfen', { id: b1.id, dabei: true, rolle: 'P3' }, drei.token));
  ok(aufruf('anfrage_helfen', { id: b1.id, dabei: true, rolle: 'P4' }, tom2.token));
  ok(aufruf('anfrage_helfen', { id: b1.id, dabei: true, rolle: 'P5' }, rita.token));
  // Rolle ändern: keine Lücke entstehen lassen
  assert.match(nein(aufruf('einsatz_speichern', { id: b1.id, rolle: 'P5' }, max.token), 'P1 abgeben mit Lücke').fehler, /P1/);
  assert.match(nein(aufruf('einsatz_speichern', { id: b1.id, rolle: 'P5' }, zwei.token), 'P2 abgeben mit Lücke').fehler, /P2/);
  nein(aufruf('einsatz_speichern', { id: b1.id, rolle: 'P4' }, drei.token), 'P3 abgeben mit Lücke');
  assert.equal(ok(aufruf('einsatz_speichern', { id: b1.id, rolle: 'P2' }, rita.token)).details.einsatz.rollen[rita.mitgliedId], 'P2', 'Wechsel ohne Lücke geht');
  ok(aufruf('einsatz_speichern', { id: b1.id, rolle: 'P5' }, rita.token));
  const sicht = ok(aufruf('anfrage_detail', { id: b1.id }, vet2.token));
  assert.equal(sicht.details.auftraggeber.aktenzeichen, 'OA-7');
  // Behörden sehen das Team mit Namen, Rollen und Telefonnummern
  assert.equal(sicht.uebernommenName, 'Max Muster');
  assert.ok(sicht.team.some((t) => t.name === 'Max Muster' && t.einsatzRolle === 'P1' && t.telefon), 'Helfer mit Namen und Telefon');
  assert.equal(sicht.team.filter((t) => t.telefon).length, sicht.team.length, 'alle Telefonnummern');
  assert.ok(JSON.stringify(sicht.verlauf).includes('Max Muster'), 'Namen im Verlauf');
  assert.equal(sicht.details.einsatz.material, undefined, 'interne Einsatzplanung bleibt verborgen');
  const liste = ok(aufruf('anfragen_liste', {}, vet2.token));
  assert.ok(JSON.stringify(liste).includes('Max Muster'), 'Liste mit Helfernamen');
  assert.equal(ok(aufruf('anfrage_detail', { id: b1.id }, max.token)).uebernommenName, 'Max Muster', 'Helfer sehen Namen');
}

// Kosten: Bestätigung vor dem Absenden, Prognose, Abrechnung mit Stau, Rechnung, Behörde sieht die Rechnung
{
  const { anfrage: _x, ...ohneKosten } = { anfrage: 1, ...anfrage, kostenAkzeptiert: false };
  nein(aufruf('anfrage_anlegen', ohneKosten, vet.token), 'Behörde muss Kosten bestätigen');
  assert.equal(nein(melden({ ...anfrage, beschreibung: 'Kosten nicht bestätigt', kostenAkzeptiert: false, auftraggeber: { name: 'K', telefon: '0160 7000001' } })).status, 400);
  const st = ok(aufruf('start', {}));
  assert.equal(st.einstellungen.kostenStunde, 85, 'Sätze öffentlich für die Prognose');
  ok(aufruf('einstellungen_speichern', { kostenPauschale: '5,50', rechnungMwst: 19, rechnungAbsender: 'SOS Hund e.V.' }, admin.token));
  nein(aufruf('einstellungen_speichern', { kostenLink: 'http://x' }, admin.token), 'nur https');
  const k1 = behoerdeAnlegen({ ...anfrage, beschreibung: 'Kosten-Test' }, vet.token);
  let det = ok(aufruf('anfrage_detail', { id: k1.id }, max.token));
  // Prognose: 2 × (1 × 85 + 2 × 30 × 0,40 + 5,50) = 229 bis 4 × (3 × 85 + 24 + 5,50) = 1138
  assert.deepEqual(det.details.kosten.prognose, { von: 229, bis: 1138 });
  nein(aufruf('kosten_abrechnen', { id: k1.id, helfer: [{ name: 'Max', stunden: 2 }] }, max.token), 'vor Übernahme');
  ok(aufruf('anfrage_uebernehmen', { id: k1.id, rolle: 'P1' }, max.token));
  nein(aufruf('kosten_abrechnen', { id: k1.id, helfer: [{ name: 'X', stunden: 1 }] }, eva.token), 'fremde dürfen nicht');
  nein(aufruf('kosten_angabe', { id: k1.id, stunden: 2 }, max.token), 'Angabe erst nach Abschluss');
  nein(aufruf('kosten_abrechnen', { id: k1.id, helfer: [{ name: 'Max', stunden: 2 }] }, rita.token), 'Abrechnen erst nach Abschluss');
  ok(aufruf('anfrage_status', { id: k1.id, status: 'abgeschlossen' }, max.token));
  assert.equal(ok(aufruf('anfragen_liste', { filter: 'alle' }, max.token)).find((x) => x.id === k1.id).angabeFehlt, true, 'Hinweis: Angabe fehlt');
  nein(aufruf('kosten_angabe', { id: k1.id, stunden: 0 }, max.token), 'Stunden Pflicht');
  nein(aufruf('kosten_angabe', { id: k1.id, stunden: 1 }, eva.token), 'nicht im Team');
  let ang = ok(aufruf('kosten_angabe', { id: k1.id, stunden: '2', km: '42,5', stauMin: 30, start: '85737 Ismaning' }, max.token));
  assert.equal(ang.details.kosten.angaben[max.mitgliedId].km, 42.5);
  assert.equal(ang.rechte.abrechnen, false, 'Helfer rechnet nicht ab');
  assert.equal(ok(aufruf('anfragen_liste', { filter: 'alle' }, max.token)).find((x) => x.id === k1.id).angabeFehlt, false);
  nein(aufruf('kosten_abrechnen', { id: k1.id, helfer: [{ name: 'Max', stunden: 2 }] }, max.token), 'nur Regionalleitung');
  assert.equal(ok(aufruf('anfrage_detail', { id: k1.id }, rita.token)).rechte.abrechnen, true);
  det = ok(aufruf('kosten_abrechnen', { id: k1.id, helfer: [{ id: max.mitgliedId, name: 'Max Muster', stunden: 2, km: '42,5', stauMin: 30 }, { name: '' }] }, rita.token));
  const ab = det.details.kosten.abrechnung;
  // 2 × 85 + 0,5 × 85 + 42,5 × 0,40 + 5,50 = 235,00 netto, 19 % = 44,65
  assert.equal(ab.posten.length, 1); assert.equal(ab.netto, 235); assert.equal(ab.mwst, 44.65); assert.equal(ab.brutto, 279.65);
  assert.match(ab.nummer, /^R-\d{4}-\d{4}$/); assert.equal(ab.absender, 'SOS Hund e.V.');
  ok(aufruf('anfrage_bearbeiten', { ...anfrage, id: k1.id }, rita.token));
  const vSicht = ok(aufruf('anfrage_detail', { id: k1.id }, vet.token)).details.kosten.abrechnung;
  assert.equal(vSicht.brutto, 279.65, 'Abrechnung bleibt beim Bearbeiten, Behörde sieht sie');
  assert.equal(vSicht.posten[0].name, 'Max Muster', 'Behörde sieht Namen auf der Rechnung');
  ok(aufruf('einstellungen_speichern', { kostenPauschale: 0, rechnungMwst: 0 }, admin.token));
}

// Doppelte Zugänge erkennen und zusammenführen
{
  const d1 = neu('mitglied', [ebe], 'Dora', 'Doppel', { telefon: '0175 5550000' });
  const d2 = neu('mitglied', [muc], 'Dora', 'Doppelt', { telefon: '+49 175 5550000', email: 'dora@example.org' });
  const gruppen = ok(aufruf('dubletten_liste', {}, admin.token));
  const g = gruppen.find((x) => x.zugaenge.some((z) => z.id === d1.mitgliedId));
  assert.ok(g && g.zugaenge.some((z) => z.id === d2.mitgliedId), 'gleiche Nummer erkannt');
  assert.ok(g.grund.includes('gleiche Telefonnummer'));
  const dA = behoerdeAnlegen({ ...anfrage, beschreibung: 'Dubletten-Test' }, vet.token);
  ok(aufruf('anfrage_uebernehmen', { id: dA.id, rolle: 'P1' }, d2.token));
  nein(aufruf('mitglieder_zusammenfuehren', { behalten: d1.mitgliedId, weg: d2.mitgliedId }, rita.token), 'nur Admin');
  const m = ok(aufruf('mitglieder_zusammenfuehren', { behalten: d1.mitgliedId, weg: d2.mitgliedId }, admin.token));
  assert.deepEqual(m.regionen.sort(), [muc, ebe].sort(), 'Regionen vereint');
  assert.equal(m.email, 'dora@example.org', 'fehlende E-Mail übernommen');
  nein(aufruf('ich', {}, d2.token), 'alter Zugang abgemeldet');
  const det = ok(aufruf('anfrage_detail', { id: dA.id }, d1.token));
  assert.equal(det.uebernommenVon, d1.mitgliedId, 'Einsatz übernommen');
  assert.equal(det.details.einsatz.rollen[d1.mitgliedId], 'P1', 'Rolle übernommen');
  assert.equal(ok(aufruf('dubletten_liste', {}, admin.token)).some((x) => x.zugaenge.some((z) => z.id === d1.mitgliedId)), false);
}

// Live-Standorte im Einsatz
{
  const sA = behoerdeAnlegen({ ...anfrage, beschreibung: 'Standort-Test' }, vet.token);
  nein(aufruf('standort_senden', { id: sA.id, lat: 48.2, lon: 11.6 }, max.token), 'erst nach Übernahme');
  ok(aufruf('anfrage_uebernehmen', { id: sA.id, rolle: 'P1' }, max.token));
  nein(aufruf('standort_senden', { id: sA.id, lat: 'x', lon: 11.6 }, max.token), 'ungültig');
  ok(aufruf('standort_senden', { id: sA.id, lat: 48.21, lon: 11.67, genau: 12 }, max.token));
  assert.equal(ok(aufruf('standort_senden', { id: sA.id, lat: 48.22, lon: 11.67 }, max.token)).gedrosselt, true, 'gedrosselt');
  nein(aufruf('standort_senden', { id: sA.id, lat: 48.2, lon: 11.6 }, eva.token), 'nicht im Team');
  const l1 = ok(aufruf('standorte', { id: sA.id }, rita.token));
  assert.equal(l1.length, 1); assert.equal(l1[0].rolle, 'P1'); assert.equal(l1[0].lat, 48.21);
  assert.equal(ok(aufruf('standorte', { id: sA.id }, admin.token)).length, 1, 'Admin sieht');
  nein(aufruf('standorte', { id: sA.id }, vet.token), 'Behörde sieht keine Standorte');
  nein(aufruf('standorte', { id: sA.id }, eva.token), 'fremde Helfer nicht');
  ok(aufruf('standort_beenden', { id: sA.id }, max.token));
  assert.equal(ok(aufruf('standorte', { id: sA.id }, rita.token)).length, 0, 'ausgeschaltet');
  for (const k of Object.keys(cache)) if (k.startsWith('stand_')) delete cache[k];
  ok(aufruf('standort_senden', { id: sA.id, lat: 48.21, lon: 11.67 }, max.token));
  ok(aufruf('anfrage_status', { id: sA.id, status: 'abgeschlossen', notiz: 'fertig' }, max.token));
  assert.equal(intern.zeilen_('Standorte').filter((r) => r.anfrageId === sA.id).length, 0, 'beim Abschluss gelöscht');
}

// Stand der Bearbeitung für den Auftraggeber über den persönlichen Link
{
  const m = ok(melden({ ...anfrage, beschreibung: 'Status-Link-Test', datenschutz: true, auftraggeber: { name: 'Petra Privat', telefon: '0160 7770001', email: 'p@example.org' } }));
  assert.match(m.statusToken, /^[0-9a-f]{32}$/);
  nein(aufruf('fall_status', { token: 'x' }), 'ungültig');
  nein(aufruf('fall_status', { token: '0'.repeat(32) }), 'unbekannt');
  let st = ok(aufruf('fall_status', { token: m.statusToken }));
  assert.equal(st.nummer, m.nummer); assert.equal(st.status, 'ungeprueft'); assert.equal(st.verlauf.length, 1);
  const id = ok(aufruf('anfragen_liste', {}, rita.token)).find((x) => x.nummer === m.nummer).id;
  mails.length = 0;
  ok(aufruf('anfrage_pruefen', { id, freigeben: true, kategorie: 'einfach', ampel: AMPEL_VOLL }, rita.token));
  assert.equal(mails.filter((x) => x.to === 'p@example.org' && /Angebot/.test(x.subject)).length, 1, 'Angebots-Mail mit Link');
  assert.ok(mails.find((x) => x.to === 'p@example.org').body.includes('#/stand/' + m.statusToken));
  st = ok(aufruf('fall_status', { token: m.statusToken }));
  assert.equal(st.status, 'angebot'); assert.equal(st.angebot.offen, true); assert.equal(st.angebot.von, 150); assert.equal(st.angebot.saetze.stunde, 85);
  nein(aufruf('anfrage_uebernehmen', { id, rolle: 'P1' }, max.token), 'vor Annahme nicht übernehmbar');
  nein(aufruf('angebot_antwort', { token: m.statusToken }), 'annehmen oder ablehnen');
  pushes.length = 0;
  st = ok(aufruf('angebot_antwort', { token: m.statusToken, annehmen: true }));
  assert.equal(st.status, 'offen'); assert.equal(st.angebot.wie, 'link'); assert.ok(st.angebot.angenommen);
  assert.equal(pushAn('T-max').length, 1, 'nach Annahme Push an Helfer');
  nein(aufruf('angebot_antwort', { token: m.statusToken, annehmen: false }), 'nach Annahme nicht mehr ablehnbar');
  ok(aufruf('anfrage_uebernehmen', { id, rolle: 'P1', notiz: 'geheime Notiz' }, max.token));
  ok(aufruf('anfrage_status', { id, status: 'gesichert' }, max.token));
  ok(aufruf('anfrage_status', { id, status: 'abgeschlossen' }, max.token));
  ok(aufruf('kosten_abrechnen', { id, helfer: [{ id: max.mitgliedId, name: 'Max Muster', stunden: 1, km: 10 }] }, rita.token));
  st = ok(aufruf('fall_status', { token: m.statusToken }));
  assert.deepEqual(st.verlauf.map((v) => v.status), ['ungeprueft', 'angebot', 'offen', 'uebernommen', 'gesichert', 'abgeschlossen']);
  const text = JSON.stringify(st);
  assert.ok(!text.includes('Max') && !text.includes('geheime Notiz'), 'keine Namen, keine Notizen');
  assert.equal(st.rechnung.posten[0].name, 'P1'); assert.ok(st.rechnung.brutto > 0);
  ok(aufruf('anfrage_bearbeiten', { ...anfrage, id }, rita.token));
  assert.equal(ok(aufruf('fall_status', { token: m.statusToken })).nummer, m.nummer, 'Link bleibt nach Bearbeiten gültig');
  assert.equal(ok(aufruf('status_link', { id }, max.token)).token, m.statusToken);
  nein(aufruf('status_link', { id }, eva.token), 'fremde nicht');
}

// Angebot abgelehnt → Fall abgebrochen, Regionalleitung informiert
{
  const m = ok(melden({ ...anfrage, beschreibung: 'Ablehnungs-Test', datenschutz: true, auftraggeber: { name: 'Albert Ablehn', telefon: '0160 7770002' } }));
  const id = ok(aufruf('anfragen_liste', {}, rita.token)).find((x) => x.nummer === m.nummer).id;
  ok(aufruf('anfrage_pruefen', { id, freigeben: true, kategorie: 'einfach', ampel: AMPEL_VOLL }, rita.token));
  pushes.length = 0;
  const st = ok(aufruf('angebot_antwort', { token: m.statusToken, annehmen: false, grund: 'zu teuer' }));
  assert.equal(st.status, 'abgebrochen'); assert.match(st.statusText, /abgelehnt/); assert.ok(st.angebot.abgelehnt);
  assert.equal(pushAn('T-rita').length, 1, 'Regionalleitung bekommt Push'); assert.equal(pushAn('T-max').length, 0);
}

// Ausrüstung im Konto und Auswahl beim Übernehmen
{
  const eq = neu('mitglied', [muc], 'Eddi', 'Equip');
  ok(aufruf('profil_speichern', { profil: { qualifikation: 'Sachkunde', fahrzeug: true, ausruestung: [{ name: 'Moxon', anzahl: 2 }, { name: 'Wärmedecke', anzahl: 1 }, { name: '' }] } }, eq.token));
  const ich = ok(aufruf('ich', {}, eq.token));
  assert.deepEqual(ich.profil.ausruestung, [{ name: 'Moxon', anzahl: 2 }, { name: 'Wärmedecke', anzahl: 1 }]);
  assert.equal(ich.profil.fahrzeug, true);
  const eA = behoerdeAnlegen({ ...anfrage, beschreibung: 'Equipment-Test' }, vet.token);
  ok(aufruf('anfrage_uebernehmen', { id: eA.id, rolle: 'P1', material: [{ name: 'Moxon', anzahl: 1 }, { name: 'Leine extra lang', anzahl: 1 }] }, eq.token));
  ok(aufruf('anfrage_helfen', { id: eA.id, dabei: true, rolle: 'P2', material: [{ name: 'Helm', anzahl: 1 }, { name: 'Moxon', anzahl: 3 }] }, max.token));
  const det = ok(aufruf('anfrage_detail', { id: eA.id }, rita.token));
  assert.deepEqual(det.team.find((t) => t.id === eq.mitgliedId).material, [{ name: 'Moxon', anzahl: 1 }, { name: 'Leine extra lang', anzahl: 1 }]);
  assert.equal(det.team.find((t) => t.id === max.mitgliedId).material.length, 2);
  // Tierheim-Angaben bleiben beim Profil-Speichern erhalten
  const th = neu('tierheim', [muc], 'Theo', 'Heim', { organisation: 'Tierheim Test' });
  ok(aufruf('tierheim_speichern', { plaetze: 4 }, th.token));
  ok(aufruf('profil_speichern', { telefon: '0170 1', profil: {} }, th.token));
  assert.equal(ok(aufruf('start', {}, th.token)).tierheim.plaetze, 4, 'Profil zusammengeführt');
}

// Aufgaben der Leitung und Zuordnung des Transportziels
{
  const fall = ok(aufruf('anfrage_anlegen', { ...anfrage, beschreibung: 'Aufgaben-Test' }, rita.token));
  const heim = neu('tierheim', [muc], 'Hilde', 'Heim', { organisation: 'Tierheim Aufgaben' });
  assert.equal(ok(aufruf('anfrage_detail', { id: fall.id }, rita.token)).rechte.aufgaben, true);
  nein(aufruf('aufgabe_setzen', { id: fall.id, aufgabe: 'unterbringung', an: true }, max.token), 'Helfer setzt keine Aufgaben');
  nein(aufruf('aufgabe_setzen', { id: fall.id, aufgabe: 'kaffee', an: true }, rita.token), 'nur bekannte Aufgaben');
  let d = ok(aufruf('aufgabe_setzen', { id: fall.id, aufgabe: 'unterbringung', an: true }, rita.token));
  assert.equal(d.details.aufgaben.unterbringung.name, 'Rita Leiter');
  // direkt zuordnen ohne Rückmeldung
  d = ok(aufruf('transport_setzen', { id: fall.id, tierheimId: heim.mitgliedId, modus: 'direkt' }, rita.token));
  assert.equal(d.details.transport.zusage, 'zugeordnet');
  assert.equal(ok(aufruf('anfrage_detail', { id: fall.id }, heim.token)).rechte.aufnahmeAntworten, false, 'bei direkter Zuordnung keine Zusage-Knöpfe');
  // Helfer im Team: Bereich gesperrt, bis er die Unterbringung selbst übernimmt
  ok(aufruf('anfrage_uebernehmen', { id: fall.id, rolle: 'P1' }, max.token));
  nein(aufruf('transport_setzen', { id: fall.id, tierheimId: heim.mitgliedId, modus: 'anfragen' }, max.token), 'gesperrt, solange Rita zuständig ist');
  nein(aufruf('aufgabe_setzen', { id: fall.id, aufgabe: 'pruefen', an: true }, max.token), 'Helfer übernimmt nur die Unterbringung');
  d = ok(aufruf('aufgabe_setzen', { id: fall.id, aufgabe: 'unterbringung', an: true }, max.token));
  assert.equal(d.details.aufgaben.unterbringung.id, max.mitgliedId, 'Helfer hat übernommen');
  d = ok(aufruf('transport_setzen', { id: fall.id, tierheimId: heim.mitgliedId, modus: 'anfragen' }, max.token));
  assert.equal(d.details.transport.zusage, 'angefragt');
  // Admin übernimmt; Regionalleitung ist gesperrt, kann aber selbst übernehmen
  d = ok(aufruf('aufgabe_setzen', { id: fall.id, aufgabe: 'abrechnung', an: true }, admin.token));
  assert.equal(d.details.aufgaben.abrechnung.rolle, 'admin');
  nein(aufruf('aufgabe_setzen', { id: fall.id, aufgabe: 'abrechnung', an: false }, rita.token), 'nur der Zuständige oder Admin gibt zurück');
  d = ok(aufruf('aufgabe_setzen', { id: fall.id, aufgabe: 'abrechnung', an: true }, rita.token));
  assert.equal(d.details.aufgaben.abrechnung.name, 'Rita Leiter', 'Regionalleitung übernimmt Admin-Aufgabe');
  d = ok(aufruf('aufgabe_setzen', { id: fall.id, aufgabe: 'pruefen', an: true }, admin.token));
  d = ok(aufruf('aufgabe_setzen', { id: fall.id, aufgabe: 'pruefen', an: false }, admin.token));
  assert.equal(d.details.aufgaben.pruefen, undefined);
  assert.ok(d.verlauf.some((v) => v.aktion === 'Prüfen & Angebot übernommen'));
}

// Ohne Zuständige: wer prüft, wird automatisch zuständig; danach ist es für andere gesperrt
{
  ok(melden({ ...anfrage, beschreibung: 'Sperr-Test', datenschutz: true }));
  const id = ok(aufruf('anfragen_liste', {}, rita.token)).find((x) => x.beschreibung === 'Sperr-Test')?.id;
  assert.ok(id, 'Meldung gefunden'); {
    ok(aufruf('anfrage_pruefen', { id, freigeben: false, notiz: 'Test' }, rita.token));
    assert.equal(ok(aufruf('anfrage_detail', { id }, rita.token)).details.aufgaben.pruefen.name, 'Rita Leiter', 'automatisch zuständig');
  }
}

// Kacheln der Startseite
{
  const st = ok(aufruf('start', {}, rita.token));
  const alle = ok(aufruf('anfragen_liste', { filter: 'alle' }, rita.token));
  assert.equal(st.nochOffen, alle.filter((x) => ['ungeprueft', 'angebot', 'offen'].includes(x.status)).length, 'Offen');
  assert.equal(st.inBearbeitung, alle.filter((x) => ['uebernommen', 'vor_ort', 'gesichert'].includes(x.status)).length, 'In Bearbeitung');
  assert.ok(st.abgeschlossen >= 1, 'Abgeschlossen der letzten 30 Tage');
}

// ---------------------------------------------------------------- Abläufe aus dem Bericht „Offene Fragen“ (Dezember 2026)
{
  const neuA = (rolle, regionen, vorname, nachname, extra = {}) => {
    const c = ok(aufruf('einladung_erstellen', { rolle, regionen }, admin.token)).code;
    ok(aufruf('registrieren', { code: c, vorname, nachname, telefon: '0172 ' + vorname, datenschutz: true, ...extra }));
    const r = ok(aufruf('registrierungen_liste', {}, admin.token)).find((x) => x.vorname === vorname);
    const f = ok(aufruf('registrierung_freigeben', { id: r.id }, admin.token));
    const sitzung = ok(aufruf('login', { name: vorname + ' ' + nachname, pin: f.pin }));
    if (rolle === 'mitglied' && extra.p1 !== false) ok(aufruf('p1_freigabe', { id: sitzung.mitgliedId, an: true }, admin.token));
    return sitzung;
  };
  const ALLES = { sos: true, uebernahme: true, status: true, verwaltung: true, mitteilungen: true };
  const rolf = neuA('regionalleiter', [muc], 'Rolf', 'Vertreter');
  const h1 = neuA('mitglied', [muc], 'Hanna', 'Eins');
  const h2 = neuA('mitglied', [muc], 'Hugo', 'Zwei');
  const h3 = neuA('mitglied', [muc], 'Heidi', 'Drei');
  const vet2 = neuA('behoerde', [muc], 'Volker', 'Amt', { organisation: 'veterinäramt lk  münchen' });
  for (const [x, t] of [[rolf, 'T-rolf'], [h1, 'T-h1'], [h2, 'T-h2'], [h3, 'T-h3'], [vet2, 'T-vet2']]) ok(aufruf('push_abo', { fcmToken: t, einstellungen: ALLES }, x.token));

  // Punkt 3: Hauptleitung, Stellvertretung, Abwesenheit
  const reg = { id: muc, name: 'LK München', plz: '85737, 857*, 80331-80339', nachbarn: [ebe] };
  nein(aufruf('region_speichern', { ...reg, hauptleitung: max.mitgliedId }, admin.token), 'Hauptleitung muss Regionalleiter sein');
  ok(aufruf('region_speichern', { ...reg, hauptleitung: rita.mitgliedId }, admin.token));
  assert.deepEqual(intern.leitung_([muc]), [rita.mitgliedId], 'Stufe 1: Hauptleitung');
  assert.deepEqual(intern.leitung_([muc], 2).sort(), [rita.mitgliedId, rolf.mitgliedId].sort(), 'Stufe 2: mit Stellvertretung');
  assert.ok(intern.leitung_([muc], 3).includes(admin.mitgliedId), 'Stufe 3: Admins');
  nein(aufruf('profil_speichern', { abwesendBis: '2099-01-01' }, max.token), 'Abwesenheit nur für die Leitung');
  nein(aufruf('profil_speichern', { abwesendBis: 'morgen' }, rita.token), 'Datum prüfen');
  ok(aufruf('profil_speichern', { abwesendBis: '2099-01-01' }, rita.token));
  assert.deepEqual(intern.leitung_([muc]), [rolf.mitgliedId], 'Hauptleitung abwesend → Stellvertretung');
  assert.equal(ok(aufruf('regionen_verwaltung', {}, admin.token)).find((r) => r.id === muc).hauptleitung, rita.mitgliedId);
  ok(aufruf('profil_speichern', { abwesendBis: '' }, rita.token));

  // 4.2: ungeprüfte Meldung – Erinnerung an die Stellvertretung, dann an die Admins
  pushes.length = 0;
  ok(melden({ ...anfrage, beschreibung: 'Erinnerungs-Test', auftraggeber: { name: 'Q', telefon: '0160 7000001' }, datenschutz: true }));
  const eId = ok(aufruf('anfragen_liste', {}, rita.token)).find((x) => x.beschreibung === 'Erinnerungs-Test').id;
  assert.equal(pushAn('T-rita').length, 1, 'Hauptleitung bekommt die Meldung');
  assert.equal(pushAn('T-rolf').length, 0, 'Stellvertretung zunächst nicht');
  assert.equal(intern.leitungErinnern_(), 0, 'noch zu früh');
  intern.aktualisiereZeile_('Anfragen', 'id', eId, (r) => { r.erstellt = new Date(Date.now() - 16 * 60000).toISOString(); return r; });
  assert.equal(intern.leitungErinnern_(), 1);
  assert.equal(pushAn('T-rolf').length, 1, 'Stufe 2: Stellvertretung erinnert');
  assert.equal(pushAn('T-admin').length, 0, 'Admins noch nicht');
  intern.aktualisiereZeile_('Anfragen', 'id', eId, (r) => { const j = JSON.parse(r.json); j.leitStufeAm = new Date(Date.now() - 16 * 60000).toISOString(); r.json = JSON.stringify(j); return r; });
  assert.equal(intern.leitungErinnern_(), 1);
  assert.equal(pushAn('T-admin').length, 1, 'Stufe 3: Admins');
  assert.equal(intern.leitungErinnern_(), 0, 'danach keine weitere Stufe');

  // 4.2: Angebot – Hinweis nach 2 Std., Verfall nach 24 Std.
  assert.equal(ok(aufruf('anfrage_pruefen', { id: eId, freigeben: true, kategorie: 'einfach', ampel: AMPEL_VOLL, helferBenoetigt: 2 }, rita.token)).status, 'angebot');
  pushes.length = 0;
  intern.angeboteErinnern_();
  assert.equal(pushAn('T-rita').length, 0, 'Angebot: noch zu früh');
  const angebotVor = (std) => intern.aktualisiereZeile_('Anfragen', 'id', eId, (r) => { const j = JSON.parse(r.json); j.angebot.erstellt = new Date(Date.now() - std * 3600e3).toISOString(); r.json = JSON.stringify(j); return r; });
  angebotVor(3); intern.angeboteErinnern_();
  assert.equal(pushAn('T-rita').length, 1, 'nach 2 Std. Hinweis an die Zuständige');
  intern.angeboteErinnern_();
  assert.equal(pushAn('T-rita').length, 1, 'Hinweis nur einmal');
  angebotVor(25); intern.angeboteErinnern_();
  const verf = ok(aufruf('anfrage_detail', { id: eId }, rita.token));
  assert.equal(verf.status, 'abgebrochen', 'Angebot verfallen');
  assert.ok(verf.details.angebot.verfallen);
  assert.match(ok(aufruf('fall_status', { token: verf.details.statusToken })).statusText, /nicht angenommen/);

  // Punkt 1: Helferzahl, P1 fest, Nachfragen, Start mit unvollständigem Team
  const t = behoerdeAnlegen({ ...anfrage, beschreibung: 'Team-Test' }, vet.token);
  nein(aufruf('helfer_benoetigt', { id: t.id, anzahl: 3 }, max.token), 'Helferzahl nur Leitung');
  nein(aufruf('helfer_benoetigt', { id: t.id, anzahl: 0 }, rita.token), '1–5');
  ok(aufruf('helfer_benoetigt', { id: t.id, anzahl: 3 }, rita.token));
  let td = ok(aufruf('anfrage_uebernehmen', { id: t.id, rolle: 'P3' }, h1.token));
  assert.equal(td.details.einsatz.rollen[h1.mitgliedId], 'P1', 'wer übernimmt, ist P1');
  assert.equal(td.helferBenoetigt, 3); assert.equal(td.team.length, 1);
  nein(aufruf('anfrage_helfen', { id: t.id, rolle: 'P1' }, h2.token), 'P1 ist vergeben');
  ok(aufruf('anfrage_helfen', { id: t.id, rolle: 'P2' }, h2.token));
  nein(aufruf('einsatz_speichern', { id: t.id, rolle: 'P1' }, h2.token), 'Mithelfer wird nicht P1');
  pushes.length = 0;
  intern.helferNachfragen_();
  assert.equal(pushAn('T-h3').length, 0, 'Nachfragen: noch zu früh');
  intern.aktualisiereZeile_('Anfragen', 'id', t.id, (r) => { r.uebernommenAm = new Date(Date.now() - 16 * 60000).toISOString(); return r; });
  intern.helferNachfragen_();
  assert.equal(pushAn('T-h3').length, 1, 'fehlende Helfer gesucht');
  assert.match(pushAn('T-h3')[0].data.titel, /Noch 1 Helfer gesucht/);
  assert.equal(pushAn('T-h2').length, 0, 'das Team bekommt die Nachfrage nicht');
  intern.helferNachfragen_();
  assert.equal(pushAn('T-h3').length, 1, 'nur einmal nachfragen');
  pushes.length = 0;
  ok(aufruf('anfrage_status', { id: t.id, status: 'vor_ort' }, h1.token));
  assert.ok(pushAn('T-rita').some((m) => /unvollständigem Team/.test(m.data.titel)), 'Leitung erfährt den Start mit unvollständigem Team');
  assert.ok(ok(aufruf('anfrage_detail', { id: t.id }, rita.token)).verlauf.some((v) => /unvollständigem Team \(2 von 3\)/.test(v.aktion)), 'Vermerk im Verlauf');
  ok(aufruf('anfrage_helfen', { id: t.id, rolle: 'P3' }, h3.token));
  assert.equal(nein(aufruf('anfrage_helfen', { id: t.id, rolle: 'P4' }, max.token)).status, 409, 'Team vollständig');
  assert.equal(ok(aufruf('anfrage_detail', { id: t.id }, max.token)).rechte.helfen, false, 'Mithelfen gesperrt');

  // 4.7 + 4.8: Rückgabe – Meldedatum bleibt, Mithelfer können übernehmen, sonst nach 10 Min. offen
  pushes.length = 0;
  const erst = ok(aufruf('anfrage_detail', { id: t.id }, rita.token)).erstellt;
  td = ok(aufruf('anfrage_zurueckgeben', { id: t.id, notiz: 'muss weg' }, h1.token));
  assert.equal(td.status, 'vor_ort', 'Status bleibt, solange Mithelfer übernehmen können');
  assert.ok(td.rueckgabe, 'Rückgabe offen');
  assert.equal(td.details.einsatz.rollen[h1.mitgliedId], undefined, 'Rolle des alten P1 entfernt');
  assert.equal(td.erstellt, erst, 'Meldedatum bleibt');
  assert.equal(pushAn('T-h2').length, 1, 'Mithelfer gefragt'); assert.equal(pushAn('T-h3').length, 1);
  assert.equal(ok(aufruf('anfrage_detail', { id: t.id }, h2.token)).rechte.uebernehmen, true);
  nein(aufruf('anfrage_uebernehmen', { id: t.id }, max.token), 'nur Mithelfer übernehmen nach einer Rückgabe');
  td = ok(aufruf('anfrage_uebernehmen', { id: t.id }, h2.token));
  assert.equal(td.uebernommenName, 'Hugo Zwei'); assert.equal(td.details.einsatz.rollen[h2.mitgliedId], 'P1');
  assert.equal(td.rueckgabe, null); assert.deepEqual(td.helfer.map((x) => x.name), ['Heidi Drei']);
  ok(aufruf('anfrage_zurueckgeben', { id: t.id }, h2.token));
  intern.rueckgabenAbschliessen_();
  assert.equal(ok(aufruf('anfrage_detail', { id: t.id }, rita.token)).status, 'vor_ort', 'vor Ablauf der Frist nicht offen');
  intern.aktualisiereZeile_('Anfragen', 'id', t.id, (r) => { const j = JSON.parse(r.json); j.rueckgabe.am = new Date(Date.now() - 11 * 60000).toISOString(); r.json = JSON.stringify(j); return r; });
  intern.rueckgabenAbschliessen_();
  td = ok(aufruf('anfrage_detail', { id: t.id }, rita.token));
  assert.equal(td.status, 'offen', 'nach 10 Min. ohne Nachfolger wieder offen');
  assert.equal(td.erstellt, erst, 'Meldedatum bleibt'); assert.ok(td.offenSeit > erst, 'offen seit neu');

  // 4.4: auch nach der Weitergabe niemand → Leitung und Admins alarmieren, Melder sieht „wir suchen noch Helfer“
  pushes.length = 0;
  intern.aktualisiereZeile_('Anfragen', 'id', t.id, (r) => { r.eskaliertAm = new Date(Date.now() - 31 * 60000).toISOString(); r.eskaliertAn = ebe; return r; });
  assert.ok(intern.alarmieren_() >= 1);
  assert.ok(pushAn('T-admin').some((m) => /Niemand übernimmt/.test(m.data.titel)), 'Admins alarmiert');
  assert.ok(pushAn('T-rita').some((m) => /Niemand übernimmt/.test(m.data.titel)), 'Leitung alarmiert');
  assert.equal(intern.alarmieren_(), 0, 'nur einmal');
  assert.match(ok(aufruf('fall_status', { token: td.details.statusToken })).statusText, /suchen noch Helfer/);

  // Punkt 2 + 4.9: Behörde – sofort beauftragen, gemeinsame Sicht, Zurückziehen nur bis zur Übernahme, Abbruch anfragen
  const sf = ok(aufruf('anfrage_anlegen', { ...anfrage, beschreibung: 'Sofort-Auftrag', beauftragung: 'sofort' }, vet.token));
  assert.equal(ok(aufruf('anfrage_detail', { id: sf.id }, vet2.token)).status, 'ungeprueft', 'Kollege derselben Behörde sieht den Fall');
  assert.ok(ok(aufruf('anfragen_liste', {}, vet2.token)).some((x) => x.id === sf.id));
  assert.equal(ok(aufruf('anfrage_pruefen', { id: sf.id, freigeben: true, ampel: AMPEL_VOLL, helferBenoetigt: 1 }, rita.token)).status, 'offen', 'sofort beauftragt: ohne Angebot');
  assert.equal(ok(aufruf('anfrage_detail', { id: sf.id }, vet.token)).rechte.zurueckziehen, true);
  ok(aufruf('anfrage_uebernehmen', { id: sf.id }, h3.token));
  assert.equal(nein(aufruf('anfrage_status', { id: sf.id, status: 'abgebrochen' }, vet.token)).status, 409, 'nach der Übernahme nicht mehr selbst zurückziehen');
  pushes.length = 0;
  const abb = ok(aufruf('abbruch_anfragen', { id: sf.id, grund: 'Halter ist zurück' }, vet2.token));
  assert.equal(abb.details.abbruchAnfrage.grund, 'Halter ist zurück');
  assert.equal(abb.rechte.abbruchAnfragen, false, 'nur einmal anfragen');
  assert.equal(pushAn('T-h3').length, 1, 'P1 erfährt die Bitte');
  assert.ok(pushAn('T-rita').length >= 1, 'Leitung erfährt die Bitte');
  nein(aufruf('abbruch_anfragen', { id: sf.id }, max.token), 'nur die Behörde');
  const ende = ok(aufruf('anfrage_status', { id: sf.id, status: 'abgebrochen', notiz: 'Abbruch auf Wunsch der Behörde' }, h3.token));
  assert.equal(ende.details.abschluss.text, 'Abbruch auf Wunsch der Behörde');
  const vs = ok(aufruf('anfrage_detail', { id: sf.id }, vet.token));
  assert.ok(vs.details.abschluss, 'Behörde sieht den Abschlussbericht');
  assert.equal(vs.team.length, 1, 'Behörde sieht das Team');
  assert.equal(ok(aufruf('anfrage_detail', { id: sf.id }, h3.token)).rechte.kostenAngabe, true, 'abgebrochener Einsatz wird nach Aufwand abgerechnet');
  nein(aufruf('anfrage_detail', { id: sf.id }, eva.token), 'andere sehen den Behördenfall nicht');
}

// ---------------------------------------------------------------- Entscheidungen des Auftraggebers (Paket 2)
{
  const neuB = (rolle, vorname, nachname, p1) => {
    const c = ok(aufruf('einladung_erstellen', { rolle, regionen: [muc] }, admin.token)).code;
    ok(aufruf('registrieren', { code: c, vorname, nachname, telefon: '0173 ' + vorname, datenschutz: true, organisation: rolle === 'mitglied' ? '' : vorname + 's Heim' }));
    const r = ok(aufruf('registrierungen_liste', {}, admin.token)).find((x) => x.vorname === vorname);
    const f = ok(aufruf('registrierung_freigeben', { id: r.id }, admin.token));
    const x = ok(aufruf('login', { name: vorname + ' ' + nachname, pin: f.pin }));
    if (p1) ok(aufruf('p1_freigabe', { id: x.mitgliedId, an: true }, rita.token));
    ok(aufruf('push_abo', { fcmToken: 'T-' + vorname, einstellungen: { sos: true, uebernahme: true, status: true, verwaltung: true, mitteilungen: true } }, x.token));
    return x;
  };
  // 7.6 P1-Freigabe
  const neuling = neuB('mitglied', 'Nora', 'Neuling', false);
  const profi = neuB('mitglied', 'Paul', 'Profi', true);
  const fall = behoerdeAnlegen({ ...anfrage, beschreibung: 'Paket-2-Test', hund: { ...anfrage.hund, anzahl: 2 } }, vet.token);
  let d = ok(aufruf('anfrage_detail', { id: fall.id }, neuling.token));
  assert.equal(d.rechte.uebernehmen, false); assert.equal(d.rechte.p1Fehlt, true, 'Hinweis „Freigabe fehlt“');
  assert.equal(nein(aufruf('anfrage_uebernehmen', { id: fall.id }, neuling.token)).status, 403, 'ohne P1-Freigabe kein Übernehmen');
  nein(aufruf('p1_freigabe', { id: neuling.mitgliedId, an: true }, max.token), 'nur die Leitung gibt frei');
  nein(aufruf('p1_freigabe', { id: rita.mitgliedId, an: true }, admin.token), 'Leitung ist immer frei');
  const ml = ok(aufruf('mitglieder_liste', {}, rita.token));
  assert.equal(ml.find((m) => m.id === neuling.mitgliedId).p1Frei, false);
  assert.equal(ml.find((m) => m.id === rita.mitgliedId).p1Frei, true, 'Regionalleitung immer freigegeben');
  assert.equal(ml.find((m) => m.id === profi.mitgliedId).pushGeraete, 1, 'Push-Geräte je Zugang (7.10)');
  ok(aufruf('anfrage_uebernehmen', { id: fall.id }, profi.token));
  ok(aufruf('anfrage_helfen', { id: fall.id, rolle: 'P2' }, neuling.token)); // mithelfen geht ohne Freigabe

  // 7.4 Falle gestellt
  nein(aufruf('falle_kontrolle', { id: fall.id }, profi.token), 'noch keine Falle');
  pushes.length = 0;
  d = ok(aufruf('anfrage_status', { id: fall.id, status: 'falle', intervallStd: 4, notiz: 'Falle am Waldrand' }, profi.token));
  assert.equal(d.status, 'falle'); assert.equal(d.details.falle.intervallStd, 4);
  assert.ok(d.verlauf.some((v) => /Falle gestellt \(Kontrolle alle 4 Std\.\)/.test(v.aktion)));
  intern.falleErinnern_(); assert.equal(pushAn('T-Paul').length, 0, 'Kontrolle noch nicht fällig');
  intern.aktualisiereZeile_('Anfragen', 'id', fall.id, (r) => { const j = JSON.parse(r.json); j.falle.letzteKontrolle = j.falle.gestelltAm = new Date(Date.now() - 5 * 3600e3).toISOString(); r.json = JSON.stringify(j); return r; });
  intern.falleErinnern_();
  assert.ok(pushAn('T-Paul').some((m) => /Falle kontrollieren/.test(m.data.titel)), 'Team wird erinnert');
  assert.ok(pushAn('T-Nora').length >= 1, 'auch Mithelfer');
  intern.falleErinnern_(); assert.equal(pushAn('T-Paul').filter((m) => /Falle kontrollieren/.test(m.data.titel)).length, 1, 'nur einmal je Intervall');
  d = ok(aufruf('falle_kontrolle', { id: fall.id, notiz: 'leer, Futter erneuert', intervallStd: 2 }, neuling.token));
  assert.equal(d.details.falle.intervallStd, 2); assert.equal(d.details.falle.kontrollen.length, 1);
  assert.match(ok(aufruf('fall_status', { token: fall.statusToken })).statusText, /Falle ist gestellt/);
  assert.equal(ok(aufruf('start', {}, rita.token)).inBearbeitung >= 1, true, 'Falle zählt als „In Bearbeitung“');
  // Übergabe an das nächste Team: Rückgabe geht auch bei gestellter Falle
  ok(aufruf('anfrage_zurueckgeben', { id: fall.id }, profi.token));
  nein(aufruf('anfrage_uebernehmen', { id: fall.id }, neuling.token), 'Nachfolge als P1 nur mit Freigabe');
  ok(aufruf('anfrage_helfen', { id: fall.id, dabei: false }, neuling.token));
  intern.aktualisiereZeile_('Anfragen', 'id', fall.id, (r) => { const j = JSON.parse(r.json); delete j.rueckgabe; r.json = JSON.stringify(j); r.status = 'offen'; return r; });
  ok(aufruf('anfrage_uebernehmen', { id: fall.id }, profi.token));
  ok(aufruf('anfrage_status', { id: fall.id, status: 'falle' }, profi.token));
  ok(aufruf('anfrage_status', { id: fall.id, status: 'gesichert' }, profi.token));
  assert.ok(ok(aufruf('anfrage_detail', { id: fall.id }, rita.token)).details.falle.endeAm, 'Falle beendet beim Sichern');

  // 7.9 Ziel und Protokoll je Hund
  const heimA = neuB('tierheim', 'Anton', 'Heim', false); const heimB = neuB('pflegestelle', 'Berta', 'Pflege', false);
  nein(aufruf('transport_setzen', { id: fall.id, tierheimId: heimA.mitgliedId, hund: 3 }, profi.token), 'nur Hund 1 und 2');
  ok(aufruf('transport_setzen', { id: fall.id, tierheimId: heimA.mitgliedId, hund: 1 }, profi.token));
  d = ok(aufruf('transport_setzen', { id: fall.id, tierheimId: heimB.mitgliedId, hund: 2 }, profi.token));
  assert.equal(d.details.transport.name, 'Antons Heim');
  assert.equal(d.details.weitereZiele[2].tierheimId, heimB.mitgliedId, 'eigenes Ziel für Hund 2');
  assert.equal(d.weitereZiele, 1, 'Liste: ein weiteres Ziel');
  assert.ok(d.verlauf.some((v) => /^Hund 2 – Transportziel/.test(v.aktion)));
  assert.equal(ok(aufruf('anfragen_liste', {}, heimB.token)).length, 1, 'Pflegestelle sieht den Fall wegen Hund 2');
  assert.equal(ok(aufruf('anfrage_detail', { id: fall.id }, heimB.token)).rechte.aufnahmeAntworten, true);
  d = ok(aufruf('aufnahme_antworten', { id: fall.id, zusage: 'zugesagt' }, heimB.token));
  assert.equal(d.details.weitereZiele[2].zusage, 'zugesagt', 'Zusage gilt für Hund 2');
  assert.equal(d.details.transport.zusage, 'angefragt', 'Hund 1 unverändert');
  ok(aufruf('protokoll_speichern', { id: fall.id, hund: 1, protokoll: { uebernehmer: 'Heim A', fristBis: '2026-12-20' } }, profi.token));
  d = ok(aufruf('protokoll_speichern', { id: fall.id, hund: 2, protokoll: { uebernehmer: 'Pflege B', fristBis: '2026-12-10' } }, profi.token));
  assert.equal(d.details.protokoll.uebernehmer, 'Heim A'); assert.equal(d.details.weitereProtokolle[2].uebernehmer, 'Pflege B');

  // 7.5 Nachsorge: Fristerinnerung und Verbleib
  ok(aufruf('anfrage_status', { id: fall.id, status: 'abgeschlossen', notiz: 'beide untergebracht' }, profi.token));
  const heute = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const morgen = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + 864e5));
  intern.aktualisiereZeile_('Anfragen', 'id', fall.id, (r) => { const j = JSON.parse(r.json); j.protokoll.fristBis = morgen; j.weitereProtokolle[2].fristBis = heute; r.json = JSON.stringify(j); return r; });
  const stunde = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
  pushes.length = 0;
  intern.nachsorgeErinnern_();
  if (stunde >= 8) {
    assert.ok(pushAn('T-rita').some((m) => /Frist morgen/.test(m.data.titel)), 'Erinnerung einen Tag vorher');
    assert.ok(pushAn('T-rita').some((m) => /Frist abgelaufen.*Hund 2/.test(m.data.titel)), 'Erinnerung am Fristtag');
    const vorher = pushAn('T-rita').length; intern.nachsorgeErinnern_(); assert.equal(pushAn('T-rita').length, vorher, 'nicht doppelt');
  }
  nein(aufruf('verbleib_setzen', { id: fall.id, hund: 2, art: 'quatsch' }, rita.token), 'Verbleib prüfen');
  nein(aufruf('verbleib_setzen', { id: fall.id, hund: 2, art: 'vermittelt' }, eva.token), 'nur Leitung oder Team');
  d = ok(aufruf('verbleib_setzen', { id: fall.id, hund: 2, art: 'vermittelt', notiz: 'an Familie K.' }, rita.token));
  assert.equal(d.details.verbleib[2].art, 'vermittelt');

  // 7.8 Folgefall statt Wiederaufnehmen
  nein(aufruf('folgefall_anlegen', { id: behoerdeAnlegen({ ...anfrage, beschreibung: 'läuft noch' }, vet.token).id }, rita.token), 'nur beendete Fälle');
  const ff = ok(aufruf('folgefall_anlegen', { id: fall.id, grund: 'Hund 1 wieder entlaufen' }, rita.token));
  assert.equal(ff.status, 'offen', 'Leitung legt an: sofort offen');
  nein(aufruf('folgefall_anlegen', { id: fall.id }, rita.token), 'nur ein Folgefall');
  const altF = ok(aufruf('anfrage_detail', { id: fall.id }, rita.token)), neuF = ok(aufruf('anfrage_detail', { id: ff.id }, rita.token));
  assert.equal(altF.details.nachfolger.nummer, ff.nummer); assert.equal(neuF.details.vorgaenger.id, fall.id);
  assert.match(neuF.details.vorfall, /^Folgefall zu .*Hund 1 wieder entlaufen/);
  assert.equal(neuF.quelle, 'behoerde'); assert.ok(ok(aufruf('anfrage_detail', { id: ff.id }, vet.token)), 'Behörde sieht den Folgefall');
  pushes.length = 0; Object.keys(cache).filter((k) => k.startsWith('leitpush_')).forEach((k) => delete cache[k]);
  // Folgefall durch ein Team-Mitglied: erst ungeprüft, die Leitung prüft
  const altM = behoerdeAnlegen({ ...anfrage, beschreibung: 'Team-Folgefall' }, vet.token);
  ok(aufruf('anfrage_uebernehmen', { id: altM.id }, profi.token));
  ok(aufruf('anfrage_status', { id: altM.id, status: 'abgebrochen', notiz: 'nicht angetroffen' }, profi.token));
  assert.equal(ok(aufruf('folgefall_anlegen', { id: altM.id }, profi.token)).status, 'ungeprueft', 'Team legt an: Leitung prüft');
  assert.ok(pushAn('T-rita').length >= 1, 'Leitung soll den Folgefall prüfen');

  // 7.10 Einführung abgeschlossen
  ok(aufruf('profil_speichern', { einfuehrungFertig: true }, neuling.token));
  assert.ok(ok(aufruf('ich', {}, neuling.token)).profil.einfuehrung, 'Einführung gemerkt');
}

// ---------------------------------------------------------------- Entscheidungen des Auftraggebers (Paket 3)
{
  const neuC = (rolle, vorname, nachname, p1) => {
    const c = ok(aufruf('einladung_erstellen', { rolle, regionen: [muc] }, admin.token)).code;
    ok(aufruf('registrieren', { code: c, vorname, nachname, telefon: '0174 ' + vorname, datenschutz: true, organisation: rolle === 'mitglied' ? '' : vorname + 's Heim' }));
    const r = ok(aufruf('registrierungen_liste', {}, admin.token)).find((x) => x.vorname === vorname);
    const f = ok(aufruf('registrierung_freigeben', { id: r.id }, admin.token));
    const x = ok(aufruf('login', { name: vorname + ' ' + nachname, pin: f.pin }));
    if (p1) ok(aufruf('p1_freigabe', { id: x.mitgliedId, an: true }, rita.token));
    ok(aufruf('push_abo', { fcmToken: 'T-' + vorname, einstellungen: { sos: true, uebernahme: true, status: true, verwaltung: true, mitteilungen: true } }, x.token));
    return x;
  };
  const p1 = neuC('mitglied', 'Ole', 'Einsatz', true);
  const zwei = neuC('mitglied', 'Zoe', 'Zweite', true);
  const umfeld = neuC('mitglied', 'Udo', 'Umfeld', true);

  // 8.2 Ampel: P1 darf im Einsatz hochstufen, nicht herabstufen; Leitung bekommt Push
  const f1 = behoerdeAnlegen({ ...anfrage, beschreibung: 'Paket-3-Ampel' }, vet.token);
  nein(aufruf('einsatz_speichern', { id: f1.id, ampel: { ...AMPEL_VOLL, hund: { farbe: 'rot' } } }, p1.token), 'vor der Übernahme nicht');
  ok(aufruf('anfrage_uebernehmen', { id: f1.id }, p1.token));
  ok(aufruf('anfrage_helfen', { id: f1.id, rolle: 'P2' }, zwei.token));
  pushes.length = 0;
  let d = ok(aufruf('einsatz_speichern', { id: f1.id, ampel: { ...AMPEL_VOLL, hund: { farbe: 'rot', notiz: 'beißt in die Leine' } } }, p1.token));
  assert.equal(d.details.einsatz.ampel.hund.farbe, 'rot');
  assert.ok(d.verlauf.some((v) => /Ampel im Einsatz hochgestuft: Hund gelb → rot/.test(v.aktion)));
  assert.ok(pushAn('T-rita').some((m) => /Ampel hochgestuft/.test(m.data.titel)), 'Leitung informiert');
  assert.equal(nein(aufruf('einsatz_speichern', { id: f1.id, ampel: AMPEL_VOLL }, p1.token)).status, 403, 'herabstufen nur die Leitung');
  nein(aufruf('einsatz_speichern', { id: f1.id, ampel: { ...AMPEL_VOLL, hund: { farbe: 'rot' }, mensch: { farbe: 'rot' } } }, zwei.token), 'nur P1, nicht P2');
  ok(aufruf('einsatz_speichern', { id: f1.id, ampel: AMPEL_VOLL }, rita.token)); // Leitung darf zurückstufen

  // 8.1 Datenschutz: Mithelfer im Team sieht Kontakte, andere Helfer der Region nicht
  assert.equal(ok(aufruf('anfrage_detail', { id: f1.id }, zwei.token)).details.adresse.strasse, 'Musterweg 1');
  const aussen = ok(aufruf('anfrage_detail', { id: f1.id }, umfeld.token));
  assert.equal(aussen.kontaktGesperrt, true); assert.equal(aussen.details.auftraggeber.name, undefined);
  assert.equal(aussen.verlauf.every((v) => !v.notiz), true, 'Notizen im Verlauf ausgeblendet');

  // 8.10 Helfer fällt weg: deaktiviert → Fall automatisch zurückgeben, Mithelfer werden gefragt
  pushes.length = 0;
  ok(aufruf('mitglied_aendern', { id: p1.mitgliedId, aktiv: false }, rita.token));
  d = ok(aufruf('anfrage_detail', { id: f1.id }, rita.token));
  assert.equal(d.uebernommenVon, ''); assert.ok(d.rueckgabe, 'Rückgabe an das Team');
  assert.ok(d.verlauf.some((v) => /zurückgegeben/.test(v.aktion) && v.name === 'Automatisch'));
  assert.ok(pushAn('T-Zoe').some((m) => /Fall zurückgegeben/.test(m.data.titel)), 'Mithelferin wird gefragt');
  ok(aufruf('anfrage_uebernehmen', { id: f1.id }, zwei.token));
  const f2 = behoerdeAnlegen({ ...anfrage, beschreibung: 'Paket-3-Wegfall allein' }, vet.token);
  ok(aufruf('mitglied_aendern', { id: p1.mitgliedId, aktiv: true }, rita.token));
  const p1b = ok(aufruf('login', { name: 'Ole Einsatz', pin: ok(aufruf('pin_zuruecksetzen', { id: p1.mitgliedId }, rita.token)).pin }));
  ok(aufruf('anfrage_uebernehmen', { id: f2.id }, p1b.token));
  ok(aufruf('mitglied_aendern', { id: p1.mitgliedId, aktiv: false }, rita.token));
  assert.equal(ok(aufruf('anfrage_detail', { id: f2.id }, rita.token)).status, 'offen', 'ohne Team wieder offen');

  // 8.11 Freie Plätze automatisch zählen
  const heim = neuC('tierheim', 'Hanna', 'Heim', false);
  ok(aufruf('tierheim_speichern', { plaetzeGesamt: 5, plaetze: 3 }, heim.token));
  const platz = () => ok(aufruf('tierheime_liste', {}, rita.token)).find((t) => t.id === heim.mitgliedId).plaetze;
  d = ok(aufruf('transport_setzen', { id: f1.id, tierheimId: heim.mitgliedId, modus: 'direkt' }, zwei.token));
  assert.equal(platz(), 2, 'telefonisch zugeordnet → ein Platz weniger');
  assert.ok(d.verlauf.some((v) => /Freie Plätze Hannas Heim: 3 → 2/.test(v.aktion)));
  ok(aufruf('transport_setzen', { id: f1.id, verzeichnis: { id: 'v1', name: 'Fremdes Heim', plz: '85737', ort: 'Ismaning' } }, zwei.token));
  assert.equal(platz(), 3, 'Ziel gewechselt → Platz zurück');
  ok(aufruf('transport_setzen', { id: f1.id, tierheimId: heim.mitgliedId }, zwei.token));
  assert.equal(platz(), 3, 'nur angefragt → noch nichts abgezogen');
  ok(aufruf('aufnahme_antworten', { id: f1.id, zusage: 'zugesagt' }, heim.token)); assert.equal(platz(), 2, 'Zusage → Platz weniger');
  ok(aufruf('aufnahme_antworten', { id: f1.id, zusage: 'zugesagt' }, heim.token)); assert.equal(platz(), 2, 'nicht doppelt');
  ok(aufruf('aufnahme_antworten', { id: f1.id, zusage: 'abgelehnt' }, heim.token)); assert.equal(platz(), 3, 'Absage → Platz zurück');

  // 8.7 Rechnungsempfänger
  nein(aufruf('rechnung_empfaenger', { id: f1.id, art: 'halter' }, rita.token), 'Behördenauftrag: immer die Behörde');
  const fund = ok(melden({ ...anfrage, beschreibung: 'Fundhund Paket 3', kostenAkzeptiert: true, auftraggeber: { name: 'Pia Passant', telefon: '0160 3000003' }, datenschutz: true }));
  fund.id = ok(aufruf('anfragen_liste', { filter: 'alle' }, rita.token)).find((x) => x.beschreibung === 'Fundhund Paket 3').id;
  nein(aufruf('rechnung_empfaenger', { id: fund.id, art: 'gemeinde' }, rita.token), 'Gemeinde braucht einen Namen');
  nein(aufruf('rechnung_empfaenger', { id: fund.id, art: 'gemeinde', name: 'Gemeinde Ismaning' }, max.token), 'nur die Leitung');
  d = ok(aufruf('rechnung_empfaenger', { id: fund.id, art: 'gemeinde', name: 'Gemeinde Ismaning', zuHaenden: 'Ordnungsamt', strasse: 'Schloßstr. 2', plz: '85737', ort: 'Ismaning' }, rita.token));
  assert.equal(d.details.rechnungAn.art, 'gemeinde');
  assert.equal(intern.rechnungEmpfaenger_(intern.anfrageHolen_(fund.id), d.details).name, 'Gemeinde Ismaning');
  d = ok(aufruf('rechnung_empfaenger', { id: fund.id, art: 'halter' }, rita.token));
  assert.equal(intern.rechnungEmpfaenger_(intern.anfrageHolen_(fund.id), d.details).name, 'Herr Beispiel', 'Halter aus der Meldung');
  d = ok(aufruf('rechnung_empfaenger', { id: fund.id, art: 'auftraggeber' }, rita.token));
  assert.equal(d.details.rechnungAn, undefined, 'zurück zum Standard');

  // 8.12 Qualifikation prüfen und freigeben
  ok(aufruf('profil_speichern', { profil: { qualifikation: 'Sachkunde § 11 TierSchG' } }, zwei.token));
  nein(aufruf('quali_freigabe', { id: zwei.mitgliedId, an: true }, max.token), 'nur Leitung');
  nein(aufruf('quali_freigabe', { id: rita.mitgliedId, an: true }, rita.token), 'nicht sich selbst');
  ok(aufruf('quali_freigabe', { id: zwei.mitgliedId, an: true }, rita.token));
  let ich = ok(aufruf('ich', {}, zwei.token));
  assert.equal(ich.profil.qualiGeprueft.text, 'Sachkunde § 11 TierSchG'); assert.equal(ich.profil.qualiGeprueft.von, 'Rita Leiter');
  ok(aufruf('profil_speichern', { profil: { qualifikation: 'Sachkunde § 11 TierSchG, Hundetrainer' } }, zwei.token));
  assert.equal(ok(aufruf('ich', {}, zwei.token)).profil.qualiGeprueft, undefined, 'geänderte Angabe muss neu geprüft werden');

  // 8.9 Ruhezeiten: normale Fälle still, akute kommen durch
  nein(aufruf('profil_speichern', { profil: { qualifikation: '', ruhe: { von: '22:00', bis: '22:00' } } }, zwei.token), 'Ruhezeit prüfen');
  ok(aufruf('profil_speichern', { profil: { qualifikation: '', ruhe: { von: '00:00', bis: '23:59' } } }, zwei.token));
  pushes.length = 0;
  const leise = behoerdeAnlegen({ ...anfrage, beschreibung: 'Paket-3-normal', dringlichkeit: 'normal' }, vet.token);
  assert.equal(pushAn('T-Zoe').length, 0, 'normaler Fall: Ruhezeit');
  assert.ok(pushAn('T-max').length >= 1, 'andere bekommen ihn');
  behoerdeAnlegen({ ...anfrage, beschreibung: 'Paket-3-akut', dringlichkeit: 'akut' }, vet.token);
  assert.ok(pushAn('T-Zoe').length >= 1, 'akuter Fall kommt durch');
  ok(aufruf('profil_speichern', { profil: { qualifikation: '', ruhe: null } }, zwei.token));
  assert.equal(ok(aufruf('ich', {}, zwei.token)).profil.ruhe, undefined);
  void leise;

  // 8.6 Zweiter Super-Admin als Vertretung
  const ada2 = ok(aufruf('mitglied_anlegen', { vorname: 'Bea', nachname: 'Backup', rolle: 'admin', pin: '135790' }, admin.token));
  props.SUPER_ADMIN = admin.mitgliedId;
  nein(aufruf('super_vertretung', { id: ada2.id }, rita.token), 'Regionalleitung nicht');
  const ada3 = ok(aufruf('mitglied_anlegen', { vorname: 'Carl', nachname: 'Dritt', rolle: 'admin', pin: '246801' }, admin.token));
  const carl = ok(aufruf('login', { name: 'Carl Dritt', pin: ada3.pin }));
  nein(aufruf('super_vertretung', { id: ada3.id }, carl.token), 'normaler Admin legt keine Vertretung fest');
  nein(aufruf('super_vertretung', { id: max.mitgliedId }, admin.token), 'Vertretung muss Admin sein');
  ok(aufruf('super_vertretung', { id: ada2.id }, admin.token));
  const ml = ok(aufruf('mitglieder_liste', {}, admin.token));
  assert.equal(ml.find((m) => m.id === ada2.id).superVertretung, true);
  assert.equal(nein(aufruf('mitglied_aendern', { id: ada2.id, aktiv: false }, carl.token)).status, 403, 'Vertretung geschützt');
  const bea = ok(aufruf('login', { name: 'Bea Backup', pin: ada2.pin }));
  ok(aufruf('mitglied_aendern', { id: admin.mitgliedId, telefon: '089 1' }, bea.token)); // Vertretung darf den Super-Admin ändern
  ok(aufruf('super_vertretung', { id: '' }, admin.token));
  delete props.SUPER_ADMIN;
}

console.log('Backend-Ablauftest: alles ok');
