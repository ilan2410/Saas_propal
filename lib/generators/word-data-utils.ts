/**
 * Helpers partagés pour la préparation des données Word.
 * Extraits de @/lib/generators/index.ts afin d'être réutilisés par
 * l'aperçu de template (app/api/templates/preview-word).
 * Comportement identique à la génération réelle.
 */

import { buildSituationActuelleLines } from '@/lib/sp/buildExportSaSpData';
import { billableSaCartLines, calculateSaCartSummary, SA_RESIDUAL_LABEL, type SaCartLine } from '@/lib/sp/calculateSaCart';
import { DEFAULT_SA_REMISES_MODE, resolveSaCategoryOrder, sortBySaCategory, toSaCategorie } from '@/lib/sa/categoryOrder';
import type { SaCategorie, SaOrderItem, SaRemisesMode } from '@/types';
import { normalizePhoneNumber } from '@/lib/utils/formatting';
import { withTableTotals } from './table-row-total';

import { isPlainObject, type UnknownRecord } from './data-utils';
export { isPlainObject, getNestedValue, setNestedValue, findValueInData, type UnknownRecord } from './data-utils';

function pickFirstDefined(obj: UnknownRecord, keys: string[]): unknown {
  for (const key of keys) {
    const value = obj[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function pickFirstString(obj: UnknownRecord, keys: string[]): string | undefined {
  const value = pickFirstDefined(obj, keys);
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

function inferSaLineType(item: UnknownRecord, arrayKey: string): string | undefined {
  const explicitType = pickFirstString(item, ['type']);
  if (explicitType) return explicitType;
  const normalizedKey = arrayKey.toLowerCase();
  if (normalizedKey.includes('mobile')) return 'mobile';
  if (normalizedKey.includes('fixe')) return 'fixe';
  if (normalizedKey.includes('internet')) return 'internet';
  if (normalizedKey.includes('materiel') || normalizedKey.includes('location')) return 'materiel';
  return undefined;
}

function inferSaTelecomType(item: UnknownRecord, arrayKey: string): string {
  const explicit = inferSaLineType(item, arrayKey);
  if (explicit) return explicit;
  const label = normalizeText(pickFirstString(item, ['libelle', 'designation', 'forfait']) ?? '');
  if (/\b(mobile|cellulaire)\b/.test(label)) return 'mobile';
  if (/\b(internet|fibre|adsl|sdsl|ftth|ftto)\b/.test(label)) return 'internet';
  if (/\b(fixe|rtc|sda|trunk sip)\b/.test(label)) return 'fixe';
  const numero = (pickFirstString(item, ['numero_ligne', 'numero']) ?? '').replace(/\D/g, '');
  if (/^0[67]\d{8}$/.test(numero)) return 'mobile';
  if (/^0[1-5]\d{8}$/.test(numero)) return 'fixe';
  return '';
}

function looksLikeSaCommercialRow(item: UnknownRecord, arrayKey: string): boolean {
  const commercialArrays = new Set([
    'lignes',
    'lignes_mobiles',
    'lignes_fixes',
    'lignes_internet',
    'location_materiel',
    'abonnements',
    'locations',
    'charges_variables',
  ]);
  if (commercialArrays.has(arrayKey)) return true;

  return [
    'numero_ligne',
    'forfait',
    'materiel',
    'quantite',
    'tarif',
    'tarif_net_mensuel',
    'tarif_brut_mensuel',
    'loyer_net_mensuel',
    'loyer_brut_mensuel',
    'montant',
  ].some((key) => item[key] !== undefined && item[key] !== null && item[key] !== '');
}

function sanitizeNumero(rawNumero: unknown, item: UnknownRecord, arrayKey: string, designation?: string): string {
  if (typeof rawNumero !== 'string' || !rawNumero.trim()) return '';
  const numero = rawNumero.trim();
  const normalizedNumero = normalizeText(numero);
  const comparableValues = [
    designation,
    pickFirstString(item, ['forfait']),
    pickFirstString(item, ['materiel']),
    pickFirstString(item, ['libelle']),
  ]
    .filter((value): value is string => !!value)
    .map((value) => normalizeText(value));

  if (comparableValues.includes(normalizedNumero)) return '';

  const lineType = normalizeText(inferSaLineType(item, arrayKey) ?? '');
  if (lineType === 'materiel' && /[a-z]/i.test(numero)) return '';

  return numero;
}

function formatEuro(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.includes('€')) return trimmed;
    const cleaned = trimmed.replace(/\s/g, '').replace(',', '.').replace(/[^\d.\-]/g, '');
    const n = Number(cleaned);
    if (Number.isFinite(n) && cleaned !== '') {
      return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(n);
    }
    return trimmed;
  }
  return String(value ?? '');
}

function normalizeSaArrayItem(item: unknown, arrayKey: string): unknown {
  if (!isPlainObject(item)) return item;
  if (!looksLikeSaCommercialRow(item, arrayKey)) return item;

  const designation = pickFirstString(item, ['designation', 'libelle', 'forfait', 'materiel', 'libelle_contrat']) ?? '';
  const numero = sanitizeNumero(pickFirstDefined(item, ['numero_ligne', 'numero']), item, arrayKey, designation);
  const quantite = pickFirstDefined(item, ['quantite']) ?? 1;
  const tarif = pickFirstDefined(item, [
    'tarif',
    'tarif_net_mensuel',
    'tarif_brut_mensuel',
    'loyer_net_mensuel',
    'loyer_brut_mensuel',
    'prix_mensuel_ht',
    // Lignes de `situation_actuelle.charges_variables` (consommations hors
    // forfait, pénalités, frais ponctuels) : le montant réel y est porté par
    // le champ `montant`, pas `tarif` — sans ce fallback {{tarif}}/
    // {{prix_mensuel_ht}} restaient vides pour ce tableau dans Word.
    'montant',
  ]) ?? '';
  const tarifFormatted = formatEuro(tarif);

  return {
    ...item,
    ...(arrayKey === 'lignes' || arrayKey.startsWith('lignes_')
      ? { type: inferSaTelecomType(item, arrayKey) }
      : {}),
    designation,
    libelle: pickFirstString(item, ['libelle']) ?? designation,
    numero,
    numero_ligne: numero,
    quantite,
    prix_mensuel_ht: tarifFormatted,
    tarif: tarifFormatted,
  };
}

function normalizeSaArray(key: string, value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  return value.map((item) => normalizeSaArrayItem(item, key));
}

function saTelecomOperators(baseData: UnknownRecord): string[] {
  const sa = isPlainObject(baseData.situation_actuelle) ? baseData.situation_actuelle : {};
  const names = new Map<string, string>();
  const add = (name: unknown) => {
    if (typeof name !== 'string' || !name.trim()) return;
    const trimmed = name.trim();
    const key = trimmed.toLocaleLowerCase('fr-FR');
    if (!names.has(key)) names.set(key, trimmed);
  };
  if (Array.isArray(sa.operateurs)) {
    for (const operator of sa.operateurs) {
      if (!isPlainObject(operator)) continue;
      if (operator.type && String(operator.type).trim().toLowerCase() !== 'operateur_telecom') continue;
      add(operator.nom);
    }
  }
  if (!names.size) {
    for (const key of ['lignes', 'abonnements', 'lignes_mobiles', 'lignes_fixes']) {
      for (const source of [sa, baseData]) {
        const rows = source[key];
        if (!Array.isArray(rows)) continue;
        for (const row of rows) if (isPlainObject(row)) add(row.operateur);
      }
    }
  }
  return [...names.values()];
}

function buildSaTelephoneLines(baseData: UnknownRecord): UnknownRecord[] {
  const sa = isPlainObject(baseData.situation_actuelle) ? baseData.situation_actuelle : {};
  const operators = saTelecomOperators(baseData);
  const sources: Array<{ key: string; rows: unknown[] }> = [
    { key: 'lignes_mobiles', rows: Array.isArray(baseData.lignes_mobiles) ? baseData.lignes_mobiles : [] },
    { key: 'lignes_fixes', rows: Array.isArray(baseData.lignes_fixes) ? baseData.lignes_fixes : [] },
    { key: 'lignes', rows: Array.isArray(sa.lignes) ? sa.lignes : [] },
    { key: 'lignes_mobiles', rows: Array.isArray(sa.lignes_mobiles) ? sa.lignes_mobiles : [] },
    { key: 'lignes_fixes', rows: Array.isArray(sa.lignes_fixes) ? sa.lignes_fixes : [] },
    { key: 'lignes', rows: Array.isArray(baseData.lignes) ? baseData.lignes : [] },
  ];
  const seen = new Set<string>();
  const lines: UnknownRecord[] = [];
  const operatorsByNumber = new Map<string, string>();
  for (const { rows } of sources) {
    for (const row of rows) {
      if (!isPlainObject(row)) continue;
      const number = (pickFirstString(row, ['numero_ligne', 'numero']) ?? '').replace(/\D/g, '');
      const operator = pickFirstString(row, ['operateur']);
      if (number && operator && !operatorsByNumber.has(number)) operatorsByNumber.set(number, operator);
    }
  }

  for (const source of sources) {
    for (const row of source.rows) {
      if (!isPlainObject(row)) continue;
      const rawType = normalizeText(inferSaLineType(row, source.key) ?? '');
      const type = rawType.includes('mobile') ? 'Mobile' : rawType.includes('fixe') ? 'Fixe' : '';
      if (!type) continue;
      const numero = normalizePhoneNumber(sanitizeNumero(pickFirstDefined(row, ['numero_ligne', 'numero']), row, source.key));
      if (!numero) continue;
      const dedupeKey = numero.replace(/\D/g, '') || normalizeText(numero);
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const prix = pickFirstDefined(row, [
        'tarif_net_mensuel',
        'tarif_brut_mensuel',
        'tarif',
        'prix_mensuel_ht',
      ]);
      const operator = pickFirstString(row, ['operateur'])
        ?? operatorsByNumber.get(dedupeKey)
        ?? (operators.length === 1 ? operators[0] : '');
      lines.push({
        sa_type_ligne: type,
        sa_numero: numero,
        sa_prix_mensuel_ht: formatEuro(prix),
        sa_operateur: operator,
      });
    }
  }

  return lines;
}

/** Clé de déduplication pour une ligne `{{#lignes}}` : libellé + prix affiché. */
function lineDedupeKey(designation: string, prixMensuelHt: unknown): string {
  const label = designation.toLowerCase().trim().replace(/\s+/g, ' ');
  const prix = typeof prixMensuelHt === 'string' ? prixMensuelHt.trim() : String(prixMensuelHt ?? '');
  return `${label}|${prix}`;
}

function scoreSaArray(value: unknown): number {
  if (!Array.isArray(value)) return -1;
  let score = 0;
  for (const item of value) {
    if (!isPlainObject(item)) continue;
    if (typeof item.designation === 'string' && item.designation.trim()) score += 3;
    if (typeof item.numero === 'string' && item.numero.trim()) score += 2;
    if (typeof item.numero_ligne === 'string' && item.numero_ligne.trim()) score += 2;
    if (item.quantite !== undefined && item.quantite !== null && item.quantite !== '') score += 1;
    if (item.prix_mensuel_ht !== undefined && item.prix_mensuel_ht !== null && item.prix_mensuel_ht !== '') score += 2;
    if (item.tarif !== undefined && item.tarif !== null && item.tarif !== '') score += 1;
  }
  return score;
}

/**
 * Expose les tableaux de la situation actuelle (SA) à des clés plates à la racine,
 * afin que les boucles Word à tag plat (ex: {{#lignes}}, {{#abonnements}}) les trouvent.
 *
 * Les données SA extraites imbriquent les tableaux sous `situation_actuelle`
 * (ex: situation_actuelle.lignes). Docxtemplater ne résolvant pas les sections
 * via la notation pointée de façon fiable, on remonte chaque tableau au niveau racine.
 * On préserve aussi les tableaux déjà présents à la racine.
 */
export interface SaWordDataOptions {
  /**
   * Ordre des catégories SA (préférence organisation). Sans valeur, la synthèse garde
   * l'ordre par défaut et les tableaux de lignes gardent l'ordre des données sources.
   */
  categoriesOrder?: SaOrderItem[] | null;
  /**
   * `separees` : les lignes de remise forment un bloc placé à la position « remises » de l'ordre.
   * `categorie` : chaque remise reste avec sa catégorie (dans la synthèse avec remises, juste après elle).
   */
  remisesMode?: SaRemisesMode | null;
}

/** Montant affiché négatif (« -20,00 € », « −20 »…) : ligne de remise / avoir. */
function isNegativeAmount(value: unknown): boolean {
  if (typeof value === 'number') return value < 0;
  return typeof value === 'string' && /^\s*[-−]/.test(value);
}

export function buildSaWordData(baseData: UnknownRecord, options: SaWordDataOptions = {}): UnknownRecord {
  const categoriesOrder = resolveSaCategoryOrder(options.categoriesOrder);
  const sortLines = Boolean(options.categoriesOrder && options.categoriesOrder.length > 0);
  const remisesMode: SaRemisesMode = options.remisesMode === 'categorie' ? 'categorie' : DEFAULT_SA_REMISES_MODE;
  const out: UnknownRecord = {};
  const operators = saTelecomOperators(baseData);
  out.sa_operateur_telephonique = operators.join(', ');

  const hoistArrays = (obj: unknown) => {
    if (!isPlainObject(obj)) return;
    for (const [key, val] of Object.entries(obj)) {
      if (Array.isArray(val)) {
        const normalized = normalizeSaArray(key, val);
        if (!(key in out) || scoreSaArray(normalized) > scoreSaArray(out[key])) {
          out[key] = normalized;
        }
      }
    }
  };

  // 1. Tableaux à la racine de baseData (prioritaires)
  hoistArrays(baseData);
  // 2. Tableaux imbriqués sous situation_actuelle
  hoistArrays(baseData.situation_actuelle);

  const telephoneLines = buildSaTelephoneLines(baseData);
  out.sa_lignes_telephoniques = sortLines
    ? sortBySaCategory(telephoneLines, (line) => toSaCategorie(line.sa_type_ligne), categoriesOrder)
    : telephoneLines;

  const currentLines = Array.isArray(out.lignes) ? out.lignes : [];
  const sa = isPlainObject(baseData.situation_actuelle) ? baseData.situation_actuelle : {};
  const sourceLines = [baseData, sa].flatMap((source) =>
    ['lignes', 'lignes_mobiles', 'lignes_fixes', 'lignes_internet'].flatMap((key) =>
      Array.isArray(source[key])
        ? source[key].filter(isPlainObject).map((row: UnknownRecord) => ({ row, key }))
        : []));
  const sourceAbonnements = [baseData, sa].flatMap((source) =>
    Array.isArray(source.abonnements)
      ? source.abonnements.filter(isPlainObject).map((row) => ({ row, key: 'abonnements' }))
      : []);
  const categorySources = [...sourceAbonnements, ...sourceLines];
  const typeForExportLine = (offre: string, numero: string, synthese = false): string => {
    const sources = synthese ? categorySources : sourceLines;
    const sameNumber = numero.replace(/\D/g, '');
    const byNumber = sameNumber ? sources.filter(({ row }) =>
      (pickFirstString(row, ['numero_ligne', 'numero']) ?? '').replace(/\D/g, '') === sameNumber) : [];
    const byLabel = sources.filter(({ row }) =>
      ['libelle', 'designation', 'forfait', ...(synthese ? ['libelle_contrat'] : [])].some((key) =>
        normalizeText(pickFirstString(row, [key]) ?? '') === normalizeText(offre)));
    // Le panier SA peut ordonner les abonnements autrement que les lignes extraites.
    for (const matches of synthese ? [byLabel, byNumber] : [byNumber, byLabel]) {
      const types = new Set(matches.map(({ row, key }) => {
        const type = inferSaTelecomType(row, key);
        return synthese ? normalizeText(type) : type;
      }).filter(Boolean));
      if (types.size === 1) return [...types][0];
      if (types.size > 1 && matches === byLabel) return '';
    }
    return inferSaTelecomType({ libelle: offre, numero_ligne: numero }, 'lignes');
  };
  const cartSummary = calculateSaCartSummary(baseData);
  const cartCategory = (line: SaCartLine): SaCategorie => {
    if (line.categorie !== 'abonnement' && line.categorie !== 'autre') return toSaCategorie(line.categorie);
    if (line.libelle === SA_RESIDUAL_LABEL) return 'autre';
    return toSaCategorie(normalizeText(typeForExportLine(line.libelle, line.numero ?? '', true)));
  };
  // Catégorie connue par le panier SA pour chaque ligne reconstruite (même ordre
  // que `billableSaCartLines`, cf. buildSituationActuelleLines).
  const billableLines = billableSaCartLines(cartSummary);
  const rowCategories = new Map<UnknownRecord, SaCategorie>();
  const discountRows = new Set<UnknownRecord>();
  const fallbackSaLines = buildSituationActuelleLines(baseData, 0).lines.map((line, index) => {
    const existing = isPlainObject(currentLines[index]) ? currentLines[index] : {};
    const numero = line.numero || pickFirstString(existing, ['numero', 'numero_ligne']) || '';
    const prixFormatted = formatEuro(line.prixHt);
    const row: UnknownRecord = {
      designation: line.offre,
      libelle: line.offre,
      numero,
      numero_ligne: numero,
      quantite: line.quantite,
      prix_mensuel_ht: prixFormatted,
      tarif: prixFormatted,
      type: typeForExportLine(line.offre, line.numero),
      ...(line.operateur ? { operateur: line.operateur } : {}),
    };
    if (billableLines[index]) {
      rowCategories.set(row, cartCategory(billableLines[index]));
      if (billableLines[index].montant < 0) discountRows.add(row);
    }
    return row;
  });
  if (scoreSaArray(fallbackSaLines) >= scoreSaArray(out.lignes)) {
    out.lignes = fallbackSaLines;
  }

  // Fusionne les charges variables (consommations hors forfait, pénalités,
  // frais ponctuels) directement dans le tableau {{#lignes}} — pas de
  // tableau Word séparé — avec les mêmes clés que les autres lignes SA
  // ({{designation}}, {{prix_mensuel_ht}}). N'ajoute que ce qui n'y figure
  // pas déjà (le chemin `buildSituationActuelleLines` ci-dessus peut les
  // avoir déjà incluses) et respecte le même critère d'inclusion que le
  // total SA : si le template exclut ces charges du total, elles ne sont pas
  // non plus imprimées dans le tableau de lignes.
  if (cartSummary.chargesVariablesIncluses) {
    const existingLignes = Array.isArray(out.lignes) ? (out.lignes as UnknownRecord[]) : [];
    const existingKeys = new Set(
      existingLignes
        .filter(isPlainObject)
        .map((l) => lineDedupeKey(pickFirstString(l, ['designation', 'libelle']) ?? '', l.prix_mensuel_ht)),
    );
    const variableLines = cartSummary.details
      .filter((line) => line.categorie === 'variable')
      .map((line) => {
        const prixFormatted = formatEuro(line.montant);
        return {
          designation: line.libelle,
          libelle: line.libelle,
          numero: '',
          numero_ligne: '',
          quantite: 1,
          prix_mensuel_ht: prixFormatted,
          tarif: prixFormatted,
          type: 'variable',
        };
      })
      .filter((line) => !existingKeys.has(lineDedupeKey(line.designation, line.prix_mensuel_ht)));
    if (variableLines.length > 0) {
      out.lignes = [...existingLignes, ...variableLines];
    }
  }

  if (sortLines && Array.isArray(out.lignes)) {
    out.lignes = sortBySaCategory(
      out.lignes as unknown[],
      (row): SaOrderItem => {
        if (!isPlainObject(row)) return 'autre';
        const isDiscount = discountRows.has(row) || (!rowCategories.has(row) && isNegativeAmount(row.prix_mensuel_ht));
        if (isDiscount && remisesMode === 'separees') return 'remises';
        return rowCategories.get(row) ?? toSaCategorie(row.type);
      },
      categoriesOrder,
    );
  }

  if (Array.isArray(out.lignes)) {
    out.lignes = out.lignes.map((row) => {
      if (!isPlainObject(row)) return row;
      const type = typeof row.type === 'string' ? normalizeText(row.type) : '';
      const operator = pickFirstString(row, ['operateur'])
        ?? (operators.length === 1 && ['mobile', 'fixe', 'internet'].includes(type) ? operators[0] : '');
      return operator ? { ...row, operateur: operator } : row;
    });
  }

  const formatted = deepApplyTitleCase(out) as UnknownRecord;
  formatted.sa_operateur_telephonique = out.sa_operateur_telephonique;
  const buckets = {
    fixe: { designation: 'Abonnements fixes', cents: 0, remiseCents: 0 },
    mobile: { designation: 'Abonnements mobiles', cents: 0, remiseCents: 0 },
    internet: { designation: 'Abonnements internet', cents: 0, remiseCents: 0 },
    location: { designation: 'Matériel et locations', cents: 0, remiseCents: 0 },
    variable: { designation: 'Frais variables', cents: 0, remiseCents: 0 },
    autre: { designation: 'Autres éléments', cents: 0, remiseCents: 0 },
  };
  let totalCents = 0;
  let remisesCents = 0;
  for (const line of billableLines) {
    const category = cartCategory(line);
    const cents = Math.round(line.montant * 100);
    const remiseCents = Math.round((line.remise ?? 0) * 100);
    buckets[category].cents += cents;
    buckets[category].remiseCents += remiseCents;
    totalCents += cents;
    remisesCents += remiseCents;
  }
  // Les totaux source priment, y compris pour les anciens dossiers sans ventilation complète.
  buckets.autre.cents += Math.round(cartSummary.totalMensuel * 100) - totalCents;
  const formatCategories = (rows: { designation: string; cents: number }[]) => rows
    .filter(({ cents }) => cents !== 0)
    .map(({ designation, cents }) => ({ designation, prix_mensuel_ht: formatEuro(cents / 100) }));
  const categoryOrder = categoriesOrder.filter((item): item is SaCategorie => item !== 'remises');
  formatted.sa_synthese_categories = formatCategories(categoryOrder.map((category) => buckets[category]));
  // Synthèse avec remises : montants avant remise, et remises soit regroupées en une
  // ligne « Remises » placée selon l'ordre, soit détaillées juste après leur catégorie.
  formatted.sa_synthese_categories_avec_remises = formatCategories(remisesMode === 'categorie'
    ? categoryOrder.flatMap((category) => {
        const { designation, cents, remiseCents } = buckets[category];
        return [
          { designation, cents: cents + remiseCents },
          { designation: `Remises ${designation.charAt(0).toLowerCase()}${designation.slice(1)}`, cents: -remiseCents },
        ];
      })
    : categoriesOrder.map((item) => {
        if (item === 'remises') return { designation: 'Remises', cents: -remisesCents };
        const { designation, cents, remiseCents } = buckets[item];
        return { designation, cents: cents + remiseCents };
      }));
  if (Array.isArray(out.lignes)) {
    const originalLines = out.lignes as UnknownRecord[];
    formatted.lignes = (formatted.lignes as UnknownRecord[]).map((row, index) => ({
      ...row,
      ...(originalLines[index].operateur ? { operateur: originalLines[index].operateur } : {}),
    }));
  }
  formatted.sa_lignes_telephoniques = (formatted.sa_lignes_telephoniques as UnknownRecord[]).map((line, index) => ({
    ...line,
    sa_operateur: (out.sa_lignes_telephoniques as UnknownRecord[])[index].sa_operateur,
  }));
  return withTableTotals(formatted);
}

export function toTitleCase(s: string): string {
  // Skip emails
  if (s.includes('@')) return s;
  // Skip strings that look like numbers, prices, percentages (contain digits but no real letters)
  if (/^[\d\s,.'%+\-€$£/*()]+$/.test(s)) return s;
  // Skip phone/fax numbers (mostly digits with separators, no real letters except maybe a leading +)
  if (/^[+\d][\d\s\-./()]{4,}$/.test(s.trim())) return s;
  // Capitalize first letter of each word, lowercase the rest
  return s.replace(/\S+/g, (word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase());
}

export function deepApplyTitleCase(value: unknown): unknown {
  if (typeof value === 'string') return toTitleCase(value);
  if (Array.isArray(value)) return value.map(deepApplyTitleCase);
  if (isPlainObject(value)) {
    const result: UnknownRecord = {};
    for (const [k, v] of Object.entries(value)) result[k] = deepApplyTitleCase(v);
    return result;
  }
  return value;
}

export function formatValueForWord(value: unknown): unknown {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return toTitleCase(value);
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';

  if (Array.isArray(value)) {
    if (value.every((v) => v === null || v === undefined)) return '';
    if (value.every((v) => typeof v === 'string' || typeof v === 'number')) {
      return value.map((v) => String(v)).join(', ');
    }
    return JSON.stringify(value);
  }

  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export type EntrepriseOrgFields = UnknownRecord;

function orgStr(organization: UnknownRecord, key: string): string {
  const v = organization[key];
  return typeof v === 'string' ? v : '';
}

/**
 * Expose les infos du profil Entreprise (organizations) sous des variables
 * Word préfixées `entreprise_`, distinctes des variables SA (client) et SP
 * (situation proposée). `entreprise_logo_image_url` se comporte comme les
 * autres champs `*_image_url` : utilisable en Word via {{%entreprise_logo_image_url}}.
 */
export function buildEntrepriseWordData(organization: EntrepriseOrgFields | null | undefined): UnknownRecord {
  if (!isPlainObject(organization)) return {};

  return {
    entreprise_nom: orgStr(organization, 'nom'),
    entreprise_email: orgStr(organization, 'email'),
    entreprise_secteur: orgStr(organization, 'secteur'),
    entreprise_siret: orgStr(organization, 'siret'),
    entreprise_adresse: orgStr(organization, 'adresse'),
    entreprise_code_postal: orgStr(organization, 'code_postal'),
    entreprise_ville: orgStr(organization, 'ville'),
    entreprise_telephone_fixe: normalizePhoneNumber(orgStr(organization, 'telephone_fixe')),
    entreprise_telephone_mobile: normalizePhoneNumber(orgStr(organization, 'telephone_mobile')),
    entreprise_contact_prenom: orgStr(organization, 'contact_prenom'),
    entreprise_contact_nom: orgStr(organization, 'contact_nom'),
    entreprise_logo_image_url: orgStr(organization, 'logo_url'),
  };
}

/**
 * Aplatit un objet imbriqué pour Docxtemplater.
 * Docxtemplater resout {{client.nom}} via la cle plate "client.nom",
 * pas via l'objet imbrique.
 */
export function flattenForDocx(obj: unknown, target: UnknownRecord, prefix = ''): void {
  if (!isPlainObject(obj)) return;
  for (const [key, val] of Object.entries(obj)) {
    const flatKey = prefix ? `${prefix}.${key}` : key;
    if (
      typeof val === 'string' ||
      typeof val === 'number' ||
      val === null ||
      val === undefined
    ) {
      target[flatKey] = formatValueForWord(val);
    } else if (isPlainObject(val)) {
      flattenForDocx(val, target, flatKey);
    }
  }
}
