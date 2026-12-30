import { describe, expect, it } from 'vitest';
import type { CatalogueProduit } from '@/types';
import {
  getSectorFrameChoices,
  resolveQuickCreateCategoryConfig,
} from './QuickCreateProductModal';
import { type FrameCategory, matchesFrameCategory } from './useEditableSpResumeController';

describe('QuickCreateProductModal category mapping', () => {
  const telephonieFrames: FrameCategory[] = ['mobile', 'fixe', 'internet', 'materiel', 'cadeaux'];
  const bureautiqueFrames: FrameCategory[] = [
    'materiel',
    'options',
    'mobile',
    'fixe',
    'internet',
    'cadeaux',
  ];

  it.each(telephonieFrames)(
    'maps frame "%s" in mode téléphonie to a product matching that exact frame',
    (frame) => {
      const cfg = resolveQuickCreateCategoryConfig(frame, 'telephonie');
      const product = {
        id: `test-tel-${frame}`,
        organization_id: 'org-1',
        secteur_catalogue: 'telephonie',
        categorie: cfg.categorie,
        nom: `Produit ${frame}`,
        type_frequence: cfg.type_frequence,
        prix_mensuel: cfg.type_frequence === 'mensuel' ? 19.9 : undefined,
        prix_vente: cfg.type_frequence === 'unique' ? 99 : undefined,
        caracteristiques: {},
        tags: [],
        est_produit_base: false,
        actif: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } satisfies CatalogueProduit;

      expect(matchesFrameCategory(product, frame, 'telephonie')).toBe(true);
      expect(cfg.showCopieurSpecs).toBe(false);
      expect(cfg.showClicPrices).toBe(false);
      expect(cfg.showFas).toBe(frame !== 'cadeaux');
    },
  );

  it.each(bureautiqueFrames)(
    'maps frame "%s" in mode bureautique to a product matching that exact frame',
    (frame) => {
      const cfg = resolveQuickCreateCategoryConfig(frame, 'bureautique');
      const product = {
        id: `test-bur-${frame}`,
        organization_id: 'org-1',
        secteur_catalogue: 'bureautique',
        categorie: cfg.categorie,
        nom: `Produit ${frame}`,
        type_frequence: cfg.type_frequence,
        prix_mensuel: cfg.type_frequence === 'mensuel' ? 49 : undefined,
        prix_vente: cfg.type_frequence === 'unique' ? 2500 : undefined,
        caracteristiques: {},
        tags: [],
        est_produit_base: false,
        actif: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } satisfies CatalogueProduit;

      expect(matchesFrameCategory(product, frame, 'bureautique')).toBe(true);
      expect(cfg.showFas).toBe(false);
      expect(cfg.showCopieurSpecs).toBe(frame === 'materiel' || frame === 'fixe');
      expect(cfg.showClicPrices).toBe(
        frame === 'materiel' || frame === 'fixe' || frame === 'mobile',
      );
    },
  );

  it('exposes distinct sector frame choices for téléphonie and bureautique', () => {
    const telChoices = getSectorFrameChoices('telephonie');
    const burChoices = getSectorFrameChoices('bureautique');

    expect(telChoices.map((c) => c.frame)).toEqual([
      'mobile',
      'fixe',
      'internet',
      'materiel',
      'cadeaux',
    ]);
    expect(burChoices.map((c) => c.frame)).toEqual([
      'materiel',
      'options',
      'mobile',
      'fixe',
      'internet',
      'cadeaux',
    ]);
  });
});
