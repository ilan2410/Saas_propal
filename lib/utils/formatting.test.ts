import { describe, expect, it } from 'vitest';
import { maskPhoneInput, normalizePhoneNumber } from './formatting';

describe('maskPhoneInput', () => {
  it('espace un numéro à 10 chiffres, y compris en cours de saisie', () => {
    expect(maskPhoneInput('0612345678')).toBe('06 12 34 56 78');
    expect(maskPhoneInput('06.12.3')).toBe('06 12 3');
  });

  it('ne tronque pas un numéro data/M2M à 14 chiffres', () => {
    expect(maskPhoneInput('07000004395409')).toBe('07000004395409');
    expect(normalizePhoneNumber(maskPhoneInput('07000004395409'))).toBe('07000004395409');
  });

  it('retire les espaces du masque dès que la saisie dépasse 10 chiffres', () => {
    expect(maskPhoneInput('07 00 00 04 395')).toBe('07000004395');
  });
});
