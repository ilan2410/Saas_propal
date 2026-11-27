'use client';

import { useMemo, useState, useRef, DragEvent } from 'react';
import { Upload, X, FileText, Loader2, CheckCircle2, ArrowRight, ArrowLeft, File, Image, User } from 'lucide-react';
import { PropositionData } from './PropositionWizard';
import { friendlyFileNameFromUrl } from '@/lib/utils/storage-filename';
import { checkDocumentLimits, CLAUDE_DOCUMENT_LIMITS, formatMB, type DocumentInfo } from '@/lib/ai/document-limits';
import { inspectDocument } from '@/lib/ai/document-inspect';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ClientCoordonneesFields, type ClientEdit } from '@/components/propositions/FloatingClientCoordonnees';

interface Props {
  propositionData: Partial<PropositionData>;
  updatePropositionData: (data: Partial<PropositionData>) => void;
  onNext: () => void;
  onPrev?: () => void;
  showCopieursCount?: boolean;
  canUseSansSa?: boolean;
  onSkipSa?: (sansSaData: Record<string, unknown>, nomClient: string, propositionId?: string) => void;
}

export function Step2UploadDocuments({
  propositionData,
  updatePropositionData,
  onNext,
  onPrev,
  showCopieursCount = false,
  canUseSansSa = false,
  onSkipSa,
}: Props) {
  const [entries, setEntries] = useState<{ file: File; info: DocumentInfo }[]>([]);
  const [rejections, setRejections] = useState<string[]>([]);
  const files = useMemo(() => entries.map((entry) => entry.file), [entries]);
  const [isUploading, setIsUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [showSansSaModal, setShowSansSaModal] = useState(false);
  const [isStartingSansSa, setIsStartingSansSa] = useState(false);
  const [sansSaError, setSansSaError] = useState('');
  const [clientForm, setClientForm] = useState<ClientEdit>(() => {
    const existingClient =
      propositionData.donnees_extraites &&
      typeof propositionData.donnees_extraites.client === 'object' &&
      propositionData.donnees_extraites.client !== null
        ? (propositionData.donnees_extraites.client as Record<string, unknown>)
        : {};
    const str = (key: string) =>
      typeof existingClient[key] === 'string' ? (existingClient[key] as string) : '';
    return {
      raison_sociale: str('raison_sociale') || (propositionData.nom_client ?? ''),
      nom: str('nom'),
      prenom: str('prenom'),
      fonction: str('fonction'),
      email: str('email'),
      mobile: str('mobile'),
      fixe: str('fixe'),
      adresse: str('adresse'),
      code_postal: str('code_postal'),
      ville: str('ville'),
      siret: str('siret'),
    };
  });
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleConfirmSansSa = async () => {
    const nomClient =
      clientForm.raison_sociale.trim() ||
      [clientForm.prenom.trim(), clientForm.nom.trim()].filter(Boolean).join(' ');
    if (!nomClient) {
      setSansSaError('Veuillez renseigner au moins la raison sociale ou le nom du client.');
      return;
    }

    setIsStartingSansSa(true);
    setSansSaError('');
    try {
      const activePropositionId = await ensureDraftPropositionId();
      const sansSaData: Record<string, unknown> = {
        ...(propositionData.donnees_extraites ?? {}),
        _sans_sa: true,
        client: {
          raison_sociale: clientForm.raison_sociale.trim() || nomClient,
          nom: clientForm.nom.trim(),
          prenom: clientForm.prenom.trim(),
          fonction: clientForm.fonction.trim(),
          email: clientForm.email.trim(),
          mobile: clientForm.mobile.trim(),
          fixe: clientForm.fixe.trim(),
          adresse: clientForm.adresse.trim(),
          code_postal: clientForm.code_postal.trim(),
          ville: clientForm.ville.trim(),
          siret: clientForm.siret.trim(),
        },
        situation_actuelle: {
          abonnements: [],
          locations: [],
          lignes: [],
          charges_variables: [],
          engagements: [],
          totaux: {
            total_abonnements_calcule: 0,
            total_locations_calcule: 0,
            total_solution_actuelle_calcule: 0,
            devise: 'EUR',
            precision: 'HT',
          },
          total_abonnements: 0,
          total_loyer_mensuel: 0,
          total_materiel: 0,
        },
      };

      if (activePropositionId) {
        const res = await fetch(`/api/propositions/${activePropositionId}/update`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            nom_client: nomClient,
            extracted_data: sansSaData,
            filled_data: sansSaData,
            current_step: 4,
            statut: 'ready',
          }),
        });
        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          throw new Error(errJson.error || 'Erreur lors de la sauvegarde');
        }
      }

      setShowSansSaModal(false);
      if (onSkipSa) {
        onSkipSa(sansSaData, nomClient, activePropositionId);
      } else {
        updatePropositionData({
          donnees_extraites: sansSaData,
          nom_client: nomClient,
          ...(activePropositionId ? { proposition_id: activePropositionId } : {}),
        });
        onNext();
      }
    } catch (error) {
      setSansSaError(error instanceof Error ? error.message : 'Erreur inconnue');
    } finally {
      setIsStartingSansSa(false);
    }
  };

  const uploadedUrls = useMemo(() => {
    return Array.isArray(propositionData.documents_urls)
      ? propositionData.documents_urls
      : [];
  }, [propositionData.documents_urls]);

  const persistSourceDocuments = (urls: string[], propositionId = propositionData.proposition_id) => {
    if (!propositionId) return;
    fetch(`/api/propositions/${propositionId}/update`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source_documents: urls,
        current_step: 2,
        statut: 'draft',
      }),
    }).catch(() => {});
  };

  const ensureDraftPropositionId = async (): Promise<string | undefined> => {
    if (propositionData.proposition_id) return propositionData.proposition_id;
    if (!propositionData.template_id) return undefined;

    sessionStorage.setItem('propal:proposition-wizard:createdAt', String(Date.now()));
    const res = await fetch('/api/propositions/draft', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        template_id: propositionData.template_id,
        current_step: 2,
      }),
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.details || json?.error || 'Erreur création du brouillon');
    }

    const nextId = typeof json?.proposition?.id === 'string' ? json.proposition.id : '';
    if (!nextId) {
      throw new Error('Réponse invalide: id de proposition manquant');
    }

    sessionStorage.setItem('propal:proposition-wizard:draftId', nextId);
    updatePropositionData({ proposition_id: nextId });
    return nextId;
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files || []);
    void addFiles(selectedFiles);
    e.target.value = '';
  };

  const addFiles = async (newFiles: File[]) => {
    // Types supportés : PDF et Images uniquement
    const supportedTypes = [
      'application/pdf', // PDF
      'image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp' // Images
    ];

    const accepted: { file: File; info: DocumentInfo }[] = [];
    const rejected: string[] = [];

    for (const file of newFiles) {
      if (!supportedTypes.includes(file.type)) {
        rejected.push(`« ${file.name} » : format non supporté (PDF, JPG, PNG, GIF ou WebP uniquement).`);
        continue;
      }
      if (file.size > CLAUDE_DOCUMENT_LIMITS.maxFileBytes) {
        rejected.push(`« ${file.name} » pèse ${formatMB(file.size)} : maximum ${formatMB(CLAUDE_DOCUMENT_LIMITS.maxFileBytes)} par fichier.`);
        continue;
      }
      const kind = file.type === 'application/pdf' ? 'pdf' : 'image';
      const info = await inspectDocument(file.name, kind, new Uint8Array(await file.arrayBuffer()));
      // Un fichier invalide à lui seul (image trop lourde, PDF trop long) est refusé tout de suite.
      const single = checkDocumentLimits([info]);
      const fileErrors = single.errors.filter((message) => message.includes(`« ${file.name} »`));
      if (fileErrors.length > 0) {
        rejected.push(...fileErrors);
        continue;
      }
      accepted.push({ file, info });
    }

    setRejections(rejected);
    if (accepted.length > 0) setEntries((prev) => [...prev, ...accepted]);
  };

  const removeFile = (index: number) => {
    setEntries((prev) => prev.filter((_, i) => i !== index));
  };

  const removeUploadedUrl = (index: number) => {
    const nextUrls = uploadedUrls.filter((_, i) => i !== index);
    updatePropositionData({ documents_urls: nextUrls });
    persistSourceDocuments(nextUrls);
  };

  const handleDragOver = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragging(false);
    
    const droppedFiles = Array.from(e.dataTransfer.files);
    void addFiles(droppedFiles);
  };

  const handleUpload = async () => {
    if (files.length === 0) {
      if (uploadedUrls.length > 0) {
        if (propositionData.proposition_id) {
          fetch(`/api/propositions/${propositionData.proposition_id}/update`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ current_step: 3, statut: 'draft' }),
          }).catch(() => {});
        }
        onNext();
        return;
      }

      alert('Veuillez ajouter au moins un document');
      return;
    }

    if (!limitCheck.ok) return;

    setIsUploading(true);

    try {
      const activePropositionId = await ensureDraftPropositionId();

      const formData = new FormData();
      files.forEach((file) => {
        formData.append('files', file);
      });
      if (activePropositionId) {
        formData.append('proposition_id', activePropositionId);
      }

      // L'API backend enverra directement les fichiers à l'ia (PDF et images supportés nativement)
      const response = await fetch('/api/propositions/upload-documents', {
        method: 'POST',
        body: formData,
      });

      if (!response.ok) {
        const body = await response.json().catch(() => null);
        if (response.status === 413 && body?.error) {
          setRejections(Array.isArray(body.limit_errors) ? body.limit_errors : [String(body.error)]);
          return;
        }
        throw new Error('Erreur upload');
      }

      const result = await response.json();

      updatePropositionData({
        documents_urls: [...uploadedUrls, ...(result.urls || [])],
      });

      persistSourceDocuments([...uploadedUrls, ...(result.urls || [])], activePropositionId);

      if (activePropositionId) {
        fetch(`/api/propositions/${activePropositionId}/update`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ current_step: 3, statut: 'draft' }),
        }).catch(() => {});
      }

      onNext();
    } catch (error) {
      console.error('Erreur upload:', error);
      alert('Erreur lors de l\'upload des documents');
    } finally {
      setIsUploading(false);
    }
  };

  const getFileIcon = (file: File) => {
    const type = file.type;
    
    // Images
    if (type.startsWith('image/')) {
      const ext = type.split('/')[1].toUpperCase();
      return { 
        icon: Image, 
        color: 'from-pink-500 to-pink-600', 
        bg: 'bg-pink-50', 
        text: 'text-pink-700',
        label: ext === 'JPEG' ? 'JPG' : ext
      };
    }
    
    // PDF
    if (type === 'application/pdf') {
      return { 
        icon: FileText, 
        color: 'from-red-500 to-red-600', 
        bg: 'bg-red-50', 
        text: 'text-red-700',
        label: 'PDF'
      };
    }
    
    // Fallback
    return { 
      icon: File, 
      color: 'from-gray-500 to-gray-600', 
      bg: 'bg-gray-50', 
      text: 'text-gray-700',
      label: 'FILE'
    };
  };

  const getUploadedFileIcon = (url: string) => {
    const name = getFileNameFromUrl(url);
    const lower = name.toLowerCase();

    if (lower.endsWith('.pdf')) {
      return {
        icon: FileText,
        color: 'from-red-500 to-red-600',
        bg: 'bg-red-50',
        text: 'text-red-700',
        label: 'PDF',
      };
    }

    const imageExts = ['.jpg', '.jpeg', '.png', '.gif', '.webp'];
    const foundExt = imageExts.find((ext) => lower.endsWith(ext));
    if (foundExt) {
      const extLabel = foundExt === '.jpeg' ? 'JPG' : foundExt.replace('.', '').toUpperCase();
      return {
        icon: Image,
        color: 'from-pink-500 to-pink-600',
        bg: 'bg-pink-50',
        text: 'text-pink-700',
        label: extLabel,
      };
    }

    return {
      icon: File,
      color: 'from-gray-500 to-gray-600',
      bg: 'bg-gray-50',
      text: 'text-gray-700',
      label: 'FILE',
    };
  };

  const totalSize = files.reduce((acc, file) => acc + file.size, 0);
  const totalSizeMB = (totalSize / 1024 / 1024).toFixed(2);
  // Contrôle cumulé sur les fichiers en attente (les documents déjà uploadés
  // sont revérifiés côté serveur au moment de l'extraction).
  const limitCheck = useMemo(() => checkDocumentLimits(entries.map((entry) => entry.info)), [entries]);

  const canContinue = files.length > 0 || uploadedUrls.length > 0;

  const getFileNameFromUrl = (url: string) => friendlyFileNameFromUrl(url);

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="border-b border-gray-200 pb-5">
        <h2 className="text-xl font-semibold text-gray-900">
          Documents du client
        </h2>
        <p className="mt-1 text-sm text-gray-500">
          {"Ajoutez les factures et contrats actuels : les données seront extraites pour construire la situation actuelle."}
        </p>
      </div>

      {showCopieursCount && (
        <div className="flex flex-col gap-3 rounded-lg border border-gray-200 bg-white px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <label htmlFor="copieurs-count" className="text-sm font-semibold text-gray-900">
              Nombre de copieurs
            </label>
            <p className="mt-1 text-sm text-gray-500">
              Détermine le nombre de matériels inclus dans la proposition.
            </p>
          </div>
          <input
            id="copieurs-count"
            type="number"
            min={1}
            step={1}
            value={Math.max(1, Number(propositionData.copieurs_count || 1))}
            onChange={(e) => {
              const n = Math.max(1, Number(e.target.value || 1));
              updatePropositionData({ copieurs_count: n });
            }}
            className="w-24 shrink-0 rounded-md border border-gray-300 bg-white px-3 py-2 text-right text-sm font-medium tabular-nums text-gray-900 focus:border-purple-500 focus:outline-none focus:ring-1 focus:ring-purple-500"
          />
        </div>
      )}

      {/* Option Proposition sans SA (réservée aux abonnés) */}
      {canUseSansSa && (
        <div className="flex flex-col gap-4 rounded-lg border border-gray-200 bg-white px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-gray-900">
                Pas de factures à analyser ?
              </h3>
              <span className="rounded border border-gray-200 bg-gray-50 px-1.5 py-0.5 text-[11px] font-medium text-gray-600">
                {"Inclus dans l'abonnement"}
              </span>
            </div>
            <p className="mt-1 text-sm text-gray-500">
              Démarrez une proposition sans situation actuelle et passez directement au configurateur. Elle ne compte pas dans votre quota mensuel.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setSansSaError('');
              setShowSansSaModal(true);
            }}
            disabled={isUploading || isStartingSansSa}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-800 transition-colors hover:border-gray-400 hover:bg-gray-50 disabled:opacity-50"
          >
            Démarrer sans SA
            <ArrowRight className="h-4 w-4 text-gray-500" />
          </button>
        </div>
      )}

      {/* Modal de saisie rapide des coordonnées client avant le questionnaire SP */}
      <Dialog open={showSansSaModal} onOpenChange={setShowSansSaModal}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <User className="w-5 h-5 text-emerald-600" />
              Coordonnées du client (Proposition sans SA)
            </DialogTitle>
            <DialogDescription>
              Renseignez le nom ou la raison sociale du client (et ses coordonnées si souhaité) avant de passer directement à la Situation Proposée.
            </DialogDescription>
          </DialogHeader>

          <div className="py-2">
            {sansSaError && (
              <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {sansSaError}
              </div>
            )}
            <ClientCoordonneesFields
              idPrefix="sans-sa-client"
              value={clientForm}
              onChange={(key, value) => setClientForm((prev) => ({ ...prev, [key]: value }))}
            />
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <button
              type="button"
              onClick={() => setShowSansSaModal(false)}
              disabled={isStartingSansSa}
              className="px-4 py-2 border border-gray-300 text-gray-700 rounded-lg text-sm font-medium hover:bg-gray-50"
            >
              Annuler
            </button>
            <button
              type="button"
              onClick={handleConfirmSansSa}
              disabled={isStartingSansSa}
              className="inline-flex items-center justify-center gap-2 px-5 py-2 bg-emerald-600 text-white rounded-lg text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50"
            >
              {isStartingSansSa ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Préparation...
                </>
              ) : (
                <>
                  Accéder à la Situation Proposée
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Upload Zone avec Drag & Drop */}
      <label
        htmlFor="file-upload"
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`block cursor-pointer rounded-lg border border-dashed px-6 py-12 text-center transition-colors ${
          isDragging
            ? 'border-purple-500 bg-purple-50/60'
            : 'border-gray-300 bg-gray-50/50 hover:border-gray-400 hover:bg-gray-50'
        }`}
      >
        <Upload className={`mx-auto h-6 w-6 ${isDragging ? 'text-purple-600' : 'text-gray-400'}`} />

        <p className="mt-4 text-sm text-gray-700">
          {isDragging ? (
            <span className="font-medium text-purple-700">Relâchez pour ajouter les fichiers</span>
          ) : (
            <>
              Glissez vos fichiers ici, ou{' '}
              <span className="font-medium text-purple-700 underline-offset-2 hover:underline">
                parcourez votre ordinateur
              </span>
            </>
          )}
        </p>

        <p className="mt-2 text-xs text-gray-500">
          PDF, JPG, PNG, GIF ou WebP. Une photo prise au téléphone convient aussi.
        </p>
        <p className="mt-1 text-xs text-gray-400">
          {`Jusqu'à ${formatMB(CLAUDE_DOCUMENT_LIMITS.maxFileBytes)} par fichier, ${formatMB(CLAUDE_DOCUMENT_LIMITS.maxImageBytes)} par image et ${CLAUDE_DOCUMENT_LIMITS.maxPdfPages} pages de PDF au total.`}
        </p>

        <input
          ref={fileInputRef}
          id="file-upload"
          type="file"
          className="sr-only"
          accept=".pdf,.jpg,.jpeg,.png,.gif,.webp"
          multiple
          onChange={handleFileChange}
        />
      </label>

      {/* Liste des fichiers */}
      {uploadedUrls.length > 0 && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xl font-bold text-gray-900 flex items-center gap-3">
              <div className="w-10 h-10 bg-gradient-to-br from-blue-500 to-blue-600 rounded-xl flex items-center justify-center shadow-lg shadow-blue-500/30">
                <CheckCircle2 className="w-5 h-5 text-white" />
              </div>
              Documents déjà uploadés
            </h3>
            <div className="flex items-center gap-4">
              <span className="px-3 py-1 bg-gray-100 text-gray-700 rounded-full text-sm font-semibold">
                {uploadedUrls.length} fichier{uploadedUrls.length > 1 ? 's' : ''}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3">
            {uploadedUrls.map((url, index) => {
              const fileConfig = getUploadedFileIcon(url);
              const Icon = fileConfig.icon;

              return (
              <div
                key={`${url}-${index}`}
                className="group flex items-center gap-4 p-4 bg-white rounded-xl border border-gray-200 hover:border-gray-300 hover:shadow-md transition-all duration-300"
              >
                <div className={`w-14 h-14 bg-gradient-to-br ${fileConfig.color} rounded-xl flex flex-col items-center justify-center shadow-lg flex-shrink-0 group-hover:scale-110 transition-transform`}>
                  <Icon className="w-6 h-6 text-white mb-0.5" />
                  <span className="text-[9px] font-bold text-white">{fileConfig.label}</span>
                </div>

                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-gray-900 truncate mb-1">
                    {getFileNameFromUrl(url)}
                  </p>
                  <div className="flex items-center gap-3">
                    <span className={`px-2 py-0.5 ${fileConfig.bg} ${fileConfig.text} text-xs font-semibold rounded-md uppercase`}>
                      {fileConfig.label}
                    </span>
                  </div>
                </div>

                <button
                  onClick={() => removeUploadedUrl(index)}
                  disabled={isUploading}
                  className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-all flex-shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
                  title="Retirer ce document"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              );
            })}
          </div>
        </div>
      )}

      {rejections.length > 0 && (
        <div role="alert" className="bg-amber-50 border border-amber-300 rounded-xl p-4 text-sm text-amber-900">
          <p className="font-semibold mb-1">Certains fichiers n&apos;ont pas été ajoutés :</p>
          <ul className="list-disc pl-5 space-y-1">
            {rejections.map((message, i) => <li key={i}>{message}</li>)}
          </ul>
        </div>
      )}

      {files.length > 0 && !limitCheck.ok && (
        <div role="alert" className="bg-red-50 border border-red-300 rounded-xl p-4 text-sm text-red-800">
          <p className="font-semibold mb-1">Ces documents dépassent les limites d&apos;analyse :</p>
          <ul className="list-disc pl-5 space-y-1">
            {limitCheck.errors.map((message, i) => <li key={i}>{message}</li>)}
          </ul>
        </div>
      )}

      {files.length > 0 && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xl font-bold text-gray-900 flex items-center gap-3">
              <div className="w-10 h-10 bg-gradient-to-br from-green-500 to-green-600 rounded-xl flex items-center justify-center shadow-lg shadow-green-500/30">
                <CheckCircle2 className="w-5 h-5 text-white" />
              </div>
              Fichiers prêts à uploader
            </h3>
            <div className="flex items-center gap-4">
              <span className="px-3 py-1 bg-gray-100 text-gray-700 rounded-full text-sm font-semibold">
                {files.length} fichier{files.length > 1 ? 's' : ''}
              </span>
              <span className="px-3 py-1 bg-blue-100 text-blue-700 rounded-full text-sm font-semibold">
                {totalSizeMB} MB
              </span>
              {(() => {
                const ratio = limitCheck.tokenBudget > 0 ? limitCheck.estimatedTokens / limitCheck.tokenBudget : 0;
                const over = ratio > 1;
                const percent = Math.min(100, Math.round(ratio * 100));
                return (
                  <div
                    className="w-40"
                    role="progressbar"
                    aria-label={over ? 'Capacité d’analyse dépassée' : 'Capacité d’analyse utilisée'}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={percent}
                    title={over ? 'Ces documents dépassent la capacité d’analyse' : 'Capacité d’analyse utilisée'}
                  >
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-gray-200">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${over ? 'bg-red-500' : 'bg-green-500'}`}
                        style={{ width: `${over ? 100 : Math.max(percent, 2)}%` }}
                      />
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3">
            {files.map((file, index) => {
              const fileConfig = getFileIcon(file);
              const Icon = fileConfig.icon;

              return (
                <div
                  key={index}
                  className="group flex items-center gap-4 p-4 bg-white rounded-xl border border-gray-200 hover:border-gray-300 hover:shadow-md transition-all duration-300"
                >
                  {/* Icon du fichier */}
                  <div className={`w-14 h-14 bg-gradient-to-br ${fileConfig.color} rounded-xl flex flex-col items-center justify-center shadow-lg flex-shrink-0 group-hover:scale-110 transition-transform`}>
                    <Icon className="w-6 h-6 text-white mb-0.5" />
                    <span className="text-[9px] font-bold text-white">{fileConfig.label}</span>
                  </div>

                  {/* Info du fichier */}
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-gray-900 truncate mb-1">
                      {file.name}
                    </p>
                    <div className="flex items-center gap-3">
                      <span className={`px-2 py-0.5 ${fileConfig.bg} ${fileConfig.text} text-xs font-semibold rounded-md uppercase`}>
                        {fileConfig.label}
                      </span>
                      <span className="text-xs text-gray-500">
                        {(file.size / 1024 / 1024).toFixed(2)} MB
                      </span>
                    </div>
                  </div>

                  {/* Bouton supprimer */}
                  <button
                    onClick={() => removeFile(index)}
                    className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-all flex-shrink-0"
                    title="Retirer ce fichier"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Conseils */}
      <div className="rounded-lg border border-gray-200 bg-white px-5 py-4">
        <h3 className="text-sm font-semibold text-gray-900">
          Pour une extraction fiable
        </h3>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-gray-600 marker:text-gray-300">
          <li>
            Privilégiez le PDF d&apos;origine : texte, tableaux et graphiques y sont lus sans perte.
          </li>
          <li>
            Pour une photo, cadrez le document entier, à plat et bien éclairé, sans reflet.
          </li>
          <li>
            Joignez toutes les pages de la facture ou du contrat, y compris les annexes tarifaires.
          </li>
        </ul>
      </div>

      {/* Actions */}
      <div className="flex justify-between items-center pt-8 border-t-2 border-gray-200">
        {onPrev ? (
          <button
            onClick={onPrev}
            disabled={isUploading}
            className="group px-6 py-3 border-2 border-gray-300 text-gray-700 rounded-xl hover:bg-gray-50 transition-all font-semibold flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <ArrowLeft className="w-5 h-5 group-hover:-translate-x-1 transition-transform" />
            Précédent
          </button>
        ) : (
          <div />
        )}

        <div className="flex items-center gap-4">
          <span className="text-sm text-gray-500">
            Étape 2 sur 3
          </span>
          <button
            onClick={handleUpload}
            disabled={!canContinue || isUploading || !limitCheck.ok}
            className="group px-8 py-4 bg-gradient-to-r from-purple-600 to-purple-700 text-white rounded-xl hover:from-purple-700 hover:to-purple-800 transition-all font-semibold text-lg shadow-lg shadow-purple-500/30 disabled:opacity-50 disabled:cursor-not-allowed disabled:shadow-none flex items-center gap-3 hover:scale-105 active:scale-95"
          >
            {isUploading ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" />
                Upload en cours...
              </>
            ) : (
              <>
                Continuer
                <ArrowRight className="w-5 h-5 group-hover:translate-x-1 transition-transform" />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
