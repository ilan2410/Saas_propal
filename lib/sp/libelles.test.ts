import { describe, expect, it } from 'vitest';
import { compacterLibelles, isLibelleVisible, resolveLibelle, resolveWidgetLibelle } from './libelles';

describe('titres des widgets SP', () => {
  it('garde les titres existants pour les anciens modèles', () => {
    expect(resolveWidgetLibelle(undefined, 'marge')).toBe('Marge & Loyer');
    expect(resolveWidgetLibelle(undefined, 'indemnite')).toBe('Indemnité rés.');
  });

  it('applique les titres personnalisés sans changer les lignes du panier', () => {
    const config = {
      widgets: { marge: '  Rentabilité  ', indemnite: '  Frais de sortie  ' },
      marge: { label: 'Bénéfice' },
    };
    expect(resolveWidgetLibelle(config, 'marge')).toBe('Rentabilité');
    expect(resolveWidgetLibelle(config, 'indemnite')).toBe('Frais de sortie');
    expect(resolveLibelle(config, 'marge')).toBe('Bénéfice');
    expect(compacterLibelles(config)).toEqual({
      widgets: { marge: 'Rentabilité', indemnite: 'Frais de sortie' },
      marge: { label: 'Bénéfice' },
    });
  });

  it('revient aux titres par défaut si les champs sont vides ou inchangés', () => {
    const config = { widgets: { marge: '   ', indemnite: 'Indemnité rés.' } };
    expect(resolveWidgetLibelle(config, 'marge')).toBe('Marge & Loyer');
    expect(compacterLibelles(config)).toEqual({});
  });

  it('utilise "Maintenance" en bureautique et masque toute remise mois offert', () => {
    expect(resolveLibelle(undefined, 'mobile', 'bureautique')).toBe('Maintenance');
    expect(resolveLibelle({ mobile: { label: 'Maintenance & Clics' } }, 'mobile', 'bureautique')).toBe('Maintenance');
    expect(isLibelleVisible(undefined, 'remise_mois_offert', 'bureautique')).toBe(false);
    expect(isLibelleVisible({ remise_mois_offert: { visible: true } }, 'remise_mois_offert', 'bureautique')).toBe(false);
  });
});
