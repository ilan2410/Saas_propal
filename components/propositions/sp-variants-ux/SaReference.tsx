'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, History, TrendingDown, TrendingUp } from 'lucide-react';
import type { SaCartLine, SaCartSummary } from '@/lib/sp/calculateSaCart';
import {
  getSaCategoryReference,
  groupSaReferenceLines,
  listSaOperateurs,
  type SaLineCategorie,
  type SaReferenceGroup,
} from '@/lib/sp/saReference';

function formatEuro(value: number): string {
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(value);
}

function SaLineItem({ line, dimmed = false }: { line: SaCartLine; dimmed?: boolean }) {
  const qty = line.quantite && line.quantite > 1 ? line.quantite : null;
  const meta = [line.operateur, line.numero].filter(Boolean).join(' · ');
  return (
    <li className="flex items-start justify-between gap-3 py-1.5">
      <div className="min-w-0 flex-1">
        <p className={`text-xs truncate ${dimmed ? 'text-slate-500' : 'text-slate-800'}`} title={line.libelle}>
          {qty && <span className="font-semibold text-slate-500 mr-1">{qty}×</span>}
          {line.libelle}
        </p>
        {meta && <p className="text-[11px] text-slate-400 truncate">{meta}</p>}
      </div>
      <span
        className={`text-xs font-semibold tabular-nums shrink-0 ${
          line.montant < 0 ? 'text-emerald-700' : dimmed ? 'text-slate-500' : 'text-slate-700'
        }`}
      >
        {formatEuro(line.montant)}
      </span>
    </li>
  );
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n > 1 ? 's' : ''}`;
}

/**
 * Bandeau repliable affiché en tête d'une carte de catégorie SP : rappelle les
 * lignes de la situation actuelle de la même catégorie et l'écart avec la SP.
 */
export function SaCategoryReference({
  summary,
  categorie,
  spTotal,
  unitLabel = 'ligne',
}: {
  summary: SaCartSummary;
  categorie: SaLineCategorie;
  /** Total SP mensuel de la catégorie, comparé au total SA. Omis : pas d'écart affiché. */
  spTotal?: number;
  unitLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const group = useMemo(() => getSaCategoryReference(summary, categorie), [summary, categorie]);
  if (group.lines.length === 0) return null;

  const ecart = spTotal === undefined ? 0 : Math.round((spTotal - group.total) * 100) / 100;
  const showEcart = spTotal !== undefined && Math.abs(ecart) >= 0.01;

  return (
    <div className="border-b border-slate-200 bg-amber-50/40">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full px-4 py-1.5 flex items-center justify-between gap-2 text-left hover:bg-amber-50/80 transition-colors"
      >
        <span className="inline-flex items-center gap-1.5 min-w-0 text-[11px] text-slate-600">
          {open ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          )}
          <History className="w-3.5 h-3.5 text-amber-600 shrink-0" />
          <span className="font-semibold text-slate-700 shrink-0">SA actuelle</span>
          <span className="truncate">
            {plural(group.quantite, unitLabel)} · {formatEuro(group.total)}/mois
          </span>
        </span>
        {showEcart && (
          <span
            title="Écart SP − SA sur cette catégorie"
            className={`inline-flex items-center gap-1 shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums ${
              ecart < 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-red-50 text-red-700'
            }`}
          >
            {ecart < 0 ? <TrendingDown className="w-3 h-3" /> : <TrendingUp className="w-3 h-3" />}
            {ecart > 0 ? '+' : ''}
            {formatEuro(ecart)}
          </span>
        )}
      </button>
      {open && (
        <div className="px-4 pb-2">
          {!group.counted && (
            <p className="text-[10px] text-slate-400 italic mb-0.5">
              Détail indicatif : le total SA provient des abonnements facturés.
            </p>
          )}
          {group.inferred && (
            <p className="text-[10px] text-slate-400 italic mb-0.5">
              Abonnements SA rattachés à cette catégorie d&apos;après leur libellé.
            </p>
          )}
          <ul className="divide-y divide-amber-100">
            {group.lines.map((line, i) => (
              <SaLineItem key={`${line.libelle}-${line.numero ?? ''}-${i}`} line={line} dimmed={!group.counted} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * Contenu de l'onglet « SA » du panneau latéral : la situation actuelle
 * complète en lecture seule, avec mise en avant des catégories liées à
 * l'étape en cours.
 */
export function SaReferencePanel({
  summary,
  saTotalMensuel,
  highlightCategories = [],
  scrollClassName = '',
}: {
  summary: SaCartSummary;
  saTotalMensuel: number;
  highlightCategories?: SaLineCategorie[];
  scrollClassName?: string;
}) {
  const groups = useMemo(() => groupSaReferenceLines(summary), [summary]);
  const operateurs = useMemo(() => listSaOperateurs(summary), [summary]);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const highlightKey = highlightCategories.join(',');

  // Amène la première catégorie de l'étape en cours en haut de la zone défilante
  // (défilement interne uniquement : la page ne bouge pas).
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !highlightKey) return;
    const target = container.querySelector<HTMLElement>('[data-sa-highlight="true"]');
    if (!target) return;
    container.scrollTo({ top: Math.max(0, target.offsetTop - 8), behavior: 'smooth' });
  }, [highlightKey]);

  const total = saTotalMensuel > 0 ? saTotalMensuel : summary.totalMensuel;

  if (!summary.hasData && groups.length === 0) {
    return (
      <div className="p-4 text-xs text-slate-500">
        Aucune situation actuelle n&apos;a été extraite pour cette proposition.
      </div>
    );
  }

  return (
    <div ref={containerRef} className={`relative p-3.5 space-y-2.5 ${scrollClassName}`}>
      <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Total SA mensuel
          </span>
          <span className="text-base font-bold text-slate-900 tabular-nums">
            {formatEuro(total)}
            <span className="text-[11px] font-normal text-slate-500">/mois</span>
          </span>
        </div>
        {operateurs.length > 0 && (
          <p className="text-[11px] text-slate-500 mt-0.5 truncate" title={operateurs.join(', ')}>
            Opérateur{operateurs.length > 1 ? 's' : ''} actuel{operateurs.length > 1 ? 's' : ''} :{' '}
            <span className="font-medium text-slate-700">{operateurs.join(', ')}</span>
          </p>
        )}
      </div>

      {groups.map((group) => (
        <SaGroupCard
          key={group.categorie}
          group={group}
          highlighted={highlightCategories.includes(group.categorie)}
        />
      ))}
    </div>
  );
}

function SaGroupCard({ group, highlighted }: { group: SaReferenceGroup; highlighted: boolean }) {
  return (
    <div
      data-sa-highlight={highlighted ? 'true' : undefined}
      className={`rounded-lg border px-3 py-2 ${
        highlighted ? 'border-indigo-300 bg-indigo-50/40 ring-1 ring-indigo-200' : 'border-slate-200 bg-white'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
          {group.label}
          <span className="rounded-full bg-slate-100 px-1.5 text-[10px] font-semibold text-slate-600">
            {group.quantite}
          </span>
          {highlighted && (
            <span className="rounded-full bg-indigo-100 px-1.5 text-[10px] font-semibold text-indigo-700">
              Étape en cours
            </span>
          )}
        </span>
        <span className={`text-xs font-bold tabular-nums ${group.counted ? 'text-slate-900' : 'text-slate-400'}`}>
          {formatEuro(group.total)}
          <span className="text-[10px] font-normal text-slate-400">/mois</span>
        </span>
      </div>
      {!group.counted && (
        <p className="text-[10px] text-slate-400 italic">Détail indicatif, non ajouté au total SA.</p>
      )}
      <ul className="mt-1 divide-y divide-slate-100">
        {group.lines.map((line, i) => (
          <SaLineItem key={`${line.libelle}-${line.numero ?? ''}-${i}`} line={line} dimmed={!group.counted} />
        ))}
      </ul>
    </div>
  );
}
