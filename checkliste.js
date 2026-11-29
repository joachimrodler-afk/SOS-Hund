const fs = require('fs');
const d = require('docx');
const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, ShadingType, BorderStyle, AlignmentType, HeadingLevel, Footer, PageNumber } = d;

const abschnitte = [
  ['1. Wer ist der Betreiber?', [
    'Verein, Firma oder Privatperson? Name und Anschrift für das Impressum',
    'Wer ist für die Daten verantwortlich (DSGVO)?',
    'Wer wird erster Admin, wer vertritt ihn?',
  ]],
  ['2. Mit oder ohne Google?', [
    'Mit Google: eigenes Betriebskonto vorhanden? Kostenlos oder Google Workspace?',
    'Ohne Google: Supabase oder eigener Server? Wer bezahlt und pflegt das?',
  ]],
  ['3. Konten und Eigentum', [
    'GitHub-Repo, Google-Tabelle und Apps Script auf Konten des Betreibers umziehen oder vorerst bei mir lassen?',
    'Wer bekommt welche Zugänge? Wer behält einen Notfall-Zugang?',
  ]],
  ['4. Domain', [
    'Wem gehört sos-hund.de, bei welchem Anbieter liegt sie?',
    'Wird die Domain schon für Webseite oder E-Mail genutzt?',
    'App direkt auf sos-hund.de oder auf app.sos-hund.de?',
    'Wie bekomme ich Zugang zu den DNS-Einstellungen (eigener Zugang oder Betreiber trägt selbst ein)?',
  ]],
  ['5. Rechtliches', [
    'Impressum und Datenschutzerklärung: Wer erstellt sie, wer prüft sie?',
    'Vertrag zur Auftragsverarbeitung mit Google bzw. dem anderen Anbieter',
    'Absicherung der Helfer bei Einsätzen (Versicherung, Haftungshinweise)',
  ]],
  ['6. Inhalte und Einstellungen', [
    'Gebiet: ganz Deutschland (95 PLZ-Regionen) oder zunächst eine Gegend?',
    'Notfall-Kontakte, Texte und Logo',
    'Push-Nachrichten gleich zum Start (Firebase oder Web Push)?',
    'Eskalation: nach wie vielen Minuten zur Nachbarregion?',
    'Nach wie vielen Tagen werden Meldungen anonymisiert?',
  ]],
  ['7. Meine Rolle', [
    'Einmalige Übergabe oder weitere Betreuung (Updates, Fehler, Fragen)?',
    'Vergütung oder ehrenamtlich? Schriftliche Vereinbarung?',
    'Nutzungsrechte am Code: darf er verändert oder weitergegeben werden?',
    'Haftungsausschluss für mich',
  ]],
  ['8. Start', [
    'Zieltermin',
    'Testphase mit wenigen Regionalleitern',
    'Einweisung für Admin und Regionalleiter (Demo und Anleitung vorhanden)',
  ]],
];

const BREITE = 9638; // A4, Ränder 2 cm
const SP = [600, 4400, 4638];
const rand = { style: BorderStyle.SINGLE, size: 4, color: 'BFBFBF' };
const raender = { top: rand, bottom: rand, left: rand, right: rand };
const font = 'Arial';

function zelle(text, breite, opts = {}) {
  return new TableCell({
    width: { size: breite, type: WidthType.DXA },
    borders: raender,
    shading: opts.kopf ? { type: ShadingType.CLEAR, fill: 'E8EEF5', color: 'auto' } : undefined,
    margins: { top: 80, bottom: 80, left: 100, right: 100 },
    children: [new Paragraph({
      alignment: opts.mitte ? AlignmentType.CENTER : AlignmentType.LEFT,
      children: [new TextRun({ text, bold: !!opts.kopf, size: opts.gross ? 28 : 20, font })],
    })],
  });
}

const kinder = [
  new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun('SOS Hund – Checkliste für das Gespräch mit dem Betreiber')] }),
  new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: 'Datum: ____________    Gesprächspartner: ______________________________', size: 22, font })] }),
  new Paragraph({ spacing: { after: 200 }, children: [new TextRun({ text: 'Die Punkte 1 und 2 zuerst klären – sie entscheiden über fast alles Weitere.', italics: true, size: 20, font, color: '555555' })] }),
];

for (const [titel, fragen] of abschnitte) {
  kinder.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(titel)] }));
  kinder.push(new Table({
    width: { size: BREITE, type: WidthType.DXA },
    columnWidths: SP,
    rows: [
      new TableRow({ tableHeader: true, children: [zelle('✓', SP[0], { kopf: true, mitte: true }), zelle('Frage', SP[1], { kopf: true }), zelle('Notizen / Ergebnis', SP[2], { kopf: true })] }),
      ...fragen.map(f => new TableRow({ cantSplit: true, children: [zelle('☐', SP[0], { mitte: true, gross: true }), zelle(f, SP[1]), zelle('', SP[2])] })),
    ],
  }));
}

kinder.push(new Paragraph({ pageBreakBefore: true, heading: HeadingLevel.HEADING_1, children: [new TextRun('Offene Punkte / nächste Schritte')] }));
const ohne = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
kinder.push(new Table({ width: { size: BREITE, type: WidthType.DXA }, columnWidths: [BREITE],
  rows: Array.from({ length: 22 }, () => new TableRow({ height: { value: 520, rule: 'atLeast' }, children: [new TableCell({ width: { size: BREITE, type: WidthType.DXA },
    borders: { top: ohne, left: ohne, right: ohne, bottom: rand }, children: [new Paragraph({ children: [] })] })] })) }));

const doc = new Document({
  styles: {
    default: { document: { run: { font, size: 22 } } },
    paragraphStyles: [
      { id: 'Title', name: 'Title', basedOn: 'Normal', next: 'Normal', run: { font, size: 36, bold: true, color: 'B91C1C' }, paragraph: { spacing: { before: 0, after: 200 }, keepNext: true } },
      { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font, size: 26, bold: true, color: '1F3A5F' }, paragraph: { spacing: { before: 280, after: 100 }, keepNext: true, outlineLevel: 0 } },
    ],
  },
  sections: [{
    properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } },
    footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: 'SOS Hund – Checkliste Betreiber · Seite ', size: 16, font, color: '888888' }), new TextRun({ children: [PageNumber.CURRENT], size: 16, font, color: '888888' })] })] }) },
    children: kinder,
  }],
});

Packer.toBuffer(doc).then(b => fs.writeFileSync('/home/claude/sos-hund/SOS-Hund_Checkliste_Betreiber.docx', b));
