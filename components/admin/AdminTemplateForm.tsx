'use client';

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Save, FileText, Settings, Sparkles, Upload, ArrowLeft } from 'lucide-react';
import { Step2UploadTemplate } from '../templates/Step2UploadTemplate';
import { TemplateData, ExcelState } from '../templates/TemplateWizard';
import { renderPromptTemplate, updateExpectedJsonStructureFromFields, generateMergedPrompt } from '@/lib/utils/prompt';
import { BUREAUTIQUE_DEFAULT_PROMPT } from '@/lib/templates/bureautique-prompt';
import { withRequiredTemplateFields } from '@/lib/templates/required-fields';
import {
  SA_EXTRACTION_MODELS,
  DEFAULT_CLAUDE_MODEL,
  CLAUDE_EFFORT_LEVELS,
  DEFAULT_CLAUDE_EFFORT,
  supportsClaudeEffort,
  isDeepSeekSaModel,
  isSaExtractionEligible,
} from '@/lib/ai/claude-models';
import { CustomFieldsEditor, type CustomArrayCategory, type CustomCategory, type CustomFieldDefinition } from '@/components/shared/CustomFieldsEditor';
import { UpdateExpectedJsonStructureButton } from '@/components/shared/UpdateExpectedJsonStructureButton';
import {
  getCategoryLabelForSecteur,
  getFieldsByCategoryForSecteur,
  getQuestionsForSecteur,
  syncSimpleToAdvanced,
  syncAdvancedToSimple,
  getFieldsCount,
  getAllSelectedFields,
  getAllKnownFields,
  MERGEABLE_CATEGORIES,
  getSelectedTelecomCategories,
  getMergeLabel,
  normalizeTemplateFieldPaths,
  type ViewMode,
} from './organizationFormConfig';

interface Props {
  organizationId: string;
  organizationName: string;
  secteur: string;
  template?: TemplateInput;
  isEditing?: boolean;
  initialPromptTemplate?: string;
  promptDefaults?: Record<string, string>;
}

type TemplateFileConfigInput = {
  custom_categories?: CustomCategory[];
  custom_array_fields?: CustomArrayCategory[];
  sheetMappings?: unknown[];
  arrayMappings?: unknown[];
} & Record<string, unknown>;

type TemplateInput = {
  id: string;
  nom?: string;
  file_type?: string;
  file_url?: string;
  file_name?: string | null;
  file_size_mb?: number;
  file_config?: TemplateFileConfigInput;
  description?: string;
  claude_model?: string;
  prompt_template?: string;
  merge_config?: string[];
} & Record<string, unknown>;

interface SheetMapping {
  sheetName: string;
  mapping: Record<string, string | string[]>;
}


export function AdminTemplateForm({ 
  organizationId, 
  secteur,
  template,
  isEditing = false,
  initialPromptTemplate,
  promptDefaults,
}: Props) {
  const router = useRouter();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [viewMode, setViewMode] = useState<ViewMode>('simple');
  const [showUpload, setShowUpload] = useState(false);
  const [isFileLoading, setIsFileLoading] = useState(false);
  
  const isSaRequiredForSecteur = (sec?: unknown) => sec === 'telephonie' || sec === 'bureautique';

  const [selectedQuestions, setSelectedQuestions] = useState<string[]>(
    isSaRequiredForSecteur(template?.secteur ?? secteur) ? ['situation_actuelle'] : [],
  );
  const [selectedFields, setSelectedFields] = useState<string[]>([]);
  const [customFieldDefinitions, setCustomFieldDefinitions] = useState<CustomFieldDefinition[]>([]);
  const [legacyCustomFields, setLegacyCustomFields] = useState<string[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [activeMerges, setActiveMerges] = useState<string[]>(
    Array.isArray(template?.merge_config) ? template.merge_config : []
  );

  const [customCategories, setCustomCategories] = useState<CustomCategory[]>(
    template?.file_config?.custom_categories || []
  );

  const [customArrayCategories, setCustomArrayCategories] = useState<CustomArrayCategory[]>(
    template?.file_config?.custom_array_fields || []
  );

  // État pour le fichier Excel (upload et mapping)
  const [excelState, setExcelState] = useState<ExcelState>({
    file: null,
    fileName: template?.file_name || null,
    sheets: [],
    mappings: (template?.file_config?.sheetMappings as unknown as SheetMapping[]) || [],
    arrayMappings: (template?.file_config?.arrayMappings as ExcelState['arrayMappings']) || [],
  });

  const DEFAULT_PROMPT = `Tu es un expert en analyse de documents commerciaux (factures téléphonie, contrats, etc.).

Analyse le(s) document(s) fourni(s) et extrais les informations demandées au format JSON.

STRUCTURE JSON ATTENDUE:
{
  "fournisseur": "Nom du fournisseur/distributeur actuel",
  "client": {
    "nom": "Nom du contact",
    "prenom": "Prénom",
    "email": "email@exemple.com",
    "fonction": "Fonction",
    "mobile": "06 XX XX XX XX",
    "fixe": "01 XX XX XX XX",
    "raison_sociale": "Nom de l'entreprise",
    "adresse": "Adresse complète",
    "code_postal": "75001",
    "ville": "Paris",
    "siret": "XXXXXXXXXXXXX",
    "ape": "Code APE",
    "capital": "Capital social",
    "forme_juridique": "SAS/SARL/etc",
    "rcs": "RCS"
  },
  "lignes": [
    {"numero_ligne": "0XXXXXXXXX", "type": "mobile|fixe|internet", "forfait": "Nom forfait", "quantite": "1", "tarif": "XX.XX", "date_fin_engagement": "JJ/MM/AAAA"}
  ],
  "location_materiel": [
    {"type": "Location", "quantite": "1", "materiel": "Description", "tarif": "XX.XX", "date_fin_engagement": "JJ/MM/AAAA"}
  ]
}

CHAMPS À EXTRAIRE:
{liste_champs_actifs}

RÈGLES:
- Retourne UNIQUEMENT un JSON valide
- Utilise null pour les informations absentes
- Les tarifs sont des nombres (29.99 et non "29,99€")
- Les tableaux peuvent contenir plusieurs éléments
- Extrais TOUTES les lignes trouvées dans le document

DOCUMENT(S):
{documents}

Réponds UNIQUEMENT avec le JSON, sans texte avant ou après.`;

  const [formData, setFormData] = useState({
    secteur: (template?.secteur as string | undefined) || (secteur === 'mixte' ? '' : secteur),
    nom: template?.nom || '',
    file_type: template?.file_type || 'excel',
    file_url: template?.file_url || '',
    file_name: template?.file_name || '',
    file_size_mb: template?.file_size_mb || 0,
    file_config: template?.file_config || {},
    description: template?.description || '',
    claude_model: template?.claude_model || DEFAULT_CLAUDE_MODEL,
    prompt_template: template?.prompt_template || promptDefaults?.[secteur] || initialPromptTemplate || (secteur === 'bureautique' ? BUREAUTIQUE_DEFAULT_PROMPT : DEFAULT_PROMPT),
  });

  // Charger les feuilles Excel si on édite un template existant avec un fichier Excel
  useEffect(() => {
    if (template?.file_type === 'excel' && template.file_url && excelState.sheets.length === 0) {
      const loadSheets = async () => {
        setIsFileLoading(true);
        try {
          const response = await fetch('/api/templates/parse-excel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fileUrl: template.file_url }),
          });

          const data = await response.json();
          if (!response.ok) throw new Error(data.error || 'Impossible de charger le fichier Excel');
          setExcelState(prev => ({ ...prev, sheets: data.sheets || [] }));
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Impossible de charger le fichier Excel');
        } finally {
          setIsFileLoading(false);
        }
      };
      loadSheets();
    }
  }, [template?.file_type, template?.file_url, excelState.sheets.length]);

  const currentQuestions = getQuestionsForSecteur(formData.secteur);

  // Initialiser les champs sélectionnés si on édite
  useEffect(() => {
    const champsActifs = template?.champs_actifs as string[] | undefined;
    if (champsActifs && champsActifs.length > 0) {
      const existingFields = normalizeTemplateFieldPaths(champsActifs);
      const allKnownFields = getAllKnownFields();
      const knownFields = existingFields.filter((f) => allKnownFields.includes(f));
      const unknownFields = existingFields.filter((f) => !allKnownFields.includes(f));
      setSelectedFields(knownFields);

      const defsFromConfig = (template?.file_config?.custom_fields as CustomFieldDefinition[]) || [];
      const defPaths = new Set(defsFromConfig.map((d) => d.fieldPath));
      const legacy = unknownFields.filter((f) => !defPaths.has(f));

      setCustomFieldDefinitions(defsFromConfig);
      setLegacyCustomFields(legacy);
      
      const questionsToSelect = currentQuestions
        .filter((q) => q.fields.length > 0 && q.fields.every((f) => existingFields.includes(f)))
        .map((q) => q.id);
      setSelectedQuestions(isSaRequiredForSecteur(template?.secteur ?? secteur)
        ? [...new Set([...questionsToSelect, 'situation_actuelle'])]
        : questionsToSelect);

      if (template?.merge_config) {
        setActiveMerges(template.merge_config);
      }
    }
  }, [currentQuestions, secteur, template?.secteur, template?.champs_actifs, template?.file_config?.custom_fields, template?.merge_config]);

  const customFieldsList = [...customFieldDefinitions.map((d) => d.fieldPath), ...legacyCustomFields].filter(Boolean);

  const fieldsCount = getFieldsCount(viewMode, selectedQuestions, currentQuestions, selectedFields, customFieldsList);
  const sectorFields = getFieldsByCategoryForSecteur(formData.secteur);

  const allFieldsForPrompt = withRequiredTemplateFields(formData.secteur, getAllSelectedFields(viewMode, selectedQuestions, currentQuestions, selectedFields, customFieldsList));

  const [isExpectedJsonOutOfSync, setIsExpectedJsonOutOfSync] = useState(false);
  const didInitExpectedJsonSync = useRef(false);

  useEffect(() => {
    if (!didInitExpectedJsonSync.current) {
      didInitExpectedJsonSync.current = true;
      return;
    }
    setIsExpectedJsonOutOfSync(true);
  }, [viewMode, selectedQuestions, selectedFields, customFieldDefinitions, legacyCustomFields, activeMerges]);

  const didInitMergePromptSync = useRef(false);

  useEffect(() => {
    if (!didInitMergePromptSync.current) {
      didInitMergePromptSync.current = true;
      return;
    }

    let nextPrompt = updateExpectedJsonStructureFromFields(formData.prompt_template, allFieldsForPrompt, { prune: true });
    if (activeMerges.length > 1) {
      nextPrompt = generateMergedPrompt(nextPrompt, activeMerges);
    }

    if (nextPrompt !== formData.prompt_template) {
      setFormData((prev) => ({ ...prev, prompt_template: nextPrompt }));
      setIsExpectedJsonOutOfSync(false);
    }
  }, [activeMerges, allFieldsForPrompt, formData.prompt_template]);

  const saveTemplate = async (update: Partial<TemplateData> = {}) => {
    const dataToSave = { ...formData, ...update };
    setIsLoading(true);
    setError('');

    try {
      const allFields = withRequiredTemplateFields(dataToSave.secteur, getAllSelectedFields(viewMode, selectedQuestions, currentQuestions, selectedFields, customFieldsList));
      
      if (allFields.length === 0) {
        setError('Veuillez sélectionner au moins un champ à extraire');
        setIsLoading(false);
        return;
      }
      if (!dataToSave.secteur) {
        setError('Choisissez une activité');
        setIsLoading(false);
        return;
      }
      if (isDeepSeekSaModel(dataToSave.claude_model) && !isSaExtractionEligible(dataToSave.secteur, allFields)) {
        setError('DeepSeek V4.1 Flash nécessite un template SA téléphonie.');
        setIsLoading(false);
        return;
      }

      const endpoint = isEditing && template?.id
        ? `/api/admin/templates/${template.id}/update`
        : '/api/admin/templates/create';
      
      const method = isEditing ? 'PATCH' : 'POST';

      // Générer le prompt final avec les fusions si actives
      const finalPrompt = activeMerges.length > 1 
        ? generateMergedPrompt(dataToSave.prompt_template, activeMerges)
        : dataToSave.prompt_template;

      const response = await fetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          organization_id: organizationId,
          secteur: dataToSave.secteur,
          nom: dataToSave.nom,
          description: dataToSave.description,
          file_type: dataToSave.file_type,
          file_url: dataToSave.file_url,
          file_name: dataToSave.file_name,
          file_size_mb: dataToSave.file_size_mb,
          file_config: dataToSave.file_config,
          claude_model: dataToSave.claude_model,
          prompt_template: finalPrompt,
          champs_actifs: allFields,
          merge_config: activeMerges,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Erreur lors de la sauvegarde');
      }

      const result = await response.json();
      const existingTemplateId = typeof template?.id === 'string' ? template.id : '';
      const nextTemplateId = typeof result?.template?.id === 'string' ? result.template.id : existingTemplateId;
      router.push(`/admin/clients/${organizationId}/templates/${nextTemplateId}`);
      router.refresh();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la sauvegarde');
    } finally {
      setIsLoading(false);
    }
  };

  const toggleQuestion = (questionId: string) => {
    if (isSaRequiredForSecteur(formData.secteur) && questionId === 'situation_actuelle') return;
    const newQuestions = selectedQuestions.includes(questionId) 
      ? selectedQuestions.filter((id) => id !== questionId) 
      : [...selectedQuestions, questionId];
    
    setSelectedQuestions(newQuestions);
    
    // Mettre à jour les fusions si une catégorie fusionnable est décochée
    const isTelecomCategory = MERGEABLE_CATEGORIES.some((cat) => cat.id === questionId);
    if (isTelecomCategory && activeMerges.includes(questionId)) {
      // Si on décoche une catégorie qui était dans la fusion, la retirer
      const newMerges = activeMerges.filter(id => id !== questionId);
      // Si moins de 2 catégories restent, désactiver la fusion
      setActiveMerges(newMerges.length >= 2 ? newMerges : []);
    }
  };

  const selectAllQuestions = () => {
    const newQuestions = selectedQuestions.length === currentQuestions.length 
      ? isSaRequiredForSecteur(formData.secteur) ? ['situation_actuelle'] : []
      : currentQuestions.map((q) => q.id);
    
    setSelectedQuestions(newQuestions);
    
    // Réinitialiser les fusions si on désélectionne tout
    if (newQuestions.length === 0) {
      setActiveMerges([]);
    }
  };

  const toggleField = (field: string) => {
    if (isSaRequiredForSecteur(formData.secteur) && field.startsWith('situation_actuelle.')) return;
    setSelectedFields((prev) =>
      prev.includes(field) ? prev.filter((f) => f !== field) : [...prev, field]
    );
  };

  const selectAllInCategory = (category: string) => {
    if (isSaRequiredForSecteur(formData.secteur) && category === 'situation_actuelle') return;
    const fields = sectorFields[category] || [];
    const allSelected = fields.every((f) => selectedFields.includes(f));
    if (allSelected) {
      setSelectedFields((prev) => prev.filter((f) => !fields.includes(f)));
    } else {
      setSelectedFields((prev) => [...new Set([...prev, ...fields])]);
    }
  };

  const saveCustomConfigToFileConfig = (
    nextDefs: CustomFieldDefinition[],
    nextCats: CustomCategory[],
    nextArrayCats: CustomArrayCategory[]
  ) => {
    setFormData((prev) => ({
      ...prev,
      file_config: {
        ...(prev.file_config || {}),
        custom_fields: nextDefs,
        custom_categories: nextCats,
        custom_array_fields: nextArrayCats,
      },
    }));
  };

  const handleCustomFieldsChange = (next: {
    customFieldDefinitions: CustomFieldDefinition[];
    legacyCustomFields: string[];
    customCategories: CustomCategory[];
    customArrayCategories: CustomArrayCategory[];
  }) => {
    setCustomFieldDefinitions(next.customFieldDefinitions);
    setLegacyCustomFields(next.legacyCustomFields);
    setCustomCategories(next.customCategories);
    setCustomArrayCategories(next.customArrayCategories);
    saveCustomConfigToFileConfig(next.customFieldDefinitions, next.customCategories, next.customArrayCategories);
  };

  const handleViewModeChange = (mode: ViewMode) => {
    if (mode === 'advanced') {
      setSelectedFields(syncSimpleToAdvanced(selectedQuestions, currentQuestions, selectedFields));
    } else {
      const next = syncAdvancedToSimple(selectedFields, currentQuestions);
      setSelectedQuestions(isSaRequiredForSecteur(formData.secteur) ? [...new Set([...next, 'situation_actuelle'])] : next);
    }
    setViewMode(mode);
  };

  // Calculer les champs actifs actuels pour les passer au wizard
  const currentAllFields = withRequiredTemplateFields(formData.secteur, getAllSelectedFields(viewMode, selectedQuestions, currentQuestions, selectedFields, customFieldsList));
  const templateDataWithFields = {
    ...formData,
    id: template?.id,
    merge_config: activeMerges,
    champs_actifs: currentAllFields
  };

  if (showUpload) {
    return (
      <div className="max-w-6xl mx-auto py-8">
        <button
          onClick={() => setShowUpload(false)}
          className="flex items-center gap-2 text-gray-600 hover:text-gray-900 mb-6"
        >
          <ArrowLeft className="w-4 h-4" />
          Retour au formulaire
        </button>

        {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-4 text-red-800">{error}</p>}
        {isFileLoading ? <div role="status" className="flex items-center gap-2 py-8"><Loader2 className="h-5 w-5 animate-spin" />Chargement du fichier Excel…</div> : <div className="bg-white rounded-lg border border-gray-200 p-8 shadow-sm">
          <Step2UploadTemplate
            organizationId={organizationId}
            templateData={templateDataWithFields as Partial<TemplateData>}
            updateTemplateData={(data) => setFormData(prev => ({ ...prev, ...data }))}
            excelState={excelState}
            updateExcelState={(data) => setExcelState(prev => ({ ...prev, ...data }))}
            secteur={formData.secteur}
            onNext={() => setShowUpload(false)}
            onPrev={() => setShowUpload(false)}
            isLoading={isLoading}
            onSave={() => void saveTemplate()}
            onExcelSave={(update) => void saveTemplate(update)}
          />
        </div>}
      </div>
    );
  }

  return (
    <form onSubmit={(event) => { event.preventDefault(); void saveTemplate(); }} className="space-y-8">
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4">
          <p className="text-sm text-red-800">{error}</p>
        </div>
      )}

      {/* Informations de base */}
      <div className="bg-white rounded-lg border border-gray-200 p-6">
        {secteur === 'mixte' && (
          <div className="mb-6">
            <label htmlFor="admin-template-secteur" className="block text-sm font-medium text-gray-700 mb-2">Activité du template *</label>
            <select
              id="admin-template-secteur"
              required
              disabled={isEditing}
              value={formData.secteur}
              onChange={(e) => {
                const next = e.target.value;
                setFormData((prev) => ({ ...prev, secteur: next, prompt_template: promptDefaults?.[next] || (next === 'bureautique' ? BUREAUTIQUE_DEFAULT_PROMPT : DEFAULT_PROMPT) }));
                setSelectedQuestions(isSaRequiredForSecteur(next) ? ['situation_actuelle'] : []);
                setSelectedFields([]);
                setActiveMerges([]);
                setSelectedCategory('all');
              }}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg"
            >
              <option value="">Choisir une activité</option>
              <option value="telephonie">Téléphonie</option>
              <option value="bureautique">Bureautique</option>
            </select>
          </div>
        )}
        <div className="flex items-center gap-3 mb-6">
          <div className="p-2 bg-purple-100 rounded-lg">
            <FileText className="w-5 h-5 text-purple-600" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-gray-900">Informations du template</h2>
            <p className="text-sm text-gray-600">Nom et type de fichier</p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Nom du template *
            </label>
            <input
              type="text"
              value={formData.nom}
              onChange={(e) => setFormData({ ...formData, nom: e.target.value })}
              className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              placeholder="Ex: Facture téléphonie"
              required
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Fichier Template Master
            </label>
            <div className="border border-gray-300 rounded-lg p-4">
              {formData.file_url ? (
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="p-2 bg-green-50 rounded">
                      <FileText className="w-6 h-6 text-green-600" />
                    </div>
                    <div>
                      <p className="font-medium text-gray-900">
                        {formData.file_name || 'Template configuré'}
                      </p>
                      <p className="text-xs text-gray-500 uppercase">
                        {formData.file_type} • {formData.file_size_mb ? `${formData.file_size_mb.toFixed(2)} MB` : 'Taille inconnue'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowUpload(true)}
                    className="text-sm text-blue-600 hover:text-blue-700 font-medium"
                  >
                    {formData.file_type === 'excel' ? 'Modifier le mapping Excel' : 'Modifier le fichier'}
                  </button>
                </div>
              ) : (
                <div className="text-center py-4">
                  <p className="text-sm text-gray-500 mb-3">
                    Aucun fichier template configuré
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowUpload(true)}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-blue-50 text-blue-700 rounded-lg hover:bg-blue-100 transition-colors text-sm font-medium"
                  >
                    <Upload className="w-4 h-4" />
                    Uploader et configurer
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="mt-6 pt-6 border-t border-gray-200 flex items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-gray-900">
              Fichiers de comparaison SA/SP (Excel &amp; Word)
            </h3>
            <p className="text-xs text-gray-500 mt-1">
              Affiche les boutons « SA/SP Excel » et « SA/SP Word » dans la fiche de proposition générée avec ce template.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={(formData.file_config as Record<string, unknown>)?.comparatif_sa_sp_actif === true}
            onClick={() => {
              const current = (formData.file_config as Record<string, unknown>)?.comparatif_sa_sp_actif === true;
              setFormData((prev) => ({
                ...prev,
                file_config: {
                  ...(prev.file_config as Record<string, unknown>),
                  comparatif_sa_sp_actif: !current,
                },
              }));
            }}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none ${
              (formData.file_config as Record<string, unknown>)?.comparatif_sa_sp_actif === true
                ? 'bg-blue-600'
                : 'bg-gray-200'
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition-transform ${
                (formData.file_config as Record<string, unknown>)?.comparatif_sa_sp_actif === true
                  ? 'translate-x-5'
                  : 'translate-x-0'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Configuration IA */}
      <div className="bg-white rounded-lg border border-gray-200 p-6">
        <div className="flex items-center gap-3 mb-6">
          <div className="p-2 bg-blue-100 rounded-lg">
            <Settings className="w-5 h-5 text-blue-600" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-gray-900">Configuration IA</h2>
            <p className="text-sm text-gray-600">Modèle et prompt d&apos;extraction pour ce template</p>
          </div>
        </div>

        <div className="space-y-6">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Modèle d&apos;extraction
            </label>
            <select
              value={formData.claude_model}
              onChange={(e) => setFormData({ ...formData, claude_model: e.target.value })}
              className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {(isSaExtractionEligible(formData.secteur, allFieldsForPrompt)
                ? SA_EXTRACTION_MODELS
                : SA_EXTRACTION_MODELS.filter((m) => !isDeepSeekSaModel(m.value) || m.value === formData.claude_model)
              ).map((m) => (
                <option key={m.value} value={m.value}>{m.label}</option>
              ))}
            </select>
            <p className="text-sm text-gray-500 mt-2">
              DeepSeek V4.1 Flash est disponible uniquement pour l&apos;extraction SA.
            </p>
          </div>

          {supportsClaudeEffort(formData.claude_model) && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Effort de raisonnement (Sonnet 5)
              </label>
              <select
                value={
                  ((formData.file_config as Record<string, unknown>)?.claude_effort as string) ||
                  DEFAULT_CLAUDE_EFFORT
                }
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    file_config: {
                      ...(formData.file_config as Record<string, unknown>),
                      claude_effort: e.target.value,
                    },
                  })
                }
                className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {CLAUDE_EFFORT_LEVELS.map((level) => (
                  <option key={level.value} value={level.value}>{level.label}</option>
                ))}
              </select>
              <p className="text-sm text-gray-500 mt-2">
                Pilote le volume de raisonnement (facturé au tarif de sortie). «&nbsp;Moyen&nbsp;»
                réduit nettement le coût par proposition sans perte notable sur l&apos;extraction.
              </p>
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Prompt personnalisé
            </label>
            <textarea
              value={formData.prompt_template}
              onChange={(e) => setFormData({ ...formData, prompt_template: e.target.value })}
              rows={10}
              className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono text-sm"
              placeholder="Prompt d'extraction..."
            />
            <div className="mt-2">
              <UpdateExpectedJsonStructureButton
                promptTemplate={formData.prompt_template}
                fields={allFieldsForPrompt}
                prune
                postProcess={(nextPrompt) =>
                  activeMerges.length > 1 ? generateMergedPrompt(nextPrompt, activeMerges) : nextPrompt
                }
                onUpdate={(nextPrompt) => {
                  setFormData({ ...formData, prompt_template: nextPrompt });
                  setIsExpectedJsonOutOfSync(false);
                }}
              />
              {isExpectedJsonOutOfSync && (
                <div className="mt-2 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  Vous avez modifié les champs à extraire. Pensez à cliquer sur “Mettre à jour la structure JSON…” pour synchroniser la structure.
                </div>
              )}
            </div>
            <p className="text-sm text-gray-500 mt-2">
              Variables disponibles : <code className="bg-gray-100 px-1 rounded">{'{liste_champs_actifs}'}</code>, <code className="bg-gray-100 px-1 rounded">{'{documents}'}</code>
            </p>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Prompt final (aperçu)
            </label>
            <pre className="w-full px-4 py-3 border border-gray-200 rounded-lg bg-gray-50 font-mono text-xs whitespace-pre-wrap max-h-80 overflow-y-auto">
              {renderPromptTemplate({
                prompt_template:
                  activeMerges.length > 1
                    ? generateMergedPrompt(formData.prompt_template, activeMerges)
                    : formData.prompt_template,
                champs_actifs: allFieldsForPrompt,
            secteur: formData.secteur,
              })}
            </pre>
            <p className="text-sm text-gray-500 mt-2">
              Cet aperçu est recalculé automatiquement à partir des champs sélectionnés.
            </p>
          </div>
        </div>
      </div>

      {/* Données à extraire */}
      <div className="bg-white rounded-lg border border-gray-200 p-6">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-green-100 rounded-lg">
              <Sparkles className="w-5 h-5 text-green-600" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-gray-900">Données à extraire</h2>
              <p className="text-sm text-gray-600">Choisissez les informations à extraire</p>
            </div>
          </div>
          <span className="text-sm text-gray-600 bg-blue-50 px-3 py-1 rounded-full">
            {fieldsCount} champ{fieldsCount > 1 ? 's' : ''}
          </span>
        </div>

        {/* Sélecteur de mode */}
        <div className="flex gap-2 mb-6 p-1 bg-gray-100 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => handleViewModeChange('simple')}
            className={`px-4 py-2 rounded-md text-sm font-medium flex items-center gap-2 transition-all ${
              viewMode === 'simple' ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-600'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            Vue Simple
          </button>
          <button
            type="button"
            onClick={() => handleViewModeChange('advanced')}
            className={`px-4 py-2 rounded-md text-sm font-medium flex items-center gap-2 transition-all ${
              viewMode === 'advanced' ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-600'
            }`}
          >
            <Settings className="w-4 h-4" />
            Vue Avancée
          </button>
        </div>

        {/* Vue Simple */}
        {viewMode === 'simple' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-sm text-gray-600">Sélectionnez ce que vous souhaitez extraire</p>
              <button
                type="button"
                onClick={selectAllQuestions}
                className="text-sm text-blue-600 font-medium"
              >
                {selectedQuestions.length === currentQuestions.length ? '✓ Tout désélectionner' : 'Tout sélectionner'}
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {currentQuestions.map((q) => (
                <div
                  key={q.id}
                  onClick={() => toggleQuestion(q.id)}
                  aria-disabled={isSaRequiredForSecteur(formData.secteur) && q.id === 'situation_actuelle'}
                  className={`p-4 border-2 rounded-lg cursor-pointer transition-all ${
                    (selectedQuestions.includes(q.id) || isSaRequiredForSecteur(formData.secteur) && q.id === 'situation_actuelle') ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:border-gray-300'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      checked={selectedQuestions.includes(q.id) || isSaRequiredForSecteur(formData.secteur) && q.id === 'situation_actuelle'}
                      disabled={isSaRequiredForSecteur(formData.secteur) && q.id === 'situation_actuelle'}
                      onChange={() => {}}
                      className="w-5 h-5 text-blue-600 rounded mt-1"
                    />
                    <div>
                      <h3 className="font-semibold text-gray-900">{q.question}</h3>
                      <p className="text-sm text-gray-600">{q.description}</p>
                      <span className="inline-block mt-2 text-xs text-gray-500 bg-gray-100 px-2 py-1 rounded">
                        {q.fields.length} champs
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Option de fusion dynamique - apparaît quand 2+ catégories sont sélectionnées */}
            {(() => {
              const selectedTelecomCats = getSelectedTelecomCategories(selectedQuestions, formData.secteur);
              if (selectedTelecomCats.length >= 2) {
                return (
                  <div className="mt-6 p-4 bg-purple-50 border border-purple-200 rounded-lg">
                    <h3 className="font-semibold text-purple-800 mb-2">
                      🔗 Fusionner des catégories
                    </h3>
                    <p className="text-sm text-purple-600 mb-3">
                      Cochez les catégories à fusionner dans un tableau unique (minimum 2).
                    </p>
                    
                    {/* Checkboxes pour chaque catégorie télécom sélectionnée */}
                    <div className="space-y-2 mb-3">
                      {selectedTelecomCats.map((catId) => {
                        const cat = MERGEABLE_CATEGORIES.find((c) => c.id === catId);
                        return (
                          <label key={catId} className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={activeMerges.includes(catId)}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setActiveMerges([...activeMerges, catId]);
                                } else {
                                  const newMerges = activeMerges.filter(id => id !== catId);
                                  setActiveMerges(newMerges.length >= 2 ? newMerges : []);
                                }
                              }}
                              className="w-4 h-4 text-purple-600 rounded border-purple-300 focus:ring-purple-500"
                            />
                            <span className="text-sm text-purple-700">{cat?.label}</span>
                          </label>
                        );
                      })}
                    </div>

                    {/* Affichage du résultat de la fusion */}
                    {activeMerges.length >= 2 && (
                      <div className="p-3 bg-purple-100 rounded-lg">
                        <p className="text-sm text-purple-800 font-medium mb-2">
                          ✓ Fusion : <strong>{getMergeLabel(activeMerges)}</strong>
                        </p>
                        <div className="text-xs text-purple-700">
                          <strong>Exemple de sortie JSON :</strong>
                          <pre className="mt-1 overflow-x-auto whitespace-pre-wrap bg-purple-50 p-2 rounded">
{`"lignes": [
${activeMerges.map((catId) => {
  const cat = MERGEABLE_CATEGORIES.find((c) => c.id === catId);
  return `  {"type": "${cat?.type}", "numero_ligne": "...", "forfait": "...", "tarif": "..."}`;
}).join(',\n')}
]`}
                          </pre>
                        </div>
                        {selectedTelecomCats.filter(c => !activeMerges.includes(c)).length > 0 && (
                          <p className="text-xs text-purple-600 mt-2">
                            📌 Non fusionné(s) : {getMergeLabel(selectedTelecomCats.filter(c => !activeMerges.includes(c)))} → tableau(x) séparé(s)
                          </p>
                        )}
                      </div>
                    )}

                    {activeMerges.length === 1 && (
                      <p className="text-xs text-orange-600 bg-orange-50 p-2 rounded">
                        ⚠️ Sélectionnez au moins 2 catégories pour activer la fusion.
                      </p>
                    )}
                  </div>
                );
              }
              return null;
            })()}
          </div>
        )}

        {/* Vue Avancée */}
        {viewMode === 'advanced' && (
          <div className="space-y-6">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setSelectedCategory('all')}
                className={`px-4 py-2 rounded-lg text-sm font-medium ${
                  selectedCategory === 'all' ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-700'
                }`}
              >
                Toutes
              </button>
              {Object.keys(sectorFields).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-4 py-2 rounded-lg text-sm font-medium ${
                    selectedCategory === cat ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-700'
                  }`}
                >
                  {getCategoryLabelForSecteur(formData.secteur, cat)}
                </button>
              ))}
              {customCategories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategory(cat.id)}
                  className={`px-4 py-2 rounded-lg text-sm font-medium ${
                    selectedCategory === cat.id ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-700'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {Object.entries(sectorFields)
              .filter(([cat]) => selectedCategory === 'all' || selectedCategory === cat)
              .map(([cat, fields]) => (
                <div key={cat} className="border border-gray-200 rounded-lg p-4">
                  <div className="flex items-center justify-between mb-4">
                    <h3 className="font-semibold text-gray-900">{getCategoryLabelForSecteur(formData.secteur, cat)}</h3>
                    <button
                      type="button"
                      onClick={() => selectAllInCategory(cat)}
                      className="text-sm text-blue-600 font-medium"
                    >
                      {fields.every((f) => selectedFields.includes(f)) ? '✓ Désélectionner' : 'Tout sélectionner'}
                    </button>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
                    {fields.map((field) => (
                      <label key={field} className="flex items-center gap-2 cursor-pointer p-2 rounded hover:bg-gray-50">
                        <input
                          type="checkbox"
                          checked={selectedFields.includes(field) || isSaRequiredForSecteur(formData.secteur) && field.startsWith('situation_actuelle.')}
                          disabled={isSaRequiredForSecteur(formData.secteur) && field.startsWith('situation_actuelle.')}
                          onChange={() => toggleField(field)}
                          className="w-4 h-4 text-blue-600 rounded"
                        />
                        <span className="text-sm text-gray-700">{field}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}

            <CustomFieldsEditor
              secteur={formData.secteur}
              activeMerges={activeMerges}
              selectedCategory={selectedCategory}
              reservedFieldPaths={getAllSelectedFields(viewMode, selectedQuestions, currentQuestions, selectedFields, [])}
              customFieldDefinitions={customFieldDefinitions}
              legacyCustomFields={legacyCustomFields}
              customCategories={customCategories}
              customArrayCategories={customArrayCategories}
              onChange={handleCustomFieldsChange}
            />
          </div>
        )}
      </div>

      {/* Actions */}
      <div className="flex items-center justify-end gap-4">
        <button
          type="button"
          onClick={() => router.back()}
          className="px-6 py-3 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors"
          disabled={isLoading}
        >
          Annuler
        </button>
        <button
          type="submit"
          disabled={isLoading || fieldsCount === 0}
          className="flex items-center gap-2 px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
        >
          {isLoading ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin" />
              {isEditing ? 'Enregistrement...' : 'Création...'}
            </>
          ) : (
            <>
              <Save className="w-5 h-5" />
              {isEditing ? 'Enregistrer' : 'Créer le template'}
            </>
          )}
        </button>
      </div>
    </form>
  );
}
