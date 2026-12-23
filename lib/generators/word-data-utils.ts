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

function parseAmountNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const cleaned = value.trim().replace(/\s/g, '').replace(',', '.').replace(/[^\d.\-]/g, '');
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function multiplyMonthlyForQuarter(monthly: number): number {
  const raw = monthly * 3;
  const nearestInt = Math.round(raw);
  if (Math.abs(nearestInt - raw) <= 0.015) return nearestInt;
  return Math.round(raw * 100) / 100;
}

function formatEuroMultiplied(value: unknown, factor: number): string {
  const n = parseAmountNumber(value);
  if (n === null) return '';
  const result = factor === 3 ? multiplyMonthlyForQuarter(n) : n * factor;
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(result);
}

function normalizeSaArrayItem(item: unknown, arrayKey: string, includeQuarterly = false): unknown {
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
  const tarifTrimestriel = includeQuarterly ? formatEuroMultiplied(tarif, 3) : undefined;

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
    ...(includeQuarterly
      ? {
          prix_trimestriel_ht: tarifTrimestriel,
          tarif_trimestriel: tarifTrimestriel,
        }
      : {}),
  };
}

function normalizeSaArray(key: string, value: unknown, includeQuarterly = false): unknown {
  if (!Array.isArray(value)) return value;
  return value.map((item) => normalizeSaArrayItem(item, key, includeQuarterly));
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

function saBureautiqueProviders(baseData: UnknownRecord): { prestataires: string[]; leasers: string[] } {
  const sa = isPlainObject(baseData.situation_actuelle) ? baseData.situation_actuelle : {};
  const prestataires = new Map<string, string>();
  const leasers = new Map<string, string>();
  const addTo = (map: Map<string, string>, name: unknown) => {
    if (typeof name !== 'string' || !name.trim()) return;
    const trimmed = name.trim();
    const key = trimmed.toLocaleLowerCase('fr-FR');
    if (!map.has(key)) map.set(key, trimmed);
  };
  addTo(prestataires, baseData.fournisseur);
  if (Array.isArray(sa.operateurs)) {
    for (const op of sa.operateurs) {
      if (isPlainObject(op)) addTo(prestataires, op.nom);
    }
  }
  if (Array.isArray(sa.leasers)) {
    for (const leaser of sa.leasers) {
      if (isPlainObject(leaser)) addTo(leasers, leaser.nom);
    }
  }
  for (const source of [sa, baseData]) {
    if (Array.isArray(source.locations)) {
      for (const loc of source.locations) {
        if (isPlainObject(loc)) addTo(leasers, loc.leaser ?? loc.operateur);
      }
    }
    if (Array.isArray(source.abonnements)) {
      for (const abo of source.abonnements) {
        if (isPlainObject(abo)) addTo(prestataires, abo.operateur);
      }
    }
  }
  return {
    prestataires: [...prestataires.values()],
    leasers: [...leasers.values()],
  };
}

function buildSaParcMateriels(baseData: UnknownRecord): UnknownRecord[] {
  const sa = isPlainObject(baseData.situation_actuelle) ? baseData.situation_actuelle : {};
  const rows: UnknownRecord[] = [];
  const seen = new Set<string>();

  const materiels = [
    ...(Array.isArray(baseData.materiels) ? baseData.materiels : []),
    ...(Array.isArray(sa.materiels) ? sa.materiels : []),
  ].filter(isPlainObject);
  const locations = [
    ...(Array.isArray(sa.locations) ? sa.locations : []),
    ...(Array.isArray(baseData.locations) ? baseData.locations : []),
  ].filter(isPlainObject);
  const maintenances = [
    ...(Array.isArray(baseData.maintenance) ? baseData.maintenance : []),
    ...(Array.isArray(sa.maintenance) ? sa.maintenance : []),
    ...(Array.isArray(sa.abonnements) ? sa.abonnements : []),
  ].filter(isPlainObject);
  const engagements = [
    ...(Array.isArray(sa.engagements) ? sa.engagements : []),
    ...(Array.isArray(baseData.engagements) ? baseData.engagements : []),
  ].filter(isPlainObject);

  for (const loc of locations) {
    const matLabel = pickFirstString(loc, ['materiel', 'libelle', 'libelle_contrat']) ?? 'Matériel en location';
    const ref = pickFirstString(loc, ['numero_serie', 'numero_ligne', 'reference_contrat']) ?? '';
    const site = pickFirstString(loc, ['site']) ?? '';
    const leaser = pickFirstString(loc, ['leaser', 'operateur']) ?? '';
    const prix = pickFirstDefined(loc, ['loyer_net_mensuel', 'loyer_brut_mensuel', 'loyer_mensuel', 'tarif']);
    const fin = pickFirstString(loc, ['date_fin_engagement_source', 'date_fin', 'date_fin_engagement'])
      ?? (engagements[0] ? pickFirstString(engagements[0], ['date_fin_engagement_source', 'date_fin_engagement']) : '')
      ?? '';
    const key = `loc|${normalizeText(matLabel)}|${normalizeText(ref)}|${String(prix ?? '')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      sa_type_ligne: 'Location',
      sa_materiel: matLabel,
      sa_numero_serie: ref,
      sa_site: site,
      sa_prix_mensuel_ht: formatEuro(prix ?? 0),
      sa_prix_trimestriel_ht: formatEuroMultiplied(prix ?? 0, 3),
      sa_operateur: leaser,
      sa_date_fin_engagement: fin,
    });
  }

  for (const mnt of maintenances) {
    const matLabel = pickFirstString(mnt, ['materiel', 'libelle', 'libelle_contrat']) ?? 'Maintenance';
    const ref = pickFirstString(mnt, ['numero_serie', 'numero_ligne', 'reference_contrat']) ?? '';
    const site = pickFirstString(mnt, ['site']) ?? '';
    const op = pickFirstString(mnt, ['operateur', 'prestataire']) ?? (typeof baseData.fournisseur === 'string' ? baseData.fournisseur : '');
    const prix = pickFirstDefined(mnt, ['tarif_net_mensuel', 'tarif_brut_mensuel', 'tarif_mensuel', 'tarif']);
    if (prix === undefined || prix === null || prix === '') continue;
    const fin = pickFirstString(mnt, ['date_fin_engagement_source', 'date_fin_engagement']) ?? '';
    const key = `mnt|${normalizeText(matLabel)}|${normalizeText(ref)}|${String(prix)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      sa_type_ligne: 'Maintenance',
      sa_materiel: matLabel,
      sa_numero_serie: ref,
      sa_site: site,
      sa_prix_mensuel_ht: formatEuro(prix),
      sa_prix_trimestriel_ht: formatEuroMultiplied(prix, 3),
      sa_operateur: op,
      sa_date_fin_engagement: fin,
    });
  }

  if (rows.length === 0) {
    for (const mat of materiels) {
      const matLabel = [pickFirstString(mat, ['marque']), pickFirstString(mat, ['modele']), pickFirstString(mat, ['type'])]
        .filter(Boolean)
        .join(' ') || 'Matériel';
      const ref = pickFirstString(mat, ['numero_serie']) ?? '';
      const site = pickFirstString(mat, ['site']) ?? '';
      rows.push({
        sa_type_ligne: 'Matériel',
        sa_materiel: matLabel,
        sa_numero_serie: ref,
        sa_site: site,
        sa_prix_mensuel_ht: '',
        sa_prix_trimestriel_ht: '',
        sa_operateur: typeof baseData.fournisseur === 'string' ? baseData.fournisseur : '',
        sa_date_fin_engagement: '',
      });
    }
  }

  return rows;
}

function buildConsolidatedBureautiqueRows(baseData: UnknownRecord): UnknownRecord[] {
  const sa = isPlainObject(baseData.situation_actuelle) ? baseData.situation_actuelle : {};
  const getArr = (k: string): UnknownRecord[] => {
    const a = Array.isArray(baseData[k]) && (baseData[k] as unknown[]).length > 0
      ? (baseData[k] as unknown[])
      : Array.isArray(sa[k]) ? (sa[k] as unknown[]) : [];
    return a.filter(isPlainObject);
  };
  const materiels = getArr('materiels');
  const locations = getArr('locations');
  const maintenance = getArr('maintenance');
  const clics = getArr('facturation_clics');
  const compteurs = getArr('releves_compteurs');
  const options = getArr('options');
  const engagements = getArr('engagements');

  const maxLen = Math.max(
    materiels.length,
    locations.length,
    maintenance.length,
    clics.length,
    compteurs.length,
    engagements.length,
  );
  if (maxLen === 0 || (materiels.length === 0 && clics.length === 0 && compteurs.length === 0)) {
    return [];
  }

  const rows: UnknownRecord[] = [];
  for (let i = 0; i < maxLen; i += 1) {
    const mat = materiels[i] ?? {};
    const loc = locations[i] ?? {};
    const mnt = maintenance[i] ?? {};
    const clic = clics[i] ?? {};
    const cpt = compteurs[i] ?? {};
    const opt = options[i] ?? {};
    const eng = engagements[i] ?? {};

    const marque = pickFirstString(mat, ['marque']) ?? '';
    const modele = pickFirstString(mat, ['modele']) ?? '';
    const materielLabel =
      [marque, modele].filter(Boolean).join(' ') ||
      pickFirstString(loc, ['materiel', 'libelle']) ||
      pickFirstString(mnt, ['materiel', 'libelle']) ||
      pickFirstString(clic, ['materiel']) ||
      `Matériel ${i + 1}`;
    const numeroSerie = pickFirstString(mat, ['numero_serie']) ?? pickFirstString(loc, ['numero_ligne']) ?? '';
    const loyerNum = Number(pickFirstDefined(loc, ['loyer_mensuel', 'loyer_net_mensuel', 'loyer_brut_mensuel']) ?? 0) || 0;
    const mntNum = Number(pickFirstDefined(mnt, ['tarif_mensuel', 'tarif_net_mensuel']) ?? 0) || 0;
    const optNum = Number(pickFirstDefined(opt, ['tarif_mensuel']) ?? 0) || 0;
    const totalMachine = loyerNum + mntNum + optNum;

    rows.push({
      ...mat,
      ...loc,
      ...mnt,
      ...clic,
      ...cpt,
      ...eng,
      designation: materielLabel,
      libelle: materielLabel,
      materiel: materielLabel,
      type: pickFirstString(mat, ['type']) ?? 'copieur',
      marque,
      modele,
      format: pickFirstString(mat, ['format']) ?? '',
      couleur: pickFirstString(mat, ['couleur']) ?? '',
      numero_serie: numeroSerie,
      numero: numeroSerie,
      numero_ligne: numeroSerie,
      site: pickFirstString(mat, ['site']) ?? pickFirstString(loc, ['site']) ?? '',
      quantite: pickFirstDefined(mat, ['quantite']) ?? pickFirstDefined(loc, ['quantite']) ?? 1,
      loyer_mensuel: loyerNum ? formatEuro(loyerNum) : '',
      loyer_trimestriel: loyerNum ? formatEuro(multiplyMonthlyForQuarter(loyerNum)) : '',
      tarif_mensuel: mntNum ? formatEuro(mntNum) : '',
      prix_mensuel_ht: totalMachine ? formatEuro(totalMachine) : '',
      prix_trimestriel_ht: totalMachine ? formatEuro(multiplyMonthlyForQuarter(totalMachine)) : '',
      tarif: totalMachine ? formatEuro(totalMachine) : '',
      tarif_trimestriel: totalMachine ? formatEuro(multiplyMonthlyForQuarter(totalMachine)) : '',
      date_fin_engagement:
        pickFirstString(eng, ['date_fin_engagement', 'date_fin_engagement_source']) ??
        pickFirstString(loc, ['date_fin', 'date_fin_engagement_source']) ??
        '',
    });
  }
  return rows;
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
  secteur?: 'telephonie' | 'bureautique';
}

function detectBureautiqueSaContext(
  baseData: UnknownRecord,
  consolidatedBureautique: UnknownRecord[],
  bureautiqueProviders: { prestataires: string[]; leasers: string[] },
  secteurOption?: string,
): boolean {
  if (secteurOption === 'bureautique') return true;
  if (consolidatedBureautique.length > 0) return true;
  if (isPlainObject(baseData._sa_edit_context) && baseData._sa_edit_context.secteur === 'bureautique') return true;
  const sa = isPlainObject(baseData.situation_actuelle) ? baseData.situation_actuelle : {};
  const bureautiqueBrandOrKeyword = /\b(copieurs?|copies?|clics?|multiservices?|ricoh|konica|canon|xerox|kyocera|toshiba|sharp|lexmark|koesio)\b/i;
  if (
    [...bureautiqueProviders.prestataires, ...bureautiqueProviders.leasers].some((p) =>
      bureautiqueBrandOrKeyword.test(p),
    )
  ) {
    return true;
  }
  const candidateArrays = [sa.abonnements, sa.locations, sa.charges_variables, sa.lignes, baseData.lignes];
  for (const arr of candidateArrays) {
    if (!Array.isArray(arr)) continue;
    for (const item of arr) {
      if (!isPlainObject(item)) continue;
      const text = [item.libelle, item.designation, item.materiel, item.operateur]
        .filter((v): v is string => typeof v === 'string')
        .join(' ');
      if (bureautiqueBrandOrKeyword.test(text)) return true;
    }
  }
  return false;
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
  const bureautiqueProviders = saBureautiqueProviders(baseData);
  const consolidatedBureautique = buildConsolidatedBureautiqueRows(baseData);
  const isBureautiqueContext = detectBureautiqueSaContext(
    baseData,
    consolidatedBureautique,
    bureautiqueProviders,
    options.secteur,
  );
  out.sa_operateur_telephonique = operators.length > 0
    ? operators.join(', ')
    : [...bureautiqueProviders.prestataires, ...bureautiqueProviders.leasers].join(', ');
  out.sa_prestataire_bureautique = bureautiqueProviders.prestataires.join(', ');
  out.sa_leaser_actuel = bureautiqueProviders.leasers.join(', ');

  const hoistArrays = (obj: unknown) => {
    if (!isPlainObject(obj)) return;
    for (const [key, val] of Object.entries(obj)) {
      if (Array.isArray(val)) {
        const normalized = normalizeSaArray(key, val, isBureautiqueContext);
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
  out.sa_parc_materiels = buildSaParcMateriels(baseData);
  if (consolidatedBureautique.length > 0) {
    out.parc_bureautique = consolidatedBureautique;
  }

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
    const prixTrimFormatted = formatEuro(multiplyMonthlyForQuarter(line.prixHt));
    const row: UnknownRecord = {
      designation: line.offre,
      libelle: line.offre,
      numero,
      numero_ligne: numero,
      quantite: line.quantite,
      prix_mensuel_ht: prixFormatted,
      tarif: prixFormatted,
      ...(isBureautiqueContext
        ? {
            prix_trimestriel_ht: prixTrimFormatted,
            tarif_trimestriel: prixTrimFormatted,
          }
        : {}),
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
        const prixTrimFormatted = formatEuro(multiplyMonthlyForQuarter(line.montant));
        return {
          designation: line.libelle,
          libelle: line.libelle,
          numero: '',
          numero_ligne: '',
          quantite: 1,
          prix_mensuel_ht: prixFormatted,
          tarif: prixFormatted,
          ...(isBureautiqueContext
            ? {
                prix_trimestriel_ht: prixTrimFormatted,
                tarif_trimestriel: prixTrimFormatted,
              }
            : {}),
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
  formatted.sa_prestataire_bureautique = out.sa_prestataire_bureautique;
  formatted.sa_leaser_actuel = out.sa_leaser_actuel;
  const buckets = {
    fixe: { designation: isBureautiqueContext ? 'Locations copieurs' : 'Abonnements fixes', cents: 0, remiseCents: 0 },
    mobile: { designation: isBureautiqueContext ? 'Maintenance et copies incluses' : 'Abonnements mobiles', cents: 0, remiseCents: 0 },
    internet: { designation: isBureautiqueContext ? 'Logiciels et solutions' : 'Abonnements internet', cents: 0, remiseCents: 0 },
    location: { designation: 'Matériel et locations', cents: 0, remiseCents: 0 },
    variable: { designation: isBureautiqueContext ? 'Dépassements copies et frais variables' : 'Frais variables', cents: 0, remiseCents: 0 },
    autre: { designation: isBureautiqueContext ? 'Maintenance et services' : 'Autres éléments', cents: 0, remiseCents: 0 },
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
    .map(({ designation, cents }) => ({
      designation,
      prix_mensuel_ht: formatEuro(cents / 100),
      ...(isBureautiqueContext
        ? { prix_trimestriel_ht: formatEuro(multiplyMonthlyForQuarter(cents / 100)) }
        : {}),
    }));
  const categoryOrder = categoriesOrder.filter((item): item is SaCategorie => item !== 'remises');
  formatted.sa_synthese_categories = formatCategories(categoryOrder.map((category) => buckets[category]));
  const totalTrimestrielSa = multiplyMonthlyForQuarter(cartSummary.totalMensuel);
  formatted.sa_total_mensuel_ht = formatEuro(cartSummary.totalMensuel);
  formatted.sa_total_trimestriel_ht = formatEuro(totalTrimestrielSa);
  formatted.sa_total_annuel_ht = formatEuro(
    Math.abs(totalTrimestrielSa - cartSummary.totalMensuel * 3) <= 0.015
      ? totalTrimestrielSa * 4
      : cartSummary.totalMensuel * 12,
  );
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
