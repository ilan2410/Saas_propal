import { describe, expect, it } from 'vitest';
import { buildSpReference } from './buildReference';

describe('buildSpReference — nouvelles parties variables', () => {
  it('renvoie null si la partie fixe est vide', () => {
    expect(
      buildSpReference({ partie_fixe: '', partie_variable: 'compteur' }, [], [], [], {}),
    ).toBeNull();
  });

  it('génère un numéro aléatoire de 4 chiffres après la partie fixe', () => {
    const ref = buildSpReference({ partie_fixe: 'DIV-', partie_variable: 'aleatoire' }, [], [], [], {});
    expect(ref).toMatch(/^DIV-\d{4}$/);
  });

  it('formate le compteur sur 4 chiffres avec zéros initiaux', () => {
    const ref = buildSpReference(
      { partie_fixe: 'DIV-', partie_variable: 'compteur', prochain_numero: 7 },
      [], [], [], {},
    );
    expect(ref).toBe('DIV-0007');
  });

  it('utilise 1 par défaut pour le compteur sans prochain_numero', () => {
    const ref = buildSpReference({ partie_fixe: 'DIV-', partie_variable: 'compteur' }, [], [], [], {});
    expect(ref).toBe('DIV-0001');
  });

  it('ne tronque pas le compteur au-delà de 9999', () => {
    const ref = buildSpReference(
      { partie_fixe: 'DIV-', partie_variable: 'compteur', prochain_numero: 12345 },
      [], [], [], {},
    );
    expect(ref).toBe('DIV-12345');
  });

  it('génère la date du jour au format AAAAMMJJ', () => {
    const now = new Date();
    const expected = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    const ref = buildSpReference({ partie_fixe: 'DIV-', partie_variable: 'date' }, [], [], [], {});
    expect(ref).toBe(`DIV-${expected}`);
  });

  it('renvoie la partie fixe seule quand partie_variable est nulle', () => {
    const ref = buildSpReference({ partie_fixe: 'DIV-', partie_variable: null }, [], [], [], {});
    expect(ref).toBe('DIV-');
  });

  it('la valeur figée du popup prime sur le recalcul en mode fige_popup', () => {
    const ref = buildSpReference(
      { partie_fixe: 'DIV-', partie_variable: 'compteur', prochain_numero: 9, moment_calcul: 'fige_popup' },
      [{ question_id: 'sp_reference_figee', valeur: 'DIV-0003' }],
      [], [], {},
    );
    expect(ref).toBe('DIV-0003');
  });
});
