# Auftrag: „SOS Hund“ – App für ein Netzwerk zur Sicherung auffälliger Hunde

Baue eine Web-App (PWA) „SOS Hund“ für ein Netzwerk, das auffällige, entlaufene oder herrenlose Hunde
sichert. Mitglieder melden sich nach Einladung für ihre Region an. Eine Anfrage löst eine Push-Nachricht
an alle einsatzbereiten Helfer der Region aus, wer annimmt, wird sofort für alle sichtbar markiert.
Die Oberfläche ist komplett deutsch, für das Handy gebaut und ohne App-Store installierbar.

## Technik
- **Frontend:** Vite + React + TypeScript + Tailwind, PWA mit eigenem Service Worker (`src/sw.ts`),
  installierbar auf Android und iPhone, Grundseiten (Info, Notruf) auch offline. HashRouter, damit
  GitHub Pages ohne Server-Regeln funktioniert.
- **Backend:** Google Apps Script (`apps-script/Code.gs`) als Web-App, Google-Tabelle als Datenbank,
  kein eigener Server. Eine zentrale Aktionstabelle mit Rechte-Stufe je Aktion
  (offen, angemeldet, helfer, leitung, admin). Rechte **immer im Backend** prüfen, nicht nur im Frontend
  ausblenden. Schreibzugriffe mit `LockService` absichern (z. B. gegen doppelte Übernahme).
- **Geheimnisse** nur in den Script Properties, nie im Code: `SHEET_ID`, `ERSTER_ADMIN`
  (wird von `setup()` angelegt und danach gelöscht), `FCM_SERVICE_ACCOUNT`, `APP_URL`, `SUPER_ADMIN`,
  `FOTO_ORDNER_ID` (wird automatisch angelegt).
- **Alle Links und Einstellungen** des Frontends zentral in `app/src/config.ts`.
- **Push:** Firebase Cloud Messaging, Versand aus dem Apps Script. Jedes Mitglied stellt selbst ein,
  welche Push-Nachrichten es bekommt, mit Test-Nachricht und iPhone-Hinweis (Push nur, wenn die App vom
  Home-Bildschirm geöffnet wird). Push-Texte enthalten nie Adressen oder Namen.
- **E-Mail** über MailApp als Ergänzung bzw. Ersatz, solange Push nicht eingerichtet ist.
- **Zeitgesteuert:** alle 5 Minuten Eskalation, zweite Stufe (Alarm), Erinnerungen an die Leitung, Angebote
  (Hinweis/Verfall), Helfer-Nachfrage und abgelaufene Rückgaben prüfen; täglich um 3 Uhr anonymisieren.
- **Veröffentlichung** über GitHub Pages mit einem Workflow (`deploy.yml`): Frontend-Tests,
  Backend-Ablauftest, Build der App und zusätzlich der Demo unter `/demo/`.
- **Tests:** Vitest für das Frontend, Node-Ablauftest für das Backend. Dafür eine Nachbildung der
  Google-Dienste (`gasMock.js`: Tabelle, Properties, Cache, Lock, Geocoder, MailApp, Drive, UrlFetch),
  mit der `Code.gs` unverändert in Node und im Browser läuft.
- **Demo-Modus:** Ist keine `apiUrl` gesetzt (bzw. beim Demo-Build), läuft dasselbe `Code.gs` im Browser
  mit der Nachbildung, Daten im Gerätespeicher. Eigener Speicher-Präfix für Demo und echte App, damit
  sie sich auf derselben Adresse nicht stören. Der Service Worker der echten App darf `/demo/` nicht
  abfangen.
- **Robust bei vollem Gerätespeicher:** Ist der Browser-Speicher der Adresse voll, zuerst den
  Zwischenspeicher leeren, notfalls die Anmeldung im Arbeitsspeicher halten, in der Demo zuerst die Fotos
  opfern. Eine Anmeldung darf nie stillschweigend verloren gehen.

## Erscheinungsbild
- Eigenes Logo (Datei liefere ich) im Kopf der App, auf der Startseite und als App-Symbol in allen Größen.
- Im Kopf links neben dem Konto-Männchen: bei ungelesenen Chat-Nachrichten (Admin ↔ Regionalleitung) ein rotes
  Feld mit Anzahl und Briefsymbol („2 ✉“); Antippen öffnet beim Admin „Nachrichten“, bei der Regionalleitung
  „Admin kontaktieren“. Zahl aus `start` (`nachrichten`), beim Seitenwechsel höchstens alle 30 s neu abgefragt.
- Farben: Blau für den Kopf, Rot für Notfall und „Hund melden“, klare Karten, große Tippflächen.
- Unten eine Leiste mit vier Punkten: Start, Anfragen, Info, Verwaltung bzw. Konto. Neue Fälle entstehen
  nur über die Startseite („Ich bin Privatperson“ bzw. „Neue Anfrage stellen“ für angemeldete Behörden).
  Hell- und Dunkelmodus.

## Anmeldung und Zugang
- **Persönlicher PIN** (6 Ziffern), in der Tabelle nur als Salt und Hash. Einmal anmelden, dann
  dauerhaft angemeldet. Abmelden, neuer PIN oder Deaktivieren beenden die Sitzung. Sperre nach mehreren
  Fehlversuchen.
- **Zugang nur per Einladung:** Admin oder Regionalleiter erstellt einen Einladungscode bzw. -link
  (einmalig, mit Ablaufdatum, mit Rolle, Regionen und Notiz). Die eingeladene Person registriert sich
  (Name, Handynummer, E-Mail, Regionen, Datenschutz-Zustimmung). Admin bzw. zuständiger Regionalleiter
  gibt frei, danach erscheint der PIN genau einmal und wird per WhatsApp, SMS oder E-Mail mit fertiger
  Nachricht (Link und Kurzanleitung) verschickt.
- Admins können Zugänge auch direkt anlegen.

## Rollen
| Rolle | Rechte |
|---|---|
| **Öffentlich** (ohne Anmeldung) | Infoseite, Notruf 112/110 mit einem Tipp, Verhaltenstipps, Datenschutz und Impressum, Seite **Kosten eines Einsatzes**. **Hund melden** über ein Formular, Status zuerst „ungeprüft“; nach der Prüfung bekommt der Melder ein **Angebot**, erst nach dessen Annahme geht der Push an die Helfer raus. Sieht keine Anfragen und keine personenbezogenen Daten, nur über den persönlichen Link **Stand Ihrer Meldung** den eigenen Fall (siehe unten). |
| **Mitglied (Helfer)** | Regionen wählen, Push einstellen, „Ich bin einsatzbereit“ an/aus, Profil (Telefon, Fahrzeug, **Meine Ausrüstung** mit Anzahl, Standortfreigabe bei Einsätzen, freiwillige Wohnort-PLZ für die Karte der Regionalleitung), Anfragen der eigenen Regionen sehen, übernehmen (wer übernimmt, ist **P1**), mithelfen (mit Rolle P2–P5 und Equipment, solange das Team nicht vollständig ist), Status pflegen, nach dem Einsatz Zeit und km eintragen. Eigene Anfragen anlegen: Sie starten **ungeprüft**, die Regionalleitung prüft sie zuerst; der Ersteller sieht sie schon vorher. |
| **Behörde (Veterinäramt)** | Eigener Zugang per Einladung, an Region gebunden. Anfragen stellen (Auftraggeber ist vorausgefüllt, dazu Aktenzeichen und Ansprechpartner vor Ort). Beim Anlegen wählt sie **„Angebot gewünscht“** (Prüfung, unverbindliches Angebot, Annahme über den Link) oder **„Sofort beauftragen (Kosten nach Aufwand)“** (nach der Prüfung sofort offen, ohne Angebot). **Alle Konten derselben Behörde** (gleicher Behördenname, Groß-/Kleinschreibung und Leerzeichen egal) sehen die Fälle der Behörde gemeinsam. Selbst **zurückziehen nur bis zur Übernahme**; danach **„Abbruch anfragen“** (Grund, Push an P1 und Leitung, die den Abbruch bestätigen; abgerechnet wird der angefallene Aufwand). Sieht Stand, Transportziel und den **Abschlussbericht** (Notiz beim Abschluss bzw. Abbruch) mit Fotos. **Rechnungsempfänger ist immer die Behörde** (mit „z. Hd.“ und Aktenzeichen). Export als CSV und Druck/PDF. Sieht das Einsatz-Team mit **Namen, Rollen und Telefonnummern** (auch im Verlauf, im Export und auf der Rechnung); verborgen bleiben nur interne Einsatzplanung und die Zeit-/km-Angaben der Helfer. Bekommt Push bei Übernahme und Statuswechsel, optional E-Mail. |
| **Tierheim** | Eigener Zugang per Einladung, an Region gebunden. Pflegt Anschrift, Telefon und **freie Plätze** selbst, bekommt Push, wenn es als Transportziel eines Falls gewählt wird. Legt keine Anfragen an und sieht keine fremden Fälle. |
| **Pflegestelle (Notfall-Pflegestelle)** | Eigener Zugang per Einladung (Name optional), an Region gebunden. Pflegt Anschrift, Telefon, **freie Plätze**, Plätze gesamt, höchste Aufenthaltsdauer, Eignung, Qualifikation und Hinweis selbst. Wird als Transportziel gewählt, wenn kein Tierheim frei ist, und bekommt dann Push. Sieht nur Hunde, die zu ihr kommen; kein Helfer, legt keine Anfragen an. |
| **Regionalleiter** | Helfer mit Zusatzaufgaben für die eigenen Regionen: öffentliche Meldungen, Behörden- und Mitglieder-Anfragen prüfen (mit **Ampel**, **benötigter Helferzahl 1–5** und – bei Angebot – **Kategorie**), daraus ein Angebot erstellen, telefonische Zusage eintragen oder verwerfen, Anfragen bearbeiten und neu zuordnen, Übernahme aufheben, Mitglieder, Behörden, Tierheime und Pflegestellen einladen, freigeben, neuen PIN erzeugen, deaktivieren, doppelte Zugänge zusammenführen, Mitteilung (Push) an die eigenen Regionen, **Abrechnung** nach dem Einsatz, **Admin kontaktieren** (siehe unten). Mehrere Regionalleiter je Region: eine **Hauptleitung** (legt der Admin unter Regionen fest) bekommt neue Meldungen zuerst, die übrigen sind **Stellvertretung**. Eigener Schalter auf der Startseite **„Leitung: anwesend / abwesend bis …“** (Datum) – getrennt von „Ich bin einsatzbereit“; ist die Hauptleitung abwesend, gehen Leitungsnachrichten direkt an die Stellvertretung. Regionalleiter dürfen einander Aufgaben sofort abnehmen (Push an den bisherigen Zuständigen). |
| **Admin** | Alles: Regionen und PLZ, alle Zugänge und Rollen, Einladungen aller Rollen, Einstellungen, Mitteilungen an alle oder an Regionen, Export, Zugriffsprotokoll, **Deutschlandkarte** und **Nachrichten** (siehe unten). Ein Super-Admin kann von anderen Admins nicht geändert werden. |

## Anfrage (Formular für Melden, Behörde und Mitglieder)
Die **Startseite** hat zwei große Einstiege: „Ich bin Privatperson“ (zum öffentlichen Melden) und „Ich bin
eine Behörde“ (zur Anmeldung bzw. zum Behördenformular). Darunter „Ihre Meldungen“ mit den auf dem Gerät
gemerkten Status-Links (je Nummer nur einmal; beim Öffnen wird geprüft: nicht mehr vorhandene Meldungen
fallen weg, erledigte werden „· erledigt“ markiert und nach 30 Tagen ausgeblendet; je Eintrag „×“ zum
Entfernen; im Demo-Modus wird die Liste beim Neustart der Beispieldaten geleert).
Angemeldet zeigt die Startseite oben (für Helfer) den Schalter „Ich bin einsatzbereit“ und darunter drei Reiter mit Zahlen: „Offen“ (noch nicht übernommen: ungeprüft,
Angebot offen, offen), „In Bearbeitung“ (übernommen, vor Ort, gesichert) und „Abgeschlossen“ (abgeschlossen oder
abgebrochen in den letzten 30 Tagen) – jeweils für alle sichtbaren Fälle der eigenen Regionen (Backend `start`:
`nochOffen`, `inBearbeitung`, `abgeschlossen`). Die Reiter schalten die Liste
direkt darunter um (aktiver Reiter blau umrandet mit kleinem Pfeil, Auswahl bleibt in der Sitzung gemerkt; Überschrift
„Offene Anfragen“ / „In Bearbeitung“ / „Abgeschlossen (letzte 30 Tage)“). „Alle & Karte“ öffnet die Anfragen-Liste mit
demselben Filter (`?zeige=offen|laufend|abgeschlossen`, Letzteres auf „Erledigt“); dort oben „Gefiltert: …“ mit
„Filter aufheben“. „Meine laufenden Anfragen“ erscheint nur im Reiter „Offen“.
Keine zusätzlichen Hinweiszeilen zu offenen Angeboten oder Registrierungen (diese sind über
die Anfragen-Liste bzw. das Zahlenabzeichen unter Verwaltung erreichbar).

Gleiches Formular in vier Abschnitten:
1. **Was ist passiert?** Dringlichkeit (normal / dringend / akut), Kurzbeschreibung in einem Satz (steht
   im Push), Freitext zum Vorfall (Beißvorfall, entlaufen, aggressiv, Halter verstorben oder im
   Krankenhaus …).
2. **Welcher Hund?** Rasse/Typ, Größe, Farbe, Alter (ca.), Geschlecht, Merkmale, Name, Anzahl,
   **Chipnummer** (freiwillig, 15 Ziffern; die ersten drei Ziffern zeigen Land nach ISO 3166 oder
   Hersteller, z. B. 276 = Deutschland, 981 = Datamars), **Impfstatus**, **Bezugsperson**, die den Hund
   führen kann (Name, Telefon). Darunter **Fotos**: Knöpfe „Foto machen“ (öffnet die Kamera) und „Foto hochladen“ (Galerie,
   Mehrfachauswahl), bis zu 5 Fotos, Vorschaubilder mit ✕ zum Entfernen. Fotos im Browser verkleinern
   (max. 1600 px, JPEG).
3. **Wo ist der Hund? (Adresse Hundehalter)** Name, Telefon und E-Mail des Hundehalters (falls bekannt),
   Straße und Hausnummer bzw. Ort, **PLZ** und Ort (Pflicht), Hinweis (z. B. „Schlüssel bei Nachbar“),
   „Meinen Standort verwenden“ per GPS. Koordinaten per Geocoder aus der Adresse.
4. **Ihre Kontaktdaten** (Auftraggeber). Direkt unter der Überschrift der Haken **„Ich bin selbst der
   Hundehalter“**: Er überträgt Name, Telefon, E-Mail, Straße, PLZ und Ort aus Abschnitt 3 und sperrt
   diese Felder. Dann Name, Organisation/Behörde, Telefon, E-Mail, Straße und Hausnummer, PLZ, Ort,
   Erreichbarkeit. Behörden zusätzlich Aktenzeichen und Ansprechpartner vor Ort.

Danach (wenn Kosten eingeschaltet) der Hinweis **„Der Einsatz ist kostenpflichtig“** mit geschätzter
Spanne aus den Einstellungen und Pflicht-Häkchen, dazu ein Fenster „So setzen sich die Kosten zusammen“
(Sätze, Rechenweg, drei Beispiele; das Formular bleibt dabei erhalten). Dann Datenschutz-Zustimmung
(öffentlich) und Absenden. Die App zeigt die Anfragenummer (z. B. SOS-2026-0005), wie viele Helfer
benachrichtigt wurden und den persönlichen Link **Stand Ihrer Meldung**. Beim Bearbeiten keine Fotos ändern.

**Fotos speichern:** in einem nicht öffentlichen Drive-Ordner „SOS Hund – Fotos“ (bei mir unter
Projects/SOS-Hund). Zugriff über die Drive-API (erweiterter Dienst „Drive“, v3) mit dem Scope
`drive.file`, damit das Script nur selbst angelegte Dateien sieht, nicht das ganze Drive. Eine
Hilfsfunktion `fotoOrdnerEinrichten()` zum einmaligen Ausführen im Editor (Freigabe erteilen, Ordner
anlegen). Fotos werden erst beim Öffnen der Anfrage geladen, nur für alle, die die Anfrage sehen
dürfen, jeder Abruf ins Zugriffsprotokoll, bei der Anonymisierung in den Papierkorb.

## Regionen und Zuordnung
- Regionen pflegt der Admin: Name, PLZ-Angaben kommagetrennt, Nachbarregionen, aktiv/inaktiv.
  Schreibweisen: `85737` (genau diese PLZ), `857*` (beginnt mit), `80331-81929` (Bereich).
  **Die genaueste Angabe gewinnt.**
- Jede Anfrage wird über die PLZ automatisch einer Region zugeordnet, manuell korrigierbar. Passt keine
  Region, werden die Admins informiert.
- **Eskalation:** Übernimmt niemand rechtzeitig, gehen Push-Nachrichten an die Nachbarregionen und die
  Regionalleitung. Standard: nach 30 Minuten (normal/dringend), nach 10 Minuten (akut), in den
  Einstellungen änderbar (mind. 5 Minuten). Gezählt wird ab **„offen seit“** (Feld `offenSeit`: Freigabe,
  Annahme des Angebots oder Rückgabe) – das **Meldedatum (`erstellt`) bleibt immer erhalten**. In der Anfrage
  das Etikett „an Nachbarregionen“, bei den Helfern der Nachbarregion „Nachbarregion“, Eintrag im Verlauf.
- **Zweite Stufe (Alarm):** Übernimmt auch danach niemand (Standard 30 / akut 10 Min. nach der Weitergabe,
  `alarmMin`/`alarmAkutMin`), dringende Push „Niemand übernimmt – bitte Melder anrufen“ an Regionalleitung und
  Admins (einmal); der Melder sieht auf seinem Link „Freigegeben – wir suchen noch Helfer“.
- **Leitungsnachrichten abgestuft:** neue ungeprüfte Meldungen gehen an die Hauptleitung (abwesend oder keine
  eingetragen → alle Regionalleiter der Region; keine → Admins). Hat nach 15 / akut 5 Min.
  (`leitungStufeMin`/`leitungStufeAkutMin`) niemand „Prüfen & Angebot“ übernommen, Erinnerung an alle
  Regionalleiter der Region (Stellvertretung), nach derselben Zeit zusätzlich an die Admins. Admins bekommen
  Leitungsnachrichten sonst nur, wenn in der Region keine Leitung erreichbar ist.

## Ablauf eines Einsatzes
- **Ich übernehme (P1)**: wer übernimmt, ist automatisch **P1 – am Hund und Einsatzleitung** (keine
  Rollenwahl, direkt Equipment). Sofort markiert (wer, wann), alle anderen sehen „übernommen von … (P1)“. Doppelte
  Übernahme verhindern; wer zu spät ist, sieht „Schon übernommen von …“. Danach Hinweis, jetzt den
  Auftraggeber anzurufen. Andere Helfer der Region bekommen eine kurze Push-Nachricht (abschaltbar), der
  Auftraggeber optional eine E-Mail.
- **Ich helfe mit** / **Ich helfe doch nicht mit**: weitere Helfer im Team (Rollen P2–P5).
- **Benötigte Helfer (1–5):** legt die Regionalleitung beim Prüfen fest (bzw. beim Anlegen, wenn sie selbst
  anlegt) und kann sie im Fall jederzeit ändern (Auswahl „benötigt“ in der Kopfkarte, Aktion
  `helfer_benoetigt`). Anzeige „2 von 3 Helfern“ (gelb unvollständig, grün vollständig), in der Liste
  „Team 2/3“. Ist das Team vollständig, ist **„Ich helfe mit“ gesperrt** (Backend 409). Fehlen 15 / akut 5 Min.
  nach der Übernahme noch Helfer (`helferNachfrageMin`/`…AkutMin`), geht **einmal automatisch** eine Push
  „Noch X Helfer gesucht“ an die verfügbaren Helfer der Region, die nicht im Team sind. P1 darf mit
  unvollständigem Team **„vor Ort“** setzen (Rückfrage „Trotzdem starten?“); die Regionalleitung bekommt sofort
  eine Push, im Verlauf steht „Start mit unvollständigem Team (2 von 3)“.
- **Status:** (öffentlich: ungeprüft → Angebot offen →) offen → übernommen → vor Ort → gesichert → abgeschlossen bzw. abgebrochen, jeder Schritt
  mit Uhrzeit und optionaler Notiz im Verlauf. Dazu „Notiz hinzufügen“.
- **Fall zurückgeben**: P1 wird ausgetragen (Rolle und Material auch), das Meldedatum bleibt. Sind Mithelfer
  im Team, bekommen sie eine Push und können mit einem Tipp **„Ich übernehme als P1“** übernehmen (Banner
  „… hat den Fall zurückgegeben“); übernimmt niemand in 10 Min. (`rueckgabeMin`), ist der Fall wieder offen
  und die Region wird benachrichtigt. Ohne Mithelfer ist er sofort wieder offen.
- **Abschlussbericht:** die Notiz beim Abschließen oder Abbrechen wird als Abschlussbericht gespeichert
  (`details.abschluss`) und oben im Fall angezeigt – auch für die Behörde.
- **Anfrage-Ansicht:** Status, Dringlichkeit, Fotos (Vorschau, antippen vergrößert, weiter blättern),
  Ort mit Karte und „Route starten“ (Google/Apple Maps), Hund, Auftraggeber und Team mit Telefonnummern
  zum Antippen, Verlauf, Drucken.
- **Anfragen-Liste:** Laufend / Erledigt / Alle, „Nur meine“, Umschalten auf Karte (OpenStreetMap,
  Leaflet), farbige Marken (ungeprüft, offen, DRINGEND/AKUT, übernommen, vor Ort, gesichert,
  Nachbarregion, meine), Anzahl der Fotos, Gesamtpunkt der Ampel.

## Prüfen und Angebot (öffentliche Meldungen und Behörden)
1. Der Melder gibt seine Daten ein. Der Kasten „So geht es weiter – und was es kostet“ erklärt: Die
   Meldung wird der Regionalleitung zugeteilt, die sich meldet und nach dem Gespräch ein **unverbindliches
   Angebot** schickt; erst mit der Annahme wird der Einsatz beauftragt. Dazu Richtwert und Sätze.
   Pflicht-Häkchen „gelesen“ (noch kein Auftrag). E-Mail bleibt freiwillig.
2. Die Regionalleitung ruft den Melder an, füllt die **Ampel** aus und wählt die **Kategorie**
   einfach / mittel / schwer. Jede Kategorie hat einen Preisrahmen von–bis (Einstellungen
   `katEinfachVon` … `katSchwerBis`, Standard 150–300, 300–600, 600–1.200 €). Daraus entsteht das
   Angebot (Kategorie, Rahmen, Stunden-/km-Satz, Pauschale, USt., Hinweis „Abrechnung nach Aufwand“).
   Status `angebot` („Angebot offen“); Helfer sehen den Fall noch nicht, keine Eskalation. Beim Prüfen legt
   die Regionalleitung außerdem die **benötigte Helferzahl** (1–5, vorausgewählt 2) fest.
3. Das Angebot erscheint auf der Seite **Stand Ihrer Meldung** mit den Knöpfen „Angebot annehmen“ und
   „Ablehnen“. Hat der Melder eine E-Mail angegeben, bekommt er eine E-Mail mit dem Link; sonst schickt
   die Regionalleitung den Link per SMS/WhatsApp (Kopieren/Teilen in der Angebotskarte).
4. **Annehmen** → Status `offen`, Push an die Helfer, Push „Angebot angenommen“ an die Regionalleitung.
   **Ablehnen** → Fall abgebrochen, Push an die Regionalleitung. Sagt der Melder am Telefon zu, trägt die
   Regionalleitung **„Am Telefon angenommen“** ein (Verlauf mit Name und Uhrzeit). Keine Frist; solange
   offen, kann die Regionalleitung das Angebot ändern oder die Meldung verwerfen. Nach **2 Stunden** ohne
   Annahme Hinweis an die Zuständige für „Prüfen & Angebot“ („bitte anrufen“), nach **24 Stunden verfällt** das
   Angebot: Fall „abgebrochen – Angebot nicht angenommen“, Push an die Leitung (`angebotErinnerungStd`,
   `angebotVerfallStd`).
5. **Behörden** durchlaufen denselben Ablauf: Anfrage → `ungeprüft` (Push „Meldung prüfen“ an die
   Regionalleitung) → Prüfung mit Ampel und Kategorie → Angebot (E-Mail an die Behörde und Push mit dem
   Link) → Annahme oder Ablehnung über den Status-Link. In ihrer Anfrage sieht die Behörde den Hinweis
   zur Prüfung, die Karte „Angebot liegt vor“ mit Knopf zum Link und nach der Abrechnung die Rechnung.
   Kostenkasten und Häkchen wie bei Privatpersonen („gelesen“, kein Auftrag). Hat die Behörde **„Sofort
   beauftragen“** gewählt, gibt es kein Angebot: nach der Prüfung ist der Fall sofort offen (Kosten nach Aufwand).
6. Anfragen von **Mitgliedern** starten **ungeprüft** (Push „Meldung prüfen“ an die Leitung, noch keine an die
   Helfer). Das Mitglied trägt als Auftraggeber die Person oder Stelle ein, die den Einsatz beauftragt. Die
   Regionalleitung prüft (Karte „Anfrage eines Mitglieds prüfen“) und kann mit dem Häkchen **„Angebot an den
   Auftraggeber schicken“** ein Angebot über dessen Status-Link erstellen; sonst ist der Fall nach der Freigabe
   sofort offen. Die Freigabe macht ihn zum Auftrag. Legt die Regionalleitung der Region oder ein Admin selbst an,
   ist er sofort offen und ein Auftrag (mit Auswahl „Benötigte Helfer“). Ist „Einsätze sind kostenpflichtig“ aus,
   gibt die Regionalleitung Meldungen direkt frei.

## Ampel und Einsatzplanung (nach dem Handout „Ampelsystem und Planung“)
- **Ampel:** Die Regionalleitung schätzt beim Prüfen **Hund, Mensch und Gelände** je mit rot (hohe
  Gefahr), gelb (Vorsicht) oder grün (geringe Gefahr) ein, jeweils mit kurzer Begründung. Ohne
  vollständige Ampel keine Freigabe (im Backend geprüft). Gesamtpunkt = schlechteste Farbe. Helfer sehen
  die Ampel schon vor dem Übernehmen. Ändern kann sie nur die Regionalleitung (im Backend geprüft). Link zum Dokument
  „Ampelsystem und Planung“ (Einstellung `ampelLink`).
- **Rollen:** P1 ist fest, wer den Fall übernommen hat: **P1 – am Hund und Einsatzleitung**. Beim Mithelfen
  wählt jeder seine Rolle: P2 Zureicher, P3 Bindeglied (Kontakt zum Halter), P4 Behörden, P5 Reserve (P1 nicht
  wählbar, im Backend geprüft; der Verantwortliche kann seine Rolle nicht ändern). Die Rollen werden **der Reihe nach**
  besetzt: P2 erst, wenn P1 vergeben ist, P3 erst nach P1 und P2 usw. (im Backend geprüft; nicht
  zulässige Rollen erscheinen blass, ein Tipp darauf zeigt „Zuerst muss … vergeben werden“). Rolle im
  Fall änderbar, ohne dass eine Lücke entsteht; farbige Marke beim Namen.
- **Equipment:** Nach der Rolle wählt der Helfer aus seiner eigenen Ausrüstung (Mein Konto), was er
  mitbringt, plus Freitext. Liste wie im Handout: Moxon, Cat Grabber, Polizeischild, Handschuhe,
  Sicherheitsschuhe, Vollschutzanzug, Helm, Kabelbinder, Abwehrspray, Maulkorb, Schlingstange,
  Funkgeräte. Im Fall die Gesamtliste **„Equipment im Einsatz“** mit Anzahl und wer es mitbringt.
- **Transportziel:** aufnahmefähiges Tierheim oder Notfall-Pflegestelle aus der Liste wählen, das Ziel
  bekommt einen Push.
  Darunter zusätzlich Tierheime aus dem Verzeichnis (ohne App-Zugang), nach Luftlinie zum Einsatzort
  sortiert; diese werden mit Name, Anschrift und Telefon übernommen, ohne Push (vorher anrufen).
  Aufnahme-Zusage: Jedes gewählte Ziel startet „Aufnahme angefragt“ (Push „Aufnahme angefragt“ an
  Tierheim/Pflegestelle). Diese antworten im Fall mit „Aufnahme zusagen“ / „Kein Platz“ (optionaler Hinweis,
  später änderbar, Aktion `aufnahme_antworten`); Team und Regionalleitung bekommen Push. Ziele aus dem
  Verzeichnis (ohne App) trägt das Team nach dem Anruf ein („Telefonisch zugesagt“ / „Kein Platz“). Ziel mit
  Zusage-Stand steht oben im Fall und in der Anfragen-Liste („Ziel: … · ✓ Aufnahme zugesagt“), also schon vor
  „Ich übernehme“. Die Regionalleitung kann das Ziel schon vor der Übernahme bzw. beim Prüfen/Freigeben
  anfragen (Karte „Unterbringung“, solange noch kein Team da ist).
  Zuordnen in zwei Wegen: „In der App anfragen“ (Push, „angefragt“, Zusage/„Kein Platz“) oder „Telefonisch
  geklärt“ = direkt zuordnen ohne Rückmeldung (Stand „Zugeordnet (telefonisch geklärt)“, Ziel mit App bekommt
  Info-Push „Hund kommt zu Ihnen“, keine Zusage-Knöpfe). Verzeichnis-Ziele immer direkt. Parameter `modus`.
- **Aufgaben der Leitung** (Karte oben im Fall, Aktion `aufgabe_setzen`), Reihenfolge: 1. Prüfen & Angebot,
  2. Unterbringung, 3. Abrechnung – je genau ein Zuständiger (`details.aufgaben`). Regionalleitung der Region
  (auch die zweite) und Admin übernehmen jede Aufgabe, auch eine, die jemand anderes (z. B. der Admin) hat;
  der bisher Zuständige bekommt Push, übernimmt oder gibt der Admin zurück, auch die Regionalleitung; gibt die Regionalleitung ab, bekommen Admins und die übrige Regionalleitung der Region Push. Helfer im Team können nur
  die Unterbringung übernehmen. Übernommene Aufgaben: grün mit „✓ übernommen“ und „<Name> kümmert sich“,
  Knopf „Selbst übernehmen“; freie: „Ich kümmere mich“ / „Aufgabe übernehmen“. Zurückgeben: Zuständiger oder Admin.
  **Sperre:** Hat jemand anderes die Aufgabe, sind die Bereiche ausgegraut (🔒 „Gesperrt – <Name> kümmert sich
  …“); Antippen zeigt „Bitte übernimm die Aufgabe zuerst selbst“ mit Knöpfen „Aufgabe selbst übernehmen“
  und „Abbrechen“ (wer nicht übernehmen darf, sieht nur „Abbrechen“).
  Bereiche: Prüfen & Angebot = Prüf-Karte und Angebot-Karte („Am Telefon angenommen“ usw.); Unterbringung =
  Karte Transportziel; Abrechnung = Kosten/Abrechnen. Das Backend prüft dasselbe (409). Ist niemand
  zuständig, wird automatisch zuständig, wer handelt – vorher fragt die App beim ersten Tipp in den Bereich:
  „Damit übernimmst du die Aufgabe „…“ – fortfahren?“ mit „Übernehmen“ und „Abbrechen“ (Blättern in Listen
  ausgenommen). In der Karte Unterbringung bzw. beim Transportziel der Einsatz-Ansicht steht
  „Du kümmerst dich um die Unterbringung“ oder – bei jemand anderem – nur der Sperr-Hinweis (keine Doppelung).
  Lange Listen stückweise: Tierheime und Pflegestellen je 20, Verzeichnis zuerst 5, dann Knopf
  „Nächste 20 (… weitere)“ und „Zuklappen“.

## Anfrageseite übersichtlich
- Alle Karten der Anfrageseite (Wer ist wo?, Einsatzplanung, Ort, Fotos, Hund, Auftraggeber, Verlauf) und die
  Abschnitte der Einsatzplanung sind per Tipp auf die Überschrift auf- und zuklappbar; zugeklappt steht eine
  Kurzinfo daneben. Der Zustand wird pro Gerät gemerkt. Alles, was aufgeht, lässt sich wieder schließen.
- „Equipment im Einsatz“ startet zugeklappt; im laufenden Einsatz starten auch Auftraggeber und Verlauf
  zugeklappt.
- Titel der Seite eines einzelnen Falls: „Auftrag“, sobald das Netzwerk den Fall bestätigt hat, sonst
  „Anfrage“ (die Liste bleibt „Anfragen“). Bestätigt = freigegebene öffentliche/Behörden-Meldung, oder bei
  Anfragen von Mitgliedern die Bestätigung durch die Regionalleitung (Karte „Anfrage eines Mitglieds
  bestätigen“ nur noch für ältere Fälle, Aktion `anfrage_bestaetigen`); neue Mitglieder-Anfragen werden durch
  die Prüfung zum Auftrag. Legt die Regionalleitung der Region oder ein Admin selbst an, ist es sofort ein Auftrag.
- Unter der Kopfkarte eine Sprungleiste (Karte · Einsatz · Ort · Hund · Kontakt · Verlauf), die die Karte
  öffnet und hinscrollt. Die Team-Liste steht nur noch unter „Rollen und Material“ (außer für Behörden).

## Live-Standorte („Wer ist wo?“)
- Im Fall der Schalter **„Standort teilen“**; in Mein Konto kann man den Standort bei Einsätzen dauerhaft
  freigeben (wird dann bei jedem eigenen Fall automatisch geteilt, im Fall einzeln abschaltbar).
- Karte mit Einsatzort und dem **letzten** Standort jedes Teammitglieds, sichtbar für Team,
  Regionalleitung und Admins. Gespeichert im Blatt `Standorte`, nur der letzte Punkt je Person,
  gelöscht bei Abschluss, Abbruch oder Zurückgeben, spätestens nach 12 Stunden.
- Solange diese Karte im Fall erscheint, entfällt die zweite Karte im Abschnitt „Ort“. Keine eigenen
  Routenknöpfe unter der Karte: Tippen auf Einsatzort, gewähltes Ziel oder ein Ziel der Vorauswahl (oder auf
  den Namen in der Liste darunter) zeigt dessen Angaben und **„Route starten“** (Google Maps).
- **Vorauswahl Transportziel:** In der Tierheim-/Pflegestellen-Liste je Eintrag das Häkchen „Auf der Karte
  zeigen“ (Aktion `karte_ziel`, gespeichert im Fall als `kartenZiele`, für das ganze Team; Lage aus dem
  Verzeichnis bzw. PLZ-Mittelpunkt). Sobald ein Ziel gewählt ist, verschwindet die Vorauswahl; die Karte
  zeigt nur noch das gewählte Ziel (grün).
- **Ziel auf der Karte wählen:** Tippen auf ein Haus-Symbol der Vorauswahl (oder auf den Namen darunter)
  zeigt Name, Anschrift, Telefon, „Route starten“ und **„Als Transportziel wählen“** (wie „Wählen“ in der Liste).

## Kosten und Abrechnung
- Einsätze sind kostenpflichtig, die Rechnung geht an den Melder (Auftraggeber). Sätze in den
  Einstellungen: € je Helfer und Stunde (Standard 85), € je km hin und zurück (0,40), Fahrtpauschale,
  Spannen für die Prognose (Dauer, Helferzahl, km), Link zu einer Preiserklärung, eigener Text, USt.
- Eigene Seite **Kosten eines Einsatzes** mit Sätzen, Rechenweg und drei Beispielen, auf der Infoseite
  verlinkt.
- Nach **Abschluss oder Abbruch** bekommt jeder Helfer einen Push „Zeit und km eintragen“ und einen
  Hinweis auf der Startseite und im Fall. Er trägt Stunden, km hin und zurück (von Hand, keine
  automatische Berechnung) und Stauzeit ein.
- Den Kostenbereich sieht nur die **Regionalleitung**, und erst nach dem Ende des Einsatzes. Sie
  erstellt die Abrechnung, vorbefüllt mit den Angaben der Helfer, und daraus die **Rechnung** an den
  Melder (Absender, Bankverbindung, USt. aus den Einstellungen) zum Drucken oder als PDF.

## Stand Ihrer Meldung (Status-Link für den Auftraggeber)
- Jede Anfrage bekommt einen geheimen Link `…/#/stand/<token>`. Er zeigt Status, Fortschritt, Verlauf,
  Kosten und Rechnung, aber **keine Helfernamen** und keine Telefonnummern.
- Wird nach dem Melden angezeigt und auf dem Gerät gemerkt; das Team kann ihn im Fall an den
  Auftraggeber weitergeben. Keine Benachrichtigung über den Link.

## Verwaltung
- **Meldungen prüfen**, **Einladungen & Registrierungen**, **Zugänge** (Suche, Rollen-Filter, Profil
  aufklappen mit Telefon, Rolle, Regionen, Neuer PIN, Deaktivieren, Löschen), **Regionen**,
  **Tierheime & Pflegestellen** (Übersicht „Aufnahmefähige Tierheime & Pflegestellen“ mit freien Plätzen), **Mitteilung senden**,
  **Export**, **Einstellungen**, **Zugriffsprotokoll**, **Mein Konto**.
  Zähler (rote Zahl) für Ungeprüftes, Registrierungen und ungelesene Nachrichten.
- **Zugänge:** Sortierung nach Nachname oder Vorname umschaltbar (wird gemerkt). **Doppelte Zugänge**
  erkennen (gleiche Telefonnummer oder E-Mail; gleicher Name nur, wenn eine Nummer fehlt) und
  zusammenführen (Regionen, Kontaktdaten, Einsätze, Verlauf).
- **Regionenauswahl** (Mein Konto, Registrierung, Einladungen, Zugänge): gewählte Regionen oben, die
  volle Liste mit Suche erst nach dem Aufklappen.
- **Einstellungen:** Name des Netzwerks, Info-Seite (Markdown), Notfall-Kontakte, Datenschutzhinweis,
  Eskalation an/aus und Minuten, zweite Stufe (Alarm), Karte **„Leitung, Angebote und Team“** (Minuten für
  Erinnerung der Stellvertretung, Stunden für Angebots-Hinweis und -Verfall, Minuten für Helfer-Nachfrage und
  Rückgabe), Anonymisierung nach Monaten, E-Mail an Auftraggeber bei Übernahme,
  Link zum Ampelsystem, **Kosten & Rechnung** (siehe oben).
- In der Regionen-Liste die Namen der Regionalleiter anzeigen, mit „(Hauptleitung)“ / „(Stellvertretung)“ und
  „– abwesend“. Beim Bearbeiten einer Region wählt der Admin die **Hauptleitung** (nur Regionalleiter dieser Region).

### Deutschlandkarte (nur Admin)
- Unter Verwaltung → Deutschlandkarte alle **2-stelligen PLZ-Bereiche** Deutschlands als Flächen.
  Die Flächen werden genähert aus PLZ-Mittelpunkten (Voronoi je Leitbereich, an der Landesgrenze
  abgeschnitten) und als statische Datei mit der Liste der PLZ je Bereich ausgeliefert; Quellen und
  Lizenzen nennen.
- Zuordnung nach derselben Regel wie im Backend. Farbe = Region mit den meisten PLZ im Bereich,
  kräftiger = höherer Anteil vergeben, grau = frei, rot gestrichelt = Überschneidung (eine PLZ passt
  gleich genau zu mehreren Regionen). Bereichsnummern auf der Karte.
- Oben: Anteil vergebener PLZ in Prozent, Bereiche ganz/teilweise vergeben, freie Bereiche.
  Darunter alle Regionen mit Farbe, Regionalleitung (rot, wenn keine), PLZ-Zahl, Helferzahl und
  Hinweis auf Überschneidungen.
- **Klick auf einen Bereich:** genau ein Regionalleiter im Bereich → direkt zu dessen Profil unter
  Zugänge (aufgeklappt und hervorgehoben). Mehrere → Fenster mit der Aufteilung, Namen antippbar.
  Keiner → Fenster mit vergebenen und freien PLZ. Auch in der Liste sind die Namen Links zum Profil.
- **Reiter Pflegestellen** (Admin: ganz Deutschland; Regionalleiter: eigene Regionen): Notfall-Pflegestellen mit
  eigenem Zugang als lila Punkte (Lage über den Mittelpunkt der PLZ, Datei `karten/plz5.json`), Bereiche mit
  Pflegestelle eingefärbt, Zähler Pflegestellen / freie Plätze / Bereiche, Liste je PLZ-Bereich.
- **Benutzertyp Pflegestelle** (Rolle `pflegestelle`, Einladung durch Regionalleitung oder Admin wie beim
  Tierheim, Name optional): pflegt Adresse, freie Plätze, Plätze gesamt, höchste Aufenthaltsdauer (Tage),
  Eignung (große Hunde, auffällige Hunde, sicherer Zwinger/Auslauf, keine anderen Tiere), Qualifikation, Hinweis.
  Startseite wie Tierheim (− / +), sieht nur Hunde, die zu ihr kommen. Kein Helfer, legt keine Anfragen an.
  Bei der Transportziel-Wahl eigener Abschnitt „Notfall-Pflegestellen“ unter den Tierheimen, mit Push.
  Verwaltungsseite „Tierheime & Pflegestellen“: Knöpfe „Tierheim einladen“ und „Pflegestelle einladen“,
  getrennte Listen Tierheime / Notfall-Pflegestellen mit Anzahl und freien Plätzen. Menütexte unter
  Verwaltung nennen Pflegestellen (Zugänge, Karte), Kostenerklärung „zum Tierheim oder zur Pflegestelle“.
- **Übernahmeprotokoll im Fall** (Team und Regionalleitung): wer übernimmt (Helfer/in, Pflegestelle, Tierheim),
  Telefon, Unterbringung, übergeben von, Zeitpunkt, Frist für die Endlösung (Pflicht, Schnellwahl 7/14/28 Tage,
  Vorschlag 14), Typ, Geschlecht, Alter, Chip, Allgemeinzustand, Verletzungen, Verhalten, Mitgegebenes, Bemerkung.
  Vorschlag aus Transportziel und Hundedaten. Reiter „Wer übernimmt“ füllt die Felder: Helfer/in → eigener
  Name und Telefon (Adresse leer zum Ergänzen), Tierheim/Pflegestelle → Angaben des Transportziels dieser
  Art, sonst leer mit Hinweis; Feldname passt sich an (Name / Name des Tierheims / Name der Pflegestelle).
  Abgelaufene Frist rot. Druckseite `/anfragen/:id/protokoll`
  mit Unterschriftsfeldern (Drucken / als PDF speichern). Backend `protokoll_speichern`.
- **Karte für Regionalleiter:** gleicher Menüpunkt unter Verwaltung („Karte meiner Region“). Zeigt nur die
  eigenen Regionen (grün, Deckkraft = Anteil der PLZ des Bereichs). Reiter Helfer: Zähler Regionalleiter,
  Helfer, einsatzbereit; Liste je Region mit allen Regionalleitern (auch weitere Regionalleiter derselben
  Region, eigener Name mit „(du)“) und Helfern mit Bereitschaft. Auf der Karte Punkte in der Mitte der
  Wohnort-PLZ (freiwilliges Feld „Wohnort-PLZ“ im Konto, Profilfeld `wohnPlz`): Regionalleitung braun,
  einsatzbereite Helfer blau, nicht bereite grau; Personen ohne PLZ nur in der Liste („ohne PLZ“).
  Reiter Tierheime: Verzeichnis-Tierheime im Gebiet plus registrierte Tierheime der Regionen (blau, freie
  Plätze), Zähler gesamt / mit App-Zugang / noch nicht registriert.
- **Reiter Tierheime:** Verzeichnis öffentlich bekannter Tierheime (statische Datei
  `karten/tierheime.json` mit Name, Straße, PLZ, Ort, Telefon, Quelle und Stand, Lage genähert über den
  PLZ-Mittelpunkt). Punkte auf der Karte, Bereiche mit Tierheim eingefärbt, Zahl je Bereich; Bereich
  oder Punkt antippen zeigt Adresse und Telefon. Oben zwei Zahlen: Tierheime im Verzeichnis und
  Tierheime mit App-Zugang (registriert)
  und noch nicht registrierte. Registriert sich ein Tierheim aus dem Verzeichnis (gleiche PLZ und Straße,
  Schreibweise „Str.“/„Straße“ egal), ersetzt sein Zugang automatisch den Verzeichnis-Eintrag: blauer Punkt,
  Kennzeichen „App-Zugang“, und bei der Transportziel-Wahl erscheint es nur noch oben in der Liste mit
  Push-Nachricht. Darunter Liste je 2-stelligem PLZ-Bereich. Zunächst
  erfasst: ganz Deutschland (Quellen: Verzeichnis des Deutschen Tierschutzbunds, ortsdienst.de,
  Vereins- und Städte-Websites, ohne Gewähr).

### Nachrichten zwischen Regionalleitern und Admins
- **Regionalleiter:** Verwaltung → **Admin kontaktieren**: Telefon und E-Mail aller Admins zum Antippen,
  darunter ein Nachrichtenverlauf wie im Chat mit Eingabefeld.
- **Admin:** ganz oben unter **Anfragen** (und unter Verwaltung) die Zeile **Nachrichten** mit roter Zahl
  für Ungelesenes. Liste aller Regionalleiter, die geschrieben haben, neueste oben; ein Tipp öffnet den
  Verlauf mit Name, Region, Telefon, E-Mail und Antwortfeld.
- Jede Nachricht wird gespeichert (Blatt `Nachrichten`, ein Verlauf je Regionalleiter, gelesen-Status je
  Seite) und zusätzlich per Push und E-Mail gemeldet (Antwort-an = Absender). Beim Öffnen gilt der
  Verlauf als gelesen. Nachrichten an die Admins ins Zugriffsprotokoll.

## Datenschutz (DSGVO)
- Adressen, Namen, Telefonnummern und Fotos sehen nur Helfer der zuständigen Region, die zuständige
  Behörde und Admins. Push-Texte enthalten sie nie. Privatpersonen sehen über ihren Link keine Helfernamen; Behörden sehen das Team mit Namen und Telefon.
- Live-Standorte nur während des Einsatzes, nur der letzte Punkt, danach gelöscht.
- Zugriffsprotokoll: wer welche Anfrage geöffnet, geändert oder exportiert hat.
- Nach einstellbarer Frist (Standard 12 Monate) werden abgeschlossene Anfragen anonymisiert: Namen,
  Adressen, Telefonnummern, Notizen und Fotos weg; Hund, PLZ, Ort und Datum bleiben für die Statistik.
  Fälle, die jemand übernommen hat, werden erst anonymisiert, wenn die **Abrechnung erstellt** ist
  (Kosten aktiv); Rechnungsnummer, Betrag und Datum bleiben erhalten.
- Datenschutzhinweis und Impressum pflegbar und in der App verlinkt. Die Tabelle wird nicht geteilt.

## Google-Tabelle (Blätter, von `setup()` bzw. beim ersten Zugriff angelegt, fehlende Spalten ergänzen)
`Mitglieder`, `Sitzungen`, `Einstellungen`, `Regionen` (id, name, plz, nachbarn, aktiv, hauptleitung),
`Einladungen`, `Registrierungen`, `Anfragen` (id, nummer, region, status, dringlichkeit, quelle,
erstellt, erstelltVon, uebernommenVon/-Name/-Am, helfer, eskaliertAn/-Am, geaendert, abgeschlossenAm,
anonymisiert, json, offenSeit), `Verlauf`, `Protokoll`, `PushAbos`, `Nachrichten`, `Standorte` (schluessel,
anfrageId, mitgliedId, name, lat, lon, genau, zeit). Ampel, Rollen, Equipment, Transportziel, Kosten
und Status-Token stehen im `json` der Anfrage, ebenso `helferBenoetigt`, `rueckgabe`, `abbruchAnfrage`, `abschluss`,
`beauftragung`, `behoerde` und die Zeitstempel der Erinnerungen; Ausrüstung, Wohnort-PLZ, `abwesendBis` (Leitung) und
Tierheim-/Pflegestellen-Angaben im `profil` des Mitglieds.

## Entscheidungen des Auftraggebers (Dezember 2026, Version 24)
- **Begriffe:** Meldung (bis zur Prüfung) → Auftrag (nach der Freigabe) → Einsatz (vor Ort). Menü „Aufträge“; der Seitentitel eines Falls folgt seinem Stand.
- **P1-Freigabe:** Mitglieder dürfen einen Auftrag erst übernehmen (P1), wenn die Regionalleitung sie in der Mitgliederliste einzeln freigegeben hat (`p1_freigabe`, `profil.p1`). Regionalleiter und Admins sind immer frei. Ohne Freigabe nur Mithelfen (P2–P5); Rückgabe-Push nur an freigegebene Helfer.
- **Falle gestellt:** eigener Stand `falle` zwischen „vor Ort“ und „gesichert“. Kontrollintervall beim Stellen (Standard 4 Std., 1–48), Kontrolle mit `falle_kontrolle`; `falleErinnern_` erinnert das Team (ohne Team die Leitung) einmal je Intervall. Übergabe an ein anderes Team über „Fall zurückgeben“.
- **Nachsorge:** je Übernahmeprotokoll Erinnerung an die Regionalleitung einen Tag vor der Frist und am Fristtag (`nachsorgeErinnern_`, ab 8 Uhr), bis der Verbleib eingetragen ist (`verbleib_setzen`: Halter, vermittelt, Tierheim, Pflegestelle, verstorben, sonstiges).
- **Folgefall:** beendete Fälle werden nicht wieder geöffnet; `folgefall_anlegen` übernimmt Hund, Ort und Auftraggeber, beide Fälle verweisen aufeinander. Von der Leitung angelegt sofort offen, vom Team erst nach Prüfung.
- **Mehrere Hunde:** Transportziel, Zusage, Übernahmeprotokoll (inkl. PDF `?hund=n`) und Nachsorge je Hund (Parameter `hund`, `weitereZiele`, `weitereProtokolle`); im Einsatz Reiter „Hund 1, Hund 2 …“.
- **Einführung:** nach der ersten Anmeldung Karte auf der Startseite (App installieren, Push einschalten und testen, Ablauf); Abschluss speichert `profil.einfuehrung`. Mitgliederliste zeigt „Push fehlt“, „Einführung offen“, „ohne P1“.
- Noch offen (entschieden, folgt einzeln): Offline speichern und nachsenden, SMS als Rückfall bei akuten Fällen (Anbieter nötig), Chat je Fall auch für Behörde und Tierheim.

## Entscheidungen des Auftraggebers, Teil 2 (17. Dezember 2026, Version 25)
- **Datenschutz:** Helfer außerhalb des Teams (vor der Übernahme alle Helfer der Region) sehen nur Ort (PLZ/Ort, Lage auf ~1 km gerundet), Hund und Ampel. Adresse, Halter, Auftraggeber-Kontakt, Status-Link, Protokolle und Verlaufs-Notizen bekommen nur Team, Regionalleitung und wer den Fall angelegt hat (`kontaktGesperrt_`, `kontakteEntfernen_`).
- **Ampel im Einsatz:** P1 darf in laufenden Einsätzen hochstufen, nie herabstufen; Verlauf-Eintrag und Push an die Leitung (`einsatz_speichern` mit `ampel`).
- **Super-Admin-Vertretung:** Der Super-Admin legt in der Mitgliederliste einen Admin als Vertretung fest (`super_vertretung`, Script Property `SUPER_VERTRETUNG`). Beide sind gegen Änderungen anderer geschützt.
- **Rechnungsempfänger:** Die Leitung wählt bei Nicht-Behördenfällen Auftraggeber, Halter, Gemeinde/Behörde oder Sonstige (`rechnung_empfaenger`, `details.rechnungAn`). Geht die Rechnung nicht an den Melder, sieht er sie auf seiner Status-Seite nicht.
- **Ruhezeiten:** Helfer stellen im Konto eine Ruhezeit ein (`profil.ruhe`); dann kommen nur Push-Nachrichten zu akuten Fällen, persönliche Mitteilungen und der Push-Test durch (`ruheSperre_`).
- **Helfer fällt weg:** Wird ein Mitglied deaktiviert, gibt die App seine laufenden P1-Fälle automatisch zurück (Mithelfer werden gefragt, sonst wieder offen); bei gesicherten Hunden wird die Leitung informiert (`wegfallRueckgabe_`).
- **Freie Plätze:** Zusage bzw. telefonische Zuordnung zieht beim Tierheim/der Pflegestelle mit App-Zugang einen Platz ab; Absage oder Zielwechsel gibt ihn zurück (`platzZaehlen_`, Verlauf-Eintrag).
- **Qualifikation:** Die Regionalleitung prüft die selbst eingetragene Qualifikation und gibt sie frei (`quali_freigabe`, `profil.qualiGeprueft`); Anzeige im Konto mit „geprüft von … am …“. Eine geänderte Angabe muss neu geprüft werden.
- Noch offen (entschieden): PDF-Anhänge, Statistik-Seite, Meldungen zusammenführen, Archiv, wöchentliche Datensicherung, Bedingungen bei der Annahme (Text fehlt), Datenschutz-Unterlagen (Verantwortlicher klären), Probelauf, Handbuch.

## Demo
- Eigener Link zum Verschicken (`…/demo/`), gelbes Band „Demo-Modus – Beispieldaten, nur auf diesem
  Gerät gespeichert“, Schnell-Anmeldung je Rolle: Demo Admin, Rita Regional (Regionalleiterin),
  Max Muster (Mitglied), Vera Veterinär (Behörde), Tina Tierheim (Tierheim), Petra Pflege (Pflegestelle),
  Rolf Zweitleiter (zweiter Regionalleiter derselben Region).
- Jede Beispielperson nur einmal, mit eigenem Namen und eigener Telefonnummer; einige Helfer sind in
  mehreren Regionen. Drei Beispiel-Tierheime und vier Notfall-Pflegestellen mit freien Plätzen, Beispielfälle mit Ampel, Rollen und
  Equipment.
- Beispieldaten: Regionen LK München, LK Freising, LK Ebersberg mit Nachbarschaft, dazu **20
  Regionalleiter mit eigener Region in ganz Deutschland** (Hamburg bis Regensburg) für die Karte;
  Anfragen in verschiedenen Zuständen, eine ungeprüfte öffentliche Meldung, eine offene Registrierung,
  zwei Beispiel-Unterhaltungen zwischen Regionalleitern und Admin. Der Demo-Admin hat Telefon und E-Mail.
- Eskalation läuft in der Demo in Echtzeit (bei jeder Aktion geprüft), damit man sie selbst ausprobieren kann.

## Dokumentation
- README mit Einrichtung Schritt für Schritt (Apps Script, Script Properties, `setup()`, Bereitstellung
  als Web-App, GitHub Pages, Firebase).
- **Bebilderte Bedienungsanleitung** als Dokument in den Artefakten: App auf einen Blick, Ablauf eines
  Einsatzes, je ein Kapitel für Melden, Zugang, Helfer, Behörden, Regionalleiter, Admins, Datenschutz und
  Hilfe bei Problemen, mit nummerierten Bildschirmfotos aus der Demo.

## Betrieb
- Backend, Tabelle und Fotos im Google-Konto des Netzwerks, bei mir im Drive-Ordner Projects/SOS-Hund.
  Für einen Verein besser Google Workspace (Auftragsverarbeitung, Vereinsadresse als Absender, höhere
  Grenzen).
- Jede Backend-Änderung braucht eine neue Version der Web-App-Bereitstellung (gleiche URL).

## Arbeitsweise
1. **Entscheidungen immer einzeln als Rückfrage** stellen, eine Frage pro Nachricht, gern als Multiple Choice.
2. **Vor dem Zugriff auf ein anderes Programm** (Browser, Google Drive, Apps-Script-Editor, Docs …)
   nachfragen.
3. PINs, Passwörter und Schlüssel (`ERSTER_ADMIN`, `FCM_SERVICE_ACCOUNT`) trage ich selbst ein,
   Google-Freigaben bestätige ich selbst. Keine Testdaten an das echte Backend schicken.
4. Schrittweise umsetzen: Backend und Datenmodell → Anmeldung, Einladung, Rollen → Anfragen und
   Übernahme → Push → Behörden → öffentlicher Bereich → Verwaltung → Karte und Nachrichten → Doku.
5. Nach jedem Schritt Tests ausführen, die Demo lauffähig halten und mit Bildschirmfotos prüfen.
