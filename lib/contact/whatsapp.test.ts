import { describe, expect, it } from 'vitest';
import { whatsappUrl } from './schema';

describe('whatsappUrl', () => {
  it.each([
    ['06 12 34 56 78', '33612345678'],
    ['+33 6 12 34 56 78', '33612345678'],
    ['+33 (0)6.12.34.56.78', '33612345678'],
    ['0033 6-12-34-56-78', '33612345678'],
    ['+32 470 12 34 56', '32470123456'],
  ])('convertit %s au format international', (input, expected) => {
    expect(whatsappUrl(input)).toBe(`https://wa.me/${expected}`);
  });
});
