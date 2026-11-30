'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Check,
  Sparkles,
  Loader2,
  ArrowRight,
  Zap,
  AlertTriangle,
  Calendar,
  TrendingUp,
} from 'lucide-react';
import {
  SUBSCRIPTION_PACKS,
  type SubscriptionPlanId,
  type SubscriptionPack,
} from '@/lib/stripe/subscriptions';
import { formatCurrency, formatDate } from '@/lib/utils/formatting';

interface SubscriptionPlansSectionProps {
  activePackId: SubscriptionPlanId | null;
  isActive: boolean;
  propositionsIncluses: number;
  propositionsUtilisees: number;
  propositionsRestantes: number;
  periodeFin: string | null;
  cancelAtPeriodEnd: boolean;
  tarifHorsForfait: number;
  nextUpgradePack: SubscriptionPack | null;
}

export function SubscriptionPlansSection({
  activePackId,
  isActive,
  propositionsIncluses,
  propositionsUtilisees,
  propositionsRestantes,
  periodeFin,
  cancelAtPeriodEnd,
  tarifHorsForfait,
  nextUpgradePack,
}: SubscriptionPlansSectionProps) {
  const router = useRouter();
  const [loadingPackId, setLoadingPackId] = useState<SubscriptionPlanId | null>(null);
  const [isCanceling, setIsCanceling] = useState(false);

  const handleSubscribe = async (packId: SubscriptionPlanId) => {
    setLoadingPackId(packId);
    try {
      const response = await fetch('/api/stripe/create-subscription-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pack_id: packId }),
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.details || result.error || 'Erreur lors de la souscription');
      }
      if (!result.url) {
        throw new Error('URL Stripe manquante');
      }
      window.location.assign(result.url);
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Erreur lors de la souscription');
    } finally {
      setLoadingPackId(null);
    }
  };

  const handleCancelSubscription = async () => {
    if (
      !window.confirm(
        'Souhaitez-vous résilier votre abonnement à la fin de la période mensuelle en cours ? Vos propositions restantes et le mode Sans SA resteront actifs jusqu\'à l\'échéance.',
      )
    ) {
      return;
    }
    setIsCanceling(true);
    try {
      const response = await fetch('/api/stripe/create-subscription-session', {
        method: 'DELETE',
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.details || result.error || 'Erreur lors de la résiliation');
      }
      window.dispatchEvent(new Event('force-credits-refresh'));
      router.refresh();
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Erreur lors de la résiliation');
    } finally {
      setIsCanceling(false);
    }
  };

  const isHorsForfait = isActive && propositionsRestantes <= 0;
  const usagePercent =
    propositionsIncluses > 0
      ? Math.min(100, Math.round((propositionsUtilisees / propositionsIncluses) * 100))
      : 0;

  return (
    <div className="space-y-8">
      {/* Statut de l'abonnement actif */}
      {isActive && (
        <div
          className={`rounded-2xl border p-6 ${
            isHorsForfait
              ? 'border-amber-300 bg-amber-50/70'
              : 'border-emerald-200 bg-gradient-to-r from-emerald-50/80 to-teal-50/80'
          }`}
        >
          <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3 py-1 text-xs font-bold text-white">
                  <Check className="h-3.5 w-3.5" />
                  Abonnement actif
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-100 px-3 py-1 text-xs font-semibold text-blue-800">
                  <Zap className="h-3.5 w-3.5" />
                  Mode Proposition sans SA activé (Gratuit)
                </span>
                {cancelAtPeriodEnd && (
                  <span className="inline-flex items-center rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">
                    Fin d&apos;abonnement programmée
                  </span>
                )}
              </div>

              <h3 className="text-xl font-bold text-gray-900">
                {SUBSCRIPTION_PACKS.find((p) => p.id === activePackId)?.label ?? 'Abonnement mensuel'} —{' '}
                {propositionsRestantes} proposition{propositionsRestantes > 1 ? 's' : ''} avec SA restante
                {propositionsRestantes > 1 ? 's' : ''} ce mois
              </h3>

              <p className="text-sm text-gray-600">
                {propositionsUtilisees} / {propositionsIncluses} propositions avec SA consommées sur la période en cours.
                Les propositions non utilisées ne sont pas reportées le mois suivant.
              </p>

              {periodeFin && (
                <p className="flex items-center gap-1.5 text-xs text-gray-500">
                  <Calendar className="h-3.5 w-3.5" />
                  {cancelAtPeriodEnd
                    ? `Actif jusqu'au ${formatDate(periodeFin)}`
                    : `Prochain renouvellement du quota le ${formatDate(periodeFin)}`}
                </p>
              )}
            </div>

            <div className="w-full max-w-xs space-y-3">
              <div className="flex items-center justify-between text-xs font-semibold text-gray-700">
                <span>Quota mensuel SA</span>
                <span>
                  {propositionsUtilisees} / {propositionsIncluses} ({usagePercent}%)
                </span>
              </div>
              <div className="h-3 w-full overflow-hidden rounded-full bg-white ring-1 ring-gray-200">
                <div
                  className={`h-full rounded-full transition-all ${
                    isHorsForfait ? 'bg-amber-500' : 'bg-emerald-600'
                  }`}
                  style={{ width: `${usagePercent}%` }}
                />
              </div>

              {!cancelAtPeriodEnd && (
                <button
                  type="button"
                  onClick={handleCancelSubscription}
                  disabled={isCanceling}
                  className="text-xs font-medium text-gray-500 underline hover:text-red-600 disabled:opacity-50"
                >
                  {isCanceling ? 'Résiliation en cours...' : 'Résilier à la fin du mois'}
                </button>
              )}
            </div>
          </div>

          {/* Alerte Hors-forfait + proposition de passer au pack supérieur */}
          {isHorsForfait && (
            <div className="mt-5 flex flex-col gap-4 rounded-xl border border-amber-300 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                <div>
                  <p className="text-sm font-semibold text-gray-900">
                    Quota mensuel atteint — Mode hors-forfait actif
                  </p>
                  <p className="text-xs text-gray-600 mt-0.5">
                    Vos prochaines propositions avec SA sont débitées sur votre solde de crédits au tarif par défaut de{' '}
                    <span className="font-semibold">{formatCurrency(tarifHorsForfait)} TTC</span> par proposition. Vos
                    propositions sans SA restent gratuites.
                  </p>
                </div>
              </div>

              {nextUpgradePack && (
                <button
                  type="button"
                  onClick={() => handleSubscribe(nextUpgradePack.id)}
                  disabled={loadingPackId !== null}
                  className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-4 py-2.5 text-xs font-bold text-white shadow-md hover:from-indigo-700 hover:to-violet-700 disabled:opacity-50"
                >
                  {loadingPackId === nextUpgradePack.id ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <TrendingUp className="h-4 w-4" />
                  )}
                  Passer au {nextUpgradePack.label} ({nextUpgradePack.propositions_incluses} props —{' '}
                  {formatCurrency(nextUpgradePack.cout_unitaire_ttc)}/prop)
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Grille des 3 Packs */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {SUBSCRIPTION_PACKS.map((pack) => {
          const isCurrentPack = isActive && activePackId === pack.id;
          const isLoadingThis = loadingPackId === pack.id;

          return (
            <div
              key={pack.id}
              className={`relative flex flex-col justify-between rounded-2xl border-2 bg-white p-6 transition-all ${
                isCurrentPack
                  ? 'border-emerald-600 ring-2 ring-emerald-500/20 shadow-lg'
                  : pack.popular
                    ? 'border-indigo-500 shadow-lg shadow-indigo-500/15'
                    : 'border-gray-200 hover:border-gray-300 hover:shadow-md'
              }`}
            >
              {pack.popular && (
                <div className="absolute right-4 top-4">
                  <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-indigo-600 to-violet-600 px-3 py-1 text-xs font-bold text-white shadow">
                    <Sparkles className="h-3 w-3" />
                    Populaire
                  </span>
                </div>
              )}

              <div>
                <div className="mb-4">
                  <h3 className="text-lg font-bold text-gray-900">{pack.label}</h3>
                  <p className="text-xs text-gray-500 mt-0.5">{pack.subtitle}</p>
                </div>

                <div className="mb-6">
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-4xl font-bold tracking-tight text-gray-900">
                      {pack.prix_mensuel_ttc} €
                    </span>
                    <span className="text-sm font-medium text-gray-500">TTC / mois</span>
                  </div>
                  <p className="mt-1 text-[11px] text-gray-400">
                    TVA non applicable, art. 293 B du CGI
                  </p>
                </div>

                <ul className="mb-6 space-y-3 text-sm text-gray-700">
                  <li className="flex items-start gap-2.5">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    <span>
                      <strong>{pack.propositions_incluses} propositions avec SA</strong> / mois
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    <span>
                      Soit <strong>{formatCurrency(pack.cout_unitaire_ttc)} TTC</strong> par proposition
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Zap className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
                    <span className="font-medium text-indigo-950">
                      Mode <strong>Proposition SP sans SA </strong> activé (Gratuit &amp; illimité)
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    <span className="text-xs text-gray-600">
                      Au-delà du quota : bascule sur vos crédits au tarif normal ({formatCurrency(tarifHorsForfait)} TTC)
                    </span>
                  </li>
                </ul>
              </div>

              <button
                type="button"
                onClick={() => handleSubscribe(pack.id)}
                disabled={loadingPackId !== null || (isCurrentPack && !isHorsForfait)}
                className={`mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-60 ${
                  isCurrentPack
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : pack.popular
                      ? 'bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md hover:from-indigo-700 hover:to-violet-700'
                      : 'bg-gray-900 text-white hover:bg-gray-800'
                }`}
              >
                {isLoadingThis ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Redirection vers Stripe...
                  </>
                ) : isCurrentPack && !isHorsForfait ? (
                  <>
                    <Check className="h-4 w-4" />
                    Pack actuel
                  </>
                ) : isCurrentPack && isHorsForfait ? (
                  <>
                    Renouveler ce pack maintenant
                    <ArrowRight className="h-4 w-4" />
                  </>
                ) : isActive ? (
                  <>
                    Passer à ce pack
                    <ArrowRight className="h-4 w-4" />
                  </>
                ) : (
                  <>
                    Choisir ce pack
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
