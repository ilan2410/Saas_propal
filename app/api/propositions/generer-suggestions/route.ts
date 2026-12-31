import { NextRequest, NextResponse } from 'next/server';
import { requiresSaConfirmation, isSaConfirmed } from '@/lib/sa/direct-confirmation';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import type { SuggestionsSpCompletes, SpLigneMobile, SpLigneFixe, SpInternet, SpMateriel, SpQuestionReponse, SpAdresse, WordConfig, CatalogueProduit, SpTauxDuree, SpSituationProposeeLigne, SpMaterielDetail, SpBdcOperateurLigne, SpBdcInternetLigne, SpBdcMaterielLigne, SpCadeauLigne, SpQuestion, SpConfigLoyer, SpConfigResiliation, SpProduitLibre, SpConfigMoisOfferts, SpCategorie, SpTableProductOrders } from '@/types';
import { orderProductBuckets } from '@/lib/sp/categoryOrder';
import { getTableProductOrder, orderProductsByPreference } from '@/lib/sp/productTableOrder';
import { formatBdcOperatorNameWithNumber } from '@/lib/sp/bdcOperator';
import { appliquerLoyerManuel, calculerBaseLoyer, calculerMontantAnneeLissee, calculerLoyer, DEFAULT_CONFIG_LOYER, lireLoyerManuel, lireRemiseMoisOffertsManuelle, resolveTotalMensuelFinal, sanitizeSpConfigLoyerForSecteur } from '@/lib/sp/calculLoyer';
import { resolveBaremeFinancement, resolveMoisOfferts } from '@/lib/sp/evaluateBareme';
import { collectQuestionVariableValues } from '@/lib/sp/questionVariables';
import { estimateResiliationFromSA } from '@/lib/sp/resiliation';
import {
  calculateBureautiqueCopiesCost,
  calculateCartSummary,
  DUREE_SP_QUESTION_ID,
  extractCatalogueBureautiqueSpecs,
  isBureautiqueCartContext,
  MANUAL_PRODUCT_PREFIX,
  mergeBureautiqueSpecs,
  toWordBureautiqueFields,
  type CartLine,
} from '@/lib/sp/calculateCart';
import { calculerMargeAuto } from '@/lib/sp/calculMargeAuto';
import { calculateSaCartSummary } from '@/lib/sp/calculateSaCart';
import { resolveOrgContext, SECTEUR_FORBIDDEN_MESSAGE } from '@/lib/auth/org-context';
import { propositionSecteurBlocked, scopePropositionsQuery } from '@/lib/propositions/visibility';

type UnknownRecord = Record<string, unknown>;

class MargeAutoError extends Error {}

function isPlainObject(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return null;
  const cleaned = value
    .replace(/\s/g, '')
    .replace(/€/g, '')
    .replace(/,/g, '.')
    .replace(/[^\d.-]/g, '');
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function buildPriceOverridesMap(spReponses: SpQuestionReponse[]): Map<string, number> {
  const overrides = new Map<string, number>();

  for (const reponse of spReponses) {
    if (!reponse.question_id.startsWith('prix_')) continue;

    if (typeof reponse.valeur === 'string') {
      try {
        const parsed = JSON.parse(reponse.valeur);
        if (isPlainObject(parsed)) {
          for (const [productName, value] of Object.entries(parsed)) {
            const price = parseFloat(String(value));
            if (productName.trim() && Number.isFinite(price)) {
              overrides.set(productName.trim().toLowerCase(), price);
            }
          }
          continue;
        }
      } catch {
        // Single product price override, handled below.
      }

      const questionId = reponse.question_id.replace(/^prix_/, '');
      const selectedProduct = spReponses.find((r) => r.question_id === questionId);
      const selectedName = typeof selectedProduct?.valeur === 'string' ? selectedProduct.valeur.trim() : '';
      const price = parseFloat(reponse.valeur);
      if (selectedName && Number.isFinite(price)) {
        overrides.set(selectedName.toLowerCase(), price);
      }
    }
  }

  return overrides;
}

function getPriceOverride(
  priceOverrides: Map<string, number>,
  produitId?: string,
  produitNom?: string,
): number | null {
  if (produitNom) {
    const byName = priceOverrides.get(produitNom.trim().toLowerCase());
    if (byName != null && Number.isFinite(byName)) return byName;
  }
  if (produitId) {
    const byId = priceOverrides.get(produitId.trim().toLowerCase());
    if (byId != null && Number.isFinite(byId)) return byId;
  }
  return null;
}

function sanitizeLineNumber(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;

  const firstDigitIndex = trimmed.search(/\d/);
  if (firstDigitIndex < 0) return undefined;

  const digitCount = trimmed.replace(/\D/g, '').length;
  if (digitCount < 8) return undefined;

  const withoutLeadingText = trimmed.slice(firstDigitIndex);
  const withoutParentheses = withoutLeadingText.replace(/\([^)]*\)/g, ' ');
  const cleaned = withoutParentheses
    .replace(/[A-Za-zÀ-ÿ]+/g, ' ')
    .replace(/\s*\/\s*/g, ' / ')
    .replace(/\s+/g, ' ')
    .trim();

  return cleaned || undefined;
}

function extractLineNumber(line: UnknownRecord): string | undefined {
  const candidates = [
    line.sp_numero,
    line.numero_ligne,
    line.numero,
    line.telephone,
    line.tel,
    line.reference_contrat,
  ];
  for (const candidate of candidates) {
    const sanitized = sanitizeLineNumber(candidate);
    if (sanitized) return sanitized;
  }
  return undefined;
}

function inferSuggestedLineType(line: UnknownRecord): 'Mobile' | 'Fixe' | 'Internet' | undefined {
  const rawType = typeof line.type === 'string'
    ? line.type
    : typeof line.sp_type_ligne === 'string'
      ? line.sp_type_ligne
      : typeof line.categorie === 'string'
        ? line.categorie
        : '';
  const normalized = rawType.trim().toLowerCase();
  if (!normalized) return undefined;
  if (normalized.includes('mobile')) return 'Mobile';
  if (normalized.includes('fixe')) return 'Fixe';
  if (normalized.includes('internet') || normalized.includes('fibre') || normalized.includes('data')) return 'Internet';
  return undefined;
}

function parseJsonRecord(value: unknown): Record<string, string> | null {
  if (typeof value !== 'string') return null;
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        out[k] = String(v);
      }
      return out;
    }
  } catch {
    /* ignore */
  }
  return null;
}

function getQuantityOverride(
  reponses: SpQuestionReponse[],
  instanceId: string,
  produitNom?: string,
  produitId?: string,
): string | undefined {
  const rep = reponses.find((r) => r.question_id === `quantite_${instanceId}`);
  if (!rep) return undefined;
  const asMap = parseJsonRecord(rep.valeur);
  if (asMap) {
    const candidates = [produitId, produitNom].filter((value): value is string => !!value?.trim());
    for (const key of candidates) {
      const quantity = asMap[key];
      if (quantity && quantity.trim()) return quantity.trim();
    }
    return undefined;
  }
  if (typeof rep.valeur === 'string' && rep.valeur.trim()) return rep.valeur.trim();
  if (typeof rep.valeur === 'number' && Number.isFinite(rep.valeur)) return String(rep.valeur);
  return undefined;
}

function getQuantityByProduct(
  reponses: SpQuestionReponse[],
  produitNom?: string,
  produitId?: string,
): string | undefined {
  const candidates = [produitId, produitNom]
    .filter((value): value is string => !!value?.trim())
    .map((value) => value.trim());
  if (candidates.length === 0) return undefined;

  const matches = new Set<string>();
  for (const reponse of reponses) {
    if (!reponse.question_id.startsWith('quantite_')) continue;
    const asMap = parseJsonRecord(reponse.valeur);
    if (!asMap) continue;
    for (const key of candidates) {
      const quantity = asMap[key];
      if (quantity && quantity.trim()) matches.add(quantity.trim());
    }
  }

  return matches.size === 1 ? Array.from(matches)[0] : undefined;
}

function formatEuro(value: number): string {
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(value);
}

function normalizeResiliationAmount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value !== 'string') return null;
  const cleaned = value
    .replace(/\s/g, '')
    .replace(/€/g, '')
    .replace(/,/g, '.')
    .replace(/[^\d.-]/g, '');
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

type SpLigneBaseRaw = Omit<SpLigneMobile, 'sp_type_ligne'>;

function buildSpLigne(raw: UnknownRecord, priceOverrides: Map<string, number>): SpLigneBaseRaw {
  const prixActuel = typeof raw._prix_actuel_raw === 'number' ? raw._prix_actuel_raw : 0;
  const overriddenPrice = getPriceOverride(
    priceOverrides,
    typeof raw.sp_produit_id === 'string' ? raw.sp_produit_id : undefined,
    typeof raw.sp_produit === 'string' ? raw.sp_produit : undefined,
  );
  const prixPropose = overriddenPrice ?? (typeof raw._prix_propose_raw === 'number' ? raw._prix_propose_raw : prixActuel);
  const economie = prixActuel - prixPropose;
  return {
    sp_nom_ligne: String(raw.sp_nom_ligne ?? ''),
    sp_numero: extractLineNumber(raw),
    sp_quantite: typeof raw.sp_quantite === 'string' && raw.sp_quantite.trim() ? raw.sp_quantite.trim() : undefined,
    sp_produit: String(raw.sp_produit ?? 'Aucun produit semblable trouvé'),
    sp_produit_id: typeof raw.sp_produit_id === 'string' ? raw.sp_produit_id : undefined,
    sp_produit_fournisseur: typeof raw.sp_produit_fournisseur === 'string' ? raw.sp_produit_fournisseur : undefined,
    sp_prix_actuel: formatEuro(prixActuel),
    sp_prix_propose: formatEuro(prixPropose),
    sp_economie: formatEuro(economie),
    sp_analyse: String(raw.sp_analyse ?? ''),
    sp_justification: String(raw.sp_justification ?? ''),
    _prix_actuel_raw: prixActuel,
    _prix_propose_raw: prixPropose,
    _economie_raw: economie,
  };
}

function buildSpMateriel(raw: UnknownRecord, priceOverrides: Map<string, number>): SpMateriel {
  const overriddenPrice = getPriceOverride(
    priceOverrides,
    typeof raw.sp_materiel_produit_id === 'string' ? raw.sp_materiel_produit_id : undefined,
    typeof raw.sp_materiel_nom === 'string' ? raw.sp_materiel_nom : undefined,
  );
  const prix = overriddenPrice ?? (typeof raw._prix_mensuel_raw === 'number' ? raw._prix_mensuel_raw : 0);
  return {
    sp_materiel_nom: String(raw.sp_materiel_nom ?? ''),
    sp_materiel_ref: typeof raw.sp_materiel_ref === 'string' ? raw.sp_materiel_ref : undefined,
    sp_materiel_quantite: typeof raw.sp_materiel_quantite === 'string' ? raw.sp_materiel_quantite : undefined,
    sp_materiel_prix_mensuel: formatEuro(prix),
    sp_materiel_duree_engagement: String(raw.sp_materiel_duree_engagement ?? ''),
    sp_materiel_commentaire: String(raw.sp_materiel_commentaire ?? ''),
    sp_materiel_produit_id: typeof raw.sp_materiel_produit_id === 'string' ? raw.sp_materiel_produit_id : undefined,
    sp_materiel_fournisseur: typeof raw.sp_materiel_fournisseur === 'string' ? raw.sp_materiel_fournisseur : undefined,
    sp_type_ligne: 'Materiel',
    _prix_mensuel_raw: prix,
  };
}

const FREE_ENTRY_MARKER = '__libre__';

function parseLibreFromRaw(raw: UnknownRecord): SpProduitLibre[] {
  const reponses = Array.isArray(raw.sp_questions_reponses)
    ? (raw.sp_questions_reponses as SpQuestionReponse[])
    : [];
  const out: SpProduitLibre[] = [];
  for (const r of reponses) {
    if (!r.question_id.startsWith('libre_')) continue;
    if (typeof r.valeur !== 'string') continue;
    try {
      const parsed = JSON.parse(r.valeur) as unknown;
      if (
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        typeof (parsed as Record<string, unknown>).label === 'string' &&
        typeof (parsed as Record<string, unknown>).prix === 'number' &&
        typeof (parsed as Record<string, unknown>).categorie === 'string'
      ) {
        out.push(parsed as SpProduitLibre);
      }
    } catch {
      /* ignore */
    }
  }
  return out;
}

function buildSpMaterielFromLibre(produit: SpProduitLibre): SpMateriel {
  return {
    sp_materiel_nom: produit.label,
    sp_materiel_prix_mensuel: `${produit.prix.toFixed(2).replace('.', ',')} €`,
    sp_materiel_duree_engagement: '',
    sp_materiel_commentaire: 'Saisie libre',
    sp_materiel_produit_id: FREE_ENTRY_MARKER,
    sp_type_ligne: 'Materiel',
    _prix_mensuel_raw: produit.prix,
  };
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
      sp_sp_description: typeof catalogueItem?.description === 'string' ? catalogueItem.description : '',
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
  if (cartLines.length === 0) return existingLines;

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

type SuggestionResult = {
  suggestions: Array<{
    ligne_actuelle: UnknownRecord;
    produit_propose_id?: string;
    produit_propose_nom: string;
    produit_propose_fournisseur?: string;
    prix_actuel: number;
    prix_propose: number;
    economie_mensuelle: number;
    justification: string;
  }>;
  synthese: {
    cout_total_actuel: number;
    cout_total_propose: number;
    economie_mensuelle: number;
    economie_annuelle: number;
    ameliorations?: string[];
  };
};

function buildSpCompletes(
  raw: UnknownRecord,
  baseResult: SuggestionResult,
  adresseFacturation: SpAdresse | undefined,
  adresseLivraison: SpAdresse | null | undefined,
  livraisonIdentique: boolean,
  wordCfg: WordConfig,
  templateQuestions: SpQuestion[],
  catalogueProduits?: CatalogueProduit[],
  spConfigLoyer?: SpConfigLoyer,
  priceOverrides: Map<string, number> = new Map(),
  fasTotal = 0,
  _spConfigMoisOfferts?: SpConfigMoisOfferts,
  spCategoriesOrder?: SpCategorie[],
  spTableProductOrders?: SpTableProductOrders,
): SuggestionsSpCompletes {
  const rawMobiles = Array.isArray(raw.sp_lignes_mobiles) ? raw.sp_lignes_mobiles as UnknownRecord[] : [];
  const rawFixes = Array.isArray(raw.sp_lignes_fixes) ? raw.sp_lignes_fixes as UnknownRecord[] : [];
  const rawInternet = Array.isArray(raw.sp_internet) ? raw.sp_internet as UnknownRecord[] : [];
  const rawMateriel = Array.isArray(raw.sp_materiel) ? raw.sp_materiel as UnknownRecord[] : [];
  const reponses = Array.isArray(raw.sp_questions_reponses)
    ? (raw.sp_questions_reponses as SpQuestionReponse[])
    : [];

  const linesByType = {
    Mobile: [] as UnknownRecord[],
    Fixe: [] as UnknownRecord[],
    Internet: [] as UnknownRecord[],
  };
  for (const suggestion of baseResult.suggestions) {
    const line = isPlainObject(suggestion.ligne_actuelle) ? suggestion.ligne_actuelle as UnknownRecord : undefined;
    if (!line) continue;
    const type = inferSuggestedLineType(line);
    if (!type) continue;
    linesByType[type].push(line);
  }
  const withFallbackSelectionData = (
    entries: UnknownRecord[],
    fallbackLines: UnknownRecord[],
  ): UnknownRecord[] => entries.map((entry, index) => {
    const fallback = fallbackLines[index] ?? {};
    return {
      ...entry,
      sp_numero: extractLineNumber(entry) ?? extractLineNumber(fallback),
      sp_quantite:
        (typeof entry.sp_quantite === 'string' && entry.sp_quantite.trim() ? entry.sp_quantite.trim() : undefined)
        ?? (typeof fallback.quantite === 'string' && fallback.quantite.trim() ? fallback.quantite.trim() : undefined)
        ?? (typeof fallback.quantite === 'number' && Number.isFinite(fallback.quantite) ? String(fallback.quantite) : undefined)
        ?? getQuantityByProduct(
          reponses,
          typeof entry.sp_produit === 'string' ? entry.sp_produit : undefined,
          typeof entry.sp_produit_id === 'string' ? entry.sp_produit_id : undefined,
        ),
    };
  });

  const rawMobilesWithNumero = withFallbackSelectionData(rawMobiles, linesByType.Mobile);
  const rawFixesWithNumero = withFallbackSelectionData(rawFixes, linesByType.Fixe);
  const rawInternetWithNumero = withFallbackSelectionData(rawInternet, linesByType.Internet);

  const sp_lignes_mobiles: SpLigneMobile[] = rawMobilesWithNumero.map((r) => ({ ...buildSpLigne(r, priceOverrides), sp_type_ligne: 'Mobile' as const }));
  const sp_lignes_fixes: SpLigneFixe[] = rawFixesWithNumero.map((r) => ({ ...buildSpLigne(r, priceOverrides), sp_type_ligne: 'Fixe' as const }));
  const sp_internet: SpInternet[] = rawInternetWithNumero.map((r) => ({ ...buildSpLigne(r, priceOverrides), sp_type_ligne: 'Internet' as const }));
  const sp_materiel: SpMateriel[] = rawMateriel.map((r) => buildSpMateriel(r, priceOverrides));

  const catalogueMap = new Map<string, CatalogueProduit>();
  if (catalogueProduits) {
    for (const p of catalogueProduits) catalogueMap.set(p.id, p);
  }

  const donneesCart = isPlainObject(raw.situation_actuelle)
    ? { situation_actuelle: raw.situation_actuelle }
    : {};

  const modeDirect = wordCfg.sp_config_mode_direct?.actif === true;
  const questionnaireCart = catalogueProduits
    ? calculateCartSummary(reponses, templateQuestions, catalogueProduits, donneesCart, undefined, undefined, wordCfg.sp_preferences_produits, modeDirect)
    : undefined;
  if (questionnaireCart && (modeDirect || templateQuestions.length > 0)) {
    const mobileCartLines = questionnaireCart.lines.filter((line) => line.type_frequence === 'mensuel' && (line.categorie === 'mobile' || line.categorie === 'maintenance'));
    const fixeCartLines = questionnaireCart.lines.filter((line) => line.type_frequence === 'mensuel' && (line.categorie === 'fixe' || line.categorie === 'copieur'));
    const internetCartLines = questionnaireCart.lines.filter((line) => line.type_frequence === 'mensuel' && (line.categorie === 'internet' || line.categorie === 'logiciel' || line.categorie === 'cloud'));
    const hasTelecomSelections = mobileCartLines.length > 0 || fixeCartLines.length > 0 || internetCartLines.length > 0;

    if (hasTelecomSelections) {
      sp_lignes_mobiles.splice(0, sp_lignes_mobiles.length, ...(mobileCartLines.length > 0 ? rebuildTelecomLinesFromQuestionnaire(sp_lignes_mobiles, mobileCartLines, 'Mobile', catalogueMap) : []));
      sp_lignes_fixes.splice(0, sp_lignes_fixes.length, ...(fixeCartLines.length > 0 ? rebuildTelecomLinesFromQuestionnaire(sp_lignes_fixes, fixeCartLines, 'Fixe', catalogueMap) : []));
      sp_internet.splice(0, sp_internet.length, ...(internetCartLines.length > 0 ? rebuildTelecomLinesFromQuestionnaire(sp_internet, internetCartLines, 'Internet', catalogueMap) : []));
    }

    // Produits non-télécom ajoutés manuellement depuis le panier (matériel / copieur / cadeau / installation)
    // → injectés dans sp_materiel pour qu'ils apparaissent aussi dans la proposition Word.
    const manualMaterielLines = questionnaireCart.lines.filter(
      (line) =>
        line.instanceId.startsWith(MANUAL_PRODUCT_PREFIX) &&
        line.type_frequence === 'unique' &&
        (line.categorie === 'equipement' || line.categorie === 'copieur' || line.categorie === 'cadeau' || line.categorie === 'installation'),
    );
    for (const line of manualMaterielLines) {
      const catItem = line.produitId ? catalogueMap.get(line.produitId) : undefined;
      const specs = mergeBureautiqueSpecs(
        catItem ? extractCatalogueBureautiqueSpecs(catItem.caracteristiques) : undefined,
        line.bureautiqueSpecs,
      );
      sp_materiel.push({
        ...toWordBureautiqueFields(specs),
        sp_materiel_nom: line.produitNom,
        sp_materiel_ref: line.numero || undefined,
        sp_materiel_description: typeof catItem?.description === 'string' ? catItem.description : '',
        sp_materiel_quantite: String(line.quantite),
        sp_materiel_prix_mensuel: formatEuro(line.prixTotal),
        sp_materiel_prix_trimestriel: formatEuro(line.prixTotal * 3),
        sp_materiel_duree_engagement: catItem?.engagement_mois ? `${catItem.engagement_mois} mois` : '',
        sp_materiel_commentaire: '',
        sp_materiel_produit_id: line.produitId,
        sp_materiel_fournisseur: catItem?.fournisseur,
        sp_type_ligne: 'Materiel',
        _prix_mensuel_raw: line.prixTotal,
      });
    }
  }

  // ── Inject saisies libres ("Autre valeur") ────────────────────────────
  const libreProduits = parseLibreFromRaw(raw);
  const libreByNom = new Map<string, SpProduitLibre>();
  for (const lp of libreProduits) {
    libreByNom.set(lp.label, lp);
    sp_materiel.push(buildSpMaterielFromLibre(lp));
  }

  const toutes = orderProductBuckets(
    { internet: sp_internet, fixe: sp_lignes_fixes, mobile: sp_lignes_mobiles },
    spCategoriesOrder,
  );
  const economieTotale = toutes.reduce((s, l) => s + l._economie_raw, 0);
  const totalActuel = toutes.reduce((s, l) => s + l._prix_actuel_raw, 0);
  const totalPropose = toutes.reduce((s, l) => s + l._prix_propose_raw, 0);

  // Quand les lignes SP n'ont pas de prix actuel (mode questionnaire pur),
  // on se rabat sur le total mensuel calculé depuis la situation actuelle SA.
  const totalActuelEffectif = totalActuel > 0 ? totalActuel : calculateSaCartSummary(donneesCart).totalMensuel;

  // ── Récurrent / Ponctuel breakdown via catalogue type_frequence ──
  // Lines (mobiles/fixes/internet) are always recurrent (monthly)
  const totalRecurrentLignes = totalPropose;

  // Material: split by type_frequence
  let totalMaterielRecurrent = 0;
  let totalMaterielPonctuel = 0;
  let totalCadeauxPonctuel = 0;
  let totalInstallationsPonctuel = 0;
  let totalAutresPonctuel = 0;
  const isBureautiqueCtx = isBureautiqueCartContext(catalogueProduits, donneesCart, questionnaireCart?.lines);
  for (const m of sp_materiel) {
    const isLibre = m.sp_materiel_produit_id === FREE_ENTRY_MARKER;
    const catalogueItem = !isLibre && m.sp_materiel_produit_id ? catalogueMap.get(m.sp_materiel_produit_id) : undefined;
    const freq = isLibre ? 'unique' : (catalogueItem?.type_frequence ?? 'mensuel');
    const copiesCost =
      catalogueItem?.categorie === 'copieur'
        ? calculateBureautiqueCopiesCost(
            {
              volume_inclus_nb: m.sp_volume_inclus_nb,
              volume_inclus_couleur: m.sp_volume_inclus_couleur,
              prix_clic_nb: m.sp_prix_clic_nb,
              prix_clic_couleur: m.sp_prix_clic_couleur,
            },
            Number(m.sp_materiel_quantite) || 1,
          )
        : 0;
    if (freq === 'unique') {
      if (catalogueItem?.categorie === 'cadeau') totalCadeauxPonctuel += m._prix_mensuel_raw;
      else if (isBureautiqueCtx) {
        if (catalogueItem?.categorie === 'copieur') totalMaterielPonctuel += m._prix_mensuel_raw + copiesCost;
        else totalInstallationsPonctuel += m._prix_mensuel_raw;
      } else if (catalogueItem?.categorie === 'installation') totalInstallationsPonctuel += m._prix_mensuel_raw;
      else if (isLibre || catalogueItem?.categorie === 'equipement' || catalogueItem?.categorie === 'copieur') totalMaterielPonctuel += m._prix_mensuel_raw + copiesCost;
      else totalAutresPonctuel += m._prix_mensuel_raw;
    } else {
      totalMaterielRecurrent += m._prix_mensuel_raw + copiesCost;
    }
  }

  const totalRecurrent = totalRecurrentLignes + totalMaterielRecurrent;
  const totalPonctuel = totalMaterielPonctuel + totalCadeauxPonctuel + totalInstallationsPonctuel + totalAutresPonctuel;

  // ── Loyer calculation ──
  // Résolution de la durée :
  //   1. Config "duree_depends_question" → réponse à la question SP désignée.
  //   2. Sinon : ancien mécanisme `raw.sp_duree_mois` (consequence renseigner_variable).
  //   3. Fallback : duree_mois_par_defaut configurée sur le template.
  let dureeMois = 0;
  if (spConfigLoyer?.duree_depends_question && spConfigLoyer.duree_question_id) {
    const targetId = spConfigLoyer.duree_question_id;
    const dureeRep = reponses.find(
      (r) => r.question_id === targetId || r.question_id.startsWith(`${targetId}__iter_`),
    );
    if (dureeRep) {
      const raw = Array.isArray(dureeRep.valeur) ? dureeRep.valeur[0] : dureeRep.valeur;
      const match = String(raw ?? '').match(/-?\d+(?:[.,]\d+)?/);
      const v = match ? Number(match[0].replace(',', '.')) : NaN;
      if (Number.isFinite(v) && v > 0) dureeMois = v;
    }
  }
  if (!dureeMois) {
    dureeMois = toNumber(raw.sp_duree_mois) ?? 0;
  }
  if (!dureeMois && spConfigLoyer?.duree_mois_par_defaut && spConfigLoyer.duree_mois_par_defaut > 0) {
    dureeMois = spConfigLoyer.duree_mois_par_defaut;
  }
  // Même durée de secours que le panier affiché dans le questionnaire.
  if (!dureeMois) dureeMois = 63;
  const dureeSpRep = reponses.find((r) => r.question_id === DUREE_SP_QUESTION_ID);
  if (dureeSpRep) {
    const v = Number(dureeSpRep.valeur);
    if (Number.isFinite(v) && v > 0) dureeMois = v;
  }
  const isBureautique = isBureautiqueCartContext(catalogueProduits, donneesCart, questionnaireCart?.lines);
  const effectiveSpConfigLoyer = isBureautique
    ? sanitizeSpConfigLoyerForSecteur(spConfigLoyer, 'bureautique')
    : spConfigLoyer;
  const baremes = effectiveSpConfigLoyer?.baremes ?? DEFAULT_CONFIG_LOYER.baremes;
  const baremeFinancement = resolveBaremeFinancement(baremes);
  const moisOfferts = isBureautique
    ? 0
    : resolveMoisOfferts(
        baremes,
        dureeMois,
        effectiveSpConfigLoyer?.widget_marge?.mode === 'automatique'
          ? reponses.filter((r) => r.question_id !== 'sp_marge_calculee' &&
              !templateQuestions.some((q) => q.affichage === 'marge' &&
                (r.question_id === q.id || r.question_id.startsWith(`${q.id}__iter_`))))
          : reponses,
        donneesCart,
        catalogueProduits,
        { modeDirect, panier: questionnaireCart?.lines },
      );
  const margeRep = reponses.find((r) => r.question_id === 'sp_marge_calculee');
  let marge = margeRep ? (Number(margeRep.valeur) || 0) : 0;
  const remiseMoisOffertManuelle = isBureautique ? null : lireRemiseMoisOffertsManuelle(reponses, effectiveSpConfigLoyer);
  const remiseMoisOffert = isBureautique ? 0 : (remiseMoisOffertManuelle ?? totalRecurrent * moisOfferts);
  // Indemnités : prioriser réponse SP, sinon raw.sp_total_indemnites
  let indemnitesNum = 0;
  const indemRep = reponses.find((r) => r.question_id === 'sp_total_indemnites');
  if (indemRep) {
    const rawIndem = Array.isArray(indemRep.valeur) ? indemRep.valeur[0] : indemRep.valeur;
    const m = String(rawIndem ?? '').match(/-?\d+(?:[.,]\d+)?/);
    indemnitesNum = m ? Number(m[0].replace(',', '.')) || 0 : 0;
  }
  if (!indemnitesNum && raw.sp_total_indemnites != null) {
    const m = String(raw.sp_total_indemnites).match(/-?\d+(?:[.,]\d+)?/);
    indemnitesNum = m ? Number(m[0].replace(',', '.')) || 0 : 0;
  }
  const composantesLoyer = {
    materiel: totalMaterielPonctuel,
    cadeaux: totalCadeauxPonctuel,
    installations: totalInstallationsPonctuel,
    fas: fasTotal,
    autres_ponctuels: totalAutresPonctuel,
    mois_offerts: remiseMoisOffert,
    indemnites: indemnitesNum,
    marge,
    annee_lissee: calculerMontantAnneeLissee(totalRecurrent, effectiveSpConfigLoyer?.multiplicateur_annee_lissee),
  };
  let baseCalculLoyer = calculerBaseLoyer({ ...composantesLoyer, marge: effectiveSpConfigLoyer?.widget_marge?.mode === 'automatique' ? 0 : marge }, effectiveSpConfigLoyer);
  const loyerManuel = effectiveSpConfigLoyer?.widget_marge?.mode === 'automatique' && effectiveSpConfigLoyer.widget_marge.loyer_modifiable
    ? lireLoyerManuel(reponses)
    : null;
  let loyer = baremeFinancement && dureeMois > 0
    ? appliquerLoyerManuel(calculerLoyer(baremeFinancement, baseCalculLoyer, dureeMois, undefined, effectiveSpConfigLoyer?.formule, moisOfferts), loyerManuel)
    : null;
  if (effectiveSpConfigLoyer?.widget_marge?.mode === 'automatique') {
    const auto = calculerMargeAuto({
      totalPonctuel,
      remiseMoisOffert,
      indemnites: indemnitesNum,
      baseLoyer: baseCalculLoyer,
      loyer,
      abonnements: { fixe: 0, mobile: 0, internet: 0, totalMensuel: totalRecurrent },
    }, effectiveSpConfigLoyer);
    if (auto.erreur) throw new MargeAutoError(auto.erreur);
    marge = auto.valeur!;
    if (effectiveSpConfigLoyer.composantes_base?.marge !== false) {
      baseCalculLoyer = calculerBaseLoyer({ ...composantesLoyer, marge }, effectiveSpConfigLoyer);
      loyer = baremeFinancement && dureeMois > 0
        ? appliquerLoyerManuel(calculerLoyer(baremeFinancement, baseCalculLoyer, dureeMois, undefined, effectiveSpConfigLoyer.formule, moisOfferts), loyerManuel)
        : null;
    }
  }
  // Montant SP mensuel effectif : loyer et/ou abonnements selon `mode_total_mensuel`.
  const totalProposeEffectif = resolveTotalMensuelFinal(totalPropose, loyer?.loyer_mensuel, effectiveSpConfigLoyer?.mode_total_mensuel);
  const economieTotaleEffectif = totalActuel > 0 ? economieTotale : totalActuelEffectif - totalProposeEffectif;

  const remiseBreakdown = buildRemiseBreakdown(toutes, catalogueMap);

  const result: SuggestionsSpCompletes = {
    ...baseResult,
    sp_fournisseur_propose: typeof raw.sp_fournisseur_propose === 'string' ? raw.sp_fournisseur_propose : undefined,
    sp_adresse_facturation: adresseFacturation,
    sp_adresse_livraison: livraisonIdentique ? undefined : adresseLivraison,
    sp_livraison_identique: livraisonIdentique,
    sp_lignes_mobiles,
    sp_lignes_fixes,
    sp_internet,
    sp_materiel,
    sp_fixes_mobiles: orderProductBuckets(
      { internet: [], fixe: sp_lignes_fixes, mobile: sp_lignes_mobiles },
      spCategoriesOrder,
    ),
    sp_fixes_mobiles_internet: toutes,
    sp_toutes_lignes: toutes,
    sp_tout: [...toutes, ...sp_materiel],
    sp_economie_mensuelle: economieTotaleEffectif > 0 ? formatEuro(economieTotaleEffectif) : '',
    sp_economie_trimestrielle: economieTotaleEffectif > 0 ? formatEuro(economieTotaleEffectif * 3) : '',
    sp_economie_annuelle: economieTotaleEffectif > 0 ? formatEuro(economieTotaleEffectif * 12) : '',
    sp_total_actuel: formatEuro(totalActuelEffectif),
    sp_total_actuel_trimestriel: formatEuro(totalActuelEffectif * 3),
    sp_total_propose: formatEuro(totalPropose),
    sp_total_propose_trimestriel: formatEuro(totalPropose * 3),
    sp_ameliorations: typeof raw.sp_ameliorations === 'string' ? raw.sp_ameliorations : '',
    sp_nb_lignes: String(toutes.length),
    sp_est_economie: economieTotaleEffectif > 0 ? 'Oui' : 'Non',
    sp_taux_economie_pct: totalActuelEffectif > 0 ? Math.round((economieTotaleEffectif / totalActuelEffectif) * 100 * 10) / 10 : 0,
    // Récurrent / Ponctuel
    sp_total_recurrent: formatEuro(totalRecurrent),
    sp_total_recurrent_trimestriel: formatEuro(totalRecurrent * 3),
    sp_total_ponctuel: formatEuro(totalPonctuel),
    sp_total_mensuel_final: formatEuro(totalProposeEffectif),
    sp_total_mensuel_final_trimestriel: formatEuro(totalProposeEffectif * 3),
    sp_total_trimestriel_final: formatEuro(totalProposeEffectif * 3),
    sp_remise_mois_offert: isBureautique
      ? undefined
      : (remiseMoisOffert > 0 || remiseMoisOffertManuelle != null ? formatEuro(remiseMoisOffert) : undefined),
    // Remises produits par catégorie (issues des tarifs remisés du catalogue)
    sp_total_remise: remiseBreakdown.total > 0.005 ? formatEuro(-remiseBreakdown.total) : undefined,
    sp_remise_fixe: remiseBreakdown.fixe > 0.005 ? formatEuro(-remiseBreakdown.fixe) : undefined,
    sp_remise_mobile: remiseBreakdown.mobile > 0.005 ? formatEuro(-remiseBreakdown.mobile) : undefined,
    sp_remise_abonnement: (remiseBreakdown.fixe + remiseBreakdown.mobile) > 0.005 ? formatEuro(-(remiseBreakdown.fixe + remiseBreakdown.mobile)) : undefined,
    sp_remise_internet: remiseBreakdown.internet > 0.005 ? formatEuro(-remiseBreakdown.internet) : undefined,
    sp_fas_total: fasTotal > 0 ? formatEuro(fasTotal) : undefined,
    // Loyer
    ...(loyer ? {
      sp_loyer_mensuel: formatEuro(loyer.loyer_mensuel),
      sp_loyer_trimestriel: formatEuro(loyer.loyer_trimestriel),
      sp_marge: formatEuro(loyer.marge_appliquee),
      sp_duree_mois: loyer.duree_mois,
      sp_trimestres: loyer.trimestres,
      sp_mois_offerts: isBureautique ? undefined : loyer.mois_offerts,
    } : {}),
  };

  if (wordCfg.spTableauxFusionnes) {
    for (const fusion of wordCfg.spTableauxFusionnes) {
      const items: unknown[] = [];
      const map: Record<string, unknown[]> = {
        mobiles: sp_lignes_mobiles,
        fixes: sp_lignes_fixes,
        internet: sp_internet,
        materiel: sp_materiel,
      };
      for (const cat of fusion.categories) {
        items.push(...(map[cat] ?? []));
      }
      result[fusion.id] = items;
    }
  }

  // ── Lot 4: Tables filtrées ─────────────────────────────────────────────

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

  // Helper: convert a ligne (mobile/fixe/internet) to SpSituationProposeeLigne
  const toSituationLigne = (l: SpLigneMobile | SpLigneFixe | SpInternet): SpSituationProposeeLigne => {
    const catItem = findCatalogueMensuelProduit(catalogueMap, l.sp_produit_id, l.sp_produit);
    const catSpecs = catItem ? toWordBureautiqueFields(extractCatalogueBureautiqueSpecs(catItem.caracteristiques)) : {};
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
      sp_sp_type: l.sp_type_ligne,
      sp_sp_nom: l.sp_nom_ligne,
      sp_sp_numero: l.sp_numero,
      sp_sp_quantite: l.sp_quantite,
      sp_sp_produit: l.sp_produit,
      sp_sp_description: catItem?.description ?? '',
      sp_sp_fournisseur: l.sp_produit_fournisseur,
      sp_sp_prix_actuel: l.sp_prix_actuel,
      sp_sp_prix_actuel_trimestriel: l.sp_prix_actuel_trimestriel ?? formatEuro(l._prix_actuel_raw * 3),
      sp_sp_prix_propose: l.sp_prix_propose,
      sp_sp_prix_propose_trimestriel: l.sp_prix_propose_trimestriel ?? formatEuro(l._prix_propose_raw * 3),
      sp_sp_prix_avant_remise_operateur: formatEuro(prixUnitaireAvantRemise(l)),
      sp_sp_prix_total_avant_remise_operateur: formatEuro(prixTotalAvantRemise(l)),
      prix_total: formatEuro(l._prix_propose_raw),
      sp_sp_economie: l.sp_economie,
      sp_sp_economie_trimestrielle: l.sp_economie_trimestrielle ?? formatEuro(l._economie_raw * 3),
      sp_sp_analyse: l.sp_analyse,
      _prix_raw: l._prix_propose_raw,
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

  // sp_situation_proposee_forfaits: mobiles + fixes + internet
  const situationForfaitsLines = orderProductsByPreference(
    toutes,
    getTableProductOrder(spTableProductOrders, 'sp_situation_proposee_forfaits'),
    (line) => line.sp_produit_id,
  );
  result.sp_situation_proposee_forfaits = situationForfaitsLines.map(toSituationLigne);
  result.sp_situation_proposee_forfaits_sans_remise = buildForfaitsSansRemiseTable(toutes, catalogueMap);
  const isCopieurMateriel = (m: SpMateriel): boolean => {
    const cat = m.sp_materiel_produit_id ? catalogueMap.get(m.sp_materiel_produit_id) : undefined;
    return cat?.categorie === 'copieur';
  };
  const sp_materiel_copieurs_only = isBureautique
    ? sp_materiel.filter(isCopieurMateriel)
    : sp_materiel;
  const sp_options_materiel = isBureautique
    ? sp_materiel.filter((m) => {
        const cat = m.sp_materiel_produit_id ? catalogueMap.get(m.sp_materiel_produit_id) : undefined;
        return cat?.categorie !== 'copieur' && cat?.categorie !== 'cadeau';
      })
    : [];
  if (isBureautique) {
    result.sp_materiel = sp_materiel_copieurs_only;
  }
  result.sp_materiels_bureautique = orderProductsByPreference(
    [
      ...sp_materiel_copieurs_only,
      ...sp_lignes_fixes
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
  );
  result.sp_maintenance_clics = orderProductsByPreference(
    sp_lignes_mobiles,
    getTableProductOrder(spTableProductOrders, 'sp_maintenance_clics'),
    (line) => line.sp_produit_id,
  ).map(toSituationLigne);
  result.sp_options_bureautique = orderProductsByPreference(
    [
      ...sp_options_materiel.map((m) => ({
        ...toSituationMateriel(m),
        _order_id: m.sp_materiel_produit_id,
      })),
      ...sp_internet.map((l) => ({
        ...toSituationLigne(l),
        _order_id: l.sp_produit_id,
      })),
    ],
    getTableProductOrder(spTableProductOrders, 'sp_options_bureautique'),
    (line) => line._order_id,
  ).map(({ _order_id: _unused, ...rest }) => rest);

  // sp_situation_proposee_complet: tout (forfaits + matériel)
  const situationCompletLines = orderProductsByPreference(
    [...toutes, ...sp_materiel],
    getTableProductOrder(spTableProductOrders, 'sp_situation_proposee_complet'),
    (line) => 'sp_materiel_nom' in line ? line.sp_materiel_produit_id : line.sp_produit_id,
  );
  result.sp_situation_proposee_complet = situationCompletLines.map((line) =>
    'sp_materiel_nom' in line ? toSituationMateriel(line) : toSituationLigne(line)
  );

  // sp_materiel_detail: matériel enrichi avec infos catalogue (hors cadeaux — ceux-ci vont dans sp_cadeaux_table)
  const materielDetailLines = orderProductsByPreference(
    sp_materiel.filter((m) => {
      if (m.sp_materiel_produit_id === FREE_ENTRY_MARKER) return true;
      const cat = m.sp_materiel_produit_id ? catalogueMap.get(m.sp_materiel_produit_id) : undefined;
      return cat?.categorie !== 'cadeau';
    }),
    getTableProductOrder(spTableProductOrders, 'sp_materiel_detail'),
    (line) => line.sp_materiel_produit_id,
  );
  result.sp_materiel_detail = materielDetailLines
    .map((m): SpMaterielDetail => {
    const isLibre = m.sp_materiel_produit_id === FREE_ENTRY_MARKER;
    const cat = !isLibre && m.sp_materiel_produit_id ? catalogueMap.get(m.sp_materiel_produit_id) : undefined;
    const freq = isLibre ? 'unique' : (cat?.type_frequence ?? 'mensuel');
    const imageUrl = !isLibre && typeof cat?.image_url === 'string' ? cat.image_url : undefined;
    const description = !isLibre && typeof cat?.description === 'string' ? cat.description : '';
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
      sp_matd_nom: m.sp_materiel_nom,
      sp_matd_ref: m.sp_materiel_ref,
      sp_matd_fournisseur: m.sp_materiel_fournisseur,
      sp_matd_quantite: m.sp_materiel_quantite ?? '1',
      sp_matd_prix_ht: m.sp_materiel_prix_mensuel,
      sp_matd_prix_trimestriel_ht: m.sp_materiel_prix_trimestriel ?? formatEuro(m._prix_mensuel_raw * 3),
      sp_matd_description: m.sp_materiel_description ?? description,
      sp_matd_frequence: freq === 'unique' ? 'Achat unique' : 'Mensuel',
      sp_matd_image_url: imageUrl,
      sp_mat_image_url: imageUrl,
      _prix_raw: m._prix_mensuel_raw,
    };
  });

  // sp_bdc_operateur_table: forfaits (mobile/fixe) filtrés par destinations.bdc_operateur
  const filteredBdcOperateurLines = orderProductBuckets(
    { internet: [], fixe: sp_lignes_fixes, mobile: sp_lignes_mobiles },
    spCategoriesOrder,
  ).filter((l) => {
    if (!l.sp_produit_id) return true; // pas de ref catalogue → inclure par défaut
    const cat = catalogueMap.get(l.sp_produit_id);
    return cat?.destinations?.bdc_operateur !== false;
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

  // sp_bdc_internet_table: internet filtré par destinations.bdc_operateur
  const bdcInternetLines = orderProductsByPreference(
    sp_internet.filter((l) => {
      if (!l.sp_produit_id) return true;
      const cat = catalogueMap.get(l.sp_produit_id);
      return cat?.destinations?.bdc_operateur !== false;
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

  // sp_bdc_materiel_table: matériel filtré par destinations.bdc_materiel
  const bdcMaterielLines = orderProductsByPreference(
    sp_materiel.filter((m) => {
      if (!m.sp_materiel_produit_id) return true;
      if (m.sp_materiel_produit_id === FREE_ENTRY_MARKER) return true;
      const cat = catalogueMap.get(m.sp_materiel_produit_id);
      return cat?.destinations?.bdc_materiel !== false;
    }),
    getTableProductOrder(spTableProductOrders, 'sp_bdc_materiel_table'),
    (line) => line.sp_materiel_produit_id,
  );
  const sp_bdc_materiel_table: SpBdcMaterielLigne[] = bdcMaterielLines
    .map((m): SpBdcMaterielLigne => {
      const isLibre = m.sp_materiel_produit_id === FREE_ENTRY_MARKER;
      const cat = !isLibre && m.sp_materiel_produit_id ? catalogueMap.get(m.sp_materiel_produit_id) : undefined;
      const freq = isLibre ? 'unique' : (cat?.type_frequence ?? 'mensuel');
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

  // sp_cadeaux_table: produits avec categorie === 'cadeau' (ajoutés via sp_materiel)
  const sp_cadeaux_table: SpCadeauLigne[] = sp_materiel
    .filter((m) => {
      if (m.sp_materiel_produit_id === FREE_ENTRY_MARKER) {
        return libreByNom.get(m.sp_materiel_nom)?.categorie === 'cadeau';
      }
      if (!m.sp_materiel_produit_id) return false;
      const cat = catalogueMap.get(m.sp_materiel_produit_id);
      return cat?.categorie === 'cadeau';
    })
    .map((m): SpCadeauLigne => ({
      sp_cadeau_nom: m.sp_materiel_nom,
      sp_cadeau_ref: m.sp_materiel_ref,
      sp_cadeau_quantite: '1',
      sp_cadeau_valeur_ht: m.sp_materiel_prix_mensuel,
      _valeur_raw: m._prix_mensuel_raw,
      _libre: m.sp_materiel_produit_id === FREE_ENTRY_MARKER,
    }));

  result.sp_bdc_operateur_table = sp_bdc_operateur_table;
  result.sp_bdc_operateur_numeros_table = sp_bdc_operateur_numeros_table;
  result.sp_bdc_internet_table = sp_bdc_internet_table;
  result.sp_bdc_materiel_table = sp_bdc_materiel_table;
  result.sp_cadeaux_table = sp_cadeaux_table;

  // ── Lot 4: Variables simples ────────────────────────────────────────────

  // sp_date_limite_souscription : désormais variable Word dynamique résolue au
  // rendu (date de création de la proposition [+ N jours]), cf. lib/generators/dynamic-vars.

  // sp_duree_trimestres: même valeur que sp_trimestres mais formatée en chaîne
  if (loyer) {
    result.sp_duree_trimestres = String(loyer.trimestres);
  }

  // Totaux des tables filtrées
  const totalForfaits = toutes.reduce((s, l) => s + l._prix_propose_raw, 0);
  const totalForfaitsAvantRemise = toutes.reduce((s, l) => s + prixTotalAvantRemise(l), 0);
  const totalMaterielHt = sp_materiel.reduce((s, m) => s + m._prix_mensuel_raw, 0);
  const totalBdcOp = sp_bdc_operateur_table.reduce((s, l) => s + l._prix_mensuel_raw, 0);
  const totalBdcInt = sp_bdc_internet_table.reduce((s, l) => s + l._prix_mensuel_raw, 0);
  const totalBdcMat = sp_bdc_materiel_table.reduce((s, l) => s + l._prix_raw, 0);
  const totalCadeaux = sp_cadeaux_table.reduce((s, l) => s + l._valeur_raw, 0);

  result.sp_total_forfaits_mensuel_ht = formatEuro(totalForfaits);
  result.sp_total_forfaits_mensuel_ht_avant_remise_operateur = formatEuro(totalForfaitsAvantRemise);
  result.sp_total_materiel_ht = formatEuro(totalMaterielHt);
  result.sp_total_bdc_operateur_ht = formatEuro(totalBdcOp);
  result.sp_total_bdc_internet_ht = formatEuro(totalBdcInt);
  result.sp_total_bdc_materiel_ht = formatEuro(totalBdcMat);
  result.sp_total_cadeaux_ht = formatEuro(totalCadeaux);
  result.sp_total_complet = formatEuro(totalForfaits + totalMaterielHt);

  return result;
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const ctx = await resolveOrgContext(supabase, user);
    if (!ctx) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const {
      catalogue,
      preferences,
      proposition_id,
      sp_questions_reponses,
      force_regenerate,
      sp_fas_total,
    } = body ?? {};
    let situation_actuelle = body?.situation_actuelle;

    if (typeof proposition_id === 'string' && proposition_id.length > 0 && await propositionSecteurBlocked(ctx, proposition_id)) {
      return NextResponse.json({ error: SECTEUR_FORBIDDEN_MESSAGE }, { status: 403 });
    }

    const adresse_facturation: SpAdresse | undefined = isPlainObject(preferences) && isPlainObject(preferences.adresse_facturation) ? preferences.adresse_facturation as unknown as SpAdresse : undefined;
    const adresse_livraison: SpAdresse | null | undefined = isPlainObject(preferences) ? (isPlainObject(preferences.adresse_livraison) ? preferences.adresse_livraison as unknown as SpAdresse : null) : undefined;
    const livraison_identique: boolean = isPlainObject(preferences) && preferences.livraison_identique === true;
    const spReponses: SpQuestionReponse[] = Array.isArray(sp_questions_reponses) ? sp_questions_reponses as SpQuestionReponse[] : [];

    if (typeof proposition_id === 'string' && proposition_id.length > 0) {
      const { data: proposition, error: propError } = await scopePropositionsQuery(
        supabase
          .from('propositions')
          .select('id, suggestions_sp_completes, extracted_data, filled_data')
          .eq('id', proposition_id),
        ctx
      ).single();

      if (propError || !proposition) {
        return NextResponse.json({ error: 'Proposition introuvable' }, { status: 404 });
      }

      if (requiresSaConfirmation({ ...proposition.extracted_data, ...proposition.filled_data })) {
        return NextResponse.json({ error: 'Veuillez valider et confirmer la SA avant de préparer la SP.' }, { status: 409 });
      }
      if (isSaConfirmed(proposition.filled_data)) {
        situation_actuelle = { ...proposition.extracted_data, ...proposition.filled_data };
      }

      if (proposition.suggestions_sp_completes && !force_regenerate) {
        return NextResponse.json(proposition.suggestions_sp_completes);
      }
    }

    if (!Array.isArray(catalogue)) {
      return NextResponse.json({ error: 'catalogue invalide' }, { status: 400 });
    }

    const priceOverrides = buildPriceOverridesMap(spReponses);
    let spCategoriesOrder: SpCategorie[] | undefined;

    const rawResult: UnknownRecord = {
      sp_lignes_mobiles: [],
      sp_lignes_fixes: [],
      sp_internet: [],
      sp_materiel: [],
      sp_questions_reponses: spReponses,
    };

    const emptyBaseResult: SuggestionResult = {
      suggestions: [],
      synthese: {
        cout_total_actuel: 0,
        cout_total_propose: 0,
        economie_mensuelle: 0,
        economie_annuelle: 0,
      },
    };

    let wordCfg: WordConfig = { formatVariables: '', fieldMappings: {} };
    let templateQuestions: SpQuestion[] = [];
    let resiliationConfig: SpConfigResiliation | undefined;
    let propositionCreatedAt: string | undefined;
    let isExcelTemplate = false;
    let existingFilledData: UnknownRecord = {};
    if (typeof proposition_id === 'string' && proposition_id.length > 0) {
      const { data: prop } = await scopePropositionsQuery(
        supabase
          .from('propositions')
          .select('template_id, created_at, filled_data')
          .eq('id', proposition_id),
        ctx
      ).single();
      propositionCreatedAt = typeof prop?.created_at === 'string' ? prop.created_at : undefined;
      existingFilledData = isPlainObject(prop?.filled_data) ? prop.filled_data : {};
      if (prop?.template_id) {
        const [{ data: tmpl }, { data: org }] = await Promise.all([
          supabase
            .from('proposition_templates')
            .select('file_config, file_type, secteur')
            .eq('id', prop.template_id)
            .single(),
          createServiceClient().from('organizations')
            .select('preferences, sp_questions')
            .eq('id', ctx.organizationId)
            .single(),
        ]);
        isExcelTemplate = tmpl?.file_type === 'excel';
        if (isPlainObject(tmpl?.file_config)) {
          wordCfg = tmpl.file_config as unknown as WordConfig;
        }
        if (Array.isArray(org?.sp_questions)) {
          templateQuestions = (org.sp_questions as SpQuestion[])
            .filter((question) => question.template_id === prop.template_id);
        }
        const orgPreferences = isPlainObject(org?.preferences)
          ? (org.preferences as UnknownRecord)
          : undefined;
        resiliationConfig = wordCfg.sp_config_resiliation
          ?? (orgPreferences?.sp_config_resiliation as SpConfigResiliation | undefined);
        const orderCandidate = tmpl?.secteur === 'bureautique'
          ? (orgPreferences?.sp_categories_order_bureautique ?? orgPreferences?.sp_categories_order)
          : orgPreferences?.sp_categories_order;
        if (Array.isArray(orderCandidate)) {
          spCategoriesOrder = orderCandidate as SpCategorie[];
        }
      }
    }

    // Load loyer config: template file_config first, org preferences as fallback
    let spConfigLoyer: SpConfigLoyer | undefined;
    let spConfigMoisOfferts: SpConfigMoisOfferts | undefined;

    const tmplCfg = wordCfg as WordConfig;
    if (Array.isArray(tmplCfg.sp_config_loyer?.baremes) && tmplCfg.sp_config_loyer.baremes.length > 0) {
      spConfigLoyer = tmplCfg.sp_config_loyer;
    }

    if (!spConfigLoyer) {
      const { data: orgData } = await createServiceClient().from('organizations')
        .select('preferences')
        .eq('id', ctx.organizationId)
        .single();
      const orgCfg = isPlainObject(orgData?.preferences)
        ? (orgData.preferences as UnknownRecord).sp_config_loyer
        : undefined;
      if (isPlainObject(orgCfg)) {
        const cfg = orgCfg as UnknownRecord;
        if (Array.isArray(cfg.baremes) && (cfg.baremes as unknown[]).length > 0) {
          spConfigLoyer = cfg as unknown as SpConfigLoyer;
        } else if (Array.isArray(cfg.taux_durees)) {
          spConfigLoyer = {
            baremes: [{
              id: 'migrated',
              nom: 'Barème migré',
              ordre: 0,
              taux_durees: cfg.taux_durees as SpTauxDuree[],
            }],
          };
        }
      }
    }

    if (!spConfigMoisOfferts) {
      const { data: orgData } = await createServiceClient().from('organizations')
        .select('preferences')
        .eq('id', ctx.organizationId)
        .single();
      const orgMoisOffertsCfg = isPlainObject(orgData?.preferences)
        ? (orgData.preferences as UnknownRecord).sp_config_mois_offerts
        : undefined;
      if (isPlainObject(orgMoisOffertsCfg) && Array.isArray(orgMoisOffertsCfg.categories_inclues)) {
        spConfigMoisOfferts = orgMoisOffertsCfg as unknown as SpConfigMoisOfferts;
      }
    }

    const questionVariableValues = templateQuestions.length > 0
      ? collectQuestionVariableValues(templateQuestions, spReponses)
      : {};
    const resiliationEstimation = estimateResiliationFromSA(
      isPlainObject(situation_actuelle) && isPlainObject(situation_actuelle.situation_actuelle)
        ? situation_actuelle
        : { situation_actuelle },
      resiliationConfig,
      propositionCreatedAt,
    );
    const directIndemRep = spReponses.find((r) => r.question_id === 'sp_total_indemnites');
    const montantIndemnites =
      normalizeResiliationAmount(directIndemRep?.valeur ?? questionVariableValues.sp_total_indemnites)
      ?? resiliationEstimation.montant_source
      ?? resiliationEstimation.montant_estime;

    const donneesForCart =
      isPlainObject(situation_actuelle) && isPlainObject(situation_actuelle.situation_actuelle)
        ? situation_actuelle
        : { situation_actuelle };

    const buildRaw = {
      ...rawResult,
      ...questionVariableValues,
      sp_questions_reponses: spReponses,
      situation_actuelle: donneesForCart.situation_actuelle,
    };

    const suggestionsSpCompletes = buildSpCompletes(
      buildRaw,
      emptyBaseResult,
      adresse_facturation,
      adresse_livraison,
      livraison_identique,
      wordCfg,
      templateQuestions,
      catalogue as CatalogueProduit[],
      spConfigLoyer,
      priceOverrides,
      typeof sp_fas_total === 'number' && sp_fas_total > 0 ? sp_fas_total : 0,
      spConfigMoisOfferts,
      spCategoriesOrder,
      wordCfg.sp_table_product_orders,
    );

    if (montantIndemnites !== null) {
      suggestionsSpCompletes.sp_total_indemnites = formatEuro(montantIndemnites);
    }
    suggestionsSpCompletes.sp_indemnites_calcul = resiliationEstimation;

    if (typeof proposition_id === 'string' && proposition_id.length > 0) {
      const updatePayload: UnknownRecord = { suggestions_sp_completes: suggestionsSpCompletes };
      // Excel previews and exports read filled_data, including edits made in
      // the SA widget during a simulation. Word keeps its existing save path.
      if (isExcelTemplate && isPlainObject(donneesForCart.situation_actuelle)) {
        updatePayload.filled_data = { ...existingFilledData, ...donneesForCart };
      }
      if (spReponses.length > 0) {
        updatePayload.sp_reponses = spReponses;
      }
      const { error: updateError } = await scopePropositionsQuery(
        supabase.from('propositions').update(updatePayload).eq('id', proposition_id),
        ctx
      );

      if (updateError) {
        console.error('Erreur sauvegarde suggestions:', updateError);
      }
    }

    return NextResponse.json(suggestionsSpCompletes);
  } catch (error) {
    if (error instanceof MargeAutoError) {
      return NextResponse.json({ error: error.message }, { status: 422 });
    }
    console.error('Erreur génération suggestions:', error);
    return NextResponse.json({ error: 'Erreur génération suggestions' }, { status: 500 });
  }
}
