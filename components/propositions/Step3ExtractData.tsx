'use client';

import { useState } from 'react';
import { 
  Loader2, 
  CheckCircle2, 
  AlertCircle, 
  ArrowRight, 
  ArrowLeft, 
  Sparkles, 
  Brain,
  FileText,
  FileSearch,
  Zap,
  AlertTriangle,
  ListChecks,
  Lock
} from 'lucide-react';
import { PropositionData } from './PropositionWizard';
import { SaResumeRenderer } from '@/components/propositions/SaResumeRenderer';
import { SaExtractionReview } from '@/components/propositions/SaExtractionReview';
import type { InvoiceAnalysisReport } from '@/lib/sa/invoice-analysis';
import { DirectSaEditor } from './DirectSaEditor';
import { isSaConfirmed } from '@/lib/sa/direct-confirmation';

type UnknownRecord = Record<string, unknown>;

interface UpgradePackSuggestion {
  id: 'starter' | 'pro' | 'business';
  label: string;
  propositions_incluses: number;
  prix_mensuel_ttc: number;
  cout_unitaire_ttc: number;
}

interface ExtractionQuote {
  tarif: number;
  tarif_hors_forfait?: number;
  surcharge: number;
  total_debit: number;
  sufficient: boolean;
  total_pages?: number;
  document_count?: number;
  credits?: number;
  covered_by_subscription?: boolean;
  is_hors_forfait?: boolean;
  propositions_restantes_abonnement?: number;
  abonnement_pack_label?: string | null;
  next_upgrade_pack?: UpgradePackSuggestion | null;
}

const formatEur = (amount: number) => `${amount.toFixed(2).replace('.', ',')} €`;

function isPlainObject(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

interface Props {
  secteur: string;
  propositionData: Partial<PropositionData>;
  updatePropositionData: (data: Partial<PropositionData>) => void;
  onNext: (data?: UnknownRecord) => void;
  onPrev: () => void;
  isModeDirect?: boolean;
}

export function Step3ExtractData({
  secteur,
  propositionData,
  updatePropositionData,
  onNext,
  onPrev,
  isModeDirect = false,
}: Props) {
  const initialExtractedData = isPlainObject(propositionData.donnees_extraites)
    && Object.keys(propositionData.donnees_extraites).length > 0
    ? propositionData.donnees_extraites
    : null;
  const initialControl = initialExtractedData && isPlainObject(initialExtractedData._extraction_control)
    ? initialExtractedData._extraction_control
    : null;
  const [isExtracting, setIsExtracting] = useState(false);
  const [extractionStatus, setExtractionStatus] = useState<'idle' | 'extracting' | 'success' | 'error'>(initialExtractedData ? 'success' : 'idle');
  const [extractedData, setExtractedData] = useState<UnknownRecord | null>(initialExtractedData);
  const [error, setError] = useState<string>('');
  const [creditsInfo, setCreditsInfo] = useState<{
    restants: number;
    debite: number;
    usedSubscriptionQuota?: boolean;
    propositionsRestantesAbonnement?: number | null;
  } | null>(null);
  const [requiresReview, setRequiresReview] = useState(initialControl?.status === 'review_required');
  const [reviewRequestedManually, setReviewRequestedManually] = useState(false);
  const [isCheckingCost, setIsCheckingCost] = useState(false);
  const [pendingQuote, setPendingQuote] = useState<ExtractionQuote | null>(null);
  const [upgradeSuggestion, setUpgradeSuggestion] = useState<UpgradePackSuggestion | null>(null);

  // Devis avant envoi : solde suffisant ? supplément pour documents volumineux ?
  // Rien n'est débité ni envoyé à l'IA tant que l'utilisateur n'a pas confirmé.
  const requestExtraction = async () => {
    setIsCheckingCost(true);
    setError('');
    setPendingQuote(null);
    setUpgradeSuggestion(null);
    try {
      const response = await fetch('/api/propositions/estimate-cost', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          template_id: propositionData.template_id,
          documents_urls: propositionData.documents_urls,
          proposition_id: propositionData.proposition_id,
        }),
      });
      const quote: ExtractionQuote & { error?: string; details?: string } = await response.json();
      if (!response.ok) throw new Error(quote.details || quote.error || 'Estimation impossible');

      if (quote.is_hors_forfait && quote.next_upgrade_pack) {
        setUpgradeSuggestion(quote.next_upgrade_pack);
      }

      if (!quote.sufficient) {
        const balance = typeof quote.credits === 'number' ? ` (solde : ${formatEur(quote.credits)})` : '';
        if (quote.is_hors_forfait) {
          throw new Error(
            `Crédits insuffisants : votre quota mensuel d'abonnement est épuisé. En hors-forfait, cette proposition nécessite ${formatEur(quote.total_debit)}${balance}.`,
          );
        }
        throw new Error(`Crédits insuffisants : cette proposition nécessite ${formatEur(quote.total_debit)}${balance}.`);
      }
      if (quote.surcharge > 0) {
        setPendingQuote(quote);
        return;
      }
      await startExtraction(false);
    } catch (error: unknown) {
      setError(error instanceof Error ? error.message : 'Erreur inconnue');
      setExtractionStatus('error');
    } finally {
      setIsCheckingCost(false);
    }
  };

  const startExtraction = async (acceptSurcharge: boolean) => {
    setIsExtracting(true);
    setExtractionStatus('extracting');
    setError('');
    setPendingQuote(null);

    try {
      const response = await fetch('/api/propositions/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          template_id: propositionData.template_id,
          documents_urls: propositionData.documents_urls,
          nom_client: propositionData.nom_client,
          proposition_id: propositionData.proposition_id,
          copieurs_count: secteur === 'bureautique' ? Math.max(1, Number(propositionData.copieurs_count || 1)) : 1,
          accept_surcharge: acceptSurcharge,
        }),
      });

      const result = await response.json();

      if (response.status === 409 && result.code === 'surcharge_required') {
        // Le serveur exige la confirmation du supplément (autorité côté serveur).
        setPendingQuote({ tarif: result.total_debit - result.surcharge, surcharge: result.surcharge, total_debit: result.total_debit, sufficient: true });
        setExtractionStatus('idle');
        return;
      }

      if (!response.ok) {
        if (result.next_upgrade_pack) {
          setUpgradeSuggestion(result.next_upgrade_pack);
        }
        throw new Error(result.details || result.error || 'Erreur extraction');
      }

      const nextExtractedData: UnknownRecord = isPlainObject(result.donnees_extraites) ? result.donnees_extraites : {};
      setExtractedData(nextExtractedData);
      setExtractionStatus('success');
      setRequiresReview(result.validation_status === 'review_required');

      if (result.credits_restants !== undefined || result.used_subscription_quota) {
        setCreditsInfo({
          restants: result.credits_restants ?? 0,
          debite: result.montant_debite ?? 0,
          usedSubscriptionQuota: Boolean(result.used_subscription_quota),
          propositionsRestantesAbonnement:
            typeof result.propositions_restantes_abonnement === 'number'
              ? result.propositions_restantes_abonnement
              : null,
        });
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('force-credits-refresh'));
      }

      updatePropositionData({
        donnees_extraites: nextExtractedData,
        proposition_id: result.proposition_id,
      });
    } catch (error: unknown) {
      console.error('Erreur extraction:', error);
      setError(error instanceof Error ? error.message : 'Erreur inconnue');
      setExtractionStatus('error');
    } finally {
      setIsExtracting(false);
    }
  };

  const handleNext = () => {
    if (extractionStatus !== 'success') {
      alert('Veuillez d\'abord lancer l\'extraction');
      return;
    }
    onNext(extractedData ?? undefined);
  };

  const resume =
    extractedData && typeof extractedData.resume === 'string'
      ? extractedData.resume
      : extractedData && typeof extractedData['résumé'] === 'string'
        ? (extractedData['résumé'] as string)
        : '';
  const extractionControl = extractedData && isPlainObject(extractedData._extraction_control)
    ? extractedData._extraction_control
    : null;
  const invoiceAnalysis = extractedData && isPlainObject(extractedData._invoice_analysis)
    ? extractedData._invoice_analysis as unknown as InvoiceAnalysisReport
    : null;
  const reviewTotal = extractionControl && typeof extractionControl.total_ht_mensuel_client === 'number'
    ? extractionControl.total_ht_mensuel_client
    : 0;
  const saTotaux =
    extractedData && isPlainObject(extractedData.situation_actuelle) && isPlainObject(extractedData.situation_actuelle.totaux)
      ? extractedData.situation_actuelle.totaux
      : null;
  const includeVariableCharges = saTotaux ? saTotaux.charges_variables_incluses !== false : true;

  // La vérification réécrit la situation actuelle : elle n'est plus permise dès
  // que les questions SP sont terminées (suggestions calculées sur ces données).
  const isReviewLocked =
    isSaConfirmed(extractedData)
    ||
    Boolean(propositionData.suggestions_sp_completes);
  const canReview = !isModeDirect && Boolean(invoiceAnalysis && propositionData.proposition_id) && !isReviewLocked;
  const isReviewOpen = canReview && (requiresReview || reviewRequestedManually);
  const showDirectEditor = isModeDirect && !isReviewLocked && Boolean(propositionData.proposition_id);

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="text-center">
        <div className="inline-flex items-center justify-center w-16 h-16 bg-gradient-to-br from-indigo-500 to-indigo-600 rounded-2xl mb-4 shadow-lg shadow-indigo-500/30">
          <Brain className="w-8 h-8 text-white" />
        </div>
        <h2 className="text-3xl font-bold text-gray-900 mb-2">
          Extraction des données
        </h2>
        <p className="text-gray-600 text-lg">
          Le système va analyser vos documents
        </p>
      </div>

      {/* Status Card */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
        {/* État Idle */}
        {extractionStatus === 'idle' && (
          <div className="p-12 text-center">
            <div className="inline-flex items-center justify-center w-24 h-24 bg-gradient-to-br from-gray-100 to-gray-200 rounded-2xl mb-6">
              <Brain className="w-12 h-12 text-gray-400" />
            </div>
            <h3 className="text-2xl font-bold text-gray-900 mb-3">
              Prêt pour l&apos;extraction
            </h3>
            <p className="text-gray-600 mb-8 max-w-md mx-auto">
              Le système va analyser automatiquement vos documents et extraire toutes les informations nécessaires selon votre template
            </p>
            {pendingQuote ? (
              <div role="alert" className="max-w-xl mx-auto bg-amber-50 border-2 border-amber-300 rounded-xl p-6 text-left">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="w-6 h-6 text-amber-600 flex-shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <h4 className="font-bold text-amber-900 text-lg mb-2">Documents volumineux</h4>
                    <p className="text-sm text-amber-800 mb-2">
                      L&apos;analyse de ces documents{pendingQuote.total_pages ? ` (${pendingQuote.total_pages} pages)` : ''} est coûteuse :
                      cette proposition débitera <strong>{formatEur(pendingQuote.surcharge)} supplémentaire</strong> sur vos crédits,
                      soit <strong>{formatEur(pendingQuote.total_debit)}</strong> au total.
                    </p>
                    <p className="text-sm text-amber-700">
                      Vous pouvez continuer, ou limiter les documents envoyés pour éviter ce supplément.
                    </p>
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row gap-3 mt-5">
                  <button
                    onClick={() => startExtraction(true)}
                    disabled={isExtracting}
                    className="flex-1 px-5 py-3 bg-gradient-to-r from-indigo-600 to-indigo-700 text-white rounded-xl font-semibold hover:from-indigo-700 hover:to-indigo-800 transition-all disabled:opacity-50"
                  >
                    Continuer ({formatEur(pendingQuote.total_debit)})
                  </button>
                  <button
                    onClick={onPrev}
                    className="flex-1 px-5 py-3 border-2 border-gray-300 text-gray-700 rounded-xl font-semibold hover:bg-gray-50 transition-all"
                  >
                    Limiter les documents
                  </button>
                </div>
              </div>
            ) : (
              <button
                onClick={requestExtraction}
                disabled={isCheckingCost}
                className="group px-8 py-4 bg-gradient-to-r from-indigo-600 to-indigo-700 text-white rounded-xl hover:from-indigo-700 hover:to-indigo-800 transition-all font-semibold text-lg shadow-lg shadow-indigo-500/30 flex items-center gap-3 mx-auto hover:scale-105 active:scale-95 disabled:opacity-60 disabled:hover:scale-100"
              >
                {isCheckingCost ? <Loader2 className="w-5 h-5 animate-spin" /> : <Sparkles className="w-5 h-5" />}
                {isCheckingCost ? 'Vérification des documents…' : "Lancer l'extraction"}
                <Zap className="w-5 h-5 group-hover:rotate-12 transition-transform" />
              </button>
            )}
          </div>
        )}

        {/* État Extracting */}
        {extractionStatus === 'extracting' && (
          <div className="p-12">
            <div className="max-w-2xl mx-auto">
              {/* Animation */}
              <div className="relative mb-8">
                <div className="absolute inset-0 flex items-center justify-center">
                  <div className="w-32 h-32 bg-gradient-to-br from-indigo-100 to-indigo-200 rounded-full animate-pulse"></div>
                </div>
                <div className="relative flex items-center justify-center">
                  <Loader2 className="w-20 h-20 text-indigo-600 animate-spin" />
                </div>
              </div>

              {/* Texte */}
              <div className="text-center mb-8">
                <h3 className="text-2xl font-bold text-gray-900 mb-3">
                  Extraction en cours...
                </h3>
                <p className="text-gray-600 text-lg">
                 Analyse vos documents en cours...
                </p>
              </div>

              {/* Étapes de progression */}
              <div className="space-y-4">
                <div className="flex items-center gap-4 p-4 bg-indigo-50 rounded-xl border border-indigo-200">
                  <div className="w-10 h-10 bg-gradient-to-br from-indigo-500 to-indigo-600 rounded-lg flex items-center justify-center flex-shrink-0">
                    <CheckCircle2 className="w-5 h-5 text-white" />
                  </div>
                  <div className="flex-1">
                    <p className="font-semibold text-indigo-900">Lecture des documents</p>
                    <p className="text-sm text-indigo-700">Analyse du contenu...</p>
                  </div>
                </div>

                <div className="flex items-center gap-4 p-4 bg-blue-50 rounded-xl border border-blue-200 animate-pulse">
                  <div className="w-10 h-10 bg-gradient-to-br from-blue-500 to-blue-600 rounded-lg flex items-center justify-center flex-shrink-0">
                    <Loader2 className="w-5 h-5 text-white animate-spin" />
                  </div>
                  <div className="flex-1">
                    <p className="font-semibold text-blue-900">Extraction des données</p>
                    <p className="text-sm text-blue-700">Identification des informations...</p>
                  </div>
                </div>

                <div className="flex items-center gap-4 p-4 bg-gray-50 rounded-xl border border-gray-200 opacity-50">
                  <div className="w-10 h-10 bg-gray-300 rounded-lg flex items-center justify-center flex-shrink-0">
                    <FileSearch className="w-5 h-5 text-gray-500" />
                  </div>
                  <div className="flex-1">
                    <p className="font-semibold text-gray-700">Structuration</p>
                    <p className="text-sm text-gray-500">En attente...</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* État Success */}
        {extractionStatus === 'success' && extractedData && (
          <div className="p-8 sm:p-10">
            <div className="mx-auto mb-6 flex max-w-5xl flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200/80 bg-emerald-50/60 px-4 py-3">
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="h-5 w-5 flex-shrink-0 text-emerald-600" />
                <span className="text-sm font-medium text-emerald-950">
                  Documents analysés
                </span>
              </div>
              {creditsInfo && (
                <span className="text-xs font-medium text-emerald-800/80 tabular-nums">
                  {creditsInfo.usedSubscriptionQuota
                    ? `1 proposition déduite du pack${
                        typeof creditsInfo.propositionsRestantesAbonnement === 'number'
                          ? ` (${creditsInfo.propositionsRestantesAbonnement} restante${creditsInfo.propositionsRestantesAbonnement > 1 ? 's' : ''} ce mois)`
                          : ''
                      }${creditsInfo.debite > 0 ? ` · Supplément : -${formatEur(creditsInfo.debite)}` : ''}`
                    : `-${formatEur(creditsInfo.debite)} · Solde : ${formatEur(creditsInfo.restants)}`}
                </span>
              )}
            </div>

            {upgradeSuggestion && !creditsInfo?.usedSubscriptionQuota && (
              <div className="mx-auto mb-6 flex max-w-5xl flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3">
                <div className="text-xs text-indigo-950">
                  <strong>Quota mensuel dépassé (hors-forfait) :</strong> cette proposition a été débitée sur vos crédits au tarif normal. Économisez sur vos prochaines propositions en passant au{' '}
                  <strong>{upgradeSuggestion.label}</strong> ({upgradeSuggestion.propositions_incluses} propositions SA/mois à{' '}
                  {formatEur(upgradeSuggestion.cout_unitaire_ttc)}/prop).
                </div>
                <a
                  href="/credits"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                >
                  Passer au {upgradeSuggestion.label}
                </a>
              </div>
            )}

            {isReviewOpen && invoiceAnalysis && propositionData.proposition_id && (
              <div className="mb-8 max-w-5xl mx-auto">
                <SaExtractionReview
                  propositionId={propositionData.proposition_id}
                  initialReport={invoiceAnalysis}
                  initialTotal={reviewTotal}
                  includeVariableCharges={includeVariableCharges}
                  mode={requiresReview ? 'alert' : 'manual'}
                  onValidated={(nextData) => {
                    setExtractedData(nextData);
                    setRequiresReview(false);
                    setReviewRequestedManually(false);
                    updatePropositionData({ donnees_extraites: nextData });
                  }}
                  onDismiss={() => {
                    setRequiresReview(false);
                    setReviewRequestedManually(false);
                  }}
                />
              </div>
            )}

            {showDirectEditor && propositionData.proposition_id && <DirectSaEditor
              propositionId={propositionData.proposition_id}
              data={extractedData}
              onConfirmed={next => {
                setExtractedData(next);
                updatePropositionData({ donnees_extraites: next });
                onNext(next);
              }}
            />}

            {/* Message de confirmation */}
            {!showDirectEditor && <>
            <div className={`${requiresReview && !isReviewLocked ? 'bg-amber-50 border-amber-200' : 'bg-green-50 border-green-200'} border rounded-xl p-4 max-w-2xl mx-auto`}>
              <div className="flex items-start gap-3">
                {requiresReview && !isReviewLocked
                  ? <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
                  : <CheckCircle2 className="w-5 h-5 text-green-600 flex-shrink-0 mt-0.5" />}
                <div className="flex-1">
                  <p className={`text-sm ${requiresReview && !isReviewLocked ? 'text-amber-800' : 'text-green-800'}`}>
                    {requiresReview && !isReviewLocked
                      ? <><strong>Total à vérifier</strong> - Le total HT mensuel recalculé semble incohérent. Vous pouvez le corriger ci-dessus, ou continuer sans corriger : rien ne bloque la suite.</>
                      : <><strong>Données validées</strong> - La situation actuelle est prête pour la suite.</>}
                  </p>
                  {canReview && !isReviewOpen && (
                    <button
                      type="button"
                      onClick={() => setReviewRequestedManually(true)}
                      className="mt-3 inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-white border border-green-300 text-green-800 hover:bg-green-100 transition-colors"
                    >
                      <ListChecks className="w-4 h-4" />
                      Vérifier le détail de la situation actuelle
                    </button>
                  )}
                  {isReviewLocked && invoiceAnalysis && (
                    <p className="mt-3 flex items-center gap-2 text-xs text-green-700">
                      <Lock className="w-3.5 h-3.5 flex-shrink-0" />
                      La situation actuelle est confirmée et ne peut plus être modifiée.
                    </p>
                  )}
                </div>
              </div>
            </div>

            {!!resume.trim() && (
              <div className="mt-8 max-w-3xl mx-auto bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
                <div className="p-4 border-b border-gray-100 bg-gradient-to-r from-gray-50 to-white">
                  <div className="flex items-center gap-3">
                    <div className="p-2 bg-indigo-100 rounded-lg">
                      <FileText className="w-5 h-5 text-indigo-600" />
                    </div>
                    <div>
                      <h4 className="text-lg font-bold text-gray-900">Résumé</h4>
                      <p className="text-sm text-gray-500 mt-0.5">
                        Synthèse automatique basée sur les documents fournis
                      </p>
                    </div>
                  </div>
                </div>
                <div className="p-6">
                  <SaResumeRenderer text={resume} donneesExtraites={extractedData} />
                </div>
              </div>
            )}
            </>}
          </div>
        )}

        {/* État Error */}
        {extractionStatus === 'error' && (
          <div className="p-12">
            <div className="text-center mb-8">
              <div className="inline-flex items-center justify-center w-24 h-24 bg-gradient-to-br from-red-500 to-red-600 rounded-2xl mb-6 shadow-lg shadow-red-500/30">
                <AlertCircle className="w-12 h-12 text-white" />
              </div>
              <h3 className="text-2xl font-bold text-gray-900 mb-3">
                Erreur d&apos;extraction
              </h3>
              <p className="text-red-600 text-lg mb-6 max-w-md mx-auto">
                {error}
              </p>
            </div>

            {/* Alert crédits insuffisants */}
            {error.includes('Crédits insuffisants') && (
              <div className="bg-gradient-to-r from-amber-50 to-orange-50 border-2 border-amber-300 rounded-xl p-6 mb-6 max-w-2xl mx-auto">
                <div className="flex items-start gap-4">
                  <div className="w-12 h-12 bg-gradient-to-br from-amber-500 to-amber-600 rounded-xl flex items-center justify-center flex-shrink-0">
                    <AlertTriangle className="w-6 h-6 text-white" />
                  </div>
                  <div className="flex-1">
                    <h4 className="font-bold text-amber-900 text-lg mb-2">
                      Crédits insuffisants
                    </h4>
                    <p className="text-sm text-amber-800 mb-3">
                      Votre solde de crédits est insuffisant pour effectuer cette extraction.
                    </p>
                    <div className="flex flex-wrap gap-3 mt-4">
                      {upgradeSuggestion && (
                        <a
                          href="/credits"
                          className="inline-flex items-center gap-2 px-4 py-2.5 bg-indigo-600 text-white text-sm font-semibold rounded-xl hover:bg-indigo-700 transition-colors shadow-sm"
                        >
                          Passer au {upgradeSuggestion.label} ({upgradeSuggestion.propositions_incluses} props — {formatEur(upgradeSuggestion.cout_unitaire_ttc)}/prop)
                        </a>
                      )}
                      <a
                        href="/credits"
                        className="inline-flex items-center gap-2 px-4 py-2.5 bg-amber-600 text-white text-sm font-semibold rounded-xl hover:bg-amber-700 transition-colors shadow-sm"
                      >
                        Recharger mes crédits ou gérer mon abonnement
                      </a>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Bouton réessayer */}
            <div className="text-center">
              <button
                onClick={requestExtraction}
                disabled={isCheckingCost}
                className="px-8 py-4 bg-gradient-to-r from-red-600 to-red-700 text-white rounded-xl hover:from-red-700 hover:to-red-800 transition-all font-semibold shadow-lg shadow-red-500/30 flex items-center gap-3 mx-auto hover:scale-105 active:scale-95"
              >
                <Zap className="w-5 h-5" />
                Réessayer l&apos;extraction
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Informations */}
      <div className="bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-200 rounded-xl p-6 shadow-sm">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 bg-gradient-to-br from-blue-500 to-blue-600 rounded-xl flex items-center justify-center flex-shrink-0 shadow-lg shadow-blue-500/30">
            <Brain className="w-6 h-6 text-white" />
          </div>
          <div className="flex-1">
            <h3 className="font-bold text-blue-900 text-lg mb-3">
              Comment fonctionne l&apos;extraction ?
            </h3>
            <ul className="space-y-2 text-sm text-blue-800">
              <li className="flex items-start gap-2">
                <span className="text-blue-600 mt-0.5">🤖</span>
                <span>Le système analyse intelligemment le contenu de vos documents (texte et images)</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-blue-600 mt-0.5">🎯</span>
                <span>Les informations sont extraites selon les champs configurés dans votre template</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-blue-600 mt-0.5">✏️</span>
                <span>{isModeDirect ? 'Après extraction, corrigez la SA avant de la confirmer définitivement.' : 'Vous pourrez vérifier et modifier les données à l’étape suivante.'}</span>
              </li>
            </ul>
          </div>
        </div>
      </div>

      {/* Actions */}
      <div className="flex justify-between items-center pt-8 border-t-2 border-gray-200">
        <button
          onClick={onPrev}
          disabled={isExtracting || isCheckingCost}
          className="group px-6 py-3 border-2 border-gray-300 text-gray-700 rounded-xl hover:bg-gray-50 transition-all font-semibold flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <ArrowLeft className="w-5 h-5 group-hover:-translate-x-1 transition-transform" />
          Précédent
        </button>

        {!showDirectEditor && <div className="flex items-center gap-4">
          <span className="text-sm text-gray-500">
            Étape 3 sur 3
          </span>
          <button
            onClick={handleNext}
            disabled={extractionStatus !== 'success'}
            className="group px-8 py-4 bg-gradient-to-r from-green-600 to-green-700 text-white rounded-xl hover:from-green-700 hover:to-green-800 transition-all font-semibold text-lg shadow-lg shadow-green-500/30 disabled:opacity-50 disabled:cursor-not-allowed disabled:shadow-none flex items-center gap-3 hover:scale-105 active:scale-95"
          >
            Terminer
            <ArrowRight className="w-5 h-5 group-hover:translate-x-1 transition-transform" />
          </button>
        </div>}
      </div>
    </div>
  );
}
