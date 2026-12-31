import {
  calculateCartSummary,
  extractCatalogueBureautiqueSpecs,
  isBureautiqueCartContext,
  mergeBureautiqueSpecs,
  toWordBureautiqueFields,
  type CartLine,
} from '@/lib/sp/calculateCart';
import { calculateSaCartSummary } from '@/lib/sp/calculateSaCart';
import { orderProductBuckets } from '@/lib/sp/categoryOrder';
import { getTableProductOrder, orderProductsByPreference } from '@/lib/sp/productTableOrder';
import { formatBdcOperatorNameWithNumber } from '@/lib/sp/bdcOperator';
import { clientToSpAddress, resolveSpAddressPreferences } from '@/lib/sp/questionVariables';
import type {
  CatalogueProduit,
  SpAdresse,
  SpBdcInternetLigne,
  SpBdcMaterielLigne,
  SpBdcOperateurLigne,
  SpCadeauLigne,
  SpConfigLoyer,
  SpConfigMoisOfferts,
  SpInternet,
  SpLigneFixe,
  SpLigneMobile,
  SpMandatSepa,
  SpMateriel,
  SpMaterielDetail,
  SpPreferencesProduits,
  SpQuestion,
  SpQuestionReponse,
  SpSituationProposeeLigne,
  SpTableProductOrders,
  SuggestionsSpCompletes,
} from '@/types';

type UnknownRecord = Record<string, unknown>;

export interface RepairSpCompletesOptions {
  /** Force la reconstruction même si le panier est vide (permet de supprimer jusqu'au dernier produit). */
  allowEmptyCart?: boolean;
  modeDirect?: boolean;
  cart?: ReturnType<typeof calculateCartSummary>;
  /** Surcharges directes sur les champs Client & adresses (édités depuis le Résumé SP). */
  clientOverrides?: {
    sp_fournisseur_propose?: string;
    sp_adresse_facturation?: SpAdresse;
    sp_adresse_livraison?: SpAdresse | null;
    sp_livraison_identique?: boolean;
    sp_mandat_sepa?: SpMandatSepa;
  };
}

function isPlainObject(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function createEmptySpCompletes(donneesExtraites: UnknownRecord): SuggestionsSpCompletes {
  const client = isPlainObject(donneesExtraites.client) ? donneesExtraites.client : undefined;
  const defaultBilling = client ? clientToSpAddress(client) : undefined;
  return {
    suggestions: [],
    synthese: {
      cout_total_actuel: 0,
      cout_total_propose: 0,
      economie_mensuelle: 0,
      economie_annuelle: 0,
    },
    ...(defaultBilling ? { sp_adresse_facturation: defaultBilling, sp_livraison_identique: true } : {}),
    sp_lignes_mobiles: [],
    sp_lignes_fixes: [],
    sp_internet: [],
    sp_materiel: [],
    sp_economie_mensuelle: '',
    sp_economie_annuelle: '',
    sp_total_actuel: formatEuro(0),
    sp_total_propose: formatEuro(0),
    sp_ameliorations: '',
    sp_nb_lignes: '0',
    sp_est_economie: 'Non',
  };
}

function formatEuro(value: number): string {
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(value);
}

function toQuarterlyAmount(monthly: number): number {
  const raw = monthly * 3;
  const nearestInt = Math.round(raw);
  if (Math.abs(nearestInt - raw) <= 0.015) return nearestInt;
  return Math.round(raw * 100) / 100;
}

function toAnnualAmount(monthly: number): number {
  const quarterly = toQuarterlyAmount(monthly);
  if (Math.abs(quarterly - monthly * 3) <= 0.015) return quarterly * 4;
  return Math.round(monthly * 12 * 100) / 100;
}

function parsePositiveQuantity(value: string | undefined): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

function findCatalogueMensuelProduit(
  catalogueMap: Map<string, CatalogueProduit>,
  produitId?: string,
  produitNom?: string,
): CatalogueProduit | undefined {
  if (produitId && catalogueMap.has(produitId)) return catalogueMap.get(produitId);
  if (produitNom) {
    for (const item of catalogueMap.values()) {
      if (item.nom === produitNom) return item;
    }
  }
  return undefined;
}

function buildForfaitsSansRemiseTable(
  lignes: Array<SpLigneMobile | SpLigneFixe | SpInternet>,
  catalogueMap: Map<string, CatalogueProduit>,
): SpSituationProposeeLigne[] {
  const rows: SpSituationProposeeLigne[] = [];
  let remiseTotale = 0;

  for (const ligne of lignes) {
    const quantite = parsePositiveQuantity(ligne.sp_quantite);
    const catalogueItem = findCatalogueMensuelProduit(catalogueMap, ligne.sp_produit_id, ligne.sp_produit);
    const originalUnitPrice = catalogueItem?.prix_mensuel ?? (ligne._prix_propose_raw / quantite);
    const originalTotal = originalUnitPrice * quantite;
    const remiseLigne = originalTotal - ligne._prix_propose_raw;

    rows.push({
      sp_sp_type: ligne.sp_type_ligne,
      sp_sp_nom: ligne.sp_nom_ligne,
      sp_sp_numero: ligne.sp_numero,
      sp_sp_quantite: ligne.sp_quantite,
      sp_sp_produit: ligne.sp_produit,
      sp_sp_description: catalogueItem?.description ?? '',
      sp_sp_fournisseur: ligne.sp_produit_fournisseur,
      sp_sp_prix_actuel: ligne.sp_prix_actuel,
      sp_sp_prix_propose: formatEuro(originalTotal),
      sp_sp_economie: ligne.sp_economie,
      sp_sp_analyse: ligne.sp_analyse,
      _prix_raw: originalTotal,
    });

    if (remiseLigne > 0.005) remiseTotale += remiseLigne;
  }

  if (remiseTotale > 0.005) {
    rows.push({
      sp_sp_type: '',
      sp_sp_nom: 'Remise',
      sp_sp_numero: '',
      sp_sp_quantite: '',
      sp_sp_produit: 'Remise',
      sp_sp_description: '',
      sp_sp_fournisseur: '',
      sp_sp_prix_actuel: undefined,
      sp_sp_prix_propose: formatEuro(-remiseTotale),
      sp_sp_economie: undefined,
      sp_sp_analyse: '',
      _prix_raw: -remiseTotale,
    });
  }

  return rows;
}

function buildRemiseBreakdown(
  lignes: Array<SpLigneMobile | SpLigneFixe | SpInternet>,
  catalogueMap: Map<string, CatalogueProduit>,
): { total: number; fixe: number; mobile: number; internet: number } {
  let fixe = 0;
  let mobile = 0;
  let internet = 0;

  for (const ligne of lignes) {
    const quantite = parsePositiveQuantity(ligne.sp_quantite);
    const catalogueItem = findCatalogueMensuelProduit(catalogueMap, ligne.sp_produit_id, ligne.sp_produit);
    const originalUnitPrice = catalogueItem?.prix_mensuel ?? (ligne._prix_propose_raw / quantite);
    const remiseLigne = originalUnitPrice * quantite - ligne._prix_propose_raw;
    if (remiseLigne <= 0.005) continue;

    if (ligne.sp_type_ligne === 'Mobile') mobile += remiseLigne;
    else if (ligne.sp_type_ligne === 'Fixe') fixe += remiseLigne;
    else if (ligne.sp_type_ligne === 'Internet') internet += remiseLigne;
  }

  return { total: fixe + mobile + internet, fixe, mobile, internet };
}

function rebuildTelecomLinesFromQuestionnaire<T extends SpLigneMobile | SpLigneFixe | SpInternet>(
  existingLines: T[],
  cartLines: CartLine[],
  lineType: T['sp_type_ligne'],
  catalogueMap: Map<string, CatalogueProduit>,
): T[] {
  if (cartLines.length === 0) return [];

  return cartLines.map((cartLine, index) => {
    const existing = existingLines[index];
    const catalogueItem = cartLine.produitId ? catalogueMap.get(cartLine.produitId) : undefined;
    const prixActuel = existing?._prix_actuel_raw ?? 0;
    const prixPropose = cartLine.prixTotal;
    const economie = prixActuel - prixPropose;
    const specs = mergeBureautiqueSpecs(
      catalogueItem ? extractCatalogueBureautiqueSpecs(catalogueItem.caracteristiques) : undefined,
      cartLine.bureautiqueSpecs,
    );

    return {
      ...toWordBureautiqueFields(specs),
      sp_nom_ligne: existing?.sp_nom_ligne ?? cartLine.produitNom,
      sp_numero: cartLine.numero || existing?.sp_numero,
      sp_quantite: String(cartLine.quantite),
      sp_produit: cartLine.produitNom,
      sp_produit_id: cartLine.produitId ?? existing?.sp_produit_id,
      sp_produit_fournisseur: catalogueItem?.fournisseur ?? existing?.sp_produit_fournisseur,
      sp_prix_actuel: formatEuro(prixActuel),
      sp_prix_actuel_trimestriel: formatEuro(prixActuel * 3),
      sp_prix_propose: formatEuro(prixPropose),
      sp_prix_propose_trimestriel: formatEuro(prixPropose * 3),
      sp_economie: formatEuro(economie),
      sp_economie_trimestrielle: formatEuro(economie * 3),
      sp_analyse: existing?.sp_analyse ?? '',
      sp_justification: existing?.sp_justification ?? '',
      sp_type_ligne: lineType,
      _prix_actuel_raw: prixActuel,
      _prix_propose_raw: prixPropose,
      _prix_avant_remise_operateur_raw: cartLine.prixAvantRemiseTotal,
      _economie_raw: economie,
    } as T;
  });
}

/**
 * Reconstruit l'intégralité d'une SP (forfaits, matériel, cadeaux, loyer, remises,
 * indemnités) à partir des dernières réponses au questionnaire + du panier calculé.
 * Fonctionne aussi sans questionnaire SP (`questions = []`) ou sans `sp` initial (`sp = null`)
 * lorsque `options.allowEmptyCart` est activé ou que des réponses / produits auto sont présents.
 * Fonction pure, partagée entre l'aperçu Word, l'édition du Résumé SP et la génération du document final
 * pour garantir un rendu identique partout.
 */
export function repairSpCompletesFromQuestionnaire(
  sp: SuggestionsSpCompletes | null,
  reponses: SpQuestionReponse[],
  questions: SpQuestion[],
  catalogue: CatalogueProduit[],
  donneesExtraites: UnknownRecord,
  spConfigLoyer?: SpConfigLoyer,
  spConfigMoisOfferts?: SpConfigMoisOfferts,
  spPreferencesProduits?: SpPreferencesProduits,
  spCategoriesOrder?: readonly string[],
  spTableProductOrders?: SpTableProductOrders,
  options?: RepairSpCompletesOptions,
): SuggestionsSpCompletes | null {
  const allowEmptyCart = options?.allowEmptyCart === true;
  if (!sp && !allowEmptyCart && reponses.length === 0) return null;
  if (!allowEmptyCart && reponses.length === 0) return sp;
  if (!allowEmptyCart && catalogue.length === 0) return sp;

  const baseSp: SuggestionsSpCompletes = sp ?? createEmptySpCompletes(donneesExtraites);

  const cart = options?.cart ?? calculateCartSummary(reponses, questions, catalogue, donneesExtraites, spConfigLoyer, spConfigMoisOfferts, spPreferencesProduits, options?.modeDirect);
  const catalogueMap = new Map<string, CatalogueProduit>();
  for (const item of catalogue) catalogueMap.set(item.id, item);
  const mobileCartLines = cart.lines.filter((line) => line.type_frequence === 'mensuel' && (line.categorie === 'mobile' || line.categorie === 'maintenance'));
  const fixeCartLines = cart.lines.filter((line) => line.type_frequence === 'mensuel' && (line.categorie === 'fixe' || line.categorie === 'copieur'));
  const internetCartLines = cart.lines.filter((line) => line.type_frequence === 'mensuel' && (line.categorie === 'internet' || line.categorie === 'logiciel' || line.categorie === 'cloud'));
  const hasAnyCartOrEdit = allowEmptyCart
    || cart.lines.length > 0
    || reponses.some((r) => r.question_id === 'auto_exclu' || r.question_id.startsWith('manual_'));
  const hasTelecomSelections = hasAnyCartOrEdit
    || mobileCartLines.length > 0
    || fixeCartLines.length > 0
    || internetCartLines.length > 0;

  const mobiles = hasTelecomSelections
    ? rebuildTelecomLinesFromQuestionnaire(baseSp.sp_lignes_mobiles ?? [], mobileCartLines, 'Mobile', catalogueMap)
    : (baseSp.sp_lignes_mobiles ?? []);
  const fixes = hasTelecomSelections
    ? rebuildTelecomLinesFromQuestionnaire(baseSp.sp_lignes_fixes ?? [], fixeCartLines, 'Fixe', catalogueMap)
    : (baseSp.sp_lignes_fixes ?? []);
  const internet = hasTelecomSelections
    ? rebuildTelecomLinesFromQuestionnaire(baseSp.sp_internet ?? [], internetCartLines, 'Internet', catalogueMap)
    : (baseSp.sp_internet ?? []);
  const toutes = orderProductBuckets(
    { internet, fixe: fixes, mobile: mobiles },
    spCategoriesOrder,
  );

  const isBureautique = isBureautiqueCartContext(catalogue, donneesExtraites, cart.lines);

  // ── Reconstruire le matériel à partir des réponses du questionnaire ─────
  // Exclure les catégories récurrentes (gérées ci-dessus) ET les cadeaux (sp_cadeaux_table)
  const allMaterielCartLines = cart.lines.filter((line) =>
    line.categorie !== 'cadeau' &&
    !(line.type_frequence === 'mensuel' && ['mobile', 'maintenance', 'fixe', 'copieur', 'internet', 'logiciel', 'cloud'].includes(line.categorie))
  );
  const isCopieurLine = (line: CartLine): boolean => {
    const cat = line.produitId ? catalogueMap.get(line.produitId) : undefined;
    return (cat?.categorie ?? line.categorie) === 'copieur';
  };
  const materielCartLines = isBureautique
    ? allMaterielCartLines.filter(isCopieurLine)
    : allMaterielCartLines;
  const optionMaterielCartLines = isBureautique
    ? allMaterielCartLines.filter((line) => !isCopieurLine(line))
    : [];

  const toSpMateriel = (line: CartLine): SpMateriel => {
    const cat = line.produitId ? catalogueMap.get(line.produitId) : undefined;
    const description = typeof cat?.description === 'string' ? cat.description : '';
    const specs = mergeBureautiqueSpecs(
      cat ? extractCatalogueBureautiqueSpecs(cat.caracteristiques) : undefined,
      line.bureautiqueSpecs,
    );
    return {
      ...toWordBureautiqueFields(specs),
      sp_materiel_nom: line.produitNom,
      sp_materiel_ref: line.numero || undefined,
      sp_materiel_description: description,
      sp_materiel_quantite: String(line.quantite),
      sp_materiel_fournisseur: cat?.fournisseur,
      sp_materiel_prix_mensuel: formatEuro(line.prixTotal),
      sp_materiel_prix_trimestriel: formatEuro(line.prixTotal * 3),
      sp_materiel_duree_engagement: '',
      sp_materiel_commentaire: '',
      sp_materiel_produit_id: line.produitId,
      sp_type_ligne: 'Materiel',
      _prix_mensuel_raw: line.prixTotal,
    };
  };

  const sp_materiel: SpMateriel[] = materielCartLines.map(toSpMateriel);
  const sp_options_materiel: SpMateriel[] = optionMaterielCartLines.map(toSpMateriel);
  const sp_all_materiel: SpMateriel[] = [...sp_materiel, ...sp_options_materiel];

  const materielDetailLines = orderProductsByPreference(
    materielCartLines,
    getTableProductOrder(spTableProductOrders, 'sp_materiel_detail'),
    (line) => line.produitId,
  );
  const sp_materiel_detail: SpMaterielDetail[] = materielDetailLines.map((line) => {
    const isLibre = !line.produitId;
    const cat = !isLibre && line.produitId ? catalogueMap.get(line.produitId) : undefined;
    const freq = isLibre ? 'unique' : (cat?.type_frequence ?? 'mensuel');
    const imageUrl = !isLibre && typeof cat?.image_url === 'string' ? cat.image_url : undefined;
    const description = !isLibre && typeof cat?.description === 'string' ? cat.description : '';
    const specs = mergeBureautiqueSpecs(
      cat ? extractCatalogueBureautiqueSpecs(cat.caracteristiques) : undefined,
      line.bureautiqueSpecs,
    );
    return {
      ...toWordBureautiqueFields(specs),
      sp_matd_nom: line.produitNom,
      sp_matd_ref: line.numero || undefined,
      sp_matd_fournisseur: cat?.fournisseur,
      sp_matd_quantite: String(line.quantite ?? 1),
      sp_matd_prix_ht: formatEuro(line.prixTotal),
      sp_matd_prix_trimestriel_ht: formatEuro(line.prixTotal * 3),
      sp_matd_description: description,
      sp_matd_frequence: freq === 'unique' ? 'Achat unique' : 'Mensuel',
      sp_matd_image_url: imageUrl,
      sp_mat_image_url: imageUrl,
      _prix_raw: line.prixTotal,
    };
  });

  // Prix mensuel HT sans remise : prix catalogue × quantité (avant application des remises)
  const prixMensuelSansRemise = (l: SpLigneMobile | SpLigneFixe | SpInternet): number => {
    const quantite = parsePositiveQuantity(l.sp_quantite);
    const catalogueItem = findCatalogueMensuelProduit(catalogueMap, l.sp_produit_id, l.sp_produit);
    const originalUnitPrice = catalogueItem?.prix_mensuel ?? (l._prix_propose_raw / quantite);
    return originalUnitPrice * quantite;
  };

  const prixTotalAvantRemise = (l: SpLigneMobile | SpLigneFixe | SpInternet): number =>
    l._prix_avant_remise_operateur_raw ?? prixMensuelSansRemise(l);

  const prixUnitaireAvantRemise = (l: SpLigneMobile | SpLigneFixe | SpInternet): number =>
    prixTotalAvantRemise(l) / parsePositiveQuantity(l.sp_quantite);

  const toSituationLigne = (line: SpLigneMobile | SpLigneFixe | SpInternet): SpSituationProposeeLigne => {
    const catItem = findCatalogueMensuelProduit(catalogueMap, line.sp_produit_id, line.sp_produit);
    const catSpecs = catItem ? toWordBureautiqueFields(extractCatalogueBureautiqueSpecs(catItem.caracteristiques)) : {};
    return {
      ...catSpecs,
      sp_format: line.sp_format ?? catSpecs.sp_format ?? '',
      sp_couleur: line.sp_couleur ?? catSpecs.sp_couleur ?? '',
      sp_recto_verso: line.sp_recto_verso ?? catSpecs.sp_recto_verso ?? '',
      sp_vitesse_ppm: line.sp_vitesse_ppm ?? catSpecs.sp_vitesse_ppm ?? '',
      sp_volume_inclus_nb: line.sp_volume_inclus_nb ?? catSpecs.sp_volume_inclus_nb ?? '',
      sp_volume_inclus_couleur: line.sp_volume_inclus_couleur ?? catSpecs.sp_volume_inclus_couleur ?? '',
      sp_prix_clic_nb: line.sp_prix_clic_nb ?? catSpecs.sp_prix_clic_nb ?? '',
      sp_prix_clic_couleur: line.sp_prix_clic_couleur ?? catSpecs.sp_prix_clic_couleur ?? '',
      sp_sp_type: line.sp_type_ligne,
      sp_sp_nom: line.sp_nom_ligne,
      sp_sp_numero: line.sp_numero,
      sp_sp_quantite: line.sp_quantite,
      sp_sp_produit: line.sp_produit,
      sp_sp_description: catItem?.description ?? '',
      sp_sp_fournisseur: line.sp_produit_fournisseur,
      sp_sp_prix_actuel: line.sp_prix_actuel,
      sp_sp_prix_actuel_trimestriel: line.sp_prix_actuel_trimestriel ?? formatEuro(line._prix_actuel_raw * 3),
      sp_sp_prix_propose: line.sp_prix_propose,
      sp_sp_prix_propose_trimestriel: line.sp_prix_propose_trimestriel ?? formatEuro(line._prix_propose_raw * 3),
      sp_sp_prix_avant_remise_operateur: formatEuro(prixUnitaireAvantRemise(line)),
      sp_sp_prix_total_avant_remise_operateur: formatEuro(prixTotalAvantRemise(line)),
      prix_total: formatEuro(line._prix_propose_raw),
      sp_sp_economie: line.sp_economie,
      sp_sp_economie_trimestrielle: line.sp_economie_trimestrielle ?? formatEuro(line._economie_raw * 3),
      sp_sp_analyse: line.sp_analyse,
      _prix_raw: line._prix_propose_raw,
    };
  };

  const toSituationMateriel = (m: SpMateriel): SpSituationProposeeLigne => {
    const catItem = m.sp_materiel_produit_id ? catalogueMap.get(m.sp_materiel_produit_id) : undefined;
    const catSpecs = catItem ? toWordBureautiqueFields(extractCatalogueBureautiqueSpecs(catItem.caracteristiques)) : {};
    return {
      ...catSpecs,
      sp_format: m.sp_format ?? catSpecs.sp_format ?? '',
      sp_couleur: m.sp_couleur ?? catSpecs.sp_couleur ?? '',
      sp_recto_verso: m.sp_recto_verso ?? catSpecs.sp_recto_verso ?? '',
      sp_vitesse_ppm: m.sp_vitesse_ppm ?? catSpecs.sp_vitesse_ppm ?? '',
      sp_volume_inclus_nb: m.sp_volume_inclus_nb ?? catSpecs.sp_volume_inclus_nb ?? '',
      sp_volume_inclus_couleur: m.sp_volume_inclus_couleur ?? catSpecs.sp_volume_inclus_couleur ?? '',
      sp_prix_clic_nb: m.sp_prix_clic_nb ?? catSpecs.sp_prix_clic_nb ?? '',
      sp_prix_clic_couleur: m.sp_prix_clic_couleur ?? catSpecs.sp_prix_clic_couleur ?? '',
      sp_sp_type: 'Materiel',
      sp_sp_nom: m.sp_materiel_nom,
      sp_sp_quantite: m.sp_materiel_quantite ?? '1',
      sp_sp_produit: m.sp_materiel_nom,
      sp_sp_description: m.sp_materiel_description ?? catItem?.description ?? '',
      sp_sp_fournisseur: m.sp_materiel_fournisseur,
      sp_sp_prix_actuel: undefined,
      sp_sp_prix_propose: m.sp_materiel_prix_mensuel,
      sp_sp_prix_propose_trimestriel: m.sp_materiel_prix_trimestriel ?? formatEuro(m._prix_mensuel_raw * 3),
      sp_sp_economie: undefined,
      sp_sp_analyse: m.sp_materiel_commentaire,
      _prix_raw: m._prix_mensuel_raw,
    };
  };

  const totalForfaits = toutes.reduce((sum, line) => sum + line._prix_propose_raw, 0);
  const totalForfaitsAvantRemise = toutes.reduce((sum, line) => sum + prixTotalAvantRemise(line), 0);
  const totalMateriel = sp_materiel.reduce((sum, m) => sum + m._prix_mensuel_raw, 0);

  // ── Reconstruire les tableaux BDC + cadeaux (même logique que generer-suggestions) ──
  const filteredBdcOperateurLines = orderProductBuckets(
    { internet: [], fixe: fixes, mobile: mobiles },
    spCategoriesOrder,
  ).filter((l) => {
    if (!l.sp_produit_id) return true;
    return catalogueMap.get(l.sp_produit_id)?.destinations?.bdc_operateur !== false;
  });
  const bdcOperateurOrder = getTableProductOrder(spTableProductOrders, 'sp_bdc_operateur_table');
  const bdcOperateurLines = orderProductsByPreference(
    filteredBdcOperateurLines,
    bdcOperateurOrder,
    (line) => line.sp_produit_id,
  );
  const bdcOperateurNumerosLines = orderProductsByPreference(
    filteredBdcOperateurLines,
    getTableProductOrder(spTableProductOrders, 'sp_bdc_operateur_numeros_table') ?? bdcOperateurOrder,
    (line) => line.sp_produit_id,
  );
  const toBdcOperateurLine = (
    l: SpLigneMobile | SpLigneFixe,
    includeNumber: boolean,
  ): SpBdcOperateurLigne => ({
    sp_bdc_op_type: l.sp_type_ligne,
    sp_bdc_op_nom: includeNumber
      ? formatBdcOperatorNameWithNumber(l.sp_nom_ligne, l.sp_numero)
      : l.sp_nom_ligne,
    sp_bdc_op_numero: l.sp_numero ?? '',
    sp_bdc_op_produit: l.sp_produit,
    sp_bdc_op_fournisseur: l.sp_produit_fournisseur,
    sp_bdc_op_quantite: l.sp_quantite?.trim() || '1',
    sp_bdc_op_prix_mensuel_ht: l.sp_prix_propose,
    sp_bdc_op_prix_mensuel_ht_sans_remise: formatEuro(prixMensuelSansRemise(l)),
    sp_bdc_op_prix_actuel: l.sp_prix_actuel,
    sp_bdc_op_economie: l.sp_economie,
    _prix_mensuel_raw: l._prix_propose_raw,
  });
  const sp_bdc_operateur_table = bdcOperateurLines.map((line) => toBdcOperateurLine(line, false));
  const sp_bdc_operateur_numeros_table = bdcOperateurNumerosLines.map((line) => toBdcOperateurLine(line, true));

  const bdcInternetLines = orderProductsByPreference(
    internet.filter((l) => {
      if (!l.sp_produit_id) return true;
      return catalogueMap.get(l.sp_produit_id)?.destinations?.bdc_operateur !== false;
    }),
    getTableProductOrder(spTableProductOrders, 'sp_bdc_internet_table'),
    (line) => line.sp_produit_id,
  );
  const sp_bdc_internet_table: SpBdcInternetLigne[] = bdcInternetLines
    .map((l): SpBdcInternetLigne => ({
      sp_bdc_int_nom: l.sp_nom_ligne,
      sp_bdc_int_produit: l.sp_produit,
      sp_bdc_int_fournisseur: l.sp_produit_fournisseur,
      sp_bdc_int_quantite: l.sp_quantite?.trim() || '1',
      sp_bdc_int_prix_mensuel_ht: l.sp_prix_propose,
      sp_bdc_int_prix_mensuel_ht_sans_remise: formatEuro(prixMensuelSansRemise(l)),
      sp_bdc_int_prix_actuel: l.sp_prix_actuel,
      _prix_mensuel_raw: l._prix_propose_raw,
    }));

  const bdcMaterielLines = orderProductsByPreference(
    sp_all_materiel.filter((m) => {
      if (!m.sp_materiel_produit_id) return true;
      return catalogueMap.get(m.sp_materiel_produit_id)?.destinations?.bdc_materiel !== false;
    }),
    getTableProductOrder(spTableProductOrders, 'sp_bdc_materiel_table'),
    (line) => line.sp_materiel_produit_id,
  );
  const sp_bdc_materiel_table: SpBdcMaterielLigne[] = bdcMaterielLines
    .map((m): SpBdcMaterielLigne => {
      const cat = m.sp_materiel_produit_id ? catalogueMap.get(m.sp_materiel_produit_id) : undefined;
      const freq = cat?.type_frequence ?? 'mensuel';
      const catSpecs = cat ? toWordBureautiqueFields(extractCatalogueBureautiqueSpecs(cat.caracteristiques)) : {};
      return {
        ...catSpecs,
        sp_format: m.sp_format ?? catSpecs.sp_format ?? '',
        sp_couleur: m.sp_couleur ?? catSpecs.sp_couleur ?? '',
        sp_recto_verso: m.sp_recto_verso ?? catSpecs.sp_recto_verso ?? '',
        sp_vitesse_ppm: m.sp_vitesse_ppm ?? catSpecs.sp_vitesse_ppm ?? '',
        sp_volume_inclus_nb: m.sp_volume_inclus_nb ?? catSpecs.sp_volume_inclus_nb ?? '',
        sp_volume_inclus_couleur: m.sp_volume_inclus_couleur ?? catSpecs.sp_volume_inclus_couleur ?? '',
        sp_prix_clic_nb: m.sp_prix_clic_nb ?? catSpecs.sp_prix_clic_nb ?? '',
        sp_prix_clic_couleur: m.sp_prix_clic_couleur ?? catSpecs.sp_prix_clic_couleur ?? '',
        sp_bdc_mat_nom: m.sp_materiel_nom,
        sp_bdc_mat_ref: m.sp_materiel_ref,
        sp_bdc_mat_description: m.sp_materiel_description ?? cat?.description ?? '',
        sp_bdc_mat_fournisseur: m.sp_materiel_fournisseur,
        sp_bdc_mat_quantite: m.sp_materiel_quantite ?? '1',
        sp_bdc_mat_prix_ht: m.sp_materiel_prix_mensuel,
        sp_bdc_mat_prix_trimestriel_ht: m.sp_materiel_prix_trimestriel ?? formatEuro(m._prix_mensuel_raw * 3),
        sp_bdc_mat_frequence: freq === 'unique' ? 'Achat unique' : 'Mensuel',
        _prix_raw: m._prix_mensuel_raw,
      };
    });

  const cadeauCartLines = cart.lines.filter((line) => line.categorie === 'cadeau');
  const sp_cadeaux_table: SpCadeauLigne[] = (cadeauCartLines.length > 0 || hasAnyCartOrEdit)
    ? cadeauCartLines.map((line): SpCadeauLigne => ({
        sp_cadeau_nom: line.produitNom,
        sp_cadeau_ref: undefined,
        sp_cadeau_quantite: String(line.quantite ?? 1),
        sp_cadeau_valeur_ht: formatEuro(line.prixTotal),
        _valeur_raw: line.prixTotal,
        _libre: !line.produitId,
      }))
    : (baseSp.sp_cadeaux_table ?? []);

  const totalBdcOp = sp_bdc_operateur_table.reduce((s, l) => s + l._prix_mensuel_raw, 0);
  const totalBdcInt = sp_bdc_internet_table.reduce((s, l) => s + l._prix_mensuel_raw, 0);
  const totalBdcMat = sp_bdc_materiel_table.reduce((s, l) => s + l._prix_raw, 0);
  const totalCadeaux = sp_cadeaux_table.reduce((s, l) => s + l._valeur_raw, 0);
  const remiseBreakdown = buildRemiseBreakdown(toutes, catalogueMap);
  const situationForfaitsLines = orderProductsByPreference(
    toutes,
    getTableProductOrder(spTableProductOrders, 'sp_situation_proposee_forfaits'),
    (line) => line.sp_produit_id,
  );
  const situationCompletLines = orderProductsByPreference(
    [...toutes, ...sp_materiel],
    getTableProductOrder(spTableProductOrders, 'sp_situation_proposee_complet'),
    (line) => 'sp_materiel_nom' in line ? line.sp_materiel_produit_id : line.sp_produit_id,
  );

  // Économies et totaux globaux
  const totalActuelFromLines = toutes.reduce((s, l) => s + l._prix_actuel_raw, 0);
  const saTotalMensuel = calculateSaCartSummary(donneesExtraites).totalMensuel;
  const totalActuelEffectif = totalActuelFromLines > 0
    ? totalActuelFromLines
    : saTotalMensuel > 0
      ? saTotalMensuel
      : undefined;
  const economieTotaleFromLines = toutes.reduce((s, l) => s + l._economie_raw, 0);
  const economieTotaleEffectif = totalActuelFromLines > 0
    ? economieTotaleFromLines
    : totalActuelEffectif != null
      ? totalActuelEffectif - cart.totalMensuelFinal
      : undefined;

  // Adresses et fournisseur : priorité aux overrides explicites > réponses questions > baseSp
  const addressFromQuestions = questions.length > 0
    ? resolveSpAddressPreferences(questions, reponses)
    : undefined;
  const overrides = options?.clientOverrides;
  const resolvedLivraisonIdentique = overrides?.sp_livraison_identique !== undefined
    ? overrides.sp_livraison_identique
    : baseSp.sp_livraison_identique !== undefined
      ? baseSp.sp_livraison_identique
      : addressFromQuestions?.livraison_identique ?? true;
  const resolvedAdresseFacturation = overrides?.sp_adresse_facturation !== undefined
    ? overrides.sp_adresse_facturation
    : baseSp.sp_adresse_facturation ?? addressFromQuestions?.adresse_facturation;
  const resolvedAdresseLivraison = resolvedLivraisonIdentique
    ? undefined
    : overrides?.sp_adresse_livraison !== undefined
      ? overrides.sp_adresse_livraison
      : baseSp.sp_adresse_livraison ?? addressFromQuestions?.adresse_livraison;
  const resolvedFournisseur = overrides?.sp_fournisseur_propose !== undefined
    ? overrides.sp_fournisseur_propose
    : baseSp.sp_fournisseur_propose;
  const resolvedMandatSepa = overrides?.sp_mandat_sepa !== undefined
    ? overrides.sp_mandat_sepa
    : baseSp.sp_mandat_sepa;

  const repaired: SuggestionsSpCompletes = {
    ...baseSp,
    ...(resolvedFournisseur !== undefined ? { sp_fournisseur_propose: resolvedFournisseur } : {}),
    ...(resolvedMandatSepa !== undefined ? { sp_mandat_sepa: resolvedMandatSepa } : {}),
    ...(resolvedAdresseFacturation !== undefined ? { sp_adresse_facturation: resolvedAdresseFacturation } : {}),
    sp_adresse_livraison: resolvedAdresseLivraison,
    sp_livraison_identique: resolvedLivraisonIdentique,
    sp_lignes_mobiles: mobiles,
    sp_lignes_fixes: fixes,
    sp_internet: internet,
    sp_fixes_mobiles: orderProductBuckets(
      { internet: [], fixe: fixes, mobile: mobiles },
      spCategoriesOrder,
    ),
    sp_fixes_mobiles_internet: toutes,
    sp_toutes_lignes: toutes,
    sp_tout: [...toutes, ...sp_materiel],
    sp_nb_lignes: String(toutes.length),
    sp_materiel,
    sp_materiel_detail,
    sp_materiels_bureautique: orderProductsByPreference(
      [
        ...sp_materiel,
        ...fixes
          .filter((l) => l.sp_produit_id && catalogueMap.get(l.sp_produit_id)?.categorie === 'copieur')
          .map((l): SpMateriel => {
            const cat = l.sp_produit_id ? catalogueMap.get(l.sp_produit_id) : undefined;
            const catSpecs = cat ? toWordBureautiqueFields(extractCatalogueBureautiqueSpecs(cat.caracteristiques)) : {};
            return {
              ...catSpecs,
              sp_format: l.sp_format ?? catSpecs.sp_format ?? '',
              sp_couleur: l.sp_couleur ?? catSpecs.sp_couleur ?? '',
              sp_recto_verso: l.sp_recto_verso ?? catSpecs.sp_recto_verso ?? '',
              sp_vitesse_ppm: l.sp_vitesse_ppm ?? catSpecs.sp_vitesse_ppm ?? '',
              sp_volume_inclus_nb: l.sp_volume_inclus_nb ?? catSpecs.sp_volume_inclus_nb ?? '',
              sp_volume_inclus_couleur: l.sp_volume_inclus_couleur ?? catSpecs.sp_volume_inclus_couleur ?? '',
              sp_prix_clic_nb: l.sp_prix_clic_nb ?? catSpecs.sp_prix_clic_nb ?? '',
              sp_prix_clic_couleur: l.sp_prix_clic_couleur ?? catSpecs.sp_prix_clic_couleur ?? '',
              sp_materiel_nom: l.sp_produit,
              sp_materiel_ref: l.sp_numero,
              sp_materiel_description: cat?.description ?? '',
              sp_materiel_quantite: l.sp_quantite ?? '1',
              sp_materiel_fournisseur: l.sp_produit_fournisseur,
              sp_materiel_prix_mensuel: l.sp_prix_propose,
              sp_materiel_prix_trimestriel: l.sp_prix_propose_trimestriel ?? formatEuro(l._prix_propose_raw * 3),
              sp_materiel_duree_engagement: cat?.engagement_mois ? `${cat.engagement_mois} mois` : '',
              sp_materiel_commentaire: l.sp_analyse ?? '',
              sp_materiel_produit_id: l.sp_produit_id,
              sp_type_ligne: 'Materiel',
              _prix_mensuel_raw: l._prix_propose_raw,
            };
          }),
      ],
      getTableProductOrder(spTableProductOrders, 'sp_materiels_bureautique'),
      (line) => line.sp_materiel_produit_id,
    ),
    sp_maintenance_clics: orderProductsByPreference(
      mobiles,
      getTableProductOrder(spTableProductOrders, 'sp_maintenance_clics'),
      (line) => line.sp_produit_id,
    ).map(toSituationLigne),
    sp_options_bureautique: orderProductsByPreference(
      [
        ...sp_options_materiel.map((m) => ({
          ...toSituationMateriel(m),
          _order_id: m.sp_materiel_produit_id,
        })),
        ...internet.map((l) => ({
          ...toSituationLigne(l),
          _order_id: l.sp_produit_id,
        })),
      ],
      getTableProductOrder(spTableProductOrders, 'sp_options_bureautique'),
      (line) => line._order_id,
    ).map(({ _order_id: _unused, ...rest }) => rest),
    sp_situation_proposee_forfaits: situationForfaitsLines.map(toSituationLigne),
    sp_situation_proposee_forfaits_sans_remise: buildForfaitsSansRemiseTable(toutes, catalogueMap),
    sp_situation_proposee_complet: situationCompletLines.map((line) =>
      'sp_materiel_nom' in line ? toSituationMateriel(line) : toSituationLigne(line)
    ),
    sp_bdc_operateur_table,
    sp_bdc_operateur_numeros_table,
    sp_bdc_internet_table,
    sp_bdc_materiel_table,
    sp_cadeaux_table,
    sp_total_propose: formatEuro(totalForfaits),
    sp_total_propose_trimestriel: formatEuro(toQuarterlyAmount(totalForfaits)),
    ...(totalActuelEffectif != null ? {
      sp_total_actuel: formatEuro(totalActuelEffectif),
      sp_total_actuel_trimestriel: formatEuro(toQuarterlyAmount(totalActuelEffectif)),
    } : {}),
    ...(economieTotaleEffectif != null ? {
      sp_economie_mensuelle: economieTotaleEffectif > 0 ? formatEuro(economieTotaleEffectif) : '',
      sp_economie_trimestrielle: economieTotaleEffectif > 0 ? formatEuro(toQuarterlyAmount(economieTotaleEffectif)) : '',
      sp_economie_annuelle: economieTotaleEffectif > 0 ? formatEuro(toAnnualAmount(economieTotaleEffectif)) : '',
      sp_est_economie: economieTotaleEffectif > 0 ? 'Oui' : 'Non',
      ...(totalActuelEffectif && totalActuelEffectif > 0 ? {
        sp_taux_economie_pct: Math.round((economieTotaleEffectif / totalActuelEffectif) * 100 * 10) / 10,
      } : {}),
    } : {}),
    sp_total_forfaits_mensuel_ht: formatEuro(totalForfaits),
    sp_total_forfaits_mensuel_ht_avant_remise_operateur: formatEuro(totalForfaitsAvantRemise),
    sp_total_materiel_ht: formatEuro(totalMateriel),
    sp_total_complet: formatEuro(totalForfaits + totalMateriel),
    sp_total_bdc_operateur_ht: formatEuro(totalBdcOp),
    sp_total_bdc_internet_ht: formatEuro(totalBdcInt),
    sp_total_bdc_materiel_ht: formatEuro(totalBdcMat),
    sp_total_cadeaux_ht: formatEuro(totalCadeaux),
    sp_total_recurrent: formatEuro(cart.abonnements.totalMensuel),
    sp_total_recurrent_trimestriel: formatEuro(toQuarterlyAmount(cart.abonnements.totalMensuel)),
    sp_total_ponctuel: formatEuro(cart.totalPonctuel),
    sp_total_mensuel_final: formatEuro(cart.totalMensuelFinal),
    sp_total_mensuel_final_trimestriel: formatEuro(toQuarterlyAmount(cart.totalMensuelFinal)),
    sp_total_trimestriel_final: formatEuro(toQuarterlyAmount(cart.totalMensuelFinal)),
    sp_fas_total: cart.fas > 0 ? formatEuro(cart.fas) : undefined,
    sp_total_fas: cart.fas > 0 ? formatEuro(cart.fas) : undefined,
    sp_total_installation: cart.installations > 0 ? formatEuro(cart.installations) : baseSp.sp_total_installation,
    sp_total_indemnites: cart.indemnites > 0 ? formatEuro(cart.indemnites) : (allowEmptyCart ? undefined : baseSp.sp_total_indemnites),
    sp_remise_mois_offert: isBureautiqueCartContext(catalogue, donneesExtraites, cart.lines)
      ? undefined
      : cart.remiseMoisOffert > 0 || cart.remiseMoisOffertCalculee != null
        ? formatEuro(cart.remiseMoisOffert)
        : (allowEmptyCart ? undefined : baseSp.sp_remise_mois_offert),
    sp_total_remise: remiseBreakdown.total > 0.005 ? formatEuro(-remiseBreakdown.total) : (allowEmptyCart ? undefined : baseSp.sp_total_remise),
    sp_remise_fixe: remiseBreakdown.fixe > 0.005 ? formatEuro(-remiseBreakdown.fixe) : (allowEmptyCart ? undefined : baseSp.sp_remise_fixe),
    sp_remise_mobile: remiseBreakdown.mobile > 0.005 ? formatEuro(-remiseBreakdown.mobile) : (allowEmptyCart ? undefined : baseSp.sp_remise_mobile),
    sp_remise_abonnement: (remiseBreakdown.fixe + remiseBreakdown.mobile) > 0.005 ? formatEuro(-(remiseBreakdown.fixe + remiseBreakdown.mobile)) : (allowEmptyCart ? undefined : baseSp.sp_remise_abonnement),
    sp_remise_internet: remiseBreakdown.internet > 0.005 ? formatEuro(-remiseBreakdown.internet) : (allowEmptyCart ? undefined : baseSp.sp_remise_internet),
    sp_marge: cart.marge !== 0 ? formatEuro(cart.marge) : (allowEmptyCart ? formatEuro(0) : baseSp.sp_marge),
    ...(cart.loyer ? {
      sp_loyer_mensuel: formatEuro(cart.loyer.loyer_mensuel),
      sp_loyer_trimestriel: formatEuro(cart.loyer.loyer_trimestriel),
      sp_duree_mois: cart.loyer.duree_mois,
      sp_trimestres: cart.loyer.trimestres,
      sp_duree_trimestres: String(cart.loyer.trimestres),
      sp_mois_offerts: isBureautiqueCartContext(catalogue, donneesExtraites, cart.lines) ? undefined : cart.loyer.mois_offerts,
    } : {}),
  };

  return repaired;
}
