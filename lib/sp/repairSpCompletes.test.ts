import { describe, expect, it } from 'vitest';
import type { CatalogueCategorie, CatalogueProduit, SuggestionsSpCompletes } from '@/types';
import { calculateCartSummary, DIRECT_REMISE_PRODUITS_QUESTION_ID } from './calculateCart';
import { getEligibleDiscountProducts } from './evaluateDiscountRules';
import { repairSpCompletesFromQuestionnaire } from './repairSpCompletes';
import { buildSpWordData } from '@/lib/generators/sp-word-data';

function product(
  id: string,
  nom: string,
  categorie: CatalogueCategorie,
  type_frequence: 'mensuel' | 'unique',
  prix: number,
  fournisseur?: string,
): CatalogueProduit {
  return {
    id,
    organization_id: 'org-1',
    categorie,
    nom,
    type_frequence,
    ...(type_frequence === 'mensuel' ? { prix_mensuel: prix } : { prix_vente: prix }),
    ...(fournisseur ? { fournisseur } : {}),
    caracteristiques: {},
    tags: [],
    est_produit_base: false,
    actif: true,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  };
}

describe('repairSpCompletesFromQuestionnaire — édition directe et mode sans questions', () => {
  const mobile5Go = product('mob-5go', 'Forfait Mobile 5Go - Orange', 'mobile', 'mensuel', 14, 'Orange');
  const fixeLic = product('fixe-lic', 'Licence Centrex 24/7', 'fixe', 'mensuel', 14.9, 'Autre');
  const fibre = product('int-fibre', 'E-FIBRE FTTH DÉBIT JUSQU’À 1 GBPS', 'internet', 'mensuel', 60, 'Access Orange');
  const poste = product('mat-poste', 'Poste IP Yealink', 'equipement', 'unique', 120, 'Yealink');
  const cadeau = product('cad-tablette', 'Tablette Samsung', 'cadeau', 'unique', 250);
  const catalogue = [mobile5Go, fixeLic, fibre, poste, cadeau];

  it('fonctionne sans questions SP ni sp initial (produits ajoutés manuellement)', () => {
    const reponses = [
      { question_id: 'manual_1', valeur: mobile5Go.id },
      { question_id: 'quantite_manual_1', valeur: JSON.stringify({ [mobile5Go.nom]: '2' }) },
      { question_id: 'numero_manual_1', valeur: JSON.stringify({ [mobile5Go.id]: '06 12 34 56 78' }) },
      { question_id: 'fas_manual_1', valeur: JSON.stringify({ [mobile5Go.nom]: '49' }) },
      { question_id: 'manual_2', valeur: poste.id },
      { question_id: 'sp_total_indemnites', valeur: '500' },
      { question_id: 'sp_marge_calculee', valeur: '1000' },
    ];

    const repaired = repairSpCompletesFromQuestionnaire(
      null,
      reponses,
      [],
      catalogue,
      {
        client: {
          raison_sociale: 'SARL HENRIOT',
          nom: 'Henriot',
          prenom: 'Jean',
          adresse: '16 RUE DES COGNETS',
          code_postal: '25520',
          ville: 'BUGNY',
          email: 'contact@henriot.fr',
        },
        situation_actuelle: {
          abonnements: [{ libelle: 'Forfait Actuel', tarif_net_mensuel: 200 }],
        },
      },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      {
        allowEmptyCart: true,
        clientOverrides: {
          sp_fournisseur_propose: 'Orange',
        },
      },
    );

    expect(repaired).not.toBeNull();
    expect(repaired?.sp_fournisseur_propose).toBe('Orange');
    expect(repaired?.sp_adresse_facturation?.societe).toBe('SARL HENRIOT');
    expect(repaired?.sp_lignes_mobiles).toHaveLength(1);
    expect(repaired?.sp_lignes_mobiles[0]).toMatchObject({
      sp_produit: mobile5Go.nom,
      sp_quantite: '2',
      sp_numero: '06 12 34 56 78',
      _prix_propose_raw: 28,
    });
    expect(repaired?.sp_bdc_operateur_numeros_table?.[0].sp_bdc_op_nom).toContain('06 12 34 56 78');
    expect(repaired?.sp_bdc_operateur_table?.[0].sp_bdc_op_numero).toBe('06 12 34 56 78');
    expect(repaired?.sp_materiel).toHaveLength(1);
    expect(repaired?.sp_fas_total).toBeDefined();
    expect(repaired?.sp_total_indemnites).toBeDefined();
  });

  it('vide proprement une catégorie lorsque tous ses produits ont été supprimés', () => {
    const initialSp: SuggestionsSpCompletes = {
      suggestions: [],
      synthese: { cout_total_actuel: 0, cout_total_propose: 0, economie_mensuelle: 0, economie_annuelle: 0 },
      sp_lignes_mobiles: [{
        sp_nom_ligne: mobile5Go.nom,
        sp_produit: mobile5Go.nom,
        sp_prix_actuel: '0,00 €',
        sp_prix_propose: '14,00 €',
        sp_economie: '0,00 €',
        sp_analyse: '',
        sp_justification: '',
        sp_type_ligne: 'Mobile',
        _prix_actuel_raw: 0,
        _prix_propose_raw: 14,
        _economie_raw: 0,
      }],
      sp_lignes_fixes: [],
      sp_internet: [],
      sp_materiel: [],
      sp_cadeaux_table: [{
        sp_cadeau_nom: cadeau.nom,
        sp_cadeau_quantite: '1',
        sp_cadeau_valeur_ht: '250,00 €',
        _valeur_raw: 250,
      }],
      sp_economie_mensuelle: '',
      sp_economie_annuelle: '',
      sp_total_actuel: '0,00 €',
      sp_total_propose: '14,00 €',
      sp_ameliorations: '',
      sp_nb_lignes: '1',
      sp_est_economie: 'Non',
    };

    const repaired = repairSpCompletesFromQuestionnaire(
      initialSp,
      [],
      [],
      catalogue,
      {},
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { allowEmptyCart: true },
    );

    expect(repaired?.sp_lignes_mobiles).toEqual([]);
    expect(repaired?.sp_cadeaux_table).toEqual([]);
    expect(repaired?.sp_nb_lignes).toBe('0');
  });

  it('détecte et applique les remises opérateur en Mode direct (manual_<uid> + prix_remise_panier_sp)', () => {
    const mobileAvecRemise: CatalogueProduit = {
      ...mobile5Go,
      remise_type: 'fixe',
      remise_valeur: 4,
    };
    const reponses = [
      { question_id: 'manual_1', valeur: mobileAvecRemise.id },
      { question_id: 'quantite_manual_1', valeur: JSON.stringify({ [mobileAvecRemise.nom]: '2' }) },
    ];

    const eligibles = getEligibleDiscountProducts({
      rules: [],
      products: [mobileAvecRemise],
      reponses,
      donneesExtraites: {},
    });
    expect(eligibles).toHaveLength(1);
    expect(eligibles[0].id).toBe(mobileAvecRemise.id);

    const reponsesAvecRemise = [
      ...reponses,
      {
        question_id: DIRECT_REMISE_PRODUITS_QUESTION_ID,
        valeur: JSON.stringify({ [mobileAvecRemise.id]: '10' }),
      },
    ];
    const cart = calculateCartSummary(reponsesAvecRemise, [], [mobileAvecRemise]);
    expect(cart.abonnements.mobile).toBe(20);
    expect(cart.lines[0].prixOriginalTotal).toBe(28);
  });

  it('construit la SP Bureautique en Mode Direct (copieur financé + option matérielle séparée + maintenance + logiciel GED)', () => {
    const copieurA3 = product('cop-ricoh', 'Ricoh IM C3010 A3 Couleur', 'copieur', 'unique', 2400, 'Ricoh');
    const optionBac = product('opt-bac', 'Bac papier 2x550 feuilles', 'equipement', 'unique', 350, 'Ricoh');
    const forfaitClic = product('mnt-clic', 'Forfait Maintenance 2000 N&B + 500 Couleur', 'maintenance', 'mensuel', 45, 'Ricoh');
    const gedSolution = product('log-ged', 'Solution Zeendoc GED', 'logiciel', 'mensuel', 35, 'Zeendoc');
    const bureautiqueCatalogue = [copieurA3, optionBac, forfaitClic, gedSolution];

    const reponses = [
      { question_id: 'manual_cop', valeur: copieurA3.id },
      { question_id: 'manual_opt', valeur: optionBac.id },
      { question_id: 'manual_mnt', valeur: forfaitClic.id },
      { question_id: 'numero_manual_mnt', valeur: JSON.stringify({ [forfaitClic.id]: 'SN-RICOH-001' }) },
      { question_id: 'manual_ged', valeur: gedSolution.id },
      { question_id: 'sp_total_indemnites', valeur: '600' },
      { question_id: 'sp_marge_calculee', valeur: '500' },
    ];

    const repaired = repairSpCompletesFromQuestionnaire(
      null,
      reponses,
      [],
      bureautiqueCatalogue,
      {
        materiels: [{ modele: 'Konica C258', numero_serie: 'SN-RICOH-001' }],
        situation_actuelle: {
          locations: [{ libelle: 'Location Konica', loyer_net_mensuel: 250 }],
          abonnements: [{ libelle: 'Maintenance Konica', tarif_net_mensuel: 60 }],
        },
      },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { allowEmptyCart: true, modeDirect: true, clientOverrides: { sp_fournisseur_propose: 'Ricoh' } },
    );

    expect(repaired).not.toBeNull();
    expect(repaired?.sp_fournisseur_propose).toBe('Ricoh');
    expect(repaired?.sp_materiel).toHaveLength(1);
    expect(repaired?.sp_materiels_bureautique).toHaveLength(1);
    expect(repaired?.sp_materiels_bureautique?.[0].sp_materiel_nom).toBe('Ricoh IM C3010 A3 Couleur');
    expect(repaired?.sp_maintenance_clics).toHaveLength(1);
    expect(repaired?.sp_maintenance_clics?.[0]).toMatchObject({
      sp_sp_produit: 'Forfait Maintenance 2000 N&B + 500 Couleur',
      sp_sp_numero: 'SN-RICOH-001',
    });
    expect(repaired?.sp_options_bureautique).toHaveLength(2);
    expect(repaired?.sp_options_bureautique?.map((o) => o.sp_sp_produit)).toEqual([
      'Bac papier 2x550 feuilles',
      'Solution Zeendoc GED',
    ]);
    expect(repaired?.sp_total_recurrent).toContain('80,00');
    expect(repaired?.sp_remise_mois_offert).toBeUndefined();
    expect(repaired?.sp_mois_offerts).toBeUndefined();
  });

  it('gère un dossier bureautique trimestriel type SOS AMBULANCES 76 (volumes copies incluses + coûts clics + économie annuelle)', () => {
    const canonC331: CatalogueProduit = {
      ...product('cop-c331', 'Canon ImageForce C331', 'copieur', 'unique', 3018.8, 'Canon'),
      description: 'Vitesse 33 ppm\nMultifonction A4 N&B et couleur\nSocle simple S3',
      caracteristiques: {
        format: 'A4',
        couleur: 'Couleur & N&B',
        vitesse_ppm: '33 ppm',
        prix_clic_nb: '0,006 €',
        prix_clic_couleur: '0,06 €',
      },
    };
    const canonMf752: CatalogueProduit = {
      ...product('cop-mf752', 'Copieur Canon i-SENSYS MF752Cdw', 'copieur', 'unique', 84, 'Canon'),
      description: 'Vitesse 33 ppm\nMultifonction A4 Couleur/N&B\nScanner 1 passage',
      caracteristiques: {
        format: 'A4',
        couleur: 'Couleur/N&B',
        vitesse_ppm: '33 ppm',
        prix_clic_nb: '0,05 €',
        prix_clic_couleur: '0,5 €',
      },
    };

    const reponses = [
      { question_id: 'manual_c331', valeur: canonC331.id },
      {
        question_id: 'bureautique_manual_c331',
        valeur: JSON.stringify({
          [canonC331.id]: { volume_inclus_nb: '20 200', volume_inclus_couleur: '6 000' },
        }),
      },
      { question_id: 'manual_mf752', valeur: canonMf752.id },
      {
        question_id: 'bureautique_manual_mf752',
        valeur: JSON.stringify({
          [canonMf752.id]: { volume_inclus_nb: '8 320', volume_inclus_couleur: '2 600' },
        }),
      },
      { question_id: 'sp_total_indemnites', valeur: '15500' },
      { question_id: 'sp_marge_calculee', valeur: '2450' },
    ];

    const donneesSa = {
      fournisseur: 'RICOH',
      situation_actuelle: {
        abonnements: [{ libelle: 'Forfait MultiServices', operateur: 'RICOH', tarif_net_mensuel: 486 }],
        charges_variables: [{ libelle: 'Coûts copies supplémentaires', operateur: 'RICOH', montant: 42.33 }],
      },
    };

    const repaired = repairSpCompletesFromQuestionnaire(
      null,
      reponses,
      [],
      [canonC331, canonMf752],
      donneesSa,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { allowEmptyCart: true, modeDirect: true },
    );

    expect(repaired).not.toBeNull();
    expect(repaired?.sp_loyer_mensuel).toContain('489,00');
    expect(repaired?.sp_loyer_trimestriel).toContain('1\u202f467,00');
    expect(repaired?.sp_trimestres).toBe(21);
    expect(repaired?.sp_total_actuel_trimestriel).toContain('1\u202f585,00');
    expect(repaired?.sp_economie_trimestrielle).toContain('118,00');
    expect(repaired?.sp_economie_annuelle).toContain('472,00');
    expect(repaired?.sp_materiels_bureautique).toHaveLength(2);
    expect(repaired?.sp_materiels_bureautique?.[0]).toMatchObject({
      sp_materiel_nom: 'Canon ImageForce C331',
      sp_materiel_description: 'Vitesse 33 ppm\nMultifonction A4 N&B et couleur\nSocle simple S3',
      sp_volume_inclus_nb: '20 200',
      sp_volume_inclus_couleur: '6 000',
      sp_prix_clic_nb: '0,006 €',
      sp_prix_clic_couleur: '0,06 €',
    });
    expect(repaired?.sp_bdc_materiel_table?.[1]).toMatchObject({
      sp_bdc_mat_nom: 'Copieur Canon i-SENSYS MF752Cdw',
      sp_bdc_mat_description: 'Vitesse 33 ppm\nMultifonction A4 Couleur/N&B\nScanner 1 passage',
      sp_volume_inclus_nb: '8 320',
      sp_volume_inclus_couleur: '2 600',
      sp_prix_clic_nb: '0,05 €',
      sp_prix_clic_couleur: '0,5 €',
    });

    const wordData = buildSpWordData(repaired);
    expect(wordData.sp_materiels_bureautique).toHaveLength(2);
    expect(wordData.sp_total_actuel_trimestriel).toContain('1\u202f585,00');
    expect(wordData.sp_economie_trimestrielle).toContain('118,00');
    expect(wordData.sp_total_trimestriel_final).toContain('1\u202f467,00');
  });
});
