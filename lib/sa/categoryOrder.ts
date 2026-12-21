import type { SaCategorie, SaOrderItem, SaRemisesMode } from '@/types';

/** Ordre historique de la synthèse SA : il reste celui par défaut. */
export const DEFAULT_SA_CATEGORY_ORDER: SaCategorie[] = ['fixe', 'mobile', 'internet', 'location', 'variable', 'autre'];

/** Ordre par défaut avec le bloc « Remises » (mode séparé) en dernier. */
export const DEFAULT_SA_ORDER: SaOrderItem[] = [...DEFAULT_SA_CATEGORY_ORDER, 'remises'];

export const DEFAULT_SA_REMISES_MODE: SaRemisesMode = 'separees';

/** Ordre complet : les 6 catégories (ancien format) ou les 6 catégories + « remises ». */
export function isSaCategorieOrder(value: unknown): value is SaOrderItem[] {
  if (!Array.isArray(value) || new Set(value).size !== value.length) return false;
  if (!DEFAULT_SA_CATEGORY_ORDER.every((categorie) => value.includes(categorie))) return false;
  return value.length === DEFAULT_SA_CATEGORY_ORDER.length
    || (value.length === DEFAULT_SA_ORDER.length && value.includes('remises'));
}

export function isSaRemisesMode(value: unknown): value is SaRemisesMode {
  return value === 'categorie' || value === 'separees';
}

/** Ordre enregistré s'il est valide (« remises » ajouté en dernier s'il manque), sinon l'ordre par défaut. */
export function resolveSaCategoryOrder(order?: unknown): SaOrderItem[] {
  if (!isSaCategorieOrder(order)) return DEFAULT_SA_ORDER;
  return order.includes('remises') ? order : [...order, 'remises'];
}

/** Catégorie SA d'un type de ligne libre (« Mobile », « materiel », « location », « maintenance »…). */
export function toSaCategorie(type: unknown): SaCategorie {
  const value = typeof type === 'string' ? type.toLowerCase() : '';
  if (value.includes('mobile') || value.includes('maintenance') || value.includes('clic') || value.includes('copie')) return 'mobile';
  if (value.includes('fixe')) return 'fixe';
  if (value.includes('internet') || value.includes('logiciel') || value.includes('ged') || value.includes('cloud')) return 'internet';
  if (value.includes('materiel') || value.includes('matériel') || value.includes('location') || value.includes('copieur')) return 'location';
  if (value.includes('variable') || value.includes('depassement') || value.includes('dépassement')) return 'variable';
  return 'autre';
}

/** Tri stable par position : l'ordre d'origine est conservé dans chaque groupe. */
export function sortBySaCategory<T>(rows: T[], categoryOf: (row: T) => SaOrderItem, order: SaOrderItem[]): T[] {
  const rank = new Map(order.map((categorie, index) => [categorie, index]));
  return rows
    .map((row, index) => ({ row, index, rank: rank.get(categoryOf(row)) ?? order.length }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ row }) => row);
}
