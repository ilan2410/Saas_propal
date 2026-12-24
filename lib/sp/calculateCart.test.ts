import { describe, expect, it } from 'vitest';
import type { CatalogueCategorie, CatalogueProduit, SpConfigRemises, SpGroupeConditions, SpQuestion, SuggestionsSpCompletes } from '@/types';
import { calculateCartSummary, DIRECT_REMISE_PRODUITS_QUESTION_ID, DUREE_SP_QUESTION_ID, estimateSaMonthlyCopies, MOIS_OFFERTS_SP_QUESTION_ID } from './calculateCart';
import { evaluateGroupes } from './evaluateConditions';
import { evaluateObjectifsForRender } from './evaluateObjectifs';
import { renderClauses } from './renderClauses';
import { updateCartLinePriceOrQuantity } from './cartLineEdits';
import { buildSolutionProposeeLines } from './buildExportSaSpData';
import { orderProductsByPreference } from './productTableOrder';
import { repairSpCompletesFromQuestionnaire } from './repairSpCompletes';
import { buildSpWordData } from '@/lib/generators/sp-word-data';
import { calculerBaseLoyer, calculerLoyer, formatEuro, resolveTotalMensuelFinal, DEFAULT_BAREME, DEFAULT_CONFIG_LOYER, REMISE_MOIS_OFFERTS_MANUELLE_QUESTION_ID } from './calculLoyer';
import { calculerPrixRemiseProduit, getEligibleDiscountProducts, resolveRemiseProduit } from './evaluateDiscountRules';

function product(
  id: string,
  nom: string,
  categorie: CatalogueCategorie,
  type_frequence: 'mensuel' | 'unique',
  prix: number,
): CatalogueProduit {
  return {
    id,
    organization_id: 'org-1',
    categorie,
    nom,
    type_frequence,
    ...(type_frequence === 'mensuel' ? { prix_mensuel: prix } : { prix_vente: prix }),
    caracteristiques: {},
    tags: [],
    est_produit_base: false,
    actif: true,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  };
}

function question(id: string): SpQuestion {
  return {
    id,
    template_id: 'template-1',
    ordre: 1,
    actif: true,
    libelle: id,
    source: 'catalogue',
    affichage: 'boutons_choix_unique',
    obligatoire: false,
    consequences: [],
    priorite_ia: 'normale',
  };
}

describe('Synthèses mensuelles SP', () => {
  it.each(['separe', 'tout_compris'] as const)('respecte le total %s avec remises et achats ponctuels financés', (mode) => {
    const catalogue = [
      product('mobile', 'Forfait', 'mobile', 'mensuel', 100),
      product('routeur', 'Routeur loué', 'equipement', 'mensuel', 15),
      product('poste', 'Poste acheté', 'equipement', 'unique', 100),
    ];
    const reponses = [
      ...catalogue.map((item) => ({ question_id: `manual_${item.id}`, valeur: item.id })),
      { question_id: DIRECT_REMISE_PRODUITS_QUESTION_ID, valeur: '{"mobile":"80"}' },
      { question_id: 'sp_remise_abonnements_promo', valeur: '-5' },
    ];
    const config = { ...DEFAULT_CONFIG_LOYER, mode_total_mensuel: mode, mois_offerts_actifs: false,
      baremes: [{ ...DEFAULT_BAREME, taux_durees: [{ duree_mois: 63, taux_loyer: 0.3, mois_offerts: 0, trimestres: 21 }] }],
    };
    const cart = calculateCartSummary(reponses, [], catalogue, {}, config, undefined, undefined, true);
    const sp = repairSpCompletesFromQuestionnaire(null, reponses, [], catalogue, {}, config, undefined, undefined, undefined, undefined, { cart });
    const data = buildSpWordData(sp, undefined, { cart, modeTotalMensuel: mode });
    const euro = (value: number) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(value);
    const loyer = { designation: mode === 'separe' ? 'Loyer matériel' : 'Loyer mensuel', prix_mensuel_ht: euro(10) };
    expect(data.sp_total_mensuel_final).toBe(euro(mode === 'separe' ? 100 : 10));
    expect(data.sp_synthese_categories).toEqual(mode === 'separe' ? [
      { designation: 'Abonnements mobiles', prix_mensuel_ht: euro(80) },
      { designation: 'Matériel et locations', prix_mensuel_ht: euro(15) },
      loyer,
      { designation: 'Autres éléments', prix_mensuel_ht: euro(-5) },
    ] : [loyer]);
    expect(data.sp_synthese_categories_avec_remises).toEqual(mode === 'separe' ? [
      { designation: 'Abonnements mobiles', prix_mensuel_ht: euro(100) },
      { designation: 'Matériel et locations', prix_mensuel_ht: euro(15) },
      loyer,
      { designation: 'Remises', prix_mensuel_ht: euro(-25) },
    ] : [loyer]);
  });
});

describe('Conditions du panier SP', () => {
  const fibre = product('fibre', 'Fibre Pro 1 Gb/s', 'internet', 'mensuel', 60);
  const catalogue = [fibre];
  const conditionProduit: SpGroupeConditions = {
    id: 'groupe',
    conditions: [{
      id: 'fibre',
      source: 'catalogue',
      filtre_catalogue: { produits_ids: [fibre.id] },
      operateur: 'quantite_superieure',
      valeur: 1,
    }],
  };
  const secours = { ...DEFAULT_BAREME, id: 'secours', ordre: 0, taux_durees: [{ duree_mois: 63, taux_loyer: 0.03, mois_offerts: 1, trimestres: 21 }] };
  const conditionnel = {
    ...DEFAULT_BAREME, id: 'fibre', ordre: 1, groupes_conditions: [conditionProduit],
    taux_durees: [{ duree_mois: 63, taux_loyer: 0.06, mois_offerts: 2, trimestres: 8 }],
  };

  it.each([
    { modeDirect: true, instanceId: 'manual_1', questions: [] },
    { modeDirect: false, instanceId: 'offre', questions: [question('offre')] },
  ])('applique la condition aux mois offerts seulement (modeDirect=$modeDirect)', ({ modeDirect, instanceId, questions }) => {
    const reponses = [
      { question_id: instanceId, valeur: fibre.id },
      { question_id: `quantite_${instanceId}`, valeur: JSON.stringify({ [fibre.id]: '2' }) },
    ];
    const config = { ...DEFAULT_CONFIG_LOYER, baremes: [secours, conditionnel] };
    const fraisFinances = [
      { question_id: 'sp_marge_calculee', valeur: '300' },
      { question_id: 'sp_total_indemnites', valeur: '200' },
    ];
    const avecDeuxFibres = calculateCartSummary([...reponses, ...fraisFinances], questions, catalogue, {}, config, undefined, undefined, modeDirect);
    const avecUneFibre = calculateCartSummary([reponses[0], ...fraisFinances], questions, catalogue, {}, config, undefined, undefined, modeDirect);
    expect(avecDeuxFibres).toMatchObject({
      indemnites: 200, marge: 300, remiseMoisOffert: 240, baseLoyer: 740,
      loyer: { taux_utilise: 0.03, trimestres: 21, mois_offerts: 2, loyer_mensuel: 8 },
    });
    expect(avecUneFibre).toMatchObject({
      indemnites: 200, marge: 300, remiseMoisOffert: 60, baseLoyer: 560,
      loyer: { taux_utilise: 0.03, trimestres: 21, mois_offerts: 1, loyer_mensuel: 6 },
    });
  });

  it('garde le financement quand le seul barème a une condition non satisfaite', () => {
    const config = { ...DEFAULT_CONFIG_LOYER, baremes: [conditionnel] };
    const reponses = [
      { question_id: 'sp_marge_calculee', valeur: '300' },
      { question_id: 'sp_total_indemnites', valeur: '200' },
    ];
    const cart = calculateCartSummary(reponses, [], catalogue, {}, config, undefined, undefined, true);
    expect(cart).toMatchObject({
      indemnites: 200, marge: 300, remiseMoisOffert: 0, baseLoyer: 500,
      loyer: { taux_utilise: 0.06, trimestres: 8, mois_offerts: 0, loyer_mensuel: 10 },
    });
  });

  it('désactive une condition de réponse vide en mode direct, y compris dans un groupe OU', () => {
    const groupe: SpGroupeConditions = {
      ...conditionProduit,
      logique_groupe: 'OU',
      conditions: [
        ...conditionProduit.conditions,
        { id: 'ancienne', source: 'reponse_question', question_id: 'ancienne-question', operateur: 'vide' },
      ],
    };
    expect(evaluateGroupes([groupe], 'ET', [], {}, null, catalogue, { modeDirect: true, panier: [] })).toBe(false);
    expect(evaluateGroupes([groupe], 'ET', [], {}, null, catalogue, { modeDirect: false, panier: [] })).toBe(true);
  });

  it('évalue les objectifs et les clauses après un ajout automatique en mode direct', () => {
    const routeur = product('routeur', 'Routeur', 'equipement', 'unique', 120);
    const catalogueOffre = [...catalogue, routeur];
    const reponses = [
      { question_id: 'manual_fibre', valeur: fibre.id },
      { question_id: 'quantite_manual_fibre', valeur: '2' },
    ];
    const preferences = {
      produits_fixes_ids: [],
      regles_auto: [{
        id: 'routeur-inclus',
        nom: 'Routeur inclus',
        actif: true,
        produits_ids: [routeur.id],
        groupes_conditions: [conditionProduit],
        logique_declencheur: 'ET' as const,
      }],
    };
    const groupes = [{ ...conditionProduit, conditions: [{
      ...conditionProduit.conditions[0],
      operateur: 'non_vide' as const,
      filtre_catalogue: { produits_ids: [routeur.id] },
    }] }];
    const message = { id: 'message', ordre: 1, label: 'Message', texte: 'Routeur inclus', groupes_conditions: groupes, logique_conditions: 'ET' as const };
    const objectif = { id: 'objectif', template_id: 'template-1', ordre: 1, actif: true, titre: 'Offre', question_id: '', messages: [message] };
    const clause = { ...message, ordre: 1, actif: true, libelle: 'Routeur', cle_variable: 'routeur', portee: 'global' as const };
    const panier = calculateCartSummary(reponses, [], catalogueOffre, {}, undefined, undefined, preferences, true).lines;
    const context = { modeDirect: true, panier };
    expect(evaluateObjectifsForRender([objectif], 'template-1', reponses, null, catalogueOffre, context)[0]?.textes).toEqual(['Routeur inclus']);
    expect(renderClauses([clause], null, reponses, {}, catalogueOffre, context).sp_clause_routeur).toBe('Routeur inclus');
  });

  it('rend une remise éligible pour un produit ajouté automatiquement au panier', () => {
    const catalogueAvecRemise: CatalogueProduit[] = [{ ...fibre, remise_type: 'fixe', remise_valeur: 5 }];
    const panier = calculateCartSummary([], [], catalogueAvecRemise, {}, undefined, undefined, {
      produits_fixes_ids: [fibre.id],
      regles_auto: [],
    }, true).lines;
    const rules = [{
      id: 'remise',
      nom: 'Remise fibre',
      actif: true,
      groupes_conditions: [{ ...conditionProduit, conditions: [
        { ...conditionProduit.conditions[0], operateur: 'non_vide' as const },
      ] }],
    }];
    expect(getEligibleDiscountProducts({
      rules, products: catalogueAvecRemise, reponses: [], donneesExtraites: {}, context: { modeDirect: true, panier },
    }).map((product) => product.id)).toEqual([fibre.id]);
  });
});

describe('calculateCartSummary — quantités des options', () => {
  const parent = product('fibre', 'Fibre', 'internet', 'mensuel', 50);
  const option = product('gtr', 'GTR', 'internet', 'mensuel', 10);
  const materiel = product('routeur', 'Routeur', 'equipement', 'unique', 25);
  materiel.mode_fas = 'multiplie_par_quantite';
  materiel.prix_installation = 5;
  const catalogue = [parent, option, materiel];
  const questions = [question('offre')];

  it('conserve les anciennes réponses et isole les quantités des produits parents', () => {
    const summary = calculateCartSummary([
      { question_id: 'offre', valeur: parent.nom },
      { question_id: 'quantite_offre', valeur: '3' },
      { question_id: 'options_offre', valeur: JSON.stringify([option.id]) },
    ], questions, catalogue);

    expect(summary.lines.map(({ produitId, quantite, prixTotal }) => ({ produitId, quantite, prixTotal }))).toEqual([
      { produitId: parent.id, quantite: 3, prixTotal: 150 },
      { produitId: option.id, quantite: 1, prixTotal: 10 },
    ]);
  });

  it('calcule chaque option avec sa quantité, ses FAS et le comparatif SA/SP', () => {
    const summary = calculateCartSummary([
      { question_id: 'offre', valeur: [parent.nom] },
      { question_id: 'quantite_offre', valeur: JSON.stringify({ [parent.nom]: '2' }) },
      { question_id: 'options_offre', valeur: JSON.stringify([option.id, materiel.id]) },
      { question_id: 'quantite_options_offre', valeur: JSON.stringify({ [option.id]: '4', [materiel.id]: '3' }) },
    ], questions, catalogue);

    expect(summary.lines.map(({ produitId, quantite, prixTotal, fasTotal }) => ({ produitId, quantite, prixTotal, fasTotal }))).toEqual([
      { produitId: parent.id, quantite: 2, prixTotal: 100, fasTotal: 0 },
      { produitId: option.id, quantite: 4, prixTotal: 40, fasTotal: 0 },
      { produitId: materiel.id, quantite: 3, prixTotal: 75, fasTotal: 15 },
    ]);
    expect(summary.abonnements.totalMensuel).toBe(140);
    expect(summary.materiel).toBe(75);
    expect(summary.fas).toBe(15);
    expect(buildSolutionProposeeLines(summary, catalogue).lines.map(({ offre, quantite }) => ({ offre, quantite }))).toEqual([
      { offre: parent.nom, quantite: 2 },
      { offre: option.nom, quantite: 4 },
    ]);
    expect(orderProductsByPreference(summary.lines, [option.id, parent.id, materiel.id], (line) => line.produitId)
      .map((line) => line.produitId)).toEqual([option.id, parent.id, materiel.id]);
  });

  it('reporte la quantité des options dans les variables tableaux et respecte leur ordre configuré', () => {
    const reponses = [
      { question_id: 'offre', valeur: parent.nom },
      { question_id: 'options_offre', valeur: JSON.stringify([materiel.id]) },
      { question_id: 'quantite_options_offre', valeur: JSON.stringify({ [materiel.id]: '3' }) },
    ];
    const repaired = repairSpCompletesFromQuestionnaire(
      {} as SuggestionsSpCompletes, reponses, questions, catalogue, {},
      undefined, undefined, undefined, undefined,
      { sp_situation_proposee_complet: [materiel.id, parent.id], sp_bdc_materiel_table: [materiel.id] },
    );
    expect(repaired?.sp_materiel_detail?.[0]).toMatchObject({ sp_matd_nom: materiel.nom, sp_matd_quantite: '3' });
    expect(repaired?.sp_bdc_materiel_table?.[0]).toMatchObject({ sp_bdc_mat_nom: materiel.nom, sp_bdc_mat_quantite: '3' });
    expect(repaired?.sp_situation_proposee_complet?.map(({ sp_sp_produit, sp_sp_quantite }) => ({ sp_sp_produit, sp_sp_quantite })))
      .toEqual([{ sp_sp_produit: materiel.nom, sp_sp_quantite: '3' }, { sp_sp_produit: parent.nom, sp_sp_quantite: '1' }]);
  });

  it('reprend la description catalogue des forfaits jusque dans les données Word', () => {
    const forfait = { ...parent, description: 'Fibre avec débit garanti' };
    const sansDescription = { ...option };
    const repaired = repairSpCompletesFromQuestionnaire(
      {} as SuggestionsSpCompletes,
      [
        { question_id: 'offre', valeur: forfait.nom },
        { question_id: 'options_offre', valeur: JSON.stringify([sansDescription.id]) },
      ],
      questions,
      [forfait, sansDescription],
      {},
    );

    expect(repaired?.sp_situation_proposee_forfaits?.map(({ sp_sp_produit, sp_sp_description }) => ({
      sp_sp_produit, sp_sp_description,
    }))).toEqual([
      { sp_sp_produit: forfait.nom, sp_sp_description: forfait.description },
      { sp_sp_produit: sansDescription.nom, sp_sp_description: '' },
    ]);
    expect(repaired?.sp_situation_proposee_forfaits_sans_remise?.[0].sp_sp_description).toBe(forfait.description);
    expect((buildSpWordData(repaired).sp_situation_proposee_forfaits as Array<{ sp_sp_description: string }>)[0].sp_sp_description)
      .toBe('Fibre Avec Débit Garanti');
  });

  it('expose le prix mensuel unitaire saisi avant remise opérateur dans Word', () => {
    const remiseQuestion: SpQuestion = { ...question('remise'), affichage: 'remise_produits' };
    const formatEuro = (value: number) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(value);
    const questionsAvecRemise = [question('offre'), remiseQuestion];
    const selection = [
      { question_id: 'offre', valeur: parent.nom },
      { question_id: 'quantite_offre', valeur: '2' },
      { question_id: 'options_offre', valeur: JSON.stringify([option.id]) },
    ];
    const lignePanier = calculateCartSummary(selection, questionsAvecRemise, [parent, option]).lines[0];
    const tarifSaisi = updateCartLinePriceOrQuantity(selection, lignePanier, 'prix', 80);
    const sansRemise = repairSpCompletesFromQuestionnaire(
      {} as SuggestionsSpCompletes, tarifSaisi, questionsAvecRemise, [parent, option], {},
    );
    expect(sansRemise?.sp_situation_proposee_forfaits?.[0]).toMatchObject({
      sp_sp_prix_avant_remise_operateur: formatEuro(40),
      sp_sp_prix_total_avant_remise_operateur: formatEuro(80),
    });
    expect(sansRemise?.sp_total_forfaits_mensuel_ht_avant_remise_operateur).toBe(formatEuro(90));

    const repaired = repairSpCompletesFromQuestionnaire(
      {} as SuggestionsSpCompletes,
      [
        ...tarifSaisi,
        { question_id: 'remise', valeur: true },
        { question_id: 'prix_remise', valeur: JSON.stringify({ [parent.id]: '30' }) },
      ],
      questionsAvecRemise,
      [parent, option],
      {},
    );

    expect(repaired?.sp_situation_proposee_forfaits).toMatchObject([
      { sp_sp_prix_avant_remise_operateur: formatEuro(40), sp_sp_prix_total_avant_remise_operateur: formatEuro(80), sp_sp_prix_propose: formatEuro(60) },
      { sp_sp_prix_avant_remise_operateur: formatEuro(10), sp_sp_prix_total_avant_remise_operateur: formatEuro(10), sp_sp_prix_propose: formatEuro(10) },
    ]);
    expect(repaired?.sp_total_forfaits_mensuel_ht_avant_remise_operateur).toBe(formatEuro(90));
    expect(repaired?.sp_total_forfaits_mensuel_ht).toBe(formatEuro(70));
    expect(buildSpWordData(repaired).sp_total_forfaits_mensuel_ht_avant_remise_operateur).toBe(formatEuro(90));
    expect(buildSpWordData(repaired).sp_situation_proposee_forfaits).toMatchObject([
      { sp_sp_prix_avant_remise_operateur: formatEuro(40), sp_sp_prix_total_avant_remise_operateur: formatEuro(80), sp_sp_prix_propose: formatEuro(60), prix_total: formatEuro(60) },
      { sp_sp_prix_avant_remise_operateur: formatEuro(10), sp_sp_prix_total_avant_remise_operateur: formatEuro(10), sp_sp_prix_propose: formatEuro(10), prix_total: formatEuro(10) },
    ]);
  });

  it('garde le prix de base lorsque le prix final du panier est modifié après la remise', () => {
    const forfait = product('fixe', 'Fixe', 'fixe', 'mensuel', 50);
    const reponses = [
      { question_id: 'offre', valeur: forfait.nom },
      { question_id: 'quantite_offre', valeur: '2' },
      { question_id: 'prix_offre', valeur: JSON.stringify({ [forfait.id]: '80' }) },
      { question_id: 'remise', valeur: true },
      { question_id: 'prix_remise', valeur: JSON.stringify({ [forfait.id]: '30' }) },
      { question_id: 'prix_panier_offre', valeur: JSON.stringify({ [forfait.id]: '55' }) },
    ];
    const questions = [question('offre'), { ...question('remise'), affichage: 'remise_produits' as const }];
    const repaired = repairSpCompletesFromQuestionnaire(
      {} as SuggestionsSpCompletes, reponses, questions, [forfait], {},
    );
    const formatEuro = (value: number) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(value);

    expect(repaired?.sp_situation_proposee_forfaits?.[0]).toMatchObject({
      sp_sp_prix_avant_remise_operateur: formatEuro(40),
      sp_sp_prix_total_avant_remise_operateur: formatEuro(80),
      sp_sp_prix_propose: formatEuro(55),
    });
    expect(repaired?.sp_total_forfaits_mensuel_ht_avant_remise_operateur).toBe(formatEuro(80));
    expect(repaired?.sp_total_forfaits_mensuel_ht).toBe(formatEuro(55));
  });

  it('privilégie la quantité modifiée dans le panier et applique les tranches de prix des options', () => {
    const optionAvecTranches: CatalogueProduit = { ...option, prix_par_tranche: [{ id: 'tier-1', qte_min: 2, qte_max: null, prix_mensuel: 8 }] };
    const summary = calculateCartSummary([
      { question_id: 'offre', valeur: parent.nom },
      { question_id: 'options_offre', valeur: JSON.stringify([option.id]) },
      { question_id: 'quantite_options_offre', valeur: JSON.stringify({ [option.id]: '2', [option.nom]: '4' }) },
    ], questions, [parent, optionAvecTranches]);
    expect(summary.lines[1]).toMatchObject({ produitId: option.id, quantite: 4, prixTotal: 32 });
  });

  it('ignore les quantités invalides et les options non sélectionnées', () => {
    const summary = calculateCartSummary([
      { question_id: 'offre', valeur: parent.nom },
      { question_id: 'options_offre', valeur: JSON.stringify([option.id]) },
      { question_id: 'quantite_options_offre', valeur: JSON.stringify({ [option.id]: '-2', [materiel.id]: '8' }) },
    ], questions, catalogue);
    expect(summary.lines.map(({ produitId, quantite }) => ({ produitId, quantite }))).toEqual([
      { produitId: parent.id, quantite: 1 },
      { produitId: option.id, quantite: 1 },
    ]);
  });
});

describe('Durée d’engagement du panier SP', () => {
  const fibre = product('fibre', 'Fibre', 'internet', 'mensuel', 50);
  const catalogue = [fibre];
  const reponses = [{ question_id: 'manual_fibre', valeur: fibre.id }];

  it('utilise la durée par défaut sans override', () => {
    const cart = calculateCartSummary(reponses, [], catalogue, {}, DEFAULT_CONFIG_LOYER, undefined, undefined, true);
    expect(cart.dureeMois).toBe(63);
    expect(cart.loyer).toMatchObject({ duree_mois: 63, taux_utilise: 0.063, trimestres: 21, mois_offerts: 18 });
  });

  it('l’override sp_duree_mois pilote le loyer, les mois offerts et les trimestres', () => {
    const cart = calculateCartSummary(
      [...reponses, { question_id: DUREE_SP_QUESTION_ID, valeur: '48' }],
      [], catalogue, {}, DEFAULT_CONFIG_LOYER, undefined, undefined, true,
    );
    expect(cart.dureeMois).toBe(48);
    expect(cart.loyer).toMatchObject({ duree_mois: 48, taux_utilise: 0.081, trimestres: 16, mois_offerts: 18 });
  });

  it('l’override est prioritaire sur la question liée à la durée', () => {
    const dureeQuestion = question('duree');
    const config = {
      ...DEFAULT_CONFIG_LOYER,
      duree_depends_question: true,
      duree_question_id: 'duree',
    };
    const cart = calculateCartSummary(
      [
        ...reponses,
        { question_id: 'duree', valeur: '36' },
        { question_id: DUREE_SP_QUESTION_ID, valeur: '48' },
      ],
      [dureeQuestion], catalogue, {}, config, undefined, undefined, true,
    );
    expect(cart.dureeMois).toBe(48);
    expect(cart.loyer?.taux_utilise).toBe(0.081);
  });

  it('permet de distinguer deux lignes de même durée avec et sans mois offerts', () => {
    const config = {
      ...DEFAULT_CONFIG_LOYER,
      baremes: [{
        ...DEFAULT_BAREME,
        taux_durees: [
          { duree_mois: 36, taux_loyer: 0.106, mois_offerts: 0, trimestres: 12 },
          { duree_mois: 36, taux_loyer: 0.106, mois_offerts: 12, trimestres: 12 },
          { duree_mois: 63, taux_loyer: 0.063, mois_offerts: 0, trimestres: 21 },
          { duree_mois: 63, taux_loyer: 0.065, mois_offerts: 12, trimestres: 21 },
          { duree_mois: 63, taux_loyer: 0.068, mois_offerts: 24, trimestres: 21 },
        ],
      }],
    };
    const sansOfferts = calculateCartSummary(
      [...reponses, { question_id: DUREE_SP_QUESTION_ID, valeur: '63' }, { question_id: MOIS_OFFERTS_SP_QUESTION_ID, valeur: '0' }],
      [], catalogue, {}, config, undefined, undefined, true,
    );
    expect(sansOfferts.remiseMoisOffert).toBe(0);
    expect(sansOfferts.loyer).toMatchObject({ duree_mois: 63, mois_offerts: 0, taux_utilise: 0.063 });

    const avec24Offerts = calculateCartSummary(
      [...reponses, { question_id: DUREE_SP_QUESTION_ID, valeur: '63' }, { question_id: MOIS_OFFERTS_SP_QUESTION_ID, valeur: '24' }],
      [], catalogue, {}, config, undefined, undefined, true,
    );
    expect(avec24Offerts.remiseMoisOffert).toBe(1200);
    expect(avec24Offerts.loyer).toMatchObject({ duree_mois: 63, mois_offerts: 24, taux_utilise: 0.068 });
  });
});

describe('calculateCartSummary — mois offerts', () => {
  const catalogueDirect = [
    product('mensuel', 'Abonnements', 'fixe', 'mensuel', 50),
    product('ponctuel', 'Matériel', 'equipement', 'unique', 1000),
  ];
  const produitsDirect = catalogueDirect.map(({ id }) => ({ question_id: `manual_${id}`, valeur: id }));

  it.each([
    { saisie: '123,45', remise: 123.45, base: 1123.45, loyer: 24 },
    { saisie: '0', remise: 0, base: 1000, loyer: 21 },
  ])('reprend la remise enregistrée ($saisie €) dans le loyer et les données générées', ({ saisie, remise, base, loyer }) => {
    const reponses = [...produitsDirect, { question_id: REMISE_MOIS_OFFERTS_MANUELLE_QUESTION_ID, valeur: saisie }];
    const cart = calculateCartSummary(reponses, [], catalogueDirect, {}, DEFAULT_CONFIG_LOYER, undefined, undefined, true);
    expect(cart).toMatchObject({
      remiseMoisOffert: remise, remiseMoisOffertCalculee: 900, baseLoyer: base,
      loyer: { loyer_mensuel: loyer, mois_offerts: 18 },
    });
    const sp = repairSpCompletesFromQuestionnaire(null, reponses, [], catalogueDirect, {}, DEFAULT_CONFIG_LOYER,
      undefined, undefined, undefined, undefined, { allowEmptyCart: true, modeDirect: true });
    expect(sp?.sp_remise_mois_offert).toBe(formatEuro(remise));
    expect(sp?.sp_loyer_mensuel).toBe(formatEuro(loyer));
  });

  it('revient au barème sans remise manuelle valide et respecte la désactivation du financement', () => {
    const invalide = [...produitsDirect, { question_id: REMISE_MOIS_OFFERTS_MANUELLE_QUESTION_ID, valeur: '-10' }];
    const manuelle = [...produitsDirect, { question_id: REMISE_MOIS_OFFERTS_MANUELLE_QUESTION_ID, valeur: '100' }];
    for (const reponses of [produitsDirect, invalide]) {
      const cart = calculateCartSummary(reponses, [], catalogueDirect, {}, DEFAULT_CONFIG_LOYER, undefined, undefined, true);
      expect(cart).toMatchObject({ remiseMoisOffert: 900, baseLoyer: 1900 });
      expect(cart.remiseMoisOffertCalculee).toBeUndefined();
    }
    const config = { ...DEFAULT_CONFIG_LOYER, mois_offerts_actifs: false };
    const cart = calculateCartSummary(manuelle, [], catalogueDirect, {}, config, undefined, undefined, true);
    expect(cart).toMatchObject({ remiseMoisOffert: 900, baseLoyer: 1000 });
    expect(cart.remiseMoisOffertCalculee).toBeUndefined();
  });

  it('multiplie le total des abonnements mensuels par le nombre de mois offerts', () => {
    const catalogue = [
      product('mensuel', 'Abonnements', 'fixe', 'mensuel', 162.4),
      product('ponctuel', 'Éléments ponctuels', 'equipement', 'unique', 2835),
    ];
    const questions = catalogue.map(({ id }) => question(id));
    const reponses = [
      ...catalogue.map(({ id, nom }) => ({ question_id: id, valeur: nom })),
      { question_id: 'sp_total_indemnites', valeur: '3000' },
      { question_id: 'sp_marge_calculee', valeur: '1500' },
    ];

    const summary = calculateCartSummary(
      reponses,
      questions,
      catalogue,
      {},
      {
        baremes: [{
          id: 'default',
          nom: 'Défaut',
          ordre: 0,
          taux_durees: [{ duree_mois: 63, taux_loyer: 0.063, mois_offerts: 18, trimestres: 21 }],
        }],
        duree_mois_par_defaut: 63,
      },
    );

    expect(summary.abonnements.totalMensuel).toBe(162.4);
    expect(summary.loyer?.loyer_mensuel).toBe(216);
    expect(summary.remiseMoisOffert).toBeCloseTo(2923.2);
    expect(summary.baseLoyer).toBeCloseTo(10258.2);
  });

  it('exclut les mois offerts du financement sans effacer leur montant', () => {
    const catalogue = [
      product('mensuel', 'Abonnements', 'fixe', 'mensuel', 100),
      product('ponctuel', 'Matériel', 'equipement', 'unique', 1000),
    ];
    const summary = calculateCartSummary(
      catalogue.map(({ id, nom }) => ({ question_id: id, valeur: nom })),
      catalogue.map(({ id }) => question(id)),
      catalogue,
      {},
      {
        baremes: [{
          id: 'default',
          nom: 'Défaut',
          ordre: 0,
          taux_durees: [{ duree_mois: 63, taux_loyer: 0.063, mois_offerts: 18, trimestres: 21 }],
        }],
        duree_mois_par_defaut: 63,
        mois_offerts_actifs: false,
      },
    );

    expect(summary.remiseMoisOffert).toBe(1800);
    expect(summary.baseLoyer).toBe(1000);
    expect(summary.loyer?.loyer_mensuel).toBe(21);
  });
});

describe('resolveTotalMensuelFinal', () => {
  it('mode tout_compris (défaut) : renvoie le loyer quand il existe', () => {
    expect(resolveTotalMensuelFinal(70, 24)).toBe(24);
  });

  it('mode tout_compris : renvoie les abonnements en repli quand il n’y a pas de loyer', () => {
    expect(resolveTotalMensuelFinal(70, null, 'tout_compris')).toBe(70);
    expect(resolveTotalMensuelFinal(70, undefined, 'tout_compris')).toBe(70);
  });

  it('mode separe : additionne abonnements et loyer', () => {
    expect(resolveTotalMensuelFinal(70, 24, 'separe')).toBe(94);
  });

  it('mode separe : revient aux abonnements seuls quand il n’y a pas de loyer', () => {
    expect(resolveTotalMensuelFinal(70, null, 'separe')).toBe(70);
  });
});

describe('calculateCartSummary — totalMensuelFinal', () => {
  const catalogue = [
    product('mensuel', 'Abonnements', 'fixe', 'mensuel', 70),
    product('ponctuel', 'Matériel', 'equipement', 'unique', 1000),
  ];
  const questions = catalogue.map(({ id }) => question(id));
  const reponses = catalogue.map(({ id, nom }) => ({ question_id: id, valeur: nom }));
  const baseConfig = {
    baremes: [{
      id: 'default',
      nom: 'Défaut',
      ordre: 0,
      taux_durees: [{ duree_mois: 63, taux_loyer: 0.063, mois_offerts: 18, trimestres: 21 }],
    }],
    duree_mois_par_defaut: 63,
    mois_offerts_actifs: false,
  };

  it('mode tout_compris (défaut) : le total final ignore les abonnements quand un loyer existe', () => {
    const summary = calculateCartSummary(reponses, questions, catalogue, {}, baseConfig);
    expect(summary.abonnements.totalMensuel).toBe(70);
    expect(summary.loyer?.loyer_mensuel).toBe(21);
    expect(summary.totalMensuelFinal).toBe(21);
  });

  it('mode separe : le total final additionne abonnements et loyer', () => {
    const summary = calculateCartSummary(reponses, questions, catalogue, {}, {
      ...baseConfig,
      mode_total_mensuel: 'separe',
    });
    expect(summary.totalMensuelFinal).toBe(91);
  });
});

describe('calculateCartSummary — code promo ciblant les abonnements', () => {
  const catalogue = [
    product('mensuel', 'Abonnements', 'fixe', 'mensuel', 70),
    product('ponctuel', 'Matériel', 'equipement', 'unique', 1000),
  ];
  const questions = catalogue.map(({ id }) => question(id));
  const baseReponses = catalogue.map(({ id, nom }) => ({ question_id: id, valeur: nom }));
  const config = {
    baremes: [{
      id: 'default',
      nom: 'Défaut',
      ordre: 0,
      taux_durees: [{ duree_mois: 63, taux_loyer: 0.063, mois_offerts: 18, trimestres: 21 }],
    }],
    duree_mois_par_defaut: 63,
    mois_offerts_actifs: false,
    mode_total_mensuel: 'separe' as const,
  };

  it('applique la remise directement sur le total des abonnements, sans toucher la marge/le loyer', () => {
    const reponses = [
      ...baseReponses,
      { question_id: 'sp_remise_abonnements_promo', valeur: '-20' },
    ];
    const summary = calculateCartSummary(reponses, questions, catalogue, {}, config);
    expect(summary.abonnements.totalMensuel).toBe(50);
    expect(summary.loyer?.loyer_mensuel).toBe(21);
    expect(summary.totalMensuelFinal).toBe(71);
  });

  it('expose le détail du code promo avec sa cible', () => {
    const reponses = [
      ...baseReponses,
      { question_id: 'sp_remise_abonnements_promo', valeur: '-20' },
      { question_id: 'sp_code_promo_nom', valeur: 'BIENVENUE20' },
      { question_id: 'sp_code_promo_valeur', valeur: '20' },
      { question_id: 'sp_code_promo_mode', valeur: 'soustraction' },
      { question_id: 'sp_code_promo_cible', valeur: 'abonnements' },
      { question_id: 'sp_abonnements_avant_promo', valeur: '70' },
    ];
    const summary = calculateCartSummary(reponses, questions, catalogue, {}, config);
    expect(summary.codePromo).toEqual({
      nom: 'BIENVENUE20',
      valeur: 20,
      mode: 'soustraction',
      cible: 'abonnements',
      margeAvant: 0,
      abonnementsAvant: 70,
    });
  });
});

describe('configuration de la formule du loyer', () => {
  it('applique le diviseur et l’arrondi configurés', () => {
    const result = calculerLoyer(DEFAULT_BAREME, 1000, 63, undefined, {
      diviseur: 2,
      arrondi: 'standard',
      decimales: 2,
    });

    expect(result?.loyer_mensuel).toBe(31.5);
  });

  it('permet d’exclure chaque composante séparément', () => {
    const base = calculerBaseLoyer({
      materiel: 100,
      cadeaux: 200,
      installations: 300,
      fas: 400,
      autres_ponctuels: 500,
      mois_offerts: 600,
      indemnites: 700,
      marge: 800,
    }, {
      baremes: [DEFAULT_BAREME],
      composantes_base: {
        materiel: true,
        cadeaux: false,
        installations: true,
        fas: false,
        autres_ponctuels: true,
        mois_offerts: false,
        indemnites: true,
        marge: false,
      },
    });

    expect(base).toBe(1600);
  });
});

describe('remises produits par template', () => {
  const produit = product('mobile', 'Forfait mobile', 'mobile', 'mensuel', 30);
  produit.remise_type = 'pourcentage';
  produit.remise_valeur = 10;

  it('applique la remise globale aux produits mensuels existants et futurs, pas aux ponctuels', () => {
    const nouveau = product('fibre', 'Fibre', 'internet', 'mensuel', 50);
    const ponctuel = product('routeur', 'Routeur', 'equipement', 'unique', 100);
    const config = {
      actif: true,
      regles: [],
      produits: {},
      remise_globale: { actif: true, remise_type: 'pourcentage' as const, remise_valeur: 20 },
    };

    expect(calculerPrixRemiseProduit(resolveRemiseProduit(produit, config))).toBe(24);
    expect(calculerPrixRemiseProduit(resolveRemiseProduit(nouveau, config))).toBe(40);
    expect(resolveRemiseProduit(ponctuel, config).remise_valeur).toBeUndefined();
    expect(getEligibleDiscountProducts({
      rules: [],
      products: [produit, nouveau, ponctuel],
      reponses: [{ question_id: 'produits', valeur: [produit.nom, nouveau.nom, ponctuel.nom] }],
      donneesExtraites: {},
      spConfigRemises: config,
    }).map((p) => p.id)).toEqual(['mobile', 'fibre']);
  });

  it('priorise les exceptions par produit sur la remise globale', () => {
    const config: SpConfigRemises = {
      actif: true,
      regles: [],
      remise_globale: { actif: true, remise_type: 'fixe' as const, remise_valeur: 5 },
      produits: {
        [produit.id]: { mode: 'catalogue' as const },
      },
    };

    expect(calculerPrixRemiseProduit(resolveRemiseProduit(produit, config))).toBe(27);
    config.produits[produit.id] = { mode: 'aucune' as const };
    expect(calculerPrixRemiseProduit(resolveRemiseProduit(produit, config))).toBeNull();
    const autre = product('autre', 'Autre forfait', 'fixe', 'mensuel', 30);
    expect(calculerPrixRemiseProduit(resolveRemiseProduit(autre, config))).toBe(25);
    expect(calculerPrixRemiseProduit(resolveRemiseProduit(autre, {
      ...config,
      produits: { [autre.id]: { mode: 'personnalisee', remise_type: 'pourcentage', remise_valeur: 50 } },
    }))).toBe(15);
  });

  it('n’applique pas la remise globale lorsqu’elle est désactivée ou hors limites', () => {
    const nouveau = product('fibre', 'Fibre', 'internet', 'mensuel', 50);
    const config = {
      actif: true,
      regles: [],
      produits: {},
      remise_globale: { actif: false, remise_type: 'pourcentage' as const, remise_valeur: 20 },
    };
    expect(calculerPrixRemiseProduit(resolveRemiseProduit(nouveau, config))).toBeNull();
    expect(calculerPrixRemiseProduit(resolveRemiseProduit(produit, config))).toBe(27);
    expect(calculerPrixRemiseProduit(resolveRemiseProduit(nouveau, {
      ...config, remise_globale: { ...config.remise_globale, actif: true, remise_valeur: 120 },
    }))).toBeNull();
    expect(getEligibleDiscountProducts({
      rules: [],
      products: [nouveau],
      reponses: [{ question_id: 'produit', valeur: nouveau.nom }],
      donneesExtraites: {},
      spConfigRemises: { ...config, actif: false, remise_globale: { ...config.remise_globale, actif: true } },
    })).toHaveLength(0);
  });

  it('utilise la remise catalogue sans surcharge', () => {
    expect(calculerPrixRemiseProduit(resolveRemiseProduit(produit))).toBe(27);
  });

  it('priorise la remise personnalisée du template', () => {
    const resolved = resolveRemiseProduit(produit, {
      actif: true,
      regles: [],
      produits: {
        [produit.id]: { mode: 'personnalisee', remise_type: 'pourcentage', remise_valeur: 20 },
      },
    });

    expect(calculerPrixRemiseProduit(resolved)).toBe(24);
  });

  it('permet de désactiver la remise pour un produit du template', () => {
    const resolved = resolveRemiseProduit(produit, {
      actif: true,
      regles: [],
      produits: { [produit.id]: { mode: 'aucune' } },
    });

    expect(calculerPrixRemiseProduit(resolved)).toBeNull();
  });

  it('applique les remises sans condition quand aucune règle n’est configurée', () => {
    const eligibles = getEligibleDiscountProducts({
      rules: [],
      products: [produit],
      reponses: [{ question_id: 'produit', valeur: produit.nom }],
      donneesExtraites: {},
      spConfigRemises: { actif: true, produits: {}, regles: [] },
    });

    expect(eligibles).toHaveLength(1);
    expect(eligibles[0]?.id).toBe(produit.id);
  });

  it('applique les remises sans condition quand toutes les règles sont inactives', () => {
    const eligibles = getEligibleDiscountProducts({
      rules: [{
        id: 'inactive',
        nom: 'Règle inactive',
        actif: false,
        groupes_conditions: [],
      }],
      products: [produit],
      reponses: [{ question_id: 'produit', valeur: produit.nom }],
      donneesExtraites: {},
      spConfigRemises: { actif: true, produits: {}, regles: [] },
    });

    expect(eligibles).toHaveLength(1);
    expect(eligibles[0]?.id).toBe(produit.id);
  });
});

describe('calculateCartSummary — secteur bureautique', () => {
  it('désactive toute notion de mois offerts et attache les specs copies uniquement aux copieurs', () => {
    const copieur: CatalogueProduit = {
      ...product('cop-1', 'Ricoh IM C3010', 'copieur', 'unique', 3490),
      secteur_catalogue: 'bureautique',
      caracteristiques: {
        format: 'A3',
        prix_clic_nb: '0,006 €',
        prix_clic_couleur: '0,06 €',
        volume_inclus_nb: '99 999', // doit être ignoré côté catalogue
      },
    };
    const optionMat: CatalogueProduit = {
      ...product('opt-1', 'Bac papier supplémentaire', 'equipement', 'unique', 400),
      secteur_catalogue: 'bureautique',
      caracteristiques: {
        prix_clic_nb: '0,006 €',
      },
    };
    const maintenance: CatalogueProduit = {
      ...product('mnt-1', 'Forfait Maintenance', 'maintenance', 'mensuel', 24),
      secteur_catalogue: 'bureautique',
    };

    const reponses = [
      { question_id: 'manual_1', valeur: copieur.id },
      {
        question_id: 'bureautique_manual_1',
        valeur: JSON.stringify({ [copieur.id]: { volume_inclus_nb: '20 200' } }),
      },
      { question_id: 'manual_2', valeur: optionMat.id },
      { question_id: 'manual_3', valeur: maintenance.id },
    ];

    const summary = calculateCartSummary(
      reponses,
      [],
      [copieur, optionMat, maintenance],
      {},
      DEFAULT_CONFIG_LOYER,
      undefined,
      undefined,
      true,
    );

    expect(summary.remiseMoisOffert).toBe(0);
    expect(summary.loyer?.mois_offerts).toBe(0);
    expect(summary.materiel).toBeCloseTo(3490 + 121.2);
    expect(summary.installations).toBe(400);
    expect(summary.baseLoyer).toBeCloseTo(3490 + 121.2 + 400);

    const copLine = summary.lines.find((l) => l.produitId === copieur.id);
    const optLine = summary.lines.find((l) => l.produitId === optionMat.id);
    const mntLine = summary.lines.find((l) => l.produitId === maintenance.id);

    expect(copLine?.copiesCost).toBeCloseTo(121.2);
    expect(copLine?.bureautiqueSpecs).toEqual({
      format: 'A3',
      prix_clic_nb: '0,006 €',
      prix_clic_couleur: '0,06 €',
      volume_inclus_nb: '20 200',
    });
    expect(optLine?.bureautiqueSpecs).toBeUndefined();
    expect(optLine?.copiesCost).toBeUndefined();
    expect(mntLine?.bureautiqueSpecs).toBeUndefined();
  });
});

describe('estimateSaMonthlyCopies', () => {
  it('retourne null sans relevés compteurs', () => {
    expect(estimateSaMonthlyCopies({})).toBeNull();
    expect(estimateSaMonthlyCopies(null)).toBeNull();
    expect(estimateSaMonthlyCopies({ releves_compteurs: [] })).toBeNull();
  });

  it('somme les volumes mensuels extraits par machine (racine ou situation_actuelle)', () => {
    const estimate = estimateSaMonthlyCopies({
      materiels: [
        { marque: 'RICOH', modele: 'MP C3004SP', numero_serie: 'G696M531961' },
      ],
      situation_actuelle: {
        releves_compteurs: [
          { materiel: 'G696M531961', date_releve: '01/12/2026', compteur_noir: 42000, compteur_couleur: 8000, volume_mensuel_noir: 1000, volume_mensuel_couleur: 200 },
        ],
      },
      releves_compteurs: [
        { materiel: 'Kyocera B', date_releve: '01/12/2026', compteur_noir: 9000, volume_mensuel_noir: '500' },
      ],
    });
    expect(estimate).toEqual({
      noir: 1500,
      couleur: 200,
      total: 1700,
      machines: [
        { materiel: 'Kyocera B', noir: 500, couleur: 0, total: 500 },
        { materiel: 'RICOH MP C3004SP', noir: 1000, couleur: 200, total: 1200 },
      ],
    });
  });

  it('retient le relevé le plus récent quand plusieurs relevés portent un volume', () => {
    const estimate = estimateSaMonthlyCopies({
      releves_compteurs: [
        { materiel: 'Ricoh A', date_releve: '01/01/2026', volume_mensuel_noir: 800 },
        { materiel: 'Ricoh A', date_releve: '01/07/2026', volume_mensuel_noir: 950 },
      ],
    });
    expect(estimate).toEqual({
      noir: 950,
      couleur: 0,
      total: 950,
      machines: [{ materiel: 'Ricoh A', noir: 950, couleur: 0, total: 950 }],
    });
  });

  it('retient le volume d\'un relevé sans date quand le relevé daté n\'en a pas', () => {
    // Nouveau relevé dont la date n'est pas imprimée sur la facture.
    const estimate = estimateSaMonthlyCopies({
      releves_compteurs: [
        { materiel: 'IMC300', date_releve: '2025-01-18', compteur_noir: 13934, compteur_couleur: 3380, volume_mensuel_noir: 0, volume_mensuel_couleur: 0 },
        { materiel: 'IMC300', date_releve: '', compteur_noir: 17472, compteur_couleur: 4162, volume_mensuel_noir: 1179, volume_mensuel_couleur: 261 },
      ],
    });
    expect(estimate).toEqual({
      noir: 1179,
      couleur: 261,
      total: 1440,
      machines: [{ materiel: 'IMC300', noir: 1179, couleur: 261, total: 1440 }],
    });
  });

  it('dérive le volume mensuel de deux relevés datés quand le modèle n\'a rien fourni', () => {
    const estimate = estimateSaMonthlyCopies({
      releves_compteurs: [
        { materiel: 'Ricoh A', date_releve: '01/01/2026', compteur_noir: 10000, compteur_couleur: 2000 },
        { materiel: 'Ricoh A', date_releve: '01/07/2026', compteur_noir: 16000, compteur_couleur: 3200 },
      ],
    });
    // 181 jours ≈ 5,95 mois : 6000 pages N&B → ~1009/mois, 1200 couleur → ~202/mois
    expect(estimate).toEqual({
      noir: 1009,
      couleur: 202,
      total: 1211,
      machines: [{ materiel: 'Ricoh A', noir: 1009, couleur: 202, total: 1211 }],
    });
  });

  it('ne compte pas deux fois les relevés dupliqués entre racine et situation_actuelle', () => {
    const releves = [
      { materiel: 'Ricoh A', date_releve: '01/12/2026', compteur_noir: 42000, volume_mensuel_noir: 1000, volume_mensuel_couleur: 200 },
    ];
    const estimate = estimateSaMonthlyCopies({
      releves_compteurs: releves,
      situation_actuelle: { releves_compteurs: releves },
    });
    expect(estimate).toEqual({
      noir: 1000,
      couleur: 200,
      total: 1200,
      machines: [{ materiel: 'Ricoh A', noir: 1000, couleur: 200, total: 1200 }],
    });
  });

  it('retourne null avec un seul relevé sans volume mensuel', () => {
    const estimate = estimateSaMonthlyCopies({
      releves_compteurs: [
        { materiel: 'Ricoh A', date_releve: '01/07/2026', compteur_noir: 16000 },
      ],
    });
    expect(estimate).toBeNull();
  });
});
