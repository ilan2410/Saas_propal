import type { SuggestionsSpCompletes, SpAdresse, SpOrderItem, SpRemisesMode, SpTableauFusionne, SpTableProductOrders } from '@/types';
import { resolveSpOrder, sortBySpOrder, spRowCategory } from '@/lib/sp/categoryOrder';
import { formatEuro } from '@/lib/sp/calculLoyer';
import { parseExcelNumber } from './excel-values';
import { deepApplyTitleCase, multiplyMonthlyForQuarter, toTitleCase } from '@/lib/generators/word-data-utils';
import { normalizePhoneNumber } from '@/lib/utils/formatting';
import { withTableTotals } from './table-row-total';
import { buildSpBudgetTables, type SpBudgetSource } from './sp-budget-tables';

export interface SpWordDisplayOptions {
  /** Ordre SP de l'organisation (Internet, Fixe, Mobile, Matériel, Remises). */
  order?: SpOrderItem[] | null;
  /** `separees` : bloc « Remise » à sa position ; `categorie` : une remise après chaque catégorie. */
  remisesMode?: SpRemisesMode | null;
  /** Ordres produits par template : un tableau ainsi configuré garde l'ordre choisi produit par produit. */
  productOrders?: SpTableProductOrders | null;
  /** Libellé personnalisé de la ligne loyer (file_config.sp_libelles.loyer_mensuel.label). */
  loyerLabel?: string | null;
}

/** Tableaux SP qui mélangent plusieurs catégories (télécom, matériel, ligne de remise). */
const MIXED_SP_TABLES = [
  'sp_tout',
  'sp_toutes_lignes',
  'sp_fixes_mobiles_internet',
  'sp_fixes_mobiles',
  'sp_situation_proposee_forfaits',
  'sp_situation_proposee_complet',
  'sp_situation_proposee_forfaits_sans_remise',
  'sp_bdc_operateur_table',
  'sp_bdc_operateur_numeros_table',
] as const;

function amount(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value !== 'string' || !value.trim()) return 0;
  try {
    return parseExcelNumber(value);
  } catch {
    return 0;
  }
}

/**
 * Mode « avec leur catégorie » : la ligne « Remise » globale du tableau sans remise est
 * remplacée par une ligne de remise par catégorie, placée juste après celle-ci. Si le détail
 * par catégorie ne couvre pas le total (anciens dossiers), la ligne globale est conservée.
 */
function splitRemiseRow(
  rows: unknown[],
  sp: SuggestionsSpCompletes,
  order: SpOrderItem[],
): unknown[] {
  const remiseIndex = rows.findIndex((row) => spRowCategory(row) === 'remises');
  if (remiseIndex < 0) return rows;
  const remiseRow = rows[remiseIndex] as Record<string, unknown>;
  const parts: Partial<Record<SpOrderItem, { label: string; value: number }>> = {
    internet: { label: 'Remise internet', value: Math.abs(amount(sp.sp_remise_internet)) },
    fixe: { label: 'Remise fixe', value: Math.abs(amount(sp.sp_remise_fixe)) },
    mobile: { label: 'Remise mobile', value: Math.abs(amount(sp.sp_remise_mobile)) },
  };
  const total = Math.abs(amount(remiseRow._prix_raw ?? remiseRow.sp_sp_prix_propose));
  const detailTotal = Object.values(parts).reduce((sum, part) => sum + (part?.value ?? 0), 0);
  if (Math.abs(detailTotal - total) > 0.01) return rows;

  const others = rows.filter((_, index) => index !== remiseIndex);
  const out: unknown[] = [];
  for (const item of order) {
    const inCategory = others.filter((row) => spRowCategory(row) === item);
    out.push(...inCategory);
    const part = parts[item];
    if (part && part.value > 0.005) {
      out.push({
        ...remiseRow,
        sp_sp_nom: part.label,
        sp_sp_produit: part.label,
        sp_sp_prix_propose: formatEuro(-part.value),
        _prix_raw: -part.value,
      });
    }
  }
  out.push(...others.filter((row) => !order.includes(spRowCategory(row))));
  return out;
}

function sanitizeLineNumber(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';

  const firstDigitIndex = trimmed.search(/\d/);
  if (firstDigitIndex < 0) return '';

  const digitCount = trimmed.replace(/\D/g, '').length;
  if (digitCount < 8) return '';

  const withoutLeadingText = trimmed.slice(firstDigitIndex);
  const withoutParentheses = withoutLeadingText.replace(/\([^)]*\)/g, ' ');
  return withoutParentheses
    .replace(/[A-Za-zÀ-ÿ]+/g, ' ')
    .replace(/\s*\/\s*/g, ' / ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeSpArrayRows(rows: unknown[]): unknown[] {
  return rows.map((row) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return row;
    const item = row as Record<string, unknown>;
    const out = { ...item };
    if ('sp_numero' in out) out.sp_numero = sanitizeLineNumber(out.sp_numero);
    if ('sp_sp_numero' in out) out.sp_sp_numero = sanitizeLineNumber(out.sp_sp_numero);
    if ('sp_bdc_op_numero' in out) out.sp_bdc_op_numero = sanitizeLineNumber(out.sp_bdc_op_numero);
    return out;
  });
}

export function buildSpWordData(
  sp: SuggestionsSpCompletes | null | undefined,
  tableauxFusionnes?: SpTableauFusionne[],
  budgetSource?: SpBudgetSource,
  display: SpWordDisplayOptions = {},
): Record<string, unknown> {
  if (!sp) return {};
  const { totalMensuel, ...budgetTables } = buildSpBudgetTables(sp, budgetSource, display);
  const order = resolveSpOrder(display.order);
  const remisesMode: SpRemisesMode = display.remisesMode === 'categorie' ? 'categorie' : 'separees';
  const orderRows = (rows: unknown[], tableId?: string): unknown[] => {
    if (tableId && Array.isArray((display.productOrders as Record<string, unknown> | null | undefined)?.[tableId])) return rows;
    const withRemises = remisesMode === 'categorie' ? splitRemiseRow(rows, sp, order) : rows;
    if (withRemises !== rows) return withRemises;
    return sortBySpOrder(rows, spRowCategory, order);
  };

  const adresseFact = sp.sp_adresse_facturation;
  // Pour la variable 1-ligne formatée, livraison = facturation si identique
  const adresseLivDisplay = sp.sp_livraison_identique ? adresseFact : sp.sp_adresse_livraison;
  // Pour les champs SP, livraison reprend la facturation lorsque les adresses sont identiques.
  const adresseLiv = sp.sp_livraison_identique ? adresseFact : sp.sp_adresse_livraison;

  const finalMensuelStr = sp.sp_total_mensuel_final || totalMensuel;
  const finalMensuelNum = amount(finalMensuelStr);
  const actNum = amount(sp.sp_total_actuel);
  const propNum = amount(sp.sp_total_propose);
  const recNum = amount(sp.sp_total_recurrent);
  const ecoNum = amount(sp.sp_economie_mensuelle);

  const data: Record<string, unknown> = {
    sp_economie_mensuelle: sp.sp_economie_mensuelle ?? '',
    sp_economie_trimestrielle:
      sp.sp_economie_trimestrielle ?? (ecoNum > 0 ? formatEuro(multiplyMonthlyForQuarter(ecoNum)) : ''),
    sp_economie_annuelle: sp.sp_economie_annuelle ?? '',
    sp_total_actuel: sp.sp_total_actuel ?? '',
    sp_total_actuel_trimestriel:
      sp.sp_total_actuel_trimestriel ?? (actNum > 0 ? formatEuro(multiplyMonthlyForQuarter(actNum)) : ''),
    sp_total_propose: sp.sp_total_propose ?? '',
    sp_total_propose_trimestriel:
      sp.sp_total_propose_trimestriel ?? (propNum > 0 ? formatEuro(multiplyMonthlyForQuarter(propNum)) : ''),
    sp_ameliorations: sp.sp_ameliorations ?? '',
    sp_nb_lignes: sp.sp_nb_lignes ?? '',
    sp_est_economie: sp.sp_est_economie ?? '',
    sp_fournisseur_propose: sp.sp_fournisseur_propose ?? '',

    sp_adresse_facturation: adresseFact ? formatAdresse(adresseFact) : '',
    sp_adresse_livraison: adresseLivDisplay ? formatAdresse(adresseLivDisplay) : '',
    sp_livraison_identique: sp.sp_livraison_identique ? 'Oui' : 'Non',

    Adresse_facturation_SP_societe:      adresseFact?.societe ?? '',
    Adresse_facturation_SP_nom:          adresseFact?.nom ?? '',
    Adresse_facturation_SP_prenom:       adresseFact?.prenom ?? '',
    Adresse_facturation_SP_fonction:     adresseFact?.fonction ?? '',
    Adresse_facturation_SP_adresse:      adresseFact?.adresse ?? '',
    Adresse_facturation_SP_cp:           adresseFact?.code_postal ?? '',
    Adresse_facturation_SP_ville:        adresseFact?.ville ?? '',
    Adresse_facturation_SP_contact:      adresseFact?.contact ?? [adresseFact?.nom, adresseFact?.prenom].filter(Boolean).join(' '),
    Adresse_facturation_SP_ligne_fixe:   normalizePhoneNumber(adresseFact?.ligne_fixe ?? ''),
    Adresse_facturation_SP_ligne_mobile: normalizePhoneNumber(adresseFact?.ligne_mobile ?? ''),
    Adresse_facturation_SP_email:        adresseFact?.email ?? '',
    Adresse_facturation_SP_siret:        adresseFact?.siret ?? '',

    Adresse_livraison_SP_societe:        adresseLiv?.societe ?? '',
    Adresse_livraison_SP_nom:            adresseLiv?.nom ?? '',
    Adresse_livraison_SP_prenom:         adresseLiv?.prenom ?? '',
    Adresse_livraison_SP_fonction:       adresseLiv?.fonction ?? '',
    Adresse_livraison_SP_adresse:        adresseLiv?.adresse ?? '',
    Adresse_livraison_SP_cp:             adresseLiv?.code_postal ?? '',
    Adresse_livraison_SP_ville:          adresseLiv?.ville ?? '',
    Adresse_livraison_SP_contact:        adresseLiv?.contact ?? [adresseLiv?.nom, adresseLiv?.prenom].filter(Boolean).join(' '),
    Adresse_livraison_SP_ligne_fixe:     normalizePhoneNumber(adresseLiv?.ligne_fixe ?? ''),
    Adresse_livraison_SP_ligne_mobile:   normalizePhoneNumber(adresseLiv?.ligne_mobile ?? ''),
    Adresse_livraison_SP_email:          adresseLiv?.email ?? '',
    Adresse_livraison_SP_siret:          adresseLiv?.siret ?? '',

    sp_lignes_mobiles: normalizeSpArrayRows(sp.sp_lignes_mobiles ?? []),
    sp_lignes_fixes: normalizeSpArrayRows(sp.sp_lignes_fixes ?? []),
    sp_internet: normalizeSpArrayRows(sp.sp_internet ?? []),
    sp_materiel: sp.sp_materiel ?? [],
    sp_materiels_bureautique: sp.sp_materiels_bureautique ?? sp.sp_materiel ?? [],
    sp_maintenance_clics: sp.sp_maintenance_clics ?? [],
    sp_options_bureautique: sp.sp_options_bureautique ?? [],
    sp_situation_proposee_complet: normalizeSpArrayRows(sp.sp_situation_proposee_complet ?? []),
    sp_situation_proposee_forfaits: normalizeSpArrayRows(sp.sp_situation_proposee_forfaits ?? []),
    sp_situation_proposee_forfaits_sans_remise: normalizeSpArrayRows(sp.sp_situation_proposee_forfaits_sans_remise ?? []),
    sp_materiel_detail: sp.sp_materiel_detail ?? [],
    sp_bdc_operateur_table: normalizeSpArrayRows(sp.sp_bdc_operateur_table ?? []),
    sp_bdc_operateur_numeros_table: normalizeSpArrayRows(sp.sp_bdc_operateur_numeros_table ?? []),
    sp_bdc_internet_table: sp.sp_bdc_internet_table ?? [],
    sp_bdc_materiel_table: sp.sp_bdc_materiel_table ?? [],
    sp_cadeaux_table: sp.sp_cadeaux_table ?? [],

    sp_fixes_mobiles: normalizeSpArrayRows(sp.sp_fixes_mobiles ?? []),
    sp_fixes_mobiles_internet: normalizeSpArrayRows(sp.sp_fixes_mobiles_internet ?? []),
    sp_toutes_lignes: normalizeSpArrayRows(sp.sp_toutes_lignes ?? []),
    sp_tout: sp.sp_tout ?? [],

    sp_duree_trimestres: sp.sp_duree_trimestres ?? (sp.sp_trimestres != null ? String(sp.sp_trimestres) : ''),
    sp_total_forfaits_mensuel_ht: sp.sp_total_forfaits_mensuel_ht ?? '',
    sp_total_forfaits_mensuel_ht_avant_remise_operateur: sp.sp_total_forfaits_mensuel_ht_avant_remise_operateur ?? '',
    sp_total_materiel_ht: sp.sp_total_materiel_ht ?? '',
    sp_total_bdc_operateur_ht: sp.sp_total_bdc_operateur_ht ?? '',
    sp_total_bdc_internet_ht: sp.sp_total_bdc_internet_ht ?? '',
    sp_total_bdc_materiel_ht: sp.sp_total_bdc_materiel_ht ?? '',
    sp_total_cadeaux_ht: sp.sp_total_cadeaux_ht ?? '',
    sp_total_complet: sp.sp_total_complet ?? '',

    sp_total_recurrent: sp.sp_total_recurrent ?? '',
    sp_total_recurrent_trimestriel:
      sp.sp_total_recurrent_trimestriel ?? (recNum > 0 ? formatEuro(recNum * 3) : ''),
    sp_total_mensuel_final: finalMensuelStr,
    sp_total_mensuel_final_trimestriel:
      sp.sp_total_mensuel_final_trimestriel ??
      sp.sp_loyer_trimestriel ??
      (finalMensuelNum > 0 ? formatEuro(finalMensuelNum * 3) : ''),
    sp_total_trimestriel_final:
      sp.sp_total_trimestriel_final ??
      sp.sp_total_mensuel_final_trimestriel ??
      sp.sp_loyer_trimestriel ??
      (finalMensuelNum > 0 ? formatEuro(finalMensuelNum * 3) : ''),
    sp_total_ponctuel: sp.sp_total_ponctuel ?? '',
    sp_total_indemnites: sp.sp_total_indemnites ?? '',
    sp_remise_mois_offert: sp.sp_remise_mois_offert ?? '',
    sp_total_remise: sp.sp_total_remise ?? '',
    sp_remise_fixe: sp.sp_remise_fixe ?? '',
    sp_remise_mobile: sp.sp_remise_mobile ?? '',
    sp_remise_abonnement: sp.sp_remise_abonnement ?? '',
    sp_remise_internet: sp.sp_remise_internet ?? '',
    sp_total_fas: sp.sp_total_fas ?? '',
    sp_total_installation: sp.sp_total_installation ?? '',
    sp_total_materiel_achat: sp.sp_total_materiel_achat ?? '',
    sp_fas_total: sp.sp_fas_total ?? '',

    sp_loyer_mensuel: sp.sp_loyer_mensuel ?? '',
    sp_loyer_trimestriel: sp.sp_loyer_trimestriel ?? '',
    sp_marge: sp.sp_marge ?? '',
    sp_duree_mois: sp.sp_duree_mois ?? '',
    sp_trimestres: sp.sp_trimestres ?? '',
    sp_mois_offerts: sp.sp_mois_offerts ?? '',
  };

  for (const tableId of MIXED_SP_TABLES) {
    if (Array.isArray(data[tableId])) data[tableId] = orderRows(data[tableId] as unknown[], tableId);
  }

  if (tableauxFusionnes) {
    for (const fusion of tableauxFusionnes) {
      if (sp[fusion.id] !== undefined) {
        data[fusion.id] = Array.isArray(sp[fusion.id])
          ? normalizeSpArrayRows(sp[fusion.id] as unknown[])
          : sp[fusion.id];
      } else {
        const items: unknown[] = [];
        const map: Record<string, unknown[]> = {
          mobiles: normalizeSpArrayRows(sp.sp_lignes_mobiles ?? []),
          fixes: normalizeSpArrayRows(sp.sp_lignes_fixes ?? []),
          internet: normalizeSpArrayRows(sp.sp_internet ?? []),
          materiel: sp.sp_materiel ?? [],
        };
        for (const cat of fusion.categories) {
          items.push(...(map[cat] ?? []));
        }
        data[fusion.id] = items;
      }
      if (Array.isArray(data[fusion.id])) data[fusion.id] = orderRows(data[fusion.id] as unknown[]);
    }
  }

  // Mandat SEPA : les valeurs par défaut reprennent le client (adresse de
  // facturation + SIRET). Injectées après `deepApplyTitleCase` pour ne pas
  // altérer la casse de l'IBAN/BIC (« FR76… » ne doit pas devenir « Fr76… »).
  const mandat = sp.sp_mandat_sepa;
  const siretDigits = (adresseFact?.siret ?? '').replace(/\D/g, '');
  const mandatLigneAdresse = mandat
    ? [mandat.adresse, [mandat.code_postal, mandat.ville].filter(Boolean).join(' '), mandat.pays]
        .filter(Boolean)
        .join(', ')
    : '';
  const sepaData: Record<string, unknown> = {
    sepa_titulaire: toTitleCase(
      mandat?.titulaire ??
        (adresseFact?.societe ||
          [adresseFact?.nom, adresseFact?.prenom].filter(Boolean).join(' ')),
    ),
    sepa_adresse: toTitleCase(mandat?.adresse ?? adresseFact?.adresse ?? ''),
    sepa_cp: mandat?.code_postal ?? adresseFact?.code_postal ?? '',
    sepa_ville: toTitleCase(mandat?.ville ?? adresseFact?.ville ?? ''),
    sepa_pays: toTitleCase(mandat?.pays ?? adresseFact?.pays ?? ''),
    sepa_adresse_complete: toTitleCase(mandatLigneAdresse || (adresseFact ? formatAdresse(adresseFact) : '')),
    sepa_siren: mandat?.siren ?? (siretDigits.length >= 9 ? siretDigits.slice(0, 9) : ''),
    sepa_iban: mandat?.iban ?? '',
    sepa_bic: mandat?.bic ?? '',
  };

  return withTableTotals({
    ...(deepApplyTitleCase(data) as Record<string, unknown>),
    ...budgetTables,
    ...sepaData,
  });
}

function formatAdresse(a: SpAdresse): string {
  return [a.adresse, a.complement, `${a.code_postal} ${a.ville}`, a.pays]
    .filter(Boolean)
    .join(', ');
}
