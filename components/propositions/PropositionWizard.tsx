'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check } from 'lucide-react';
import { Step1SelectTemplate } from './Step1SelectTemplate';
import { Step2UploadDocuments } from './Step2UploadDocuments';
import { Step3ExtractData } from './Step3ExtractData';
import { Step5Generate } from './Step5Generate';
import { Step5SpQuestions } from './Step5SpQuestions';
import { Step5EditSp } from './Step5EditSp';
import { supportsSp } from '@/lib/templates/supportsSp';
import type { SuggestionsGenerees, SuggestionsSpCompletes, SpQuestionReponse, WordConfig } from '@/types';

const STEPS = [
  { id: 1, name: 'Template', description: 'Sélection' },
  { id: 2, name: 'Documents', description: 'Upload' },
  { id: 3, name: 'Extraction', description: 'IA' },
  { id: 4, name: 'Situation Proposée', description: 'IA + Validation' },
  { id: 5, name: 'Génération', description: 'Finalisation' },
];

export interface PropositionData {
  template_id: string;
  nom_client?: string;
  documents_urls: string[];
  donnees_extraites: Record<string, unknown>;
  proposition_id?: string;
  suggestions_generees?: SuggestionsGenerees | null;
  suggestions_editees?: SuggestionsGenerees | null;
  sp_reponses?: SpQuestionReponse[];
  suggestions_sp_completes?: SuggestionsSpCompletes;
}

export type PropositionTemplateSummary = {
  id: string;
  secteur?: 'telephonie' | 'bureautique';
  nom: string;
  file_type: string;
  description?: string | null;
  champs_actifs?: string[] | null;
  file_config?: unknown;
  statut?: string | null;
};

interface Props {
  templates: PropositionTemplateSummary[];
  secteur: string;
  initialData?: Partial<PropositionData>;
  initialStep?: number;
  /** Mode Proposition sans SA (actif uniquement si abonnement actif). */
  canUseSansSa?: boolean;
  /** Permission de générer / télécharger la proposition (défaut : autorisé). */
  canDownloadProposition?: boolean;
  /** Permission de télécharger les comparatifs SA/SP (défaut : autorisé). */
  canDownloadComparatifSaSp?: boolean;
}

export function PropositionWizard({
  templates,
  secteur,
  initialData,
  initialStep,
  canUseSansSa = false,
  canDownloadProposition = true,
  canDownloadComparatifSaSp = true,
}: Props) {
  const router = useRouter();
  const singleTemplateId = templates.length === 1 ? templates[0]?.id : undefined;
  const minStep = singleTemplateId ? 2 : 1;
  const [currentStep, setCurrentStep] = useState(
    Math.max(minStep, Number(initialStep || (singleTemplateId ? 2 : 1)))
  );
  const [editingQuestionnaire, setEditingQuestionnaire] = useState(false);
  const [propositionData, setPropositionData] = useState<Partial<PropositionData>>(() => {
    const initial = initialData || {};
    return {
      documents_urls: [],
      donnees_extraites: {},
      ...initial,
      template_id: initial.template_id || singleTemplateId,
    };
  });
  const selectedSecteur = templates.find((template) => template.id === propositionData.template_id)?.secteur ?? (secteur === 'bureautique' ? 'bureautique' : 'telephonie');
  const updatePropositionData = useCallback((data: Partial<PropositionData>) => {
    setPropositionData((prev) => ({ ...prev, ...data }));
  }, []);

  // Synchronise l'URL sur `/propositions/[id]/resume` dès que le brouillon atteint
  // l'étape SP (hors tour d'onboarding) afin qu'un rafraîchissement ou une coupure
  // recharge directement le brouillon et ses réponses SP depuis la base.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const propId = propositionData.proposition_id;
    if (!propId || currentStep < 4) return;
    if (
      window.location.pathname === '/propositions/new' &&
      !window.location.search.includes('tour=')
    ) {
      window.history.replaceState(
        window.history.state,
        '',
        `/propositions/${propId}/resume`,
      );
    }
  }, [propositionData.proposition_id, currentStep]);

  const persistProgress = async (data: Record<string, unknown>) => {
    if (!propositionData.proposition_id) return;
    try {
      await fetch(`/api/propositions/${propositionData.proposition_id}/update`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
    } catch (e) {
      console.error('Erreur persistance brouillon:', e);
    }
  };

  const nextStep = () => {
    if (currentStep < 5) {
      const next = currentStep + 1;
      setCurrentStep(next);
      persistProgress({ current_step: next, statut: 'draft' });
    }
  };

  const prevStep = () => {
    if (currentStep > minStep) {
      const isSansSa = Boolean(propositionData.donnees_extraites && propositionData.donnees_extraites._sans_sa);
      const prev = currentStep === 4 && isSansSa ? 2 : currentStep - 1;
      setCurrentStep(prev);
      persistProgress({ current_step: prev, statut: 'draft' });
    }
  };

  const handleComplete = (overridePropositionId?: string, querySuffix = '') => {
    try {
      sessionStorage.removeItem('propal:proposition-wizard:draftId');
      sessionStorage.removeItem('propal:proposition-wizard:createdAt');
    } catch {}

    const targetId = overridePropositionId || propositionData.proposition_id;
    if (targetId) {
      router.push(`/propositions/${targetId}${querySuffix}`);
    } else {
      router.push('/propositions');
    }
  };

  const isSelectedTemplateModeDirect = (): boolean => {
    const tpl = templates.find((t) => t.id === propositionData.template_id);
    if (!tpl || !supportsSp(tpl.file_type)) return false;
    const cfg = tpl.file_config as WordConfig | undefined;
    return cfg?.sp_config_mode_direct?.actif === true;
  };

  const isSelectedTemplateComparatifSaSpActif = (): boolean => {
    const tpl = templates.find((t) => t.id === propositionData.template_id);
    if (!tpl || !supportsSp(tpl.file_type)) return false;
    const cfg = tpl.file_config as WordConfig | undefined;
    return cfg?.comparatif_sa_sp_actif === true;
  };

  const canDownloadComparatifForTemplate = canDownloadComparatifSaSp && isSelectedTemplateComparatifSaSpActif();

  const handleAfterExtraction = () => {
    if (isSelectedTemplateModeDirect()) {
      // En mode direct, la SP se monte sur la fiche : ouvrir le mode guidé.
      handleComplete(undefined, '?guided=1');
    } else {
      nextStep();
    }
  };

  const handleSkipSa = (sansSaData: Record<string, unknown>, nomClient: string, propositionId?: string) => {
    updatePropositionData({
      donnees_extraites: sansSaData,
      nom_client: nomClient,
      ...(propositionId ? { proposition_id: propositionId } : {}),
    });
    if (isSelectedTemplateModeDirect()) {
      handleComplete(propositionId, '?guided=1');
    } else {
      setCurrentStep(4);
    }
  };

  return (
    <div className="space-y-8">
      {/* Steps Progress */}
      <div className="bg-white rounded-lg border border-gray-200 p-4 md:p-6 overflow-x-auto">
        <nav aria-label="Progress" className="min-w-[600px] md:min-w-0">
          <ol className="flex items-center justify-between">
            {STEPS.map((step, stepIdx) => (
              <li key={step.id} className={`relative ${stepIdx !== STEPS.length - 1 ? 'flex-1' : ''}`}>
                <div className="flex items-center">
                  <div className={`relative flex h-10 w-10 items-center justify-center rounded-full ${
                    currentStep > step.id ? 'bg-green-600' : currentStep === step.id ? 'border-2 border-green-600 bg-white' : 'border-2 border-gray-300 bg-white'
                  }`}>
                    {currentStep > step.id ? (
                      <Check className="h-5 w-5 text-white" />
                    ) : (
                      <span className={`text-sm font-semibold ${currentStep === step.id ? 'text-green-600' : 'text-gray-500'}`}>
                        {step.id}
                      </span>
                    )}
                  </div>
                  <div className="ml-4">
                    <p className={`text-sm font-medium ${currentStep >= step.id ? 'text-gray-900' : 'text-gray-500'}`}>
                      {step.name}
                    </p>
                    <p className="text-xs text-gray-500">{step.description}</p>
                  </div>
                  {stepIdx !== STEPS.length - 1 && (
                    <div
                      className={`absolute left-10 top-5 h-0.5 w-full ${currentStep > step.id ? 'bg-green-600' : 'bg-gray-300'}`}
                      style={{ marginLeft: '2.5rem' }}
                    />
                  )}
                </div>
              </li>
            ))}
          </ol>
        </nav>
      </div>

      {/* Step Content */}
      <div className="bg-white rounded-lg border border-gray-200 p-8">
        {currentStep === 1 && (
          <div id="step1-template-selector">
            <Step1SelectTemplate
              templates={templates}
              secteur={selectedSecteur}
              propositionData={propositionData}
              updatePropositionData={updatePropositionData}
              onNext={nextStep}
            />
          </div>
        )}
        {currentStep === 2 && (
          <div id="step2-upload-docs">
            <Step2UploadDocuments
              propositionData={propositionData}
              updatePropositionData={updatePropositionData}
              onNext={nextStep}
              onPrev={templates.length > 1 ? prevStep : undefined}
              canUseSansSa={canUseSansSa}
              onSkipSa={handleSkipSa}
            />
          </div>
        )}
        {currentStep === 3 && (
          <div id="step3-extracted-data">
            <Step3ExtractData
              isModeDirect={isSelectedTemplateModeDirect()}
              secteur={selectedSecteur}
              propositionData={propositionData}
              updatePropositionData={updatePropositionData}
              onNext={handleAfterExtraction}
              onPrev={prevStep}
            />
          </div>
        )}
        {currentStep === 4 && (
          <div id="step5-sp-questions">
            {(() => {
              const tpl = templates.find((t) => t.id === propositionData.template_id);
              if (!supportsSp(tpl?.file_type)) {
                return (
                  <div className="space-y-4">
                    <p className="text-gray-500">L&apos;étape SP est disponible uniquement pour les templates Word et Excel.</p>
                    <div className="flex gap-3">
                      <button onClick={prevStep} className="px-4 py-2 border rounded">Précédent</button>
                      <button onClick={nextStep} className="px-4 py-2 bg-green-600 text-white rounded">Continuer</button>
                    </div>
                  </div>
                );
              }

              if (propositionData.suggestions_sp_completes && !editingQuestionnaire) {
                return (
                  <Step5EditSp
                    propositionData={propositionData}
                    updatePropositionData={updatePropositionData}
                    onNext={nextStep}
                    onPrev={prevStep}
                    onReopenQuestionnaire={() => setEditingQuestionnaire(true)}
                    canDownloadComparatifSaSp={canDownloadComparatifForTemplate}
                  />
                );
              }
              return (
                <Step5SpQuestions
                  secteur={selectedSecteur}
                  propositionData={propositionData}
                  updatePropositionData={updatePropositionData}
                  onNext={() => {
                    setEditingQuestionnaire(false);
                    nextStep();
                  }}
                  onPrev={prevStep}
                />
              );
            })()}
          </div>
        )}
        {currentStep === 5 && (
          <div id="btn-generate-proposition">
            <Step5Generate
              propositionData={propositionData}
              onComplete={handleComplete}
              onPrev={prevStep}
              canDownloadProposition={canDownloadProposition}
              canDownloadComparatifSaSp={canDownloadComparatifForTemplate}
            />
          </div>
        )}
      </div>
    </div>
  );
}
