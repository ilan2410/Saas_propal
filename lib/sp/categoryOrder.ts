import type { SpCategorie, SpOrderItem, SpRemisesMode } from '@/types';

export const DEFAULT_SP_CATEGORY_ORDER: SpCategorie[] = ['internet', 'fixe', 'mobile'];

/** Ordre d'affichage complet par défaut : télécom, puis matériel, puis bloc « Remises ». */
export const DEFAULT_SP_ORDER: SpOrderItem[] = [...DEFAULT_SP_CATEGORY_ORDER, 'materiel', 'remises'];

export const DEFAULT_SP_REMISES_MODE: SpRemisesMode = 'separees';

const TELECOM = new Set<string>(DEFAULT_SP_CATEGORY_ORDER);

/** Ordre complet : 3 catégories télécom (ancien format) ou les 5 éléments (avec matériel et remises). */
export function isSpOrder(value: unknown): value is SpOrderItem[] {
  if (!Array.isArray(value) || new Set(value).size !== value.length) return false;
  if (!DEFAULT_SP_CATEGORY_ORDER.every((categorie) => value.includes(categorie))) return false;
  return value.length === DEFAULT_SP_CATEGORY_ORDER.length
    || (value.length === DEFAULT_SP_ORDER.length && value.includes('materiel') && value.includes('remises'));
}

/** Ordre enregistré valide (matériel puis remises ajoutés en fin s'ils manquent), sinon l'ordre par défaut. */
export function resolveSpOrder(order?: unknown): SpOrderItem[] {
  if (!isSpOrder(order)) return DEFAULT_SP_ORDER;
  return order.length === DEFAULT_SP_ORDER.length ? order : [...order, 'materiel', 'remises'];
}

/**
 * Concatène les buckets de lignes produit (internet/fixe/mobile) dans l'ordre
 * de catégories fourni (préférence organisation), avec repli sur l'ordre par
 * défaut si l'ordre fourni est absent ou incomplet. Les éléments non télécom
 * de l'ordre (matériel, remises) sont ignorés ici.
 */
export function orderProductBuckets<I, F, M>(
  buckets: { internet: I[]; fixe: F[]; mobile: M[] },
  order?: readonly string[] | null
): Array<I | F | M> {
  const telecomOrder = (order ?? []).filter((categorie): categorie is SpCategorie => TELECOM.has(categorie));
  const resolvedOrder = telecomOrder.length > 0 ? telecomOrder : DEFAULT_SP_CATEGORY_ORDER;

  const seen = new Set<SpCategorie>();
  const result: Array<I | F | M> = [];

  const pushCategorie = (categorie: SpCategorie) => {
    if (seen.has(categorie)) return;
    seen.add(categorie);
    if (categorie === 'internet') result.push(...buckets.internet);
    else if (categorie === 'fixe') result.push(...buckets.fixe);
    else result.push(...buckets.mobile);
  };

  for (const categorie of resolvedOrder) pushCategorie(categorie);
  for (const categorie of DEFAULT_SP_CATEGORY_ORDER) pushCategorie(categorie);

  return result;
}

/** Catégorie d'affichage d'une ligne de tableau SP (forfait, matériel ou ligne « Remise »). */
export function spRowCategory(row: unknown): SpOrderItem {
  if (!row || typeof row !== 'object') return 'materiel';
  const r = row as Record<string, unknown>;
  const rawType = r.sp_sp_type ?? r.sp_type_ligne ?? r.sp_bdc_op_type;
  const type = typeof rawType === 'string' ? rawType.toLowerCase() : '';
  if (!type && (r.sp_sp_nom === 'Remise' || r.sp_sp_produit === 'Remise')) return 'remises';
  if (type.includes('internet') || type.includes('logiciel') || type.includes('ged') || type.includes('cloud')) return 'internet';
  if (type.includes('fixe')) return 'fixe';
  if (type.includes('mobile') || type.includes('maintenance') || type.includes('clic')) return 'mobile';
  return 'materiel';
}

/** Tri stable selon l'ordre : l'ordre d'origine est conservé dans chaque catégorie. */
export function sortBySpOrder<T>(rows: T[], categoryOf: (row: T) => SpOrderItem, order: SpOrderItem[]): T[] {
  const rank = new Map(order.map((item, index) => [item, index]));
  return rows
    .map((row, index) => ({ row, index, rank: rank.get(categoryOf(row)) ?? order.length }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ row }) => row);
}
