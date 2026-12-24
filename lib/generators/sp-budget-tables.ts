import type { SpLibellesConfig, SpModeTotalMensuel, SpOrderItem, SpRemisesMode, SuggestionsSpCompletes } from '@/types';
import { resolveLibelle } from '@/lib/sp/libelles';
import { multiplyMonthlyForQuarter } from './word-data-utils';
import { isSpOrder, resolveSpOrder } from '@/lib/sp/categoryOrder';
import type { SpCartSummary } from '@/lib/sp/calculateCart';
import { formatEuro, resolveTotalMensuelFinal } from '@/lib/sp/calculLoyer';
import { parseExcelNumber } from './excel-values';

export interface SpBudgetSource {
  cart?: SpCartSummary;
  modeTotalMensuel?: SpModeTotalMensuel;
}

export interface SpBudgetDisplay {
  /** Ordre SP enregistré par l'organisation ; sans valeur, l'ordre historique de la synthèse est gardé. */
  order?: SpOrderItem[] | null;
  /** `categorie` : une ligne de remise juste après chaque catégorie ; `separees` : une ligne « Remises ». */
  remisesMode?: SpRemisesMode | null;
  /** Libellé personnalisé de la ligne loyer (file_config.sp_libelles.loyer_mensuel.label). */
  loyerLabel?: string | null;
  /** Présent pour les synthèses bureautiques, même sans personnalisation. */
  bureautiqueLibelles?: SpLibellesConfig;
}

function cents(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value * 100) : undefined;
  if (typeof value !== 'string' || !value.trim()) return undefined;
  try {
    return Math.round(parseExcelNumber(value) * 100);
  } catch {
    return undefined;
  }
}

const categories = {
  fixe: 'Abonnements fixes',
  mobile: 'Abonnements mobiles',
  internet: 'Abonnements internet',
  equipement: 'Matériel et locations',
  loyer: 'Loyer mensuel',
  autre: 'Autres éléments',
} as const;

export function buildSpBudgetTables(
  sp: SuggestionsSpCompletes,
  { cart, modeTotalMensuel }: SpBudgetSource = {},
  display: SpBudgetDisplay = {},
) {
  type Category = keyof typeof categories;
  const rows: Record<Category, { net: number; remise: number }> = {
    fixe: { net: 0, remise: 0 },
    mobile: { net: 0, remise: 0 },
    internet: { net: 0, remise: 0 },
    equipement: { net: 0, remise: 0 },
    loyer: { net: 0, remise: 0 },
    autre: { net: 0, remise: 0 },
  };
  const add = (category: Category, net: number, avantRemise = net) => {
    rows[category].net += net;
    rows[category].remise += Math.max(0, avantRemise - net);
  };

  const loyer = cart ? cents(cart.loyer?.loyer_mensuel) : cents(sp.sp_loyer_mensuel);
  const totalEnregistre = cents(sp.sp_total_mensuel_final);
  const modeSepare = modeTotalMensuel === 'separe';
  // Même logique que le récapitulatif éditable : libellé personnalisé > « Loyer matériel »
  // en mode séparé > « Loyer mensuel ».
  const labels = display.bureautiqueLibelles;
  const designations = labels ? {
    fixe: resolveLibelle(labels, 'fixe', 'bureautique'),
    mobile: resolveLibelle(labels, 'mobile', 'bureautique'),
    internet: resolveLibelle(labels, 'internet', 'bureautique'),
    equipement: resolveLibelle(labels, 'materiel', 'bureautique'),
    loyer: resolveLibelle(labels, 'loyer_trimestriel', 'bureautique'),
    autre: resolveLibelle(labels, 'autres_mensuels', 'bureautique'),
  } : { ...categories, loyer: display.loyerLabel?.trim() || (modeSepare ? 'Loyer matériel' : categories.loyer) };
  const inclureAbonnements = loyer === undefined || (
    !cart && totalEnregistre !== undefined
      ? totalEnregistre !== loyer || (modeSepare && cents(sp.sp_total_recurrent) === 0)
      : modeSepare
  );

  if (inclureAbonnements && cart) {
    for (const line of cart.lines) {
      if (line.type_frequence !== 'mensuel') continue;
      const type = line.categorie;
      const category = type === 'fixe' || type === 'mobile' || type === 'internet' || type === 'equipement' ? type : 'autre';
      const net = cents(line.prixTotal) ?? 0;
      const avantRemise = Math.max(cents(line.prixAvantRemiseTotal) ?? net, cents(line.prixOriginalTotal) ?? net);
      add(category, net, avantRemise);
    }
    const promo = cents(cart.ajustementPromoAbonnements) ?? 0;
    add('autre', promo, Math.max(0, promo));
  } else if (inclureAbonnements) {
    // Les anciennes propositions peuvent ne pas avoir les réponses SP nécessaires pour reconstruire le panier.
    const telecom = { fixe: sp.sp_lignes_fixes, mobile: sp.sp_lignes_mobiles, internet: sp.sp_internet };
    for (const category of ['fixe', 'mobile', 'internet'] as const) {
      for (const line of telecom[category] ?? []) {
        const net = cents(line._prix_propose_raw) ?? cents(line.sp_prix_propose) ?? 0;
        add(category, net, cents(line._prix_avant_remise_operateur_raw));
      }
    }
    const remisesTelecom = rows.fixe.remise + rows.mobile.remise + rows.internet.remise;
    rows.autre.remise = Math.max(0, Math.abs(cents(sp.sp_total_remise) ?? 0) - remisesTelecom);
    for (const line of sp.sp_materiel_detail ?? []) {
      if (line.sp_matd_frequence?.trim().toLowerCase() === 'mensuel') {
        add('equipement', cents(line._prix_raw) ?? cents(line.sp_matd_prix_ht) ?? 0);
      }
    }
  }

  rows.loyer.net = loyer ?? 0;
  const lignesNettes = Object.values(rows).reduce((sum, row) => sum + row.net, 0);
  const totalRecurrent = cents(sp.sp_total_recurrent) ?? (lignesNettes - rows.loyer.net || cents(sp.sp_total_propose));
  const total = totalEnregistre ?? (cart ? cents(cart.totalMensuelFinal) : undefined) ?? (
    totalRecurrent !== undefined || loyer !== undefined ? resolveTotalMensuelFinal(totalRecurrent ?? 0, loyer, modeTotalMensuel) : undefined
  );
  // Les centimes résiduels et montants historiques sans catégorie restent visibles.
  if (total !== undefined) rows.autre.net += total - lignesNettes;

  const remises = Object.values(rows).reduce((sum, row) => sum + row.remise, 0);
  // Ordre d'affichage : celui de l'organisation (Loyer et Autres juste après la dernière
  // catégorie), sinon l'ordre historique avec la ligne « Remises » en dernier.
  type Item = Category | 'remises';
  let items: Item[] = ['fixe', 'mobile', 'internet', 'equipement', 'loyer', 'autre', 'remises'];
  if (isSpOrder(display.order)) {
    items = resolveSpOrder(display.order).map((item): Item => (item === 'materiel' ? 'equipement' : item));
    const lastCategory = items.reduce((last, item, index) => (item === 'remises' ? last : index), -1);
    items.splice(lastCategory + 1, 0, 'loyer', 'autre');
  }
  const categoryItems = items.filter((item): item is Category => item !== 'remises');
  const quarterlyRent = cents(cart?.loyer?.loyer_trimestriel ?? sp.sp_loyer_trimestriel);
  const format = (rows: { designation: string; montant: number; category?: Category }[]) => rows
    .filter(({ montant }) => montant !== 0)
    .map(({ designation, montant, category }) => ({
      designation,
      prix_mensuel_ht: formatEuro(montant / 100),
      ...(labels && {
        prix_trimestriel_ht: formatEuro(category === 'loyer' && quarterlyRent !== undefined
          ? quarterlyRent / 100
          : multiplyMonthlyForQuarter(montant / 100)),
      }),
    }));
  const avantRemise = (category: Category) => ({ category, designation: designations[category], montant: rows[category].net + rows[category].remise });
  return {
    totalMensuel: total === undefined ? '' : formatEuro(total / 100),
    sp_synthese_categories: format(categoryItems.map((category) => ({ category, designation: designations[category], montant: rows[category].net }))),
    sp_synthese_categories_avec_remises: format(display.remisesMode === 'categorie'
      ? categoryItems.flatMap((category) => [
          avantRemise(category),
          {
            designation: `Remises ${designations[category].charAt(0).toLowerCase()}${designations[category].slice(1)}`,
            montant: -rows[category].remise,
          },
        ])
      : items.map((item) => (item === 'remises' ? { designation: 'Remises', montant: -remises } : avantRemise(item)))),
  };
}
