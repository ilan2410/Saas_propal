import { describe, expect, it } from 'vitest';
import { estimateHours } from './examples';

describe('Simulateur de temps par équipe', () => {
  it('répartit les 45 semaines sur les 12 mois sans arrondi intermédiaire', () => {
    expect(estimateHours(5, 4, 45)).toEqual({ weekly: 15, monthly: 56.25, yearly: 675 });
    expect(Math.round(estimateHours(5, 4, 45).monthly * 35)).toBe(1969);
    expect(estimateHours(1, 1, 5).yearly).toBeCloseTo(45 / 12);
  });

  it('ne promet aucun gain minimum', () => {
    expect(estimateHours(25, 12, 0)).toEqual({ weekly: 0, monthly: 0, yearly: 0 });
  });
});
