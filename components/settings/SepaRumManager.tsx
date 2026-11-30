'use client';

import { useEffect, useState } from 'react';
import { Check, Copy, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import type { SepaRumConfig, SepaRumMode, SepaRumRandomCharset } from '@/types';
import {
  SEPA_RUM_MAX_LENGTH,
  SEPA_RUM_MAX_PREFIX_LENGTH,
  formatSepaRumPreview,
  normalizeSepaRumConfig,
  sanitizeSepaRumPrefix,
} from '@/lib/sp/sepaRum';

interface SepaRumManagerProps {
  initialConfig?: SepaRumConfig | null;
  readOnly?: boolean;
}

const MODE_OPTIONS: Array<{ value: SepaRumMode; label: string; description: string }> = [
  {
    value: 'random',
    label: 'Aléatoire automatique (par défaut)',
    description: 'Génère un RUM unique avec le préfixe standard "RUM-" suivi d’une suite aléatoire.',
  },
  {
    value: 'prefix_random',
    label: 'Partie fixe + Numéro aléatoire',
    description: 'Votre préfixe d’entreprise (ex : SEPA-ACME-) suivi d’une suite aléatoire unique.',
  },
  {
    value: 'prefix_sequential',
    label: 'Partie fixe + Compteur séquentiel',
    description: 'Votre préfixe d’entreprise suivi d’un numéro incrémenté automatiquement à chaque proposition (ex : 00001, 00002…).',
  },
];

const CHARSET_OPTIONS: Array<{ value: SepaRumRandomCharset; label: string }> = [
  { value: 'digits', label: 'Chiffres uniquement (0-9)' },
  { value: 'alphanumeric', label: 'Alphanumérique majuscule (A-Z, 2-9)' },
];

export function SepaRumManager({ initialConfig, readOnly = false }: SepaRumManagerProps) {
  const [config, setConfig] = useState<Required<SepaRumConfig>>(() =>
    normalizeSepaRumConfig(initialConfig),
  );
  const [isLoading, setIsLoading] = useState(initialConfig === undefined);
  const [isSaving, setIsSaving] = useState(false);
  const [copiedVar, setCopiedVar] = useState(false);

  useEffect(() => {
    if (initialConfig !== undefined) {
      setConfig(normalizeSepaRumConfig(initialConfig));
    }
  }, [initialConfig]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/settings/preferences')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data?.preferences?.sepa_rum_config) return;
        setConfig(normalizeSepaRumConfig(data.preferences.sepa_rum_config));
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const persistConfig = async (nextConfig: Required<SepaRumConfig>, successMessage: string) => {
    setIsSaving(true);
    try {
      const res = await fetch('/api/settings/update-preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sepa_rum_config: nextConfig }),
      });
      if (!res.ok) throw new Error('Erreur serveur');
      toast.success(successMessage);
    } catch {
      toast.error('Erreur lors de la sauvegarde du RUM SEPA');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActif = () => {
    if (readOnly || isSaving) return;
    const nextActif = !config.actif;
    const nextConfig = normalizeSepaRumConfig({ ...config, actif: nextActif });
    setConfig(nextConfig);
    void persistConfig(
      nextConfig,
      nextActif
        ? 'Génération automatique du RUM SEPA activée'
        : 'Génération automatique du RUM SEPA désactivée',
    );
  };

  const handleModeChange = (nextMode: SepaRumMode) => {
    setConfig((prev) =>
      normalizeSepaRumConfig({
        ...prev,
        mode: nextMode,
        longueur_numero:
          nextMode === 'prefix_sequential'
            ? 5
            : nextMode === 'prefix_random'
              ? 8
              : 10,
      }),
    );
  };

  const handleCopyVariable = async () => {
    try {
      await navigator.clipboard.writeText('{{sepa_rum}}');
      setCopiedVar(true);
      toast.success('Balise {{sepa_rum}} copiée');
      setTimeout(() => setCopiedVar(false), 2000);
    } catch {
      toast.error('Impossible de copier la balise');
    }
  };

  const handleSave = async () => {
    if (readOnly || isSaving) return;
    const normalized = normalizeSepaRumConfig(config);
    setConfig(normalized);
    await persistConfig(normalized, 'Paramétrage du RUM SEPA enregistré');
  };

  const preview = formatSepaRumPreview(config);
  const sanitizedPrefix = sanitizeSepaRumPrefix(config.partie_fixe);

  return (
    <div className="rounded-lg border border-gray-200 p-4 space-y-4 bg-gray-50/50">
      {/* En-tête avec bouton d'activation (switch) */}
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <h4 className="text-xs font-semibold text-gray-600 uppercase tracking-wide">
              Mandat SEPA — Référence Unique de Mandat (RUM)
            </h4>
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium ${
                config.actif
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-gray-200 text-gray-600'
              }`}
            >
              {config.actif ? 'Activé' : 'Désactivé'}
            </span>
          </div>
          <p className="text-sm text-gray-500">
            Activez cette option pour générer automatiquement un numéro de mandat SEPA unique par proposition via la variable{' '}
            <code className="text-xs font-mono bg-gray-100 px-1.5 py-0.5 rounded text-gray-700">
              {'{{sepa_rum}}'}
            </code>
            .
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            role="switch"
            aria-checked={config.actif}
            disabled={readOnly || isLoading || isSaving}
            onClick={handleToggleActif}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none ${
              config.actif ? 'bg-blue-600' : 'bg-gray-300'
            } ${readOnly || isLoading || isSaving ? 'opacity-50 cursor-not-allowed' : ''}`}
            title={config.actif ? 'Désactiver le RUM SEPA' : 'Activer le RUM SEPA'}
          >
            <span
              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition-transform ${
                config.actif ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 text-sm text-gray-500 py-1">
          <Loader2 className="w-4 h-4 animate-spin" />
          Chargement…
        </div>
      ) : (
        config.actif && (
          <div className="pt-3 border-t border-gray-200 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-gray-500">
                Balise à insérer dans vos modèles Word ou à mapper dans Excel :
              </span>
              <button
                type="button"
                onClick={handleCopyVariable}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-blue-200 bg-blue-50 text-xs font-mono font-semibold text-blue-700 hover:bg-blue-100 transition-colors shrink-0"
                title="Copier la balise Word / Excel"
              >
                {copiedVar ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {'{{sepa_rum}}'}
              </button>
            </div>

            {/* Choix du mode */}
            <div className="space-y-2">
              <label className="text-sm font-medium text-gray-700 block">Mode de génération</label>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                {MODE_OPTIONS.map((opt) => {
                  const active = config.mode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={readOnly}
                      onClick={() => handleModeChange(opt.value)}
                      className={`text-left rounded-lg border p-3 transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
                        active
                          ? 'bg-blue-50/80 border-blue-300 ring-1 ring-blue-200'
                          : 'bg-white border-gray-200 hover:border-gray-300'
                      }`}
                    >
                      <div className="text-sm font-semibold text-gray-900">{opt.label}</div>
                      <p className="text-xs text-gray-500 mt-1">{opt.description}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Partie fixe (si mode != random) */}
            {config.mode !== 'random' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-medium text-gray-700">Partie fixe (préfixe)</label>
                  <span className="text-xs text-gray-400">
                    {sanitizedPrefix.length} / {SEPA_RUM_MAX_PREFIX_LENGTH} caractères max
                  </span>
                </div>
                <p className="text-xs text-gray-400">
                  Caractères autorisés par la norme SEPA : lettres majuscules (A-Z), chiffres (0-9) et séparateurs (- / .).
                </p>
                <input
                  type="text"
                  disabled={readOnly}
                  value={config.partie_fixe}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      partie_fixe: sanitizeSepaRumPrefix(e.target.value),
                    }))
                  }
                  placeholder="Ex : SEPA-ACME- ou MANDAT-2026-"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm font-mono bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50 disabled:text-gray-500"
                />
              </div>
            )}

            {/* Options selon le mode */}
            {config.mode === 'prefix_sequential' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-gray-700">
                    Prochain numéro du compteur
                  </label>
                  <p className="text-xs text-gray-400">
                    S&apos;incrémente automatiquement de +1 à chaque nouvelle proposition générée.
                  </p>
                  <input
                    type="number"
                    min={1}
                    disabled={readOnly}
                    value={config.prochain_numero}
                    onChange={(e) =>
                      setConfig((prev) => ({
                        ...prev,
                        prochain_numero: Math.max(1, parseInt(e.target.value || '1', 10) || 1),
                      }))
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50 disabled:text-gray-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-gray-700">
                    Nombre de chiffres (zéros initiaux)
                  </label>
                  <p className="text-xs text-gray-400">
                    Ex : 5 chiffres formatera le numéro 1 en &quot;00001&quot;.
                  </p>
                  <select
                    disabled={readOnly}
                    value={config.longueur_numero}
                    onChange={(e) =>
                      setConfig((prev) => ({
                        ...prev,
                        longueur_numero: Number(e.target.value),
                      }))
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50 disabled:text-gray-500"
                  >
                    {[3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                      <option key={n} value={n}>
                        {n} chiffres (ex : {String(config.prochain_numero).padStart(n, '0')})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-gray-700">
                    Type de caractères aléatoires
                  </label>
                  <select
                    disabled={readOnly}
                    value={config.charset_aleatoire}
                    onChange={(e) =>
                      setConfig((prev) => ({
                        ...prev,
                        charset_aleatoire: e.target.value as SepaRumRandomCharset,
                      }))
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50 disabled:text-gray-500"
                  >
                    {CHARSET_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-gray-700">
                    Longueur de la partie aléatoire
                  </label>
                  <select
                    disabled={readOnly}
                    value={config.longueur_numero}
                    onChange={(e) =>
                      setConfig((prev) => ({
                        ...prev,
                        longueur_numero: Number(e.target.value),
                      }))
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50 disabled:text-gray-500"
                  >
                    {[6, 8, 10, 12, 14].map((n) => (
                      <option key={n} value={n}>
                        {n} caractères
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {/* Aperçu */}
            <div className="rounded-md bg-blue-50 border border-blue-200 px-3 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <p className="text-xs text-blue-600 font-medium mb-0.5">Aperçu du RUM généré</p>
                <p className="text-sm text-blue-900 font-mono font-semibold tracking-wide">
                  {preview}
                </p>
              </div>
              <span className="text-xs text-blue-700 bg-blue-100/80 px-2 py-0.5 rounded font-medium self-start sm:self-center">
                {preview.length} / {SEPA_RUM_MAX_LENGTH} caractères SEPA
              </span>
            </div>

            {!readOnly && (
              <div className="pt-1 flex justify-end">
                <Button type="button" onClick={handleSave} disabled={isSaving}>
                  {isSaving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                  {isSaving ? 'Sauvegarde...' : 'Enregistrer le format RUM'}
                </Button>
              </div>
            )}
          </div>
        )
      )}
    </div>
  );
}
