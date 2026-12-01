import { describe, expect, it } from 'vitest';
import { istRegistriert, strasseNorm } from './verzeichnis';

const v = { id: 'v-1', name: 'Tierheim X', strasse: 'Hauptstr. 5', plz: '12345', ort: 'X', telefon: '', lat: 0, lon: 0 };

describe('Verzeichnis-Abgleich', () => {
  it('erkennt gleiche Straße trotz Schreibweise', () => {
    expect(strasseNorm('Hauptstraße 5')).toBe(strasseNorm('Hauptstr. 5'));
    expect(istRegistriert(v, [{ plz: '12345', strasse: 'Hauptstraße 5' }])).toBe(true);
  });
  it('braucht gleiche PLZ und Straße', () => {
    expect(istRegistriert(v, [{ plz: '12346', strasse: 'Hauptstr. 5' }])).toBe(false);
    expect(istRegistriert(v, [{ plz: '12345', strasse: 'Nebenweg 1' }])).toBe(false);
    expect(istRegistriert(v, [{ plz: '12345', strasse: '' }])).toBe(false);
  });
});
