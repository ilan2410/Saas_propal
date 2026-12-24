'use client';

import { useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { formatCurrency } from '@/lib/utils/formatting';

/** Emplacement de l'en-tête de la proposition où le panier SP publie son total en direct. */
export const HEADER_SP_TOTAL_SLOT_ID = 'proposition-header-sp-total';

const noopSubscribe = () => () => {};

/** Total mensuel, complété du trimestriel en bureautique. */
export function HeaderTotal({ label, mensuel, secteur }: { label: string; mensuel: number; secteur?: string }) {
  if (!(mensuel > 0)) return null;
  return (
    <div className="flex flex-wrap items-baseline gap-x-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1">
      <span className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</span>
      <span className="whitespace-nowrap text-sm font-bold tabular-nums text-slate-900">
        {formatCurrency(mensuel)}
        <span className="ml-1 text-[11px] font-normal text-slate-500">/mois</span>
      </span>
      {secteur === 'bureautique' && (
        <span className="ml-1.5 whitespace-nowrap border-l border-slate-200 pl-3 text-sm font-bold tabular-nums text-slate-900">
          {formatCurrency(mensuel * 3)}
          <span className="ml-1 text-[11px] font-normal text-slate-500">/trimestre</span>
        </span>
      )}
    </div>
  );
}

/** Affiche le total SP courant dans l'en-tête, qui est rendu hors du panneau SP. */
export function HeaderSpTotal({ mensuel, secteur }: { mensuel: number; secteur?: string }) {
  const slot = useSyncExternalStore(
    noopSubscribe,
    () => document.getElementById(HEADER_SP_TOTAL_SLOT_ID),
    () => null,
  );
  return slot ? createPortal(<HeaderTotal label="Total SP" mensuel={mensuel} secteur={secteur} />, slot) : null;
}
