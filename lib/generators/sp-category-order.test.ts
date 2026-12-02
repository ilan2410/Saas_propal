import { describe, expect, it } from 'vitest';
import { buildSpWordData } from './sp-word-data';
import { buildSpBudgetTables } from './sp-budget-tables';
import { isSpOrder, orderProductBuckets, resolveSpOrder } from '@/lib/sp/categoryOrder';
import type { SpOrderItem, SuggestionsSpCompletes } from '@/types';

const euro = (value: number) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(value);

const ligne = (type: 'Internet' | 'Fixe' | 'Mobile', nom: string, prix: number) => ({
  sp_type_ligne: type, sp_nom_ligne: nom, sp_produit: nom, sp_prix_propose: euro(prix), _prix_propose_raw: prix,
  _prix_actuel_raw: 0, _economie_raw: 0,
});
const forfait = (type: string, nom: string, prix: number) => ({ sp_sp_type: type, sp_sp_nom: nom, sp_sp_produit: nom, _prix_raw: prix });

const sp = {
  sp_tout: [
    ligne('Internet', 'Fibre', 50), ligne('Fixe', 'Trunk', 20), ligne('Mobile', 'Forfait 5G', 15),
    { sp_type_ligne: 'Materiel', sp_materiel_nom: 'Routeur', _prix_mensuel_raw: 10 },
  ],
  sp_situation_proposee_forfaits_sans_remise: [
    forfait('Internet', 'Fibre', 60), forfait('Fixe', 'Trunk', 20), forfait('Mobile', 'Forfait 5G', 20),
    { ...forfait('', 'Remise', -15), sp_sp_produit: 'Remise' },
  ],
  sp_remise_internet: euro(-10),
  sp_remise_mobile: euro(-5),
  sp_internet: [{ ...ligne('Internet', 'Fibre', 50), _prix_avant_remise_operateur_raw: 60 }],
  sp_lignes_fixes: [ligne('Fixe', 'Trunk', 20)],
  sp_lignes_mobiles: [{ ...ligne('Mobile', 'Forfait 5G', 15), _prix_avant_remise_operateur_raw: 20 }],
} as unknown as SuggestionsSpCompletes;

const ORDER: SpOrderItem[] = ['materiel', 'mobile', 'remises', 'fixe', 'internet'];
const names = (rows: unknown) => (rows as Array<Record<string, unknown>>).map((row) =>
  row.sp_sp_nom ?? row.sp_nom_ligne ?? row.sp_materiel_nom ?? row.designation);

describe('ordre des catégories SP', () => {
  it('accepte l’ancien ordre à 3 catégories et le complète avec matériel puis remises', () => {
    expect(isSpOrder(['fixe', 'internet', 'mobile'])).toBe(true);
    expect(isSpOrder(ORDER)).toBe(true);
    expect(isSpOrder(['fixe', 'internet', 'mobile', 'materiel'])).toBe(false);
    expect(resolveSpOrder(['fixe', 'internet', 'mobile'])).toEqual(['fixe', 'internet', 'mobile', 'materiel', 'remises']);
    // Les éléments non télécom n'interfèrent pas avec le tri des lignes télécom.
    expect(orderProductBuckets({ internet: ['i'], fixe: ['f'], mobile: ['m'] }, ORDER)).toEqual(['m', 'f', 'i']);
  });

  it('trie les tableaux mixtes avec le matériel et place le bloc « Remise » (mode séparé)', () => {
    const data = buildSpWordData(sp, undefined, undefined, { order: ORDER, remisesMode: 'separees' });
    expect(names(data.sp_tout)).toEqual(['Routeur', 'Forfait 5g', 'Trunk', 'Fibre']);
    expect(names(data.sp_situation_proposee_forfaits_sans_remise)).toEqual(['Forfait 5g', 'Remise', 'Trunk', 'Fibre']);
  });

  it('mode catégorie : une ligne de remise juste après chaque catégorie remisée', () => {
    const data = buildSpWordData(sp, undefined, undefined, { order: ORDER, remisesMode: 'categorie' });
    expect(names(data.sp_situation_proposee_forfaits_sans_remise))
      .toEqual(['Forfait 5g', 'Remise Mobile', 'Trunk', 'Fibre', 'Remise Internet']);
  });

  it('garde l’ordre produit d’un tableau configuré dans « Produits dans les tableaux »', () => {
    const data = buildSpWordData({ ...sp, sp_situation_proposee_forfaits: sp.sp_situation_proposee_forfaits_sans_remise!.slice(0, 3) },
      undefined, undefined, { order: ORDER, productOrders: { sp_situation_proposee_forfaits: ['x'] } });
    expect(names(data.sp_situation_proposee_forfaits)).toEqual(['Fibre', 'Trunk', 'Forfait 5g']);
  });

  it('synthèse : ordre historique sans préférence, sinon ordre de l’organisation et mode des remises', () => {
    const designations = (rows: Array<{ designation: string }>) => rows.map((row) => row.designation);
    expect(designations(buildSpBudgetTables(sp).sp_synthese_categories_avec_remises)).toEqual([
      'Abonnements fixes', 'Abonnements mobiles', 'Abonnements internet', 'Remises',
    ]);
    expect(designations(buildSpBudgetTables(sp, {}, { order: ORDER }).sp_synthese_categories_avec_remises)).toEqual([
      'Abonnements mobiles', 'Remises', 'Abonnements fixes', 'Abonnements internet',
    ]);
    expect(buildSpBudgetTables(sp, {}, { order: ORDER, remisesMode: 'categorie' }).sp_synthese_categories_avec_remises).toEqual([
      { designation: 'Abonnements mobiles', prix_mensuel_ht: euro(20) },
      { designation: 'Remises abonnements mobiles', prix_mensuel_ht: euro(-5) },
      { designation: 'Abonnements fixes', prix_mensuel_ht: euro(20) },
      { designation: 'Abonnements internet', prix_mensuel_ht: euro(60) },
      { designation: 'Remises abonnements internet', prix_mensuel_ht: euro(-10) },
    ]);
  });

  it('désignation du loyer : « Loyer matériel » en mode séparé, libellé personnalisé prioritaire', () => {
    const avecLoyer = { ...sp, sp_loyer_mensuel: euro(30) } as SuggestionsSpCompletes;
    const designations = (rows: Array<{ designation: string }>) => rows.map((row) => row.designation);
    expect(designations(buildSpBudgetTables(avecLoyer, { modeTotalMensuel: 'separe' }).sp_synthese_categories))
      .toContain('Loyer matériel');
    expect(buildSpBudgetTables(avecLoyer, { modeTotalMensuel: 'tout_compris' }).sp_synthese_categories)
      .toEqual([{ designation: 'Loyer mensuel', prix_mensuel_ht: euro(30) }]);
    const perso = buildSpBudgetTables(avecLoyer, { modeTotalMensuel: 'separe' }, { loyerLabel: ' Location équipements ' });
    expect(designations(perso.sp_synthese_categories)).toContain('Location équipements');
    expect(designations(perso.sp_synthese_categories_avec_remises)).toContain('Location équipements');
  });
});
