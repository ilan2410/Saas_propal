'use client';

import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import type { PropositionTemplate, SepaRumConfig, SpConfigResumeRef, WordConfig } from '@/types';
import { supportsSp } from '@/lib/templates/supportsSp';
import { estEnModeDirect, tousLesTemplatesSpEnModeDirect } from '@/lib/templates/modeDirect';
import { SepaRumManager } from '@/components/settings/SepaRumManager';

interface Props {
  templates: PropositionTemplate[];
  initialRumConfig?: SepaRumConfig | null;
}

function getWordTemplates(templates: PropositionTemplate[]) {
  return templates.filter((t) => supportsSp(t.file_type));
}

function getResumeRefConfig(template: PropositionTemplate | undefined): SpConfigResumeRef {
  if (!template) return { partie_fixe: '', partie_variable: null };
  const cfg = template.file_config as WordConfig | undefined;
  return cfg?.sp_config_resume_ref ?? { partie_fixe: '', partie_variable: null };
}

const PARTIE_VARIABLE_OPTIONS: { value: SpConfigResumeRef['partie_variable']; label: string }[] = [
  { value: null, label: 'Aucune' },
  { value: 'loyer_sans_marge', label: 'Loyer mensuel sans marge' },
  { value: 'loyer_avec_marge', label: 'Loyer mensuel avec marge' },
  { value: 'compteur', label: 'Compteur séquentiel' },
  { value: 'aleatoire', label: 'Numéro aléatoire (4 chiffres)' },
  { value: 'date', label: 'Date du jour (AAAAMMJJ)' },
];

const MOMENT_CALCUL_OPTIONS: { value: NonNullable<SpConfigResumeRef['moment_calcul']>; label: string }[] = [
  { value: 'etat_final', label: 'État final des réponses' },
  { value: 'fige_popup', label: 'Figé à l’affichage du popup récapitulatif' },
];

export function SpReferenceManager({ templates, initialRumConfig }: Props) {
  const wordTemplates = getWordTemplates(templates);
  const sansQuestions = tousLesTemplatesSpEnModeDirect(templates);
  const [templateId, setTemplateId] = useState<string>(wordTemplates[0]?.id ?? '');
  const [config, setConfig] = useState<SpConfigResumeRef>(() =>
    getResumeRefConfig(wordTemplates[0]),
  );
  const [isSaving, setIsSaving] = useState(false);

  const selectedTemplate = wordTemplates.find((t) => t.id === templateId);

  useEffect(() => {
    setConfig(getResumeRefConfig(selectedTemplate));
  }, [templateId]);

  const handleSave = async () => {
    if (!templateId || isSaving) return;
    setIsSaving(true);
    try {
      const currentCfg = (selectedTemplate?.file_config ?? {}) as WordConfig;
      const newFileConfig: WordConfig = { ...currentCfg, sp_config_resume_ref: config };

      const res = await fetch(`/api/templates/${templateId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_config: newFileConfig }),
      });
      if (!res.ok) throw new Error('Erreur serveur');
      toast.success('Configuration de référence enregistrée');
    } catch {
      toast.error('Erreur lors de la sauvegarde');
    } finally {
      setIsSaving(false);
    }
  };

  if (wordTemplates.length === 0) {
    return (
      <div className="space-y-6">
        <p className="text-sm text-gray-500">
          Aucun template compatible SP trouvé. Créez un template Word ou Excel SP pour configurer la référence de proposition.
        </p>
        <SepaRumManager initialConfig={initialRumConfig} />
      </div>
    );
  }

  const hasFixe = config.partie_fixe.trim().length > 0;
  const now = new Date();
  const exempleVariable =
    config.partie_variable === 'compteur'
      ? String(Math.max(1, Math.trunc(config.prochain_numero ?? 1))).padStart(4, '0')
      : config.partie_variable === 'aleatoire'
        ? '4829'
        : config.partie_variable === 'date'
          ? `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
          : config.partie_variable
            ? '1235'
            : null;
  const exempleRef = hasFixe
    ? exempleVariable
      ? `${config.partie_fixe}${exempleVariable}`
      : config.partie_fixe
    : null;

  return (
    <div className="space-y-6">
      {/* Sélecteur de template */}
      <div className="flex items-center gap-3">
        <label className="text-sm font-medium text-gray-700 shrink-0">Template :</label>
        <select
          value={templateId}
          onChange={(e) => setTemplateId(e.target.value)}
          className="px-3 py-1.5 border border-gray-300 rounded-lg text-sm bg-white"
        >
          {wordTemplates.map((t) => (
            <option key={t.id} value={t.id}>{t.nom}</option>
          ))}
        </select>
      </div>

      <div className="rounded-lg border border-gray-200 p-4 space-y-4 bg-gray-50/50">
        <div>
          <h4 className="text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1">
            Référence de la proposition
          </h4>
          <p className="text-sm text-gray-500">
            {sansQuestions ? (
              <>Configurez la référence de la proposition, reprise dans vos documents via la variable {'{{sp_reference}}'}.</>
            ) : (
              <>
                Configurez la référence affichée dans le popup récapitulatif (question SP de type &quot;Résumé + Référence&quot;).
                Elle n&apos;apparaît que si cette question est placée dans votre questionnaire SP.
              </>
            )}
          </p>
        </div>

        {/* Partie fixe */}
        <div className="space-y-1.5">
          <label className="text-sm font-medium text-gray-700">Partie fixe</label>
          <p className="text-xs text-gray-400">
            Texte statique affiché en début de référence (ex : &quot;REF-2026-&quot;, &quot;PROP/&quot;…)
          </p>
          <input
            type="text"
            value={config.partie_fixe}
            onChange={(e) => setConfig({ ...config, partie_fixe: e.target.value })}
            placeholder="Ex : REF-2026-"
            className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        {/* Partie variable */}
        <div className="space-y-1.5">
          <label className="text-sm font-medium text-gray-700">Partie variable</label>
          <p className="text-xs text-gray-400">
            Valeur calculée dynamiquement : montant du panier SP, compteur, numéro aléatoire ou date.
          </p>
          <select
            value={config.partie_variable ?? ''}
            onChange={(e) => setConfig({
              ...config,
              partie_variable: (e.target.value as SpConfigResumeRef['partie_variable']) || null,
            })}
            className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {PARTIE_VARIABLE_OPTIONS.map((opt) => (
              <option key={String(opt.value)} value={opt.value ?? ''}>{opt.label}</option>
            ))}
          </select>
        </div>

        {/* Prochain numéro (compteur) */}
        {config.partie_variable === 'compteur' && (
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-gray-700">Prochain numéro du compteur</label>
            <p className="text-xs text-gray-400">
              Incrémenté automatiquement de +1 à chaque proposition générée (formaté sur 4 chiffres, ex : 0001).
            </p>
            <input
              type="number"
              min={1}
              value={config.prochain_numero ?? 1}
              onChange={(e) => setConfig({
                ...config,
                prochain_numero: Math.max(1, parseInt(e.target.value || '1', 10) || 1),
              })}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        )}

        {/* Moment du calcul de la partie variable */}
        {config.partie_variable && !estEnModeDirect(selectedTemplate) && (
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-gray-700">Moment du calcul de la partie variable</label>
            <p className="text-xs text-gray-400">
              « État final » : la référence est recalculée à la génération du document sur l&apos;ensemble des réponses.
              « Figé » : on conserve la valeur telle qu&apos;elle a été affichée dans le popup récapitulatif pendant le questionnaire.
            </p>
            <select
              value={config.moment_calcul ?? 'etat_final'}
              onChange={(e) => setConfig({
                ...config,
                moment_calcul: e.target.value as SpConfigResumeRef['moment_calcul'],
              })}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {MOMENT_CALCUL_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </div>
        )}

        {/* Aperçu */}
        {exempleRef && (
          <div className="rounded-md bg-blue-50 border border-blue-200 px-3 py-2">
            <p className="text-xs text-blue-600 font-medium mb-0.5">Aperçu</p>
            <p className="text-sm text-blue-900 font-semibold">{exempleRef}</p>
            {config.partie_variable && (
              <p className="text-xs text-blue-500 mt-0.5">
                {sansQuestions
                  ? 'La valeur réelle sera calculée à la génération du document.'
                  : 'La valeur réelle sera calculée au moment de l’affichage.'}
              </p>
            )}
          </div>
        )}

        {!hasFixe && (
          <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
            {sansQuestions
              ? 'La référence ne s’affichera pas dans vos documents si la partie fixe est vide.'
              : 'La référence ne s’affichera pas dans le popup si la partie fixe est vide.'}
          </p>
        )}
      </div>

      <div className="pt-2">
        <Button onClick={handleSave} disabled={isSaving}>
          {isSaving ? 'Sauvegarde...' : 'Enregistrer la configuration'}
        </Button>
      </div>

      <div className="pt-4 border-t border-gray-200">
        <SepaRumManager initialConfig={initialRumConfig} />
      </div>
    </div>
  );
}
