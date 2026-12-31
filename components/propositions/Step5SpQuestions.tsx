'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Loader2, Database, X, Play, GripHorizontal, User, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FloatingModal } from '@/components/ui/floating-modal';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { PropositionData } from './PropositionWizard';
import type { SpQuestion, SpQuestionReponse, SpAdresse, SuggestionsSpCompletes, CatalogueProduit, OrganizationPreferences, SpConfigCodesPromo, SpConfigLoyer, SpConfigRemises, SpConfigResiliation, SpConfigMoisOfferts, SpConfigResumeRef, SpConfigModeClient, SpLibellesConfig, SpPreferencesProduits, WordConfig } from '@/types';
import { SpQuestionnaireUI } from '@/components/sp/SpQuestionnaireUI';
import { FloatingSaInspector } from '@/components/propositions/FloatingSaInspector';
import { FloatingClientCoordonnees } from '@/components/propositions/FloatingClientCoordonnees';
import { buildQuestionnaireBgBackdrop } from '@/lib/sp/buildQuestionnaireBg';
import { stripDraftReponses } from '@/lib/sp/questionnaireState';

interface Props {
  secteur?: string;
  propositionData: Partial<PropositionData>;
  updatePropositionData: (data: Partial<PropositionData>) => void;
  onNext: () => void;
  onPrev: () => void;
}

type ExitIntent = 'close-modal' | 'browser-back';

export function Step5SpQuestions({ secteur, propositionData, updatePropositionData, onNext, onPrev }: Props) {
  const [questions, setQuestions] = useState<SpQuestion[]>([]);
  const [catalogue, setCatalogue] = useState<CatalogueProduit[]>([]);
  const [preferences, setPreferences] = useState<OrganizationPreferences>({});
  const [fournisseurs, setFournisseurs] = useState<string[]>([]);
  const [spConfigCodesPromo, setSpConfigCodesPromo] = useState<SpConfigCodesPromo | undefined>(undefined);
  const [spConfigLoyer, setSpConfigLoyer] = useState<SpConfigLoyer | undefined>(undefined);
  const [spConfigRemises, setSpConfigRemises] = useState<SpConfigRemises | undefined>(undefined);
  const [spConfigResiliation, setSpConfigResiliation] = useState<SpConfigResiliation | undefined>(undefined);
  const [spConfigMoisOfferts, setSpConfigMoisOfferts] = useState<SpConfigMoisOfferts | undefined>(undefined);
  const [spConfigResumeRef, setSpConfigResumeRef] = useState<SpConfigResumeRef | undefined>(undefined);
  const [spConfigModeClient, setSpConfigModeClient] = useState<SpConfigModeClient | undefined>(undefined);
  const [spLibelles, setSpLibelles] = useState<SpLibellesConfig | undefined>(undefined);
  const [spPreferencesProduits, setSpPreferencesProduits] = useState<SpPreferencesProduits | undefined>(undefined);
  const [loadingQuestions, setLoadingQuestions] = useState(true);
  const [generateError, setGenerateError] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [showSaResume, setShowSaResume] = useState(false);
  const [showCoordonnees, setShowCoordonnees] = useState(false);
  const [isQuestionnaireOpen, setIsQuestionnaireOpen] = useState(true);
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const [pendingExitIntent, setPendingExitIntent] = useState<ExitIntent | null>(null);
  const browserGuardArmedRef = useRef(false);
  const browserBackInterceptedRef = useRef(false);
  const allowBrowserNavigationRef = useRef(false);

  const templateId = propositionData.template_id;
  const hasQuestionnaireProgress = (propositionData.sp_reponses?.length ?? 0) > 0;
  const shouldGuardQuestionnaireExit = isQuestionnaireOpen && hasQuestionnaireProgress && !isGenerating;

  useEffect(() => {
    if (!templateId) return;
    Promise.all([
      fetch(`/api/templates/${templateId}/sp-questions`).then((r) => r.json()),
      fetch(`/api/catalogue/fournisseurs?template_id=${encodeURIComponent(templateId)}`).then((r) => r.json()),
      fetch(`/api/catalogue?template_id=${encodeURIComponent(templateId)}`).then((r) => r.json()),
      fetch('/api/settings/preferences').then((r) => r.json()),
      fetch(`/api/templates/${templateId}`).then((r) => r.json()),
    ]).then(([qData, fData, cData, pData, tData]) => {
      const qs: SpQuestion[] = ((qData.questions ?? []) as SpQuestion[])
        .filter((q) => q.actif)
        .sort((a, b) => a.ordre - b.ordre);
      setQuestions(qs);
      setFournisseurs(fData.fournisseurs ?? []);
      setCatalogue(cData.produits ?? []);
      setPreferences(pData.preferences ?? {});
      const fileCfg = tData.template?.file_config as WordConfig | undefined;
      if (fileCfg?.sp_config_loyer?.baremes) setSpConfigLoyer(fileCfg.sp_config_loyer);
      setSpConfigCodesPromo(fileCfg?.sp_config_codes_promo);
      setSpConfigRemises(fileCfg?.sp_config_remises);
      setSpConfigResiliation(fileCfg?.sp_config_resiliation ?? pData.preferences?.sp_config_resiliation);
      setSpConfigMoisOfferts(pData.preferences?.sp_config_mois_offerts);
      setSpConfigResumeRef(fileCfg?.sp_config_resume_ref);
      setSpConfigModeClient(fileCfg?.sp_config_mode_client);
      setSpLibelles(fileCfg?.sp_libelles);
      setSpPreferencesProduits(fileCfg?.sp_preferences_produits);
      setLoadingQuestions(false);
    }).catch(() => setLoadingQuestions(false));
  }, [templateId]);

  useEffect(() => {
    setIsQuestionnaireOpen(true);
    setShowSaResume(false);
    setShowCoordonnees(false);
  }, [templateId, propositionData.proposition_id]);

  // Persistance (debouncée) des éditions du panier SA dans `filled_data`.
  const saPersistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saPendingData = useRef<Record<string, unknown> | null>(null);

  // Persistance (debouncée + backup localStorage immédiat) des réponses SP dans `sp_reponses`.
  const spPersistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const spPendingReponses = useRef<SpQuestionReponse[] | null>(null);
  const savedResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const propIdRef = useRef(propositionData.proposition_id);
  useEffect(() => {
    propIdRef.current = propositionData.proposition_id;
  }, [propositionData.proposition_id]);

  const spStorageKey = propositionData.proposition_id
    ? `propal:sp-reponses:${propositionData.proposition_id}`
    : templateId
      ? `propal:sp-reponses:draft:${templateId}`
      : null;

  const persistSpReponses = useCallback((reponsesToSave: SpQuestionReponse[], isUnloading = false) => {
    const propId = propIdRef.current;
    if (!propId) return;
    if (!isUnloading) {
      if (savedResetTimerRef.current) clearTimeout(savedResetTimerRef.current);
      setSaveStatus('saving');
    }
    fetch(`/api/propositions/${propId}/update`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sp_reponses: reponsesToSave }),
      keepalive: true,
    })
      .then((res) => {
        if (!res.ok) throw new Error('Erreur sauvegarde SP');
        try {
          localStorage.removeItem(`propal:sp-reponses:${propId}:dirty`);
        } catch {
          // ignore storage errors
        }
        if (!isUnloading) {
          setSaveStatus('saved');
          savedResetTimerRef.current = setTimeout(() => setSaveStatus('idle'), 2500);
        }
      })
      .catch((e) => {
        console.error('Erreur persistance réponses SP:', e);
        if (!isUnloading) setSaveStatus('error');
      });
  }, []);

  const flushSpPersist = useCallback((isUnloading = false) => {
    if (spPersistTimer.current) {
      clearTimeout(spPersistTimer.current);
      spPersistTimer.current = null;
    }
    if (spPendingReponses.current) {
      const pending = spPendingReponses.current;
      spPendingReponses.current = null;
      persistSpReponses(pending, isUnloading);
    }
  }, [persistSpReponses]);

  // Restauration éventuelle d'une sauvegarde locale non encore acquittée (ex: coupure brutale).
  const hasRestoredLocalRef = useRef(false);
  useEffect(() => {
    if (hasRestoredLocalRef.current || !spStorageKey) return;
    hasRestoredLocalRef.current = true;
    try {
      const raw = localStorage.getItem(spStorageKey);
      const isDirty = localStorage.getItem(`${spStorageKey}:dirty`) === '1';
      const existingCount = propositionData.sp_reponses?.length ?? 0;
      if (raw && (isDirty || existingCount === 0)) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed) && parsed.length > 0) {
          const restored = parsed as SpQuestionReponse[];
          updatePropositionData({ sp_reponses: restored });
          if (propositionData.proposition_id) {
            persistSpReponses(restored);
          }
        }
      }
    } catch {
      // ignore storage errors
    }
  }, [spStorageKey, propositionData.sp_reponses?.length, propositionData.proposition_id, updatePropositionData, persistSpReponses]);

  const persistSaFilledData = useCallback((data: Record<string, unknown>) => {
    const propId = propIdRef.current;
    if (!propId) return;
    fetch(`/api/propositions/${propId}/update`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filled_data: data }),
      keepalive: true,
    }).catch((e) => console.error('Erreur persistance panier SA:', e));
  }, []);

  // Flush immédiat d'une sauvegarde SA en attente (avant génération / démontage).
  const flushSaPersist = useCallback(() => {
    if (saPersistTimer.current) {
      clearTimeout(saPersistTimer.current);
      saPersistTimer.current = null;
    }
    if (saPendingData.current) {
      persistSaFilledData(saPendingData.current);
      saPendingData.current = null;
    }
  }, [persistSaFilledData]);

  useEffect(() => {
    const handlePageHide = () => {
      flushSpPersist(true);
      flushSaPersist();
    };
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      if (savedResetTimerRef.current) clearTimeout(savedResetTimerRef.current);
      flushSpPersist(true);
      flushSaPersist();
    };
  }, [flushSpPersist, flushSaPersist]);

  const handleReponsesChange = useCallback(
    (nextReponses: SpQuestionReponse[]) => {
      updatePropositionData({ sp_reponses: nextReponses });
      if (spStorageKey) {
        try {
          localStorage.setItem(spStorageKey, JSON.stringify(nextReponses));
          localStorage.setItem(`${spStorageKey}:dirty`, '1');
        } catch {
          // ignore storage errors
        }
      }
      if (!propIdRef.current) return;
      spPendingReponses.current = nextReponses;
      if (savedResetTimerRef.current) clearTimeout(savedResetTimerRef.current);
      setSaveStatus('saving');
      if (spPersistTimer.current) clearTimeout(spPersistTimer.current);
      spPersistTimer.current = setTimeout(() => {
        spPersistTimer.current = null;
        const pending = spPendingReponses.current;
        spPendingReponses.current = null;
        if (pending) persistSpReponses(pending);
      }, 350);
    },
    [updatePropositionData, spStorageKey, persistSpReponses],
  );

  const handleUpdateDonneesExtraites = (next: Record<string, unknown>) => {
    updatePropositionData({ donnees_extraites: next });
    if (!propositionData.proposition_id) return; // simulation / brouillon → session only
    saPendingData.current = next;
    if (saPersistTimer.current) clearTimeout(saPersistTimer.current);
    saPersistTimer.current = setTimeout(() => {
      saPersistTimer.current = null;
      const data = saPendingData.current;
      saPendingData.current = null;
      if (data) persistSaFilledData(data);
    }, 600);
  };

  const disarmBrowserGuard = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (browserGuardArmedRef.current && window.history.state?.__sp_questionnaire_guard) {
      allowBrowserNavigationRef.current = true;
      window.history.back();
      window.setTimeout(() => {
        allowBrowserNavigationRef.current = false;
      }, 0);
    }
    browserGuardArmedRef.current = false;
  }, []);

  const closeQuestionnaire = useCallback(() => {
    flushSpPersist();
    flushSaPersist();
    disarmBrowserGuard();
    setIsQuestionnaireOpen(false);
    setShowSaResume(false);
    setShowCoordonnees(false);
  }, [disarmBrowserGuard, flushSpPersist, flushSaPersist]);

  const handlePrevStep = useCallback(() => {
    flushSpPersist();
    flushSaPersist();
    disarmBrowserGuard();
    onPrev();
  }, [disarmBrowserGuard, flushSpPersist, flushSaPersist, onPrev]);

  const requestQuestionnaireExit = useCallback((intent: ExitIntent) => {
    if (!hasQuestionnaireProgress || isGenerating) {
      if (intent === 'close-modal') closeQuestionnaire();
      return;
    }
    setPendingExitIntent(intent);
    setShowExitConfirm(true);
  }, [closeQuestionnaire, hasQuestionnaireProgress, isGenerating]);

  const handleExitCancel = useCallback(() => {
    setShowExitConfirm(false);
    if (pendingExitIntent === 'browser-back' && browserBackInterceptedRef.current && typeof window !== 'undefined') {
      window.history.pushState(
        { ...(window.history.state ?? {}), __sp_questionnaire_guard: true },
        '',
        window.location.href,
      );
      browserGuardArmedRef.current = true;
    }
    browserBackInterceptedRef.current = false;
    setPendingExitIntent(null);
  }, [pendingExitIntent]);

  const handleExitConfirm = useCallback(() => {
    const intent = pendingExitIntent;
    setShowExitConfirm(false);
    setPendingExitIntent(null);
    browserBackInterceptedRef.current = false;

    if (intent === 'browser-back' && typeof window !== 'undefined') {
      allowBrowserNavigationRef.current = true;
      closeQuestionnaire();
      window.history.back();
      return;
    }

    closeQuestionnaire();
  }, [closeQuestionnaire, pendingExitIntent]);

  useEffect(() => {
    if (typeof window === 'undefined' || !shouldGuardQuestionnaireExit) return;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      flushSpPersist(true);
      flushSaPersist();
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [shouldGuardQuestionnaireExit, flushSpPersist, flushSaPersist]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    if (shouldGuardQuestionnaireExit && !browserGuardArmedRef.current) {
      window.history.pushState(
        { ...(window.history.state ?? {}), __sp_questionnaire_guard: true },
        '',
        window.location.href,
      );
      browserGuardArmedRef.current = true;
      allowBrowserNavigationRef.current = false;
    }

    const handlePopState = () => {
      if (!shouldGuardQuestionnaireExit || allowBrowserNavigationRef.current) {
        browserGuardArmedRef.current = false;
        return;
      }
      browserBackInterceptedRef.current = true;
      browserGuardArmedRef.current = false;
      setPendingExitIntent('browser-back');
      setShowExitConfirm(true);
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [shouldGuardQuestionnaireExit]);

  const handleComplete = async (rawReponses: SpQuestionReponse[]) => {
    const reponses = stripDraftReponses(rawReponses);
    // S'assurer que les dernières éditions du panier SA et des réponses SP sont persistées avant la suite.
    if (spPersistTimer.current) {
      clearTimeout(spPersistTimer.current);
      spPersistTimer.current = null;
    }
    spPendingReponses.current = null;
    flushSaPersist();

    setIsGenerating(true);
    setGenerateError('');
    updatePropositionData({ sp_reponses: reponses });
    if (spStorageKey) {
      try {
        localStorage.setItem(spStorageKey, JSON.stringify(reponses));
        localStorage.removeItem(`${spStorageKey}:dirty`);
      } catch {
        // ignore storage errors
      }
    }

    try {
      const fournisseurRep = reponses.find((r) =>
        questions.find((q) => q.id === r.question_id && q.affichage === 'boutons_choix_unique' && q.source === 'catalogue')
      );
      const hasConsequenceTo = (qId: string, variable: string) =>
        questions.find((q) => q.id === qId && q.consequences?.some((c) => c.type === 'renseigner_variable' && c.variable_cible === variable));

      const adresseFactuRep = reponses.find((r) => hasConsequenceTo(r.question_id, 'sp_adresse_facturation'))
        ?? reponses.find((r) => questions.find((q) => q.id === r.question_id && q.affichage === 'adresse_complete'));
      const adresseLivraisonRep = reponses.find((r) => hasConsequenceTo(r.question_id, 'sp_adresse_livraison'));
      const livraisonIdentiqueRep = reponses.find((r) => hasConsequenceTo(r.question_id, 'sp_livraison_identique'));
      const materielRep = reponses.find((r) =>
        questions.find((q) => q.id === r.question_id && q.affichage === 'oui_non')
      );

      const fasTotal = reponses
        .filter((r) => r.question_id.startsWith('fas_'))
        .reduce((sum, r) => {
          const val = r.valeur;
          if (typeof val === 'string') {
            try {
              const parsed = JSON.parse(val);
              if (typeof parsed === 'object' && parsed !== null) {
                return sum + (Object.values(parsed) as string[]).reduce((s, v) => s + (parseFloat(String(v)) || 0), 0);
              }
            } catch { /* not JSON */ }
            return sum + (parseFloat(val) || 0);
          }
          return sum;
        }, 0);

      const body = {
        situation_actuelle: propositionData.donnees_extraites ?? {},
        catalogue,
        proposition_id: propositionData.proposition_id,
        force_regenerate: true,
        sp_questions_reponses: reponses,
        sp_fas_total: fasTotal,
        preferences: {
          fournisseur_prefere: fournisseurRep ? String(fournisseurRep.valeur) : undefined,
          proposer_materiel: materielRep ? (materielRep.valeur === true || materielRep.valeur === 'Oui') : false,
          adresse_facturation: adresseFactuRep?.valeur as SpAdresse | undefined,
          adresse_livraison: adresseLivraisonRep?.valeur as SpAdresse | undefined,
          livraison_identique: livraisonIdentiqueRep
            ? (livraisonIdentiqueRep.valeur === true || livraisonIdentiqueRep.valeur === 'Oui')
            : true,
        },
      };

      const res = await fetch('/api/propositions/generer-suggestions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error((err as { error?: string }).error ?? 'Erreur génération SP');
      }

      const data = await res.json() as SuggestionsSpCompletes;
      updatePropositionData({ suggestions_sp_completes: data });
      onNext();
    } catch (e) {
      setGenerateError(e instanceof Error ? e.message : 'Erreur inconnue');
    } finally {
      setIsGenerating(false);
    }
  };

  if (loadingQuestions) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="w-6 h-6 animate-spin text-gray-400" />
      </div>
    );
  }

  if (questions.length === 0) {
    return (
      <div className="space-y-6">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Étape 5 : Situation Proposée</h2>
          <p className="text-gray-500 mt-1">Aucune question SP n&apos;est configurée pour ce template.</p>
        </div>
        <div className="flex gap-3">
          <Button variant="outline" onClick={onPrev}>Précédent</Button>
          <Button onClick={onNext}>Continuer sans SP</Button>
        </div>
      </div>
    );
  }

  const saResume = propositionData.donnees_extraites;
  const saResumeText = saResume
    ? ((saResume.resume as string) || (saResume['résumé'] as string) || '')
    : '';

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Étape 5 : Situation Proposée</h2>
          <p className="text-gray-600 mt-1">Répondez aux questions pour paramétrer votre proposition dans une fenêtre dédiée.</p>
        </div>
        <Button
          type="button"
          onClick={() => setIsQuestionnaireOpen(true)}
          className="shrink-0 mt-1"
        >
          <Play className="w-4 h-4 mr-2" />
          Ouvrir le questionnaire
        </Button>
      </div>

      {generateError && (
        <div className="border border-red-200 rounded-lg bg-red-50 p-3">
          <p className="text-sm text-red-600">{generateError}</p>
        </div>
      )}

      {!isQuestionnaireOpen && (
        <div className="border border-dashed border-gray-300 rounded-xl bg-gray-50 px-5 py-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-sm font-medium text-gray-800">Le questionnaire SP s&apos;ouvre maintenant dans un modal.</p>
            <p className="text-sm text-gray-500 mt-1">
              Vous pouvez rouvrir la fenêtre à tout moment pour continuer le parcours.
            </p>
          </div>
          <div className="flex gap-3">
            <Button type="button" variant="outline" onClick={handlePrevStep}>
              Précédent
            </Button>
            <Button type="button" onClick={() => setIsQuestionnaireOpen(true)}>
              <Play className="w-4 h-4 mr-2" />
              Reprendre
            </Button>
          </div>
        </div>
      )}

      {isQuestionnaireOpen && (
        <>
          <FloatingModal
            defaultWidth={900}
            defaultHeight={640}
            backdrop={buildQuestionnaireBgBackdrop(preferences.sp_customization)}
            header={
              <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
                <div className="flex items-center gap-2">
                  <GripHorizontal className="w-4 h-4 text-gray-300" />
                  <div className="w-7 h-7 rounded-lg bg-green-100 flex items-center justify-center">
                    <Play className="w-4 h-4 text-green-600" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-gray-900">Construction de la proposition</h2>
                    <p className="text-xs text-gray-400">
                      Renseignez la situation proposée du client
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setShowCoordonnees((v) => !v);
                    }}
                    className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-gray-600 px-2 py-1 rounded-lg hover:bg-gray-100 transition-colors"
                  >
                    <User className="w-3.5 h-3.5" />
                    Coordonnées client
                  </button>
                  {saResumeText && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setShowSaResume((v) => !v);
                      }}
                      className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-gray-600 px-2 py-1 rounded-lg hover:bg-gray-100 transition-colors"
                    >
                      <Database className="w-3.5 h-3.5" />
                      Données SA
                    </button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => requestQuestionnaireExit('close-modal')}
                    className="h-7 w-7 p-0"
                    disabled={isGenerating}
                  >
                    <X className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            }
            footer={
              <div className="px-5 py-3 border-t border-gray-100 bg-gray-50 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <p className="text-xs text-gray-400">
                    {questions.length} question(s) configurée(s)
                  </p>
                  {saveStatus === 'saving' && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-blue-600">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Enregistrement…
                    </span>
                  )}
                  {saveStatus === 'saved' && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-emerald-600">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Sauvegardé automatiquement
                    </span>
                  )}
                  {saveStatus === 'error' && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-amber-600">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Sauvegardé localement
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="outline" onClick={handlePrevStep} disabled={isGenerating}>
                    Précédent
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => requestQuestionnaireExit('close-modal')}
                    disabled={isGenerating}
                  >
                    Fermer
                  </Button>
                </div>
              </div>
            }
          >
            <div className="px-5 py-4">
              {generateError && (
                <div className="mb-4 border border-red-200 rounded-lg bg-red-50 p-3">
                  <p className="text-sm text-red-600">{generateError}</p>
                </div>
              )}

              {isGenerating ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="w-6 h-6 animate-spin text-gray-400 mr-2" />
                  <span className="text-gray-500">Génération en cours...</span>
                </div>
              ) : (
                <SpQuestionnaireUI
                  key="sp-questionnaire"
                  questions={questions}
                  donneesExtraites={propositionData.donnees_extraites ?? {}}
                  catalogue={catalogue}
                  discountRules={spConfigRemises?.regles ?? preferences.sp_regles_remise ?? []}
                  spConfigRemises={spConfigRemises}
                  fournisseurs={fournisseurs}
                  initialReponses={propositionData.sp_reponses}
                  onReponsesChange={handleReponsesChange}
                  onComplete={handleComplete}
                  onUpdateDonneesExtraites={handleUpdateDonneesExtraites}
                  spConfigLoyer={spConfigLoyer}
                  spConfigResiliation={spConfigResiliation}
                  spIndemnitesReferenceDate={propositionData.suggestions_sp_completes?.sp_indemnites_calcul?.date_reference}
                  spConfigMoisOfferts={spConfigMoisOfferts}
                  spConfigResumeRef={spConfigResumeRef}
                  spConfigModeClient={spConfigModeClient}
                  spLibelles={spLibelles}
                  spPreferencesProduits={spPreferencesProduits}
                  spCodesPromo={spConfigCodesPromo?.codes ?? preferences.sp_codes_promo ?? []}
                  spCodesPromoMode={spConfigCodesPromo?.mode ?? preferences.sp_codes_promo_mode ?? 'addition'}
                  spCodesPromoCible={spConfigCodesPromo?.cible ?? 'totalite'}
                  spCodesPromoMasquerSaisie={spConfigCodesPromo?.masquer_saisie ?? preferences.sp_codes_promo_masquer_saisie ?? false}
                  objectifsConfig={preferences.sp_objectifs_config ?? []}
                  templateId={templateId}
                  design={preferences.sp_customization?.questionnaire_design ?? 'wizard'}
                  secteur={secteur === 'bureautique' ? 'bureautique' : 'telephonie'}
                  onCatalogueProductCreated={(prod) =>
                    setCatalogue((prev) => (prev.some((p) => p.id === prod.id) ? prev : [...prev, prod]))
                  }
                />
              )}
            </div>
          </FloatingModal>

          {showSaResume && saResume && saResumeText && (
            <FloatingSaInspector
              open={showSaResume}
              onClose={() => setShowSaResume(false)}
              donneesExtraites={saResume}
              text={saResumeText}
              title="Resume SA"
              secteur={secteur}
            />
          )}

          {showCoordonnees && (
            <FloatingClientCoordonnees
              open={showCoordonnees}
              onClose={() => setShowCoordonnees(false)}
              donneesExtraites={propositionData.donnees_extraites ?? {}}
              onSave={(next) => handleUpdateDonneesExtraites(next)}
            />
          )}

          <Dialog open={showExitConfirm} onOpenChange={(open) => !open && handleExitCancel()}>
            <DialogContent className="sm:max-w-[460px]">
              <DialogHeader>
                <div className="mb-2 flex items-center gap-3 text-amber-600">
                  <AlertTriangle className="h-6 w-6" />
                  <DialogTitle>Quitter le questionnaire ?</DialogTitle>
                </div>
                <DialogDescription>
                  Votre progression est enregistrée automatiquement : vous pourrez reprendre le questionnaire là où vous vous êtes arrêté.
                </DialogDescription>
              </DialogHeader>

              <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                {pendingExitIntent === 'browser-back'
                  ? 'Le navigateur a détecté une navigation arrière. Voulez-vous vraiment quitter le formulaire ?'
                  : 'Voulez-vous vraiment fermer le formulaire maintenant ?'}
              </div>

              <DialogFooter className="gap-2 sm:gap-0">
                <Button type="button" variant="secondary" onClick={handleExitCancel}>
                  Rester sur le formulaire
                </Button>
                <Button type="button" variant="destructive" onClick={handleExitConfirm}>
                  Quitter quand même
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}
