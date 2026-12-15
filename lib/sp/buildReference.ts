import { calculateCartSummary } from '@/lib/sp/calculateCart';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  SpConfigResumeRef,
  SpConfigLoyer,
  SpConfigMoisOfferts,
  SpPreferencesProduits,
  SpQuestion,
  SpQuestionReponse,
  CatalogueProduit,
} from '@/types';

/**
 * Construit la valeur de la variable Word {{sp_reference}} à partir des réponses
 * du questionnaire. Reproduit la logique du popup `resume_ref`
 * (cf. SpQuestionnaireUI) : partie fixe + partie variable (total mensuel final
 * arrondi au plafond, numéro aléatoire, compteur séquentiel ou date AAAAMMJJ).
 *
 * Selon `config.moment_calcul` :
 * - `etat_final` (défaut) : le loyer reflète l'état FINAL du panier (toutes les
 *   réponses), évalué ici à la génération / l'aperçu.
 * - `fige_popup` : on réutilise la valeur affichée dans le popup `resume_ref`
 *   pendant le questionnaire (réponse `sp_reference_figee`). Fallback sur
 *   `etat_final` si aucune valeur figée n'a été enregistrée.
 *
 * Renvoie `null` si la référence n'est pas configurée (partie_fixe vide).
 */
export function buildSpReference(
  config: SpConfigResumeRef | undefined,
  reponses: SpQuestionReponse[],
  questions: SpQuestion[],
  catalogue: CatalogueProduit[],
  donneesExtraites: Record<string, unknown>,
  spConfigLoyer?: SpConfigLoyer,
  spConfigMoisOfferts?: SpConfigMoisOfferts,
  spPreferencesProduits?: SpPreferencesProduits,
  modeDirect = false,
): string | null {
  const fixe = config?.partie_fixe?.trim();
  if (!fixe || !config) return null;

  if (config.moment_calcul === 'fige_popup') {
    const figee = reponses.find((r) => r.question_id === 'sp_reference_figee')?.valeur;
    if (typeof figee === 'string' && figee.length > 0) return figee;
    // sinon : fallback sur le calcul état final ci-dessous
  }

  const partieVariable = config.partie_variable;
  if (partieVariable === 'aleatoire') {
    return `${fixe}${Math.floor(1000 + Math.random() * 9000)}`;
  }
  if (partieVariable === 'date') {
    const now = new Date();
    const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    return `${fixe}${ymd}`;
  }
  if (partieVariable === 'compteur') {
    const numero = Math.max(1, Math.trunc(config.prochain_numero ?? 1));
    return `${fixe}${String(numero).padStart(4, '0')}`;
  }

  let montant: number | null | undefined = undefined;
  if (partieVariable === 'loyer_avec_marge') {
    const cart = calculateCartSummary(reponses, questions, catalogue, donneesExtraites, spConfigLoyer, spConfigMoisOfferts, spPreferencesProduits, modeDirect);
    montant = cart.totalMensuelFinal;
  } else if (partieVariable === 'loyer_sans_marge') {
    const cart = calculateCartSummary(
      reponses.filter((r) => r.question_id !== 'sp_marge_calculee'),
      questions, catalogue, donneesExtraites, spConfigLoyer, spConfigMoisOfferts, spPreferencesProduits, modeDirect,
    );
    montant = cart.totalMensuelFinal;
  }

  return montant != null ? `${fixe}${Math.ceil(montant)}` : fixe;
}

/**
 * Alloue (et consomme) le prochain numéro du compteur de référence d'un
 * template, de façon atomique via la fonction SQL
 * `next_template_sp_reference_seq` (cf. migration 2026-12-15). Fallback non
 * atomique sur une mise à jour directe de `file_config` si la fonction n'existe
 * pas encore. Renvoie le numéro attribué.
 */
export async function allocateSpReferenceSeq(
  serviceClient: SupabaseClient,
  templateId: string,
): Promise<number> {
  const rpcResult = await serviceClient.rpc('next_template_sp_reference_seq', {
    p_template_id: templateId,
  });

  if (!rpcResult.error && typeof rpcResult.data === 'number' && Number.isFinite(rpcResult.data)) {
    return Math.max(1, Math.trunc(rpcResult.data));
  }

  const { data: tpl } = await serviceClient
    .from('proposition_templates')
    .select('file_config')
    .eq('id', templateId)
    .maybeSingle();

  const fileConfig = (tpl?.file_config && typeof tpl.file_config === 'object'
    ? tpl.file_config
    : {}) as Record<string, unknown>;
  const resumeRef = (fileConfig.sp_config_resume_ref && typeof fileConfig.sp_config_resume_ref === 'object'
    ? fileConfig.sp_config_resume_ref
    : {}) as SpConfigResumeRef;
  const current = Math.max(1, Math.trunc(resumeRef.prochain_numero ?? 1));

  await serviceClient
    .from('proposition_templates')
    .update({
      file_config: {
        ...fileConfig,
        sp_config_resume_ref: { ...resumeRef, prochain_numero: current + 1 },
      },
    })
    .eq('id', templateId);

  return current;
}
