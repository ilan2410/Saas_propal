'use client';

import { useEffect, useState, useCallback } from 'react';
import { formatCurrency } from '@/lib/utils/formatting';
import { useRouter, usePathname } from 'next/navigation';

interface CreditsDisplayProps {
  organizationId: string;
  initialCredits: number;
  tarifParProposition: number;
}

interface AbonnementSummary {
  actif: boolean;
  pack_label: string | null;
  propositions_incluses: number;
  propositions_utilisees: number;
  propositions_restantes: number;
  can_use_sans_sa: boolean;
  is_hors_forfait: boolean;
}

export function CreditsDisplay({
  organizationId,
  initialCredits,
  tarifParProposition
}: CreditsDisplayProps) {
  const [credits, setCredits] = useState(initialCredits);
  const [abonnement, setAbonnement] = useState<AbonnementSummary | null>(null);
  const router = useRouter();
  const pathname = usePathname();

  const fetchCredits = useCallback(async () => {
    try {
      const response = await fetch('/api/settings/tarifs', { cache: 'no-store' });
      if (response.ok) {
        const data = await response.json();
        setCredits(data.credits ?? 0);
        if (data.abonnement) {
          setAbonnement(data.abonnement as AbonnementSummary);
        }
      }
    } catch (e) {
      console.error('Erreur fetch credits:', e);
    }
  }, []);

  // Mettre à jour si les props changent
  useEffect(() => {
    setCredits(initialCredits);
  }, [initialCredits]);

  // Fetch au changement de route
  useEffect(() => {
    fetchCredits();
  }, [pathname, fetchCredits]);

  // Fetch périodique (toutes les 10s) et Realtime
  useEffect(() => {
    // 1. Fetch initial
    fetchCredits();

    // 2. Polling toutes les 10 secondes (backup si realtime échoue)
    const intervalId = setInterval(fetchCredits, 10000);

    // 4. Écouter un événement custom pour forcer le refresh
    const handleForceRefresh = () => {
        fetchCredits();
        router.refresh();
    };

    window.addEventListener('force-credits-refresh', handleForceRefresh);

    return () => {
      clearInterval(intervalId);
      window.removeEventListener('force-credits-refresh', handleForceRefresh);
    };
  }, [organizationId, router, fetchCredits]);

  const propositionsRestantes = Math.floor(credits / (tarifParProposition || 3.4));

  return (
    <div className="mb-4 p-3 bg-blue-50 rounded-lg transition-all duration-300 space-y-2">
      {abonnement?.actif && (
        <div className="pb-2 border-b border-blue-200/70">
          <div className="flex items-center justify-between gap-1">
            <p className="text-[11px] font-semibold text-indigo-700 truncate">
              {abonnement.pack_label || 'Abonnement'}
            </p>

          </div>
          <p className="text-sm font-bold text-gray-900 mt-0.5">
            {abonnement.propositions_restantes} / {abonnement.propositions_incluses} prop. SA
          </p>
        </div>
      )}
      <div>
        <p className="text-xs text-gray-600 mb-0.5">
          {abonnement?.actif ? 'Réserve crédits (hors-forfait)' : 'Crédits disponibles'}
        </p>
        <p className="text-xl font-bold text-blue-600">
          {formatCurrency(credits)}
        </p>
        <p className="text-xs text-gray-500 mt-0.5">
          ≈ {propositionsRestantes} proposition{propositionsRestantes > 1 ? 's' : ''}
        </p>
      </div>
    </div>
  );
}
