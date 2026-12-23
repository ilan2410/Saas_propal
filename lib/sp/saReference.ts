// Regroupe les lignes de la situation actuelle (SA) pour les afficher en
// référence pendant la saisie de la SP (bandeaux par catégorie + onglet SA
// du panneau latéral).

import { SA_RESIDUAL_LABEL, type SaCartLine, type SaCartSummary } from '@/lib/sp/calculateSaCart';

export type SaLineCategorie = SaCartLine['categorie'];

export interface SaReferenceGroup {
  categorie: SaLineCategorie;
  label: string;
  lines: SaCartLine[];
  total: number;
  /** Nombre de lignes/unités (somme des quantités, 1 par défaut). */
  quantite: number;
  /** false si ces lignes sont affichées pour information sans être comptées dans le total SA. */
  counted: boolean;
  /** true si les lignes ont été rattachées à la catégorie d'après leur libellé ou numéro. */
  inferred?: boolean;
}

const GROUP_ORDER: Array<{ categorie: SaLineCategorie; label: string }> = [
  { categorie: 'mobile', label: 'Mobile' },
  { categorie: 'fixe', label: 'Fixe' },
  { categorie: 'internet', label: 'Internet' },
  { categorie: 'abonnement', label: 'Abonnements' },
  { categorie: 'location', label: 'Locations' },
  { categorie: 'autre', label: 'Autres lignes' },
  { categorie: 'variable', label: 'Consommations & frais variables' },
];

/** Catégories SA à mettre en avant pour chaque étape du Résumé SP. */
export const SA_CATEGORIES_BY_STEP: Record<string, SaLineCategorie[]> = {
  telecom: ['mobile', 'fixe', 'internet', 'abonnement', 'autre'],
  materiel: ['location'],
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function isCounted(summary: SaCartSummary, categorie: SaLineCategorie): boolean {
  if (categorie === 'variable') return summary.chargesVariablesIncluses;
  if (categorie === 'abonnement' || categorie === 'location') return true;
  // Lignes télécom : simples détails quand les abonnements font foi.
  const aboPrimary = summary.details.some((d) => d.categorie === 'abonnement');
  return !summary.totalFromOfficiel && !aboPrimary;
}

type TelecomCategorie = 'mobile' | 'fixe' | 'internet';
const TELECOM: ReadonlySet<SaLineCategorie> = new Set(['mobile', 'fixe', 'internet']);

function normalizeLabel(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Devine la catégorie télécom d'une ligne SA non typée (abonnement) à partir
 * de son libellé, puis de son numéro. Même logique que les générateurs de
 * documents (`word-data-utils`), complétée de quelques mots-clés courants.
 */
export function inferSaTelecomCategorie(line: Pick<SaCartLine, 'libelle' | 'numero'>): TelecomCategorie | null {
  const label = normalizeLabel(line.libelle);
  if (/\b(mobiles?|cellulaire|4g|5g|sim|clics?|copies?|toner)\b/.test(label)) return 'mobile';
  if (/\bmaintenance\b/.test(label) && /\b(copieurs?|imprimantes?|multifonctions?|bureautique|ricoh|konica|canon|xerox|kyocera|toshiba|sharp|lexmark)\b/.test(label)) return 'mobile';
  if (/\b(internet|fibre|adsl|sdsl|vdsl|ftth|ftto|box|ip|logiciels?|ged|zeendoc|papercut|uniflow|cloud)\b/.test(label)) return 'internet';
  if (/\b(fixe|rtc|sda|trunk|sip|voip|pbx|ipbx|centrex|standard|numeris|t0|t2|copieurs?|multifonctions?|imprimantes?)\b/.test(label)) return 'fixe';
  const numero = (line.numero ?? '').replace(/\D/g, '');
  if (/^0[67]\d{8}$/.test(numero)) return 'mobile';
  if (/^0[1-59]\d{8}$/.test(numero)) return 'fixe';
  return null;
}

function buildGroup(
  categorie: SaLineCategorie,
  lines: SaCartLine[],
  counted: boolean,
  inferred = false,
): SaReferenceGroup {
  const meta = GROUP_ORDER.find((g) => g.categorie === categorie);
  return {
    categorie,
    label: meta?.label ?? categorie,
    lines,
    total: round2(lines.reduce((sum, l) => sum + l.montant, 0)),
    quantite: lines.reduce((sum, l) => sum + (l.quantite && l.quantite > 0 ? l.quantite : 1), 0),
    counted,
    inferred,
  };
}

export function getSaReferenceGroup(
  summary: SaCartSummary,
  categorie: SaLineCategorie,
): SaReferenceGroup {
  const lines = summary.details.filter((d) => d.categorie === categorie);
  return buildGroup(categorie, lines, isCounted(summary, categorie));
}

/**
 * Lignes SA à rappeler sur une carte de catégorie SP. Pour une catégorie
 * télécom sans ligne typée (SA décrite uniquement par des abonnements), on se
 * rabat sur les abonnements reconnus comme appartenant à cette catégorie.
 */
export function getSaCategoryReference(
  summary: SaCartSummary,
  categorie: SaLineCategorie,
): SaReferenceGroup {
  const typed = getSaReferenceGroup(summary, categorie);
  if (typed.lines.length > 0 || !TELECOM.has(categorie)) return typed;
  const fromAbonnements = summary.details.filter(
    (d) =>
      d.categorie === 'abonnement' &&
      d.libelle !== SA_RESIDUAL_LABEL &&
      inferSaTelecomCategorie(d) === categorie,
  );
  return buildGroup(categorie, fromAbonnements, true, true);
}

/** Groupes SA non vides, dans l'ordre d'affichage. */
export function groupSaReferenceLines(summary: SaCartSummary): SaReferenceGroup[] {
  return GROUP_ORDER.map(({ categorie }) => getSaReferenceGroup(summary, categorie)).filter(
    (g) => g.lines.length > 0,
  );
}

/** Opérateurs distincts présents dans la SA. */
export function listSaOperateurs(summary: SaCartSummary): string[] {
  const seen = new Map<string, string>();
  for (const line of summary.details) {
    const op = line.operateur?.trim();
    if (op && !seen.has(op.toLowerCase())) seen.set(op.toLowerCase(), op);
  }
  return [...seen.values()];
}
