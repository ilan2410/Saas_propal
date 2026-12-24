import { buildSpWordData } from './sp-word-data';
import {
  isPlainObject,
  flattenForDocx,
  buildSaWordData,
  buildEntrepriseWordData,
  type UnknownRecord,
  type EntrepriseOrgFields,
} from './word-data-utils';
import { normalizePhoneNumber } from '@/lib/utils/formatting';
import { spAddressToClient } from '@/lib/sp/questionVariables';
import { withTableTotals } from './table-row-total';
import type { SpBudgetSource } from './sp-budget-tables';
import type { SaOrderItem, SaRemisesMode, SpOrderItem, SpRemisesMode, SuggestionsSpCompletes, WordConfig } from '@/types';

export interface GenerateOptions {
  document_name?: string;
  variant_name?: string;
  template: {
    id: string;
    file_type: 'excel' | 'word' | 'pdf';
    file_url: string;
    file_config: unknown;
    champs_actifs: string[];
    secteur?: 'telephonie' | 'bureautique';
  };
  donnees: UnknownRecord;
  organization_id: string;
  proposition_id: string;
  /** Date de création de la proposition → variables Word dynamiques {{sp_date_limite_souscription[-N]}}. */
  proposition_created_at?: string | Date | null;
  suggestions_sp_completes?: SuggestionsSpCompletes | null;
  spBudget?: SpBudgetSource;
  /** Clauses conditionnelles déjà rendues : { sp_clause_<cle>: "texte" } */
  sp_clauses_rendered?: Record<string, string>;
  /** Référence proposition calculée → variable Word {{sp_reference}} (null si non configurée). */
  sp_reference?: string | null;
  /** Référence Unique de Mandat SEPA → variable Word/Excel {{sepa_rum}}. */
  sepa_rum?: string | null;
  /** Profil Entreprise (organizations) → variables Word {{entreprise_*}}. */
  organization_profile?: EntrepriseOrgFields | null;
  /** Ordre des catégories des tableaux SA multi-catégories (préférence organisation). */
  sa_categories_order?: SaOrderItem[] | null;
  /** Affichage des remises dans les tableaux SA (préférence organisation). */
  sa_remises_mode?: SaRemisesMode | null;
  /** Ordre et affichage des remises des tableaux SP (préférences organisation). */
  sp_categories_order?: SpOrderItem[] | null;
  sp_remises_mode?: SpRemisesMode | null;
  /** Rendu destiné à la signature électronique : {{signature_client}} reçoit le marqueur DocuSeal. */
  signatureMode?: boolean;
}

/**
 * Construit le dictionnaire de données complet partagé entre la génération Word et
 * Excel : données SA extraites (aplaties), tableaux SA, variables + tableaux SP,
 * clauses conditionnelles rendues et référence proposition.
 *
 * Word y superpose ensuite son `mappedData` (issu de fieldMappings) ; Excel l'utilise
 * comme source de résolution (fallback) pour le mapping de cellules / tableaux.
 */
export function buildExcelSourceData(donnees: UnknownRecord, sp: SuggestionsSpCompletes | null): UnknownRecord {
  if (!sp?.sp_adresse_facturation) return donnees;
  const result = spAddressToClient(donnees, sp.sp_adresse_facturation);
  const client = result.client as UnknownRecord;
  for (const [key, value] of Object.entries(client)) {
    const dottedKey = `client.${key}`;
    if (Object.prototype.hasOwnProperty.call(donnees, dottedKey)) result[dottedKey] = value;
  }
  return result;
}

export function buildPropositionBaseData(options: GenerateOptions): UnknownRecord {
  const { template, donnees } = options;
  const baseData: UnknownRecord = isPlainObject(donnees) ? donnees : {};
  const fileConfig = isPlainObject(template.file_config) ? template.file_config : {};
  const wordCfg = fileConfig as unknown as WordConfig;

  // Données extraites aplaties (clés en pointillé pour le lookup / Docxtemplater).
  const flatData: UnknownRecord = {};
  flattenForDocx(baseData, flatData);

  // Tableaux SA remontés à plat (ex: lignes).
  const saData = buildSaWordData(baseData, {
    categoriesOrder: options.sa_categories_order,
    remisesMode: options.sa_remises_mode,
    secteur: template.secteur,
  });
  // Variables + tableaux SP (incluant les tableaux fusionnés configurés).
  const spCompletes = (options.suggestions_sp_completes ?? null) as SuggestionsSpCompletes | null;
  const spData = buildSpWordData(spCompletes, wordCfg.spTableauxFusionnes, options.spBudget ?? {
    modeTotalMensuel: wordCfg.sp_config_loyer?.mode_total_mensuel,
  }, {
    order: options.sp_categories_order,
    remisesMode: options.sp_remises_mode,
    productOrders: wordCfg.sp_table_product_orders,
    loyerLabel: wordCfg.sp_libelles?.loyer_mensuel?.label,
    bureautiqueLibelles: template.secteur === 'bureautique' ? wordCfg.sp_libelles ?? {} : undefined,
  });
  // Clauses conditionnelles rendues : { sp_clause_<cle>: "texte" }.
  const clausesData = options.sp_clauses_rendered ?? {};
  // Référence proposition → sp_reference (chaîne vide si non configurée) et RUM SEPA → sepa_rum.
  const referenceData: Record<string, string> = {
    sp_reference: options.sp_reference ?? '',
    sepa_rum: options.sepa_rum ?? '',
  };
  // Profil Entreprise (organizations) → variables {{entreprise_*}}, distinctes des
  // variables client (SA) et situation proposée (SP).
  const entrepriseData = buildEntrepriseWordData(options.organization_profile);

  // Contact SA (client.email / client.mobile) : si absent (IA n'a rien extrait,
  // panneau "Coordonnées client" non renseigné), on complète avec l'adresse de
  // facturation SP déjà saisie manuellement — souvent le même contact.
  if (!flatData['client.email'] && spData['Adresse_facturation_SP_email']) {
    flatData['client.email'] = spData['Adresse_facturation_SP_email'];
  }
  if (!flatData['client.mobile'] && spData['Adresse_facturation_SP_ligne_mobile']) {
    flatData['client.mobile'] = spData['Adresse_facturation_SP_ligne_mobile'];
  }
  if (typeof flatData['client.mobile'] === 'string') {
    flatData['client.mobile'] = normalizePhoneNumber(flatData['client.mobile']);
  }
  if (typeof flatData['client.fixe'] === 'string') {
    flatData['client.fixe'] = normalizePhoneNumber(flatData['client.fixe']);
  }

  // Variable simple {{client.siren}} : dérivée du SIRET (9 premiers chiffres) car
  // l'extraction range SIREN et SIRET dans client.siret. Fallback sur l'adresse
  // de facturation SP quand la SA n'a rien fourni.
  if (!flatData['client.siren']) {
    const siretSource = flatData['client.siret'] ?? spData['Adresse_facturation_SP_siret'];
    const digits = typeof siretSource === 'string' ? siretSource.replace(/\D/g, '') : '';
    if (digits.length >= 9) flatData['client.siren'] = digits.slice(0, 9);
  }

  return withTableTotals({ ...flatData, ...saData, ...spData, ...entrepriseData, ...clausesData, ...referenceData });
}
