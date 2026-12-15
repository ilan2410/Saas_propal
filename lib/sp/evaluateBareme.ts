import type { SpBareme, SpQuestionReponse, CatalogueProduit } from '@/types';
import { evaluateGroupes, type SpConditionContext } from './evaluateConditions';

function hasConditions(bareme: SpBareme): boolean {
  return bareme.groupes_conditions?.some((group) => group.conditions?.length > 0) ?? false;
}

export const MOIS_OFFERTS_SP_QUESTION_ID = 'sp_mois_offerts';

// Le financement suit le premier barème par ordre, quel que soit le panier.
export function resolveBaremeFinancement(baremes: SpBareme[]): SpBareme | undefined {
  return [...baremes].sort((a, b) => a.ordre - b.ordre)[0];
}

// Une règle ne peut s'appliquer qu'à une durée prévue dans son barème.
export function resolveMoisOfferts(
  baremes: SpBareme[],
  dureeMois: number,
  reponses: SpQuestionReponse[],
  donneesExtraites: Record<string, unknown>,
  catalogue?: CatalogueProduit[],
  context?: SpConditionContext,
): number {
  const overrideRep = reponses.find((r) => r.question_id === MOIS_OFFERTS_SP_QUESTION_ID);
  if (overrideRep && overrideRep.valeur !== '' && overrideRep.valeur != null) {
    const overrideVal = Number(overrideRep.valeur);
    if (Number.isFinite(overrideVal) && overrideVal >= 0) {
      return Math.round(overrideVal);
    }
  }

  const sorted = [...baremes].sort((a, b) => a.ordre - b.ordre);
  let fallback: number | undefined;
  for (const bareme of sorted) {
    const taux = bareme.taux_durees.find((entry) => entry.duree_mois === dureeMois);
    if (!taux) continue;
    if (!hasConditions(bareme)) {
      fallback ??= taux.mois_offerts;
      continue;
    }

    const matches = evaluateGroupes(
      bareme.groupes_conditions ?? [],
      bareme.logique_declencheur,
      reponses,
      donneesExtraites,
      undefined,
      catalogue,
      context,
    );

    if (matches) return taux.mois_offerts;
  }

  return fallback ?? 0;
}
