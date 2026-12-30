import type { SpConsequence, SpFiltresCatalogue, SpQuestion, SpQuestionReponse } from '@/types';

export type QuestionnaireMessageBubble =
  | { from: 'bot'; text: string; variant?: 'default' | 'success' }
  | { from: 'user'; text: string };

export interface ExpandedQuestionnaireItem {
  question: SpQuestion;
  instanceId: string;
  displayLabel: string;
  iterationIndex: number;
  iterationLabel?: string;
}

export interface QuestionnaireSnapshot {
  reponses: SpQuestionReponse[];
  messages: QuestionnaireMessageBubble[];
  hiddenByConsequence: Set<string>;
  shownByConsequence: Set<string>;
  dynamicFilters: Map<string, SpFiltresCatalogue>;
  currentIdx: number;
}

export interface RestoredQuestionnaireState {
  currentIdx: number;
  history: QuestionnaireSnapshot[];
  messages: QuestionnaireMessageBubble[];
  hiddenByConsequence: Set<string>;
  shownByConsequence: Set<string>;
  dynamicFilters: Map<string, SpFiltresCatalogue>;
}

const AUXILIARY_PREFIXES = [
  'fas_',
  'prix_',
  'prix_panier_',
  'quantite_',
  'options_',
  'quantite_options_',
  'libre_',
] as const;

export const DRAFT_REPONSE_PREFIX = 'draft_';

const PERSISTENT_WIDGET_EXACT_IDS = new Set([
  'sp_marge_calculee',
  'sp_loyer_mensuel_calculee',
  'sp_loyer_trimestriel_calculee',
  'sp_total_indemnites',
  'sp_indemnites_calculette_state',
  'sp_duree_mois',
  'sp_mois_offerts',
  'sp_loyer_manuel',
  'sp_remise_mois_offerts_manuelle',
  'auto_exclu',
]);

const PERSISTENT_WIDGET_PREFIXES = [
  'manual__',
  'loop_label__',
  'bureautique_',
] as const;

export function isDraftReponseId(questionId: string): boolean {
  return questionId.startsWith(DRAFT_REPONSE_PREFIX);
}

export function stripDraftReponses(reponses: SpQuestionReponse[]): SpQuestionReponse[] {
  return reponses.filter((r) => !isDraftReponseId(r.question_id));
}

export function isPersistentWidgetReponseId(questionId: string): boolean {
  if (PERSISTENT_WIDGET_EXACT_IDS.has(questionId)) return true;
  return PERSISTENT_WIDGET_PREFIXES.some((prefix) => questionId.startsWith(prefix));
}

export function isQuestionAuxiliaryForInstance(questionId: string, instanceId: string): boolean {
  return AUXILIARY_PREFIXES.some((prefix) => questionId === `${prefix}${instanceId}`);
}

export function setDraftReponseValue(
  reponses: SpQuestionReponse[],
  instanceId: string,
  valeur: SpQuestionReponse['valeur'] | null | undefined,
): SpQuestionReponse[] {
  const draftKey = `${DRAFT_REPONSE_PREFIX}${instanceId}`;
  const filtered = reponses.filter((r) => r.question_id !== draftKey);
  if (valeur === null || valeur === undefined || (typeof valeur === 'string' && valeur === '')) {
    return filtered.length === reponses.length ? reponses : filtered;
  }
  const existing = reponses.find((r) => r.question_id === draftKey);
  if (existing && JSON.stringify(existing.valeur) === JSON.stringify(valeur)) {
    return reponses;
  }
  return [...filtered, { question_id: draftKey, valeur }];
}

export function getDraftReponseValue(
  reponses: SpQuestionReponse[],
  instanceId: string,
): SpQuestionReponse['valeur'] | undefined {
  return reponses.find((r) => r.question_id === `${DRAFT_REPONSE_PREFIX}${instanceId}`)?.valeur;
}

/**
 * Lors d'un retour à la question précédente (`goBack`), fusionne le snapshot
 * historique avec les valeurs des widgets (marge, indemnités, panier manuel, etc.)
 * saisies entre-temps, et place l'ancienne réponse de la question cible dans
 * `draft_<instanceId>` pour qu'elle pré-remplisse le champ et soit sauvegardée.
 */
export function mergeBackSnapshotReponses(
  snapshotReponses: SpQuestionReponse[],
  currentReponses: SpQuestionReponse[],
  targetInstanceId?: string,
): SpQuestionReponse[] {
  const cleanSnapshot = stripDraftReponses(snapshotReponses).filter(
    (r) => !isPersistentWidgetReponseId(r.question_id),
  );
  const currentWidgetEntries = currentReponses.filter((r) =>
    isPersistentWidgetReponseId(r.question_id),
  );

  let merged: SpQuestionReponse[] = [...cleanSnapshot, ...currentWidgetEntries];

  if (targetInstanceId) {
    const previousAnswer = currentReponses.find((r) => r.question_id === targetInstanceId);
    if (previousAnswer !== undefined) {
      merged = setDraftReponseValue(merged, targetInstanceId, previousAnswer.valeur);
    }
    const targetAux = currentReponses.filter((r) =>
      isQuestionAuxiliaryForInstance(r.question_id, targetInstanceId) && !r.question_id.startsWith('options_'),
    );
    if (targetAux.length > 0) {
      const auxIds = new Set(targetAux.map((r) => r.question_id));
      merged = [...merged.filter((r) => !auxIds.has(r.question_id)), ...targetAux];
    }
  }

  return merged;
}

function applyConsequencesPure(
  consequences: SpConsequence[],
  answeredValue: SpQuestionReponse['valeur'],
  currentHidden: Set<string>,
  currentShown: Set<string>,
  currentFilters: Map<string, SpFiltresCatalogue>,
  currentMessages: QuestionnaireMessageBubble[],
  formatReponseText: (valeur: SpQuestionReponse['valeur']) => string,
): {
  jumpTo: string | null;
  newHidden: Set<string>;
  newShown: Set<string>;
  newFilters: Map<string, SpFiltresCatalogue>;
  newMessages: QuestionnaireMessageBubble[];
} {
  let jumpTo: string | null = null;
  const newHidden = new Set(currentHidden);
  const newShown = new Set(currentShown);
  const newFilters = new Map(currentFilters);
  const newMessages = [...currentMessages];

  const matchesDeclencheur = (c: SpConsequence): boolean => {
    if (!c.valeur_declencheur) return true;
    return formatReponseText(answeredValue).toLowerCase() === c.valeur_declencheur.trim().toLowerCase();
  };

  for (const c of consequences) {
    if (!matchesDeclencheur(c)) continue;
    switch (c.type) {
      case 'afficher_question':
        if (c.question_id) {
          newShown.add(c.question_id);
          newHidden.delete(c.question_id);
        }
        break;
      case 'masquer_question':
        if (c.question_id) {
          newHidden.add(c.question_id);
          newShown.delete(c.question_id);
        }
        break;
      case 'aller_question':
        if (c.question_id) jumpTo = c.question_id;
        break;
      case 'filtrer_question':
        if (c.question_id && c.filtre) {
          newFilters.set(c.question_id, c.filtre);
        }
        break;
      case 'afficher_message':
        if (c.message_texte?.trim()) {
          newMessages.push({ from: 'bot', text: c.message_texte });
        }
        break;
      case 'renseigner_variable':
        break;
    }
  }

  return { jumpTo, newHidden, newShown, newFilters, newMessages };
}

/**
 * Reconstruit l'état complet du questionnaire (index courant, historique pour
 * le bouton « Revenir à la question précédente », bulles de messages, questions
 * affichées/masquées par conséquences et filtres dynamiques) à partir des
 * réponses déjà enregistrées (`initialReponses`).
 */
export function restoreQuestionnaireState(params: {
  expandedQuestions: ExpandedQuestionnaireItem[];
  initialReponses: SpQuestionReponse[];
  isQuestionVisibleWith: (
    eq: ExpandedQuestionnaireItem,
    reps: SpQuestionReponse[],
    hidden: Set<string>,
    shown: Set<string>,
  ) => boolean;
  resolveQuestionText: (eq: ExpandedQuestionnaireItem, reps: SpQuestionReponse[]) => string;
  formatReponseText: (valeur: SpQuestionReponse['valeur']) => string;
  startFromQuestionId?: string;
}): RestoredQuestionnaireState {
  const {
    expandedQuestions,
    initialReponses,
    isQuestionVisibleWith,
    resolveQuestionText,
    formatReponseText,
    startFromQuestionId,
  } = params;

  let hidden = new Set<string>();
  let shown = new Set<string>();
  let dynFilters = new Map<string, SpFiltresCatalogue>();
  let msgs: QuestionnaireMessageBubble[] = [];
  const hist: QuestionnaireSnapshot[] = [];

  if (expandedQuestions.length === 0) {
    return {
      currentIdx: 0,
      history: hist,
      messages: msgs,
      hiddenByConsequence: hidden,
      shownByConsequence: shown,
      dynamicFilters: dynFilters,
    };
  }

  if (startFromQuestionId) {
    const startIdx = expandedQuestions.findIndex((eq) => eq.question.id === startFromQuestionId);
    if (startIdx >= 0) {
      return {
        currentIdx: startIdx,
        history: hist,
        messages: msgs,
        hiddenByConsequence: hidden,
        shownByConsequence: shown,
        dynamicFilters: dynFilters,
      };
    }
  }

  const allInstanceIds = new Set(expandedQuestions.map((eq) => eq.instanceId));
  const isInstanceSpecificEntry = (questionId: string): boolean => {
    if (allInstanceIds.has(questionId)) return true;
    for (const prefix of AUXILIARY_PREFIXES) {
      if (questionId.startsWith(prefix) && allInstanceIds.has(questionId.slice(prefix.length))) {
        return true;
      }
    }
    return false;
  };

  let progressiveReps: SpQuestionReponse[] = stripDraftReponses(initialReponses).filter(
    (r) => !isInstanceSpecificEntry(r.question_id),
  );

  const findNextVisible = (
    fromIdx: number,
    reps: SpQuestionReponse[],
    h: Set<string>,
    s: Set<string>,
  ): number => {
    for (let i = fromIdx + 1; i < expandedQuestions.length; i++) {
      if (isQuestionVisibleWith(expandedQuestions[i], reps, h, s)) return i;
    }
    return expandedQuestions.length;
  };

  let idx = expandedQuestions.findIndex((eq) => isQuestionVisibleWith(eq, initialReponses, hidden, shown));
  if (idx < 0) {
    return {
      currentIdx: expandedQuestions.length,
      history: hist,
      messages: msgs,
      hiddenByConsequence: hidden,
      shownByConsequence: shown,
      dynamicFilters: dynFilters,
    };
  }

  const visited = new Set<number>();

  while (idx >= 0 && idx < expandedQuestions.length && !visited.has(idx)) {
    const eq = expandedQuestions[idx];
    const rep = initialReponses.find((r) => r.question_id === eq.instanceId);

    if (rep) {
      visited.add(idx);
      const botMsg: QuestionnaireMessageBubble = {
        from: 'bot',
        text: resolveQuestionText(eq, progressiveReps),
      };
      const msgsWithQuestion = [...msgs, botMsg];

      hist.push({
        reponses: [...progressiveReps],
        messages: msgsWithQuestion,
        hiddenByConsequence: new Set(hidden),
        shownByConsequence: new Set(shown),
        dynamicFilters: new Map(dynFilters),
        currentIdx: idx,
      });

      const auxEntries = initialReponses.filter((r) =>
        isQuestionAuxiliaryForInstance(r.question_id, eq.instanceId),
      );
      progressiveReps = [
        ...progressiveReps.filter(
          (r) =>
            r.question_id !== eq.instanceId &&
            !isQuestionAuxiliaryForInstance(r.question_id, eq.instanceId),
        ),
        rep,
        ...auxEntries,
      ];

      msgs = [
        ...msgsWithQuestion.filter((m) => !(m.from === 'bot' && m.variant === 'success')),
        { from: 'user', text: formatReponseText(rep.valeur) },
      ];

      const conseqResult = applyConsequencesPure(
        eq.question.consequences ?? [],
        rep.valeur,
        hidden,
        shown,
        dynFilters,
        msgs,
        formatReponseText,
      );
      hidden = conseqResult.newHidden;
      shown = conseqResult.newShown;
      dynFilters = conseqResult.newFilters;
      msgs = conseqResult.newMessages;

      if (conseqResult.jumpTo) {
        const jumpIdx = expandedQuestions.findIndex(
          (e) => e.question.id === conseqResult.jumpTo || e.instanceId === conseqResult.jumpTo,
        );
        if (jumpIdx >= 0 && !visited.has(jumpIdx)) {
          idx = jumpIdx;
          continue;
        }
      }

      idx = findNextVisible(idx, initialReponses, hidden, shown);
      continue;
    }

    // Si la question est facultative, sans brouillon en cours sur elle, et qu'une
    // question ultérieure a déjà reçu une réponse, c'est que l'utilisateur l'avait passée.
    const hasDraftOnCurrent = getDraftReponseValue(initialReponses, eq.instanceId) !== undefined;
    const hasAnsweredQuestionAfter = !hasDraftOnCurrent && !eq.question.obligatoire &&
      expandedQuestions.slice(idx + 1).some((laterEq) =>
        initialReponses.some((r) => r.question_id === laterEq.instanceId),
      );

    if (hasAnsweredQuestionAfter) {
      visited.add(idx);
      const botMsg: QuestionnaireMessageBubble = {
        from: 'bot',
        text: resolveQuestionText(eq, progressiveReps),
      };
      const msgsWithQuestion = [...msgs, botMsg];

      hist.push({
        reponses: [...progressiveReps],
        messages: msgsWithQuestion,
        hiddenByConsequence: new Set(hidden),
        shownByConsequence: new Set(shown),
        dynamicFilters: new Map(dynFilters),
        currentIdx: idx,
      });

      msgs = [
        ...msgsWithQuestion.filter((m) => !(m.from === 'bot' && m.variant === 'success')),
        { from: 'user', text: 'Passer' },
      ];

      idx = findNextVisible(idx, initialReponses, hidden, shown);
      continue;
    }

    break;
  }

  return {
    currentIdx: idx,
    history: hist,
    messages: msgs,
    hiddenByConsequence: hidden,
    shownByConsequence: shown,
    dynamicFilters: dynFilters,
  };
}
