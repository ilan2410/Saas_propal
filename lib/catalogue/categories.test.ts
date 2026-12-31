import { describe, expect, it } from 'vitest';
import { getCategorieOptions, normalizeCategorie } from './categories';
import { extractCatalogueBureautiqueSpecs, toWordBureautiqueFields } from '@/lib/sp/calculateCart';

const values = (secteur?: 'telephonie' | 'bureautique') => getCategorieOptions(secteur).map((o) => o.value);

describe('catégories du catalogue par secteur', () => {
  it('ne propose aucune catégorie bureautique en téléphonie', () => {
    for (const categorie of ['copieur', 'maintenance', 'logiciel']) {
      expect(values('telephonie')).not.toContain(categorie);
    }
  });

  it('propose les deux secteurs quand aucun secteur n’est donné', () => {
    expect(values()).toEqual(expect.arrayContaining(['mobile', 'copieur']));
    expect(new Set(values()).size).toBe(values().length);
  });

  it('remplace une catégorie hors secteur par la première du secteur', () => {
    expect(normalizeCategorie('mobile', 'bureautique')).toBe('copieur');
    expect(normalizeCategorie(undefined, 'bureautique')).toBe('copieur');
    expect(normalizeCategorie('copieur', 'telephonie')).toBe('mobile');
    expect(normalizeCategorie('cloud', 'bureautique')).toBe('cloud');
  });
});

describe('caractéristiques copieur', () => {
  it('lit le recto verso et le transmet aux variables de document', () => {
    const specs = extractCatalogueBureautiqueSpecs({ recto_verso: 'Recto verso' });
    expect(toWordBureautiqueFields(specs).sp_recto_verso).toBe('Recto verso');
  });

  it('convertit les anciennes valeurs vrai/faux en texte', () => {
    expect(extractCatalogueBureautiqueSpecs({ recto_verso: true, couleur: true })).toEqual({
      recto_verso: 'Recto verso',
      couleur: 'Couleur',
    });
    expect(extractCatalogueBureautiqueSpecs({ recto_verso: false, couleur: false })).toEqual({
      recto_verso: 'Recto',
      couleur: 'Noir & Blanc',
    });
  });
});

describe('ancien nom du coût copie N&B', () => {
  it('lit prix_clic_noir comme coût N&B', () => {
    expect(extractCatalogueBureautiqueSpecs({ prix_clic_noir: 0.0045 })).toEqual({ prix_clic_nb: '0.0045' });
  });

  it('donne la priorité à prix_clic_nb', () => {
    expect(extractCatalogueBureautiqueSpecs({ prix_clic_nb: '0.006', prix_clic_noir: 0.0045 }).prix_clic_nb).toBe('0.006');
  });
});
