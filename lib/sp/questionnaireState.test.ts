import { describe, expect, it } from 'vitest';
import type { SpQuestion, SpQuestionReponse } from '@/types';
import {
  type ExpandedQuestionnaireItem,
  getDraftReponseValue,
  mergeBackSnapshotReponses,
  restoreQuestionnaireState,
  setDraftReponseValue,
  stripDraftReponses,
} from './questionnaireState';

function makeQuestion(overrides: Partial<SpQuestion> & { id: string }): SpQuestion {
  return {
    template_id: 'tpl-1',
    libelle: `Question ${overrides.id}`,
    ordre: 1,
    actif: true,
    obligatoire: true,
    affichage: 'texte_court',
    source: 'aucune',
    consequences: [],
    priorite_ia: 'normale',
    ...overrides,
  };
}

function expandSimple(questions: SpQuestion[]): ExpandedQuestionnaireItem[] {
  return questions.map((q) => ({
    question: q,
    instanceId: q.id,
    displayLabel: q.libelle,
    iterationIndex: -1,
  }));
}

describe('questionnaireState', () => {
  it('restores progress to the first unanswered visible question while preserving history and consequences', () => {
    const q1 = makeQuestion({
      id: 'q1',
      affichage: 'oui_non',
      consequences: [
        {
          type: 'masquer_question',
          question_id: 'q2',
          valeur_declencheur: 'Non',
        },
        {
          type: 'afficher_message',
          message_texte: 'Matériel ignoré',
          valeur_declencheur: 'Non',
        },
      ],
    });
    const q2 = makeQuestion({ id: 'q2', affichage: 'boutons_choix_multiple' });
    const q3 = makeQuestion({ id: 'q3', affichage: 'nombre', obligatoire: false });
    const q4 = makeQuestion({ id: 'q4', affichage: 'texte_court' });
    const q5 = makeQuestion({ id: 'q5', affichage: 'marge' });

    const expanded = expandSimple([q1, q2, q3, q4, q5]);
    const initialReponses: SpQuestionReponse[] = [
      { question_id: 'sp_marge_calculee', valeur: '1200' },
      { question_id: 'sp_total_indemnites', valeur: '450' },
      { question_id: 'q1', valeur: false },
      // q2 est masquée par conséquence de q1=Non
      // q3 est facultative et a été passée ("Passer")
      { question_id: 'q4', valeur: 'Client VIP' },
      { question_id: 'draft_q5', valeur: '1350' },
    ];

    const restored = restoreQuestionnaireState({
      expandedQuestions: expanded,
      initialReponses,
      isQuestionVisibleWith: (eq, _reps, hidden) => !hidden.has(eq.question.id),
      resolveQuestionText: (eq) => eq.displayLabel,
      formatReponseText: (v) => (typeof v === 'boolean' ? (v ? 'Oui' : 'Non') : String(v)),
    });

    // q1 répondue -> q2 masquée -> q3 passée -> q4 répondue -> doit atterrir sur q5 (index 4)
    expect(restored.currentIdx).toBe(4);
    expect(restored.hiddenByConsequence.has('q2')).toBe(true);
    expect(restored.history.map((h) => h.currentIdx)).toEqual([0, 2, 3]);
    expect(restored.messages.some((m) => m.from === 'bot' && m.text === 'Matériel ignoré')).toBe(true);
    expect(getDraftReponseValue(initialReponses, 'q5')).toBe('1350');
  });

  it('keeps widget values (marge, indemnités) when going back to a previous question and stores previous answer as draft', () => {
    const snapshotReponses: SpQuestionReponse[] = [
      { question_id: 'q1', valeur: 'Orange' },
      { question_id: 'sp_marge_calculee', valeur: '500' },
    ];
    const currentReponses: SpQuestionReponse[] = [
      { question_id: 'q1', valeur: 'Orange' },
      { question_id: 'q2', valeur: '15' },
      { question_id: 'sp_marge_calculee', valeur: '900' },
      { question_id: 'sp_loyer_mensuel_calculee', valeur: '48.5' },
      { question_id: 'sp_total_indemnites', valeur: '320' },
    ];

    const merged = mergeBackSnapshotReponses(snapshotReponses, currentReponses, 'q2');

    // q2 n'est plus dans les réponses validées, mais sa valeur est conservée dans draft_q2
    expect(merged.find((r) => r.question_id === 'q2')).toBeUndefined();
    expect(getDraftReponseValue(merged, 'q2')).toBe('15');
    // Les valeurs des widgets saisies entre-temps sont préservées
    expect(merged.find((r) => r.question_id === 'sp_marge_calculee')?.valeur).toBe('900');
    expect(merged.find((r) => r.question_id === 'sp_loyer_mensuel_calculee')?.valeur).toBe('48.5');
    expect(merged.find((r) => r.question_id === 'sp_total_indemnites')?.valeur).toBe('320');

    // stripDraftReponses retire bien les brouillons avant envoi final
    const finalReponses = stripDraftReponses(merged);
    expect(finalReponses.some((r) => r.question_id.startsWith('draft_'))).toBe(false);
  });

  it('setDraftReponseValue adds, updates, and removes draft entries cleanly', () => {
    const base: SpQuestionReponse[] = [{ question_id: 'q1', valeur: 'A' }];
    const withDraft = setDraftReponseValue(base, 'q2', '42');
    expect(getDraftReponseValue(withDraft, 'q2')).toBe('42');

    const cleared = setDraftReponseValue(withDraft, 'q2', '');
    expect(getDraftReponseValue(cleared, 'q2')).toBeUndefined();
    expect(cleared).toEqual(base);
  });
});
