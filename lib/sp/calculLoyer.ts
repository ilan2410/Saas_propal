import type {
  SpBareme,
  SpComposantesBaseLoyer,
  SpConfigLoyer,
  SpFormuleLoyer,
  SpModeTotalMensuel,
  SpQuestionReponse,
  SpTauxDuree,
} from '@/types';

// ── Default config ───────────────────────────────────────────────────

export const DEFAULT_TAUX_DUREES: SpTauxDuree[] = [
  { duree_mois: 36, taux_loyer: 0.106, mois_offerts: 12, trimestres: 12 },
  { duree_mois: 48, taux_loyer: 0.081, mois_offerts: 18, trimestres: 16 },
  { duree_mois: 63, taux_loyer: 0.063, mois_offerts: 18, trimestres: 21 },
];

export const DEFAULT_BAREME: SpBareme = {
  id: 'default',
  nom: 'Barème par défaut',
  ordre: 0,
  taux_durees: DEFAULT_TAUX_DUREES,
};

export const DEFAULT_FORMULE_LOYER: SpFormuleLoyer = {
  diviseur: 3,
  arrondi: 'superieur',
  decimales: 0,
};

export const DEFAULT_COMPOSANTES_BASE_LOYER: SpComposantesBaseLoyer = {
  materiel: true,
  cadeaux: true,
  installations: true,
  fas: true,
  autres_ponctuels: true,
  mois_offerts: true,
  indemnites: true,
  marge: true,
  annee_lissee: false,
};

export const DEFAULT_MODE_TOTAL_MENSUEL: SpModeTotalMensuel = 'tout_compris';

export const DEFAULT_CONFIG_LOYER: SpConfigLoyer = {
  baremes: [DEFAULT_BAREME],
  duree_mois_par_defaut: 63,
  mois_offerts_actifs: true,
  formule: DEFAULT_FORMULE_LOYER,
  composantes_base: DEFAULT_COMPOSANTES_BASE_LOYER,
  mode_total_mensuel: DEFAULT_MODE_TOTAL_MENSUEL,
};

export interface ComposantesBaseLoyer {
  materiel: number;
  cadeaux: number;
  installations: number;
  fas: number;
  autres_ponctuels: number;
  mois_offerts: number;
  indemnites: number;
  marge: number;
  annee_lissee?: number;
}

export function calculerBaseLoyer(
  composantes: ComposantesBaseLoyer,
  config?: SpConfigLoyer,
): number {
  const inclusions = { ...DEFAULT_COMPOSANTES_BASE_LOYER, ...config?.composantes_base };
  if (config?.mois_offerts_actifs === false) inclusions.mois_offerts = false;
  return (Object.keys(inclusions) as Array<keyof SpComposantesBaseLoyer>)
    .reduce((total, key) => total + (inclusions[key] ? (composantes[key] ?? 0) : 0), 0);
}

/**
 * En bureautique, il n'existe pas de mois offerts ni de remise mois offert :
 * désactive systématiquement les mois offerts dans la configuration de loyer et les barèmes.
 */
export function sanitizeSpConfigLoyerForSecteur(
  config: SpConfigLoyer | undefined,
  secteur?: string,
): SpConfigLoyer | undefined {
  if (secteur !== 'bureautique') return config;
  const base = config ?? DEFAULT_CONFIG_LOYER;
  return {
    ...base,
    mois_offerts_actifs: false,
    composantes_base: {
      ...DEFAULT_COMPOSANTES_BASE_LOYER,
      ...base.composantes_base,
      mois_offerts: false,
    },
    baremes: (base.baremes ?? DEFAULT_CONFIG_LOYER.baremes).map((bareme) => ({
      ...bareme,
      taux_durees: (bareme.taux_durees ?? []).map((td) => ({
        ...td,
        mois_offerts: 0,
      })),
    })),
  };
}

// ── Types résultat ───────────────────────────────────────────────────

export interface ResultatLoyer {
  loyer_mensuel: number;
  loyer_trimestriel: number;
  trimestres: number;
  mois_offerts: number;
  total_loyer: number;
  duree_mois: number;
  taux_utilise: number;
  marge_appliquee: number;
  /** Loyer mensuel issu du barème, présent uniquement quand le loyer a été saisi manuellement. */
  loyer_calcule?: number;
}

/** Réponse portant le loyer mensuel saisi à la main (marge automatique uniquement). */
export const LOYER_MANUEL_QUESTION_ID = 'sp_loyer_manuel';
export const REMISE_MOIS_OFFERTS_MANUELLE_QUESTION_ID = '__sp_remise_mois_offert_manuelle';

export function lireLoyerManuel(reponses: Array<{ question_id: string; valeur: unknown }>): number | null {
  const rep = reponses.find((r) => r.question_id === LOYER_MANUEL_QUESTION_ID);
  if (!rep || rep.valeur === '' || rep.valeur == null) return null;
  const valeur = Number(rep.valeur);
  return Number.isFinite(valeur) && valeur >= 0 ? Math.round(valeur * 100) / 100 : null;
}

export function lireRemiseMoisOffertsManuelle(reponses: SpQuestionReponse[], config?: SpConfigLoyer): number | null {
  if (config?.mois_offerts_actifs === false || config?.composantes_base?.mois_offerts === false) return null;
  const montant = reponses.find((r) => r.question_id === REMISE_MOIS_OFFERTS_MANUELLE_QUESTION_ID)?.valeur;
  if (typeof montant !== 'string' || !montant.trim()) return null;
  const valeur = Number(montant.replace(',', '.'));
  return Number.isFinite(valeur) && valeur >= 0 ? Number(valeur.toFixed(2)) : null;
}

/** Remplace le loyer mensuel calculé par le montant saisi ; le reste du résultat est dérivé de ce montant. */
export function appliquerLoyerManuel(loyer: ResultatLoyer | null, manuel: number | null): ResultatLoyer | null {
  if (!loyer || manuel == null) return loyer;
  return {
    ...loyer,
    loyer_mensuel: manuel,
    loyer_trimestriel: manuel * 3,
    total_loyer: manuel * loyer.trimestres * 3,
    loyer_calcule: loyer.loyer_mensuel,
  };
}

// ── Calculateur principal ────────────────────────────────────────────

/**
 * Calcule le loyer mensuel et trimestriel à partir du total ponctuel,
 * de la durée du contrat et d'une marge optionnelle.
 *
 * Formule : loyer_mensuel = arrondi((totalPonctuel + marge) × taux / diviseur)
 */
export function calculerLoyer(
  bareme: SpBareme | undefined | null,
  totalPonctuel: number,
  dureeMois: number,
  marge?: number,
  formuleConfig?: SpFormuleLoyer,
  moisOfferts?: number,
): ResultatLoyer | null {
  const taux_durees = bareme?.taux_durees ?? DEFAULT_BAREME.taux_durees;
  const entry = (moisOfferts != null
    ? taux_durees.find((t) => t.duree_mois === dureeMois && t.mois_offerts === moisOfferts)
    : undefined) ?? taux_durees.find((t) => t.duree_mois === dureeMois);
  if (!entry) return null;

  const margeEffective = marge ?? 0;
  const base = totalPonctuel + margeEffective;
  const formule = { ...DEFAULT_FORMULE_LOYER, ...formuleConfig };
  const diviseur = Number.isFinite(formule.diviseur) && formule.diviseur > 0 ? formule.diviseur : 3;
  const decimales = Math.min(4, Math.max(0, Math.trunc(formule.decimales)));
  const valeurBrute = (base * entry.taux_loyer) / diviseur;
  const precision = 10 ** decimales;
  const loyerMensuel = formule.arrondi === 'aucun'
    ? valeurBrute
    : formule.arrondi === 'inferieur'
      ? Math.floor(valeurBrute * precision) / precision
      : formule.arrondi === 'standard'
        ? Math.round(valeurBrute * precision) / precision
        : Math.ceil(valeurBrute * precision) / precision;

  return {
    loyer_mensuel: loyerMensuel,
    loyer_trimestriel: loyerMensuel * 3,
    trimestres: entry.trimestres,
    mois_offerts: moisOfferts ?? entry.mois_offerts,
    total_loyer: loyerMensuel * entry.trimestres * 3,
    duree_mois: dureeMois,
    taux_utilise: entry.taux_loyer,
    marge_appliquee: margeEffective,
  };
}

/**
 * Montant financé : capital que le loyer facturé permet de rembourser.
 * Inverse de `calculerLoyer` : loyer_mensuel × diviseur / taux (le taux est lu dans le barème).
 * Part du loyer arrondi, donc peut différer de la base loyer.
 */
export function calculerMontantFinance(
  loyer: Pick<ResultatLoyer, 'loyer_mensuel' | 'taux_utilise'> | null | undefined,
  formuleConfig?: SpFormuleLoyer,
): number | null {
  if (!loyer || !(loyer.taux_utilise > 0)) return null;
  const { diviseur } = { ...DEFAULT_FORMULE_LOYER, ...formuleConfig };
  const d = Number.isFinite(diviseur) && diviseur > 0 ? diviseur : 3;
  return Math.round(((loyer.loyer_mensuel * d) / loyer.taux_utilise) * 100) / 100;
}

export const DEFAULT_MULTIPLICATEUR_ANNEE_LISSEE = 12;

/** Montant année lissée : total mensuel des abonnements × multiplicateur (12 par défaut). */
export function calculerMontantAnneeLissee(
  totalMensuelAbonnements: number,
  multiplicateur?: number,
): number {
  const m = multiplicateur != null && Number.isFinite(multiplicateur) && multiplicateur > 0
    ? multiplicateur
    : DEFAULT_MULTIPLICATEUR_ANNEE_LISSEE;
  return Math.round(totalMensuelAbonnements * m * 100) / 100;
}

// ── Total mensuel affiché au client ──────────────────────────────────

/**
 * Combine le total des abonnements et le loyer mensuel en un seul montant
 * à afficher au client, selon le mode configuré :
 * - 'tout_compris' (défaut) : loyer si présent, sinon abonnements (comportement historique).
 * - 'separe' : abonnements + loyer.
 */
export function resolveTotalMensuelFinal(
  totalAbonnementsMensuel: number,
  loyerMensuel: number | null | undefined,
  mode: SpModeTotalMensuel = DEFAULT_MODE_TOTAL_MENSUEL,
): number {
  if (mode === 'separe') return totalAbonnementsMensuel + (loyerMensuel ?? 0);
  return loyerMensuel ?? totalAbonnementsMensuel;
}

// ── Format helpers ───────────────────────────────────────────────────

export function formatEuro(amount: number): string {
  return new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
  }).format(amount);
}
