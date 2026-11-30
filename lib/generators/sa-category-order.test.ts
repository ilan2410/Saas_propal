import { describe, expect, it } from 'vitest';
import { buildSaWordData, type UnknownRecord } from './word-data-utils';
import { buildPropositionBaseData } from './base-data';
import { isSaCategorieOrder, resolveSaCategoryOrder, sortBySaCategory, toSaCategorie } from '@/lib/sa/categoryOrder';
import type { SaCategorie } from '@/types';

const ORDER: SaCategorie[] = ['location', 'internet', 'mobile', 'variable', 'fixe', 'autre'];

const source: UnknownRecord = {
  situation_actuelle: {
    lignes: [
      { libelle: 'Forfait fixe', type: 'fixe', numero_ligne: '0145000000', tarif_net_mensuel: 20 },
      { libelle: 'Forfait mobile A', type: 'mobile', numero_ligne: '0600000001', tarif_net_mensuel: 15 },
      { libelle: 'Fibre', type: 'internet', tarif_net_mensuel: 60 },
      { libelle: 'Forfait mobile B', type: 'mobile', numero_ligne: '0600000002', tarif_net_mensuel: 10 },
    ],
    locations: [{ libelle: 'Standard', loyer_net_mensuel: 30 }],
    charges_variables: [{ libelle: 'Hors forfait', montant: 5 }],
  },
};

const euro = (value: number) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(value);

const designations =(rows: unknown) => (rows as UnknownRecord[]).map((row) => row.designation);

describe('ordre des catégories SA', () => {
  it('valide uniquement un ordre complet des 6 catégories', () => {
    expect(isSaCategorieOrder(ORDER)).toBe(true);
    expect(isSaCategorieOrder(['fixe', 'mobile'])).toBe(false);
    expect(isSaCategorieOrder([...ORDER.slice(0, 5), 'fixe'])).toBe(false);
    expect(resolveSaCategoryOrder(undefined)[0]).toBe('fixe');
    expect(toSaCategorie('Mobile')).toBe('mobile');
    expect(toSaCategorie('materiel')).toBe('location');
    expect(toSaCategorie('')).toBe('autre');
    expect(sortBySaCategory(['b-fixe', 'a-mobile', 'c-fixe'], (v) => toSaCategorie(v), ORDER))
      .toEqual(['a-mobile', 'b-fixe', 'c-fixe']);
  });

  it('ne change rien sans préférence enregistrée', () => {
    const data = buildSaWordData(source);
    expect(designations(data.lignes)).toEqual(['Standard', 'Forfait Fixe', 'Forfait Mobile A', 'Fibre', 'Forfait Mobile B', 'Hors Forfait']);
    expect(designations(data.sa_synthese_categories)).toEqual([
      'Abonnements fixes', 'Abonnements mobiles', 'Abonnements internet', 'Matériel et locations', 'Frais variables',
    ]);
  });

  it('trie les lignes, les lignes téléphoniques et les synthèses selon la préférence', () => {
    const data = buildSaWordData(source, { categoriesOrder: ORDER });
    expect(designations(data.lignes)).toEqual(['Standard', 'Fibre', 'Forfait Mobile A', 'Forfait Mobile B', 'Hors Forfait', 'Forfait Fixe']);
    expect((data.sa_lignes_telephoniques as UnknownRecord[]).map((l) => l.sa_type_ligne))
      .toEqual(['Mobile', 'Mobile', 'Fixe']);
    expect(designations(data.sa_synthese_categories)).toEqual([
      'Matériel et locations', 'Abonnements internet', 'Abonnements mobiles', 'Frais variables', 'Abonnements fixes',
    ]);
    expect(designations(data.sa_synthese_categories_avec_remises)).toEqual(designations(data.sa_synthese_categories));
  });

  describe('remises', () => {
    const withDiscounts: UnknownRecord = {
      situation_actuelle: {
        abonnements: [
          { libelle: 'Forfait mobile', type: 'mobile', tarif_net_mensuel: 40 },
          { libelle: 'Remise forfait mobile', tarif_net_mensuel: -20 },
          { libelle: 'Fibre FTTH', tarif_net_mensuel: 60 },
          { libelle: 'Remise abonnement fibre', tarif_net_mensuel: -10 },
          { libelle: 'Ligne fixe', type: 'fixe', tarif_net_mensuel: 15 },
        ],
      },
    };
    const order = ['internet', 'remises', 'mobile', 'fixe', 'location', 'variable', 'autre'] as const;

    it('accepte « remises » dans l’ordre et l’ajoute en dernier pour un ancien ordre à 6 éléments', () => {
      expect(isSaCategorieOrder([...order])).toBe(true);
      expect(isSaCategorieOrder([...order, 'remises'])).toBe(false);
      expect(resolveSaCategoryOrder(ORDER).at(-1)).toBe('remises');
    });

    it('mode séparé : bloc « Remises » à sa position dans les lignes et la synthèse avec remises', () => {
      const data = buildSaWordData(withDiscounts, { categoriesOrder: [...order], remisesMode: 'separees' });
      expect(designations(data.lignes)).toEqual([
        'Fibre Ftth', 'Remise Forfait Mobile', 'Remise Abonnement Fibre', 'Forfait Mobile', 'Ligne Fixe',
      ]);
      expect(designations(data.sa_synthese_categories_avec_remises)).toEqual([
        'Abonnements internet', 'Remises', 'Abonnements mobiles', 'Abonnements fixes',
      ]);
      // La synthèse sans remises reste en montants nets, sans ligne de remise.
      expect(designations(data.sa_synthese_categories)).toEqual([
        'Abonnements internet', 'Abonnements mobiles', 'Abonnements fixes',
      ]);
    });

    it('mode catégorie : chaque remise suit sa catégorie', () => {
      const data = buildSaWordData(withDiscounts, { categoriesOrder: [...order], remisesMode: 'categorie' });
      expect(designations(data.lignes)).toEqual([
        'Fibre Ftth', 'Remise Abonnement Fibre', 'Forfait Mobile', 'Remise Forfait Mobile', 'Ligne Fixe',
      ]);
      expect(data.sa_synthese_categories_avec_remises).toEqual([
        { designation: 'Abonnements internet', prix_mensuel_ht: euro(60) },
        { designation: 'Remises abonnements internet', prix_mensuel_ht: euro(-10) },
        { designation: 'Abonnements mobiles', prix_mensuel_ht: euro(40) },
        { designation: 'Remises abonnements mobiles', prix_mensuel_ht: euro(-20) },
        { designation: 'Abonnements fixes', prix_mensuel_ht: euro(15) },
      ]);
    });
  });

  it('applique la préférence via les données de génération partagées Word / Excel', () => {
    const base = buildPropositionBaseData({
      template: { id: 't', file_type: 'excel', file_url: '', file_config: {}, champs_actifs: [] },
      donnees: source,
      organization_id: 'org',
      proposition_id: 'prop',
      sa_categories_order: ORDER,
    });
    expect(designations(base.lignes)[0]).toBe('Standard');
    expect(designations(base.sa_synthese_categories)[0]).toBe('Matériel et locations');
  });
});
