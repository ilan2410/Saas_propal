'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Info,
  ListChecks,
  Plus,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { flushSpSaves } from '@/lib/propositions/sp-save-queue';
import type { SaLineCategorie } from '@/lib/sp/saReference';
import type { CartLine } from '@/lib/sp/calculateCart';
import {
  CategoryProductAdder,
  CategoryStatusPill,
  ClientEtAdressesBlock,
  type FrameCategory,
  formatEuroValue,
  IndemnitesEtRemisesBlock,
  ProductLineRow,
  SaveStatusBadge,
  type SpChecklistItem,
  type SpChecklistStatus,
  SpInteractiveCartAndChecklist,
  type SpResumeController,
} from './useEditableSpResumeController';
import { SaCategoryReference } from './SaReference';

type GuidedStepId =
  | 'mobile'
  | 'fixe'
  | 'internet'
  | 'materiel'
  | 'options'
  | 'fas'
  | 'cadeaux'
  | 'remises'
  | 'financement'
  | 'client'
  | 'recap';

interface GuidedStep {
  id: GuidedStepId;
  label: string;
  sublabel: string;
  item?: SpChecklistItem;
  /** Catégories SA mises en avant dans l'onglet SA du panier latéral. */
  saCats?: SaLineCategorie[];
}

/** Catégories produits parcourues par le mode guidé (ordre identique à la checklist du Résumé SP). */
type ProductStepId = 'mobile' | 'fixe' | 'internet' | 'materiel' | 'options' | 'cadeaux';

const PRODUCT_STEP_UI: Record<
  ProductStepId,
  {
    badge: string;
    saCategorie?: SaLineCategorie;
    unitLabel?: string;
    numero: boolean;
    totalSuffix: string;
    total: (ctrl: SpResumeController) => number;
  }
> = {
  mobile: {
    badge: 'bg-blue-50 text-blue-700',
    saCategorie: 'mobile',
    numero: true,
    totalSuffix: '/mois',
    total: (c) => c.abosMobile,
  },
  fixe: {
    badge: 'bg-indigo-50 text-indigo-700',
    saCategorie: 'fixe',
    numero: true,
    totalSuffix: '/mois',
    total: (c) => c.abosFixe,
  },
  internet: {
    badge: 'bg-teal-50 text-teal-700',
    saCategorie: 'internet',
    numero: true,
    totalSuffix: '/mois',
    total: (c) => c.abosInternet,
  },
  materiel: {
    badge: 'bg-orange-50 text-orange-700',
    saCategorie: 'location',
    unitLabel: 'location',
    numero: false,
    totalSuffix: '',
    total: (c) =>
      c.secteur === 'bureautique'
        ? c.materielTotalFinal
        : c.materielTotalFinal + c.installationsTotal + c.cart.autresPonctuels,
  },
  options: {
    badge: 'bg-amber-50 text-amber-700',
    numero: false,
    totalSuffix: '',
    total: (c) => c.installationsTotal + c.cart.autresPonctuels,
  },
  cadeaux: {
    badge: 'bg-pink-50 text-pink-700',
    numero: false,
    totalSuffix: '',
    total: (c) => c.cadeauxTotalFinal,
  },
};

/** Correspondance checklist anti-oubli → étape guidée. */
const ITEM_TO_STEP: Record<string, GuidedStepId> = {
  mobile: 'mobile',
  fixe: 'fixe',
  internet: 'internet',
  materiel: 'materiel',
  options: 'options',
  fas: 'fas',
  cadeaux: 'cadeaux',
  remises: 'remises',
  marge_loyer: 'financement',
  client: 'client',
};

function StepStatusIcon({ status }: { status?: SpChecklistStatus }) {
  if (status === 'warning') return <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />;
  if (status === 'zero' || status === 'partial')
    return <Info className="w-3.5 h-3.5 text-blue-500 shrink-0" />;
  if (status === 'complete')
    return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />;
  return <span className="w-1.5 h-1.5 rounded-full bg-slate-300 shrink-0" />;
}

/**
 * Carte d'une catégorie produit du mode guidé : même contenu que les cartes
 * du Résumé SP (référence SA, lignes éditables prix/quantité/numéro, ajout).
 */
function GuidedProductCategory({
  ctrl,
  stepId,
  item,
  showFournisseur,
}: {
  ctrl: SpResumeController;
  stepId: ProductStepId;
  item?: SpChecklistItem;
  showFournisseur?: boolean;
}) {
  const ui = PRODUCT_STEP_UI[stepId];
  const lines: CartLine[] = ctrl.grouped[stepId];
  const label = stepId === 'options' ? ctrl.lbl('installations') : ctrl.lbl(stepId);
  const total = ui.total(ctrl);

  return (
    <div className="space-y-4">
      {showFournisseur && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
          <label
            htmlFor="guided-sp-fournisseur"
            className="text-sm font-semibold text-slate-900 shrink-0"
          >
            Fournisseur de l&apos;offre proposée
          </label>
          <input
            id="guided-sp-fournisseur"
            type="text"
            value={ctrl.fournisseurPropose}
            onChange={(e) => ctrl.handleFournisseurChange(e.target.value)}
            placeholder={ctrl.secteur === 'bureautique' ? 'Ex : Ricoh, Konica Minolta, Canon, Xerox…' : 'Ex : Orange, Bouygues Telecom, SFR…'}
            className="h-8 text-sm border border-slate-300 rounded px-2 w-full max-w-md focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>
      )}

      <div
        className={`rounded-xl border bg-white overflow-hidden flex flex-col ${
          item?.status === 'warning'
            ? 'border-amber-300 ring-1 ring-amber-200'
            : item?.status === 'zero'
              ? 'border-blue-200'
              : 'border-slate-200'
        }`}
      >
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-slate-900">
              {label} ({lines.length})
            </h3>
            <CategoryStatusPill item={item} />
          </div>
          <span className="text-xs font-semibold text-slate-600 tabular-nums">
            {formatEuroValue(total)}
            {ui.totalSuffix}
          </span>
        </div>

        {ui.saCategorie && (
          <SaCategoryReference
            summary={ctrl.saCart}
            categorie={ui.saCategorie}
            spTotal={ui.saCategorie === 'location' ? undefined : total}
            unitLabel={ui.unitLabel}
          />
        )}

        <div className="divide-y divide-slate-100 flex-1">
          {lines.length === 0 ? (
            <p className="px-4 py-3 text-xs text-slate-500">
              {item?.hint || `Aucun produit ${label.toLowerCase()}.`}
            </p>
          ) : (
            lines.map((line) => (
              <ProductLineRow
                key={`${line.instanceId}-${line.produitId ?? line.produitNom}`}
                line={line}
                catalogueProduct={
                  ui.numero
                    ? line.produitId
                      ? ctrl.catalogueMap.get(line.produitId)
                      : undefined
                    : ctrl.resolveCatalogueProduct(line)
                }
                badgeColorClass={ui.badge}
                saNumeros={ctrl.saNumeros}
                usedNumeroDigits={ctrl.usedNumeroDigits}
                saCopiesSelection={ctrl.saCopiesSelection}
                onUpdate={(field, value) => ctrl.handleUpdateLine(line, field, value)}
                onUpdateNumero={
                  ui.numero && ctrl.secteur !== 'bureautique'
                    ? (num) => ctrl.handleUpdateNumero(line, num)
                    : undefined
                }
                onUpdateBureautiqueSpecs={(patch) => ctrl.handleUpdateBureautiqueSpecs(line, patch)}
                onDelete={() => ctrl.handleDeleteLine(line)}
              />
            ))
          )}
        </div>

        <CategoryProductAdder
          frameCategory={stepId as FrameCategory}
          frameLabel={label}
          catalogue={ctrl.catalogue}
          onAddProduct={ctrl.handleAddProduct}
          onCreateProduct={ctrl.handleCreateAndAddProduct}
          secteur={ctrl.secteur}
          defaultFournisseur={ctrl.fournisseurPropose}
        />
      </div>
    </div>
  );
}

/** Étape FAS : mêmes contrôles que l'onglet « Matériel & FAS » du Résumé SP. */
function GuidedFasCard({ ctrl, item }: { ctrl: SpResumeController; item?: SpChecklistItem }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col">
      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Wrench className="w-4 h-4 text-slate-500" />
          <h3 className="text-sm font-semibold text-slate-900">{ctrl.lbl('fas')}</h3>
          <CategoryStatusPill item={item} />
        </div>
        <span className="text-xs font-semibold text-slate-600 tabular-nums">
          {formatEuroValue(ctrl.fasTotalFinal)}
        </span>
      </div>
      <div className="divide-y divide-slate-100 flex-1">
        {ctrl.cart.lines.length === 0 ? (
          <p className="px-4 py-3 text-xs text-slate-400 italic">
            Ajoutez un produit pour renseigner des frais {ctrl.lbl('fas')}.
          </p>
        ) : (
          ctrl.cart.lines
            .filter((line) => line.fasTotal > 0)
            .map((line) => (
              <div
                key={`guided-fas-${line.instanceId}-${line.produitId ?? line.produitNom}`}
                className="px-4 py-2.5 flex items-center justify-between gap-3 text-sm"
              >
                <span className="text-slate-700 truncate min-w-0 flex-1">{line.produitNom}</span>
                <div className="flex items-center gap-2 shrink-0">
                  <input
                    type="number"
                    min={0}
                    step={0.01}
                    value={Math.round(line.fasTotal * 100) / 100}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      if (Number.isFinite(v) && v >= 0) ctrl.handleUpdateLine(line, 'fas', v);
                    }}
                    className="w-24 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-900 tabular-nums text-right"
                  />
                  <span className="text-xs text-slate-500">€</span>
                  <button
                    type="button"
                    onClick={() => ctrl.handleUpdateLine(line, 'fas', 0)}
                    title="Retirer le FAS de ce produit"
                    className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
        )}
        {ctrl.cart.lines.length > 0 && ctrl.grouped.fas.length === 0 && (
          <p className="px-4 py-3 text-xs text-slate-500">
            {item?.hint || 'Aucun FAS actif. Sélectionnez un produit ci-dessous pour en ajouter.'}
          </p>
        )}
      </div>
      {ctrl.cart.lines.some((line) => line.fasTotal === 0) && (
        <div className="px-3.5 py-2 bg-slate-50/50 border-t border-slate-100 flex items-center gap-2">
          <Plus className="w-3.5 h-3.5 text-blue-600 shrink-0" />
          <select
            value=""
            onChange={(e) => {
              const target = ctrl.cart.lines.find(
                (l) => `${l.instanceId}::${l.produitId ?? l.produitNom}` === e.target.value,
              );
              if (!target) return;
              const cat = target.produitId ? ctrl.catalogueMap.get(target.produitId) : undefined;
              const defaultFas =
                cat?.prix_installation && cat.prix_installation > 0 ? cat.prix_installation : 50;
              ctrl.handleUpdateLine(target, 'fas', defaultFas);
            }}
            className="text-xs text-blue-600 font-medium bg-transparent focus:outline-none cursor-pointer"
          >
            <option value="">Ajouter un FAS sur un produit du panier…</option>
            {ctrl.cart.lines
              .filter((line) => line.fasTotal === 0)
              .map((line) => {
                const k = `${line.instanceId}::${line.produitId ?? line.produitNom}`;
                return (
                  <option key={k} value={k}>
                    {line.produitNom}
                  </option>
                );
              })}
          </select>
        </div>
      )}
    </div>
  );
}

/**
 * Mode guidé : modale pas-à-pas qui défile chaque catégorie de la SP
 * (mobile, fixe, internet, matériel, FAS, cadeaux, indemnités & remises,
 * marge & loyer, coordonnées client), avec le panier SP temps réel à droite.
 * Toutes les éditions passent par le même contrôleur que le Résumé SP.
 */
export function SpGuidedWizard({
  ctrl,
  onClose,
}: {
  ctrl: SpResumeController;
  onClose: () => void;
}) {
  const [stepIdx, setStepIdx] = useState(0);
  const contentRef = useRef<HTMLDivElement | null>(null);

  const steps = useMemo<GuidedStep[]>(() => {
    const list: GuidedStep[] = [];
    const item = (id: string) => ctrl.checklistItems.find((i) => i.id === id);
    const isBureautique = ctrl.secteur === 'bureautique';

    const pushMaterielSteps = () => {
      if (ctrl.hasFrameCategory('materiel')) {
        list.push({
          id: 'materiel',
          label: ctrl.lbl('materiel'),
          sublabel: isBureautique ? 'Copieurs & multifonctions' : 'Équipements & installations',
          item: item('materiel'),
          saCats: ['location'],
        });
      }
      if (ctrl.hasFrameCategory('options')) {
        list.push({
          id: 'options',
          label: ctrl.lbl('installations'),
          sublabel: 'Options & équipements',
          item: item('options'),
          saCats: ['location'],
        });
      }
      if (ctrl.hasFasFrame) {
        list.push({
          id: 'fas',
          label: ctrl.lbl('fas'),
          sublabel: "Frais d'accès au service",
          item: item('fas'),
          saCats: ['location'],
        });
      }
    };

    const pushTelecomSteps = () => {
      if (ctrl.hasFrameCategory('mobile')) {
        list.push({
          id: 'mobile',
          label: ctrl.lbl('mobile'),
          sublabel: isBureautique ? 'Maintenance' : 'Lignes mobiles',
          item: item('mobile'),
          saCats: ['mobile'],
        });
      }
      if (ctrl.hasFrameCategory('fixe')) {
        list.push({
          id: 'fixe',
          label: ctrl.lbl('fixe'),
          sublabel: isBureautique ? 'Locations copieurs' : 'Lignes fixes',
          item: item('fixe'),
          saCats: ['fixe'],
        });
      }
      if (ctrl.hasFrameCategory('internet')) {
        list.push({
          id: 'internet',
          label: ctrl.lbl('internet'),
          sublabel: isBureautique ? 'Logiciels & Cloud' : 'Accès internet',
          item: item('internet'),
          saCats: ['internet'],
        });
      }
    };

    if (isBureautique) {
      pushMaterielSteps();
      pushTelecomSteps();
    } else {
      pushTelecomSteps();
      pushMaterielSteps();
    }

    if (ctrl.hasFrameCategory('cadeaux')) {
      list.push({
        id: 'cadeaux',
        label: ctrl.lbl('cadeaux'),
        sublabel: 'Avantages & cadeaux',
        item: item('cadeaux'),
      });
    }
    if (
      ctrl.visible('indemnites') ||
      (!isBureautique && ctrl.visible('remise_mois_offert')) ||
      ctrl.eligibleDiscountProducts.length > 0
    ) {
      list.push({
        id: 'remises',
        label: 'Indemnités & remises',
        sublabel: isBureautique ? 'Rachat & remises' : 'Rachat, mois offerts & remises opérateur',
        item: item('remises'),
      });
    }
    if (
      (ctrl.visible('marge') && !ctrl.autoMargeMode) ||
      (ctrl.visible('loyer_mensuel') && ctrl.loyerModifiable && ctrl.cart.loyer) ||
      ctrl.dureeOptions.length > 0
    ) {
      list.push({
        id: 'financement',
        label: 'Marge, loyer & durée',
        sublabel: 'Ajustements financiers & engagement',
        item: item('marge_loyer'),
      });
    }
    list.push({
      id: 'client',
      label: 'Coordonnées client',
      sublabel: 'Facturation & livraison',
      item: item('client'),
    });
    list.push({
      id: 'recap',
      label: 'Récapitulatif',
      sublabel: 'Vérification finale anti-oubli',
    });
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    ctrl.secteur,
    ctrl.visible,
    ctrl.hasFrameCategory,
    ctrl.hasFasFrame,
    ctrl.lbl,
    ctrl.checklistItems,
    ctrl.eligibleDiscountProducts.length,
    ctrl.autoMargeMode,
    ctrl.loyerModifiable,
    ctrl.cart.loyer,
  ]);

  const currentIdx = Math.min(stepIdx, steps.length - 1);
  const step = steps[currentIdx];
  const isRecap = step.id === 'recap';
  const isLast = currentIdx === steps.length - 1;

  const firstProductStepId = steps.find((s) =>
    s.id === 'materiel' || s.id === 'options' || s.id === 'mobile' || s.id === 'fixe' || s.id === 'internet',
  )?.id;

  const goTo = (idx: number) => {
    const next = Math.max(0, Math.min(steps.length - 1, idx));
    void flushSpSaves().catch(() => {});
    setStepIdx(next);
    requestAnimationFrame(() => contentRef.current?.scrollTo({ top: 0, behavior: 'smooth' }));
  };

  const goToStepId = (id: GuidedStepId) => {
    const idx = steps.findIndex((s) => s.id === id);
    if (idx >= 0) goTo(idx);
  };

  const handleChecklistSelect = (item: SpChecklistItem) => {
    const target = ITEM_TO_STEP[item.id];
    if (target) goToStepId(target);
  };

  const handleClose = () => {
    void flushSpSaves().catch(() => {});
    onClose();
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') handleClose();
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stepContent = () => {
    switch (step.id) {
      case 'mobile':
      case 'fixe':
      case 'internet':
      case 'materiel':
      case 'options':
      case 'cadeaux':
        return (
          <GuidedProductCategory
            ctrl={ctrl}
            stepId={step.id}
            item={step.item}
            showFournisseur={step.id === firstProductStepId}
          />
        );
      case 'fas':
        return <GuidedFasCard ctrl={ctrl} item={step.item} />;
      case 'remises':
        return (
          <IndemnitesEtRemisesBlock
            ctrl={ctrl}
            sections={
              ctrl.secteur === 'bureautique'
                ? ['indemnites', 'remises_operateur']
                : ['indemnites', 'mois_offerts', 'remises_operateur']
            }
            title="Indemnités, rachat & remises"
            anchorId="guided-sec-remises"
          />
        );
      case 'financement':
        return (
          <IndemnitesEtRemisesBlock
            ctrl={ctrl}
            sections={['marge', 'loyer']}
            title="Marge & loyer"
            anchorId="guided-sec-financement"
          />
        );
      case 'client':
        return <ClientEtAdressesBlock ctrl={ctrl} forceExpanded />;
      case 'recap':
        return (
          <div className="space-y-3">
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200">
                <h3 className="font-semibold text-slate-900 text-sm">
                  Vérification finale — rien d&apos;oublié ?
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Cliquez sur une ligne pour revenir à l&apos;étape correspondante.
                </p>
              </div>
              <div className="divide-y divide-slate-100">
                {ctrl.checklistItems.map((item) => {
                  const target = ITEM_TO_STEP[item.id];
                  const targetIdx = target ? steps.findIndex((s) => s.id === target) : -1;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={targetIdx < 0}
                      onClick={() => goTo(targetIdx)}
                      className="w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors disabled:cursor-default"
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <StepStatusIcon status={item.status} />
                        <span className="min-w-0">
                          <span className="block text-sm font-medium text-slate-900 truncate">
                            {item.label}
                          </span>
                          <span className="block text-[11px] text-slate-500 truncate">
                            {item.hint}
                          </span>
                        </span>
                      </span>
                      <span
                        className={`shrink-0 text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                          item.status === 'warning'
                            ? 'bg-amber-100 text-amber-900'
                            : item.status === 'zero' || item.status === 'partial'
                              ? 'bg-blue-100 text-blue-800'
                              : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {item.shortBadge}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        );
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2 sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) handleClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="guided-wizard-title"
        className="flex max-h-[97vh] w-full max-w-7xl flex-col overflow-hidden rounded-2xl bg-slate-50 shadow-2xl"
      >
        {/* En-tête : titre + progression */}
        <div className="border-b border-slate-200 bg-white px-5 pt-4 pb-3 shrink-0">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700 shrink-0">
                <ListChecks className="w-5 h-5" />
              </span>
              <div className="min-w-0">
                <h2 id="guided-wizard-title" className="text-base font-semibold text-slate-900">
                  Montage guidé de l&apos;offre
                </h2>
                <p className="text-xs text-slate-500 truncate">
                  Étape {currentIdx + 1} sur {steps.length} — {step.label}
                  {step.sublabel ? ` · ${step.sublabel}` : ''}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <SaveStatusBadge saveStatus={ctrl.saveStatus} />
              <button
                type="button"
                aria-label="Fermer le mode guidé"
                onClick={handleClose}
                className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Pastilles d'étapes (cliquables pour revenir en arrière / naviguer) */}
          <div className="mt-3 flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {steps.map((s, i) => {
              const isActive = i === currentIdx;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => goTo(i)}
                  title={s.item?.hint || s.sublabel || s.label}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    isActive
                      ? 'border-indigo-600 bg-indigo-600 text-white'
                      : s.item?.status === 'warning'
                        ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                        : s.item?.status === 'zero' || s.item?.status === 'partial'
                          ? 'border-blue-200 bg-blue-50/50 text-blue-800 hover:bg-blue-50'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span
                    className={`inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold ${
                      isActive ? 'bg-white/25 text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {i + 1}
                  </span>
                  <span>{s.label}</span>
                  {!isActive && s.item && <StepStatusIcon status={s.item.status} />}
                </button>
              );
            })}
          </div>
        </div>

        {/* Corps : contenu de l'étape + panier SP temps réel */}
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-12">
          <div ref={contentRef} className="min-h-0 overflow-y-auto p-5 lg:col-span-8">
            {stepContent()}

            {/* Navigation de l'étape : sous la carte, épinglée en bas quand le contenu déborde */}
            <div className="sticky bottom-0 -mx-5 -mb-5 mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/95 px-5 py-3 backdrop-blur">
              <div>
                {currentIdx > 0 ? (
                  <button
                    type="button"
                    onClick={() => goTo(currentIdx - 1)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    Étape {currentIdx} : {steps[currentIdx - 1].label}
                  </button>
                ) : (
                  <span />
                )}
              </div>

              <div className="flex items-center gap-2">
                {!isRecap && (
                  <button
                    type="button"
                    onClick={() => goTo(currentIdx + 1)}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 transition-colors"
                  >
                    Passer cette étape
                  </button>
                )}
                {isLast ? (
                  <button
                    type="button"
                    onClick={handleClose}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    Terminer
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => goTo(currentIdx + 1)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 transition-colors"
                  >
                    {currentIdx === steps.length - 2 ? 'Voir le récapitulatif' : 'Suivant'}
                    <ChevronRight className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
          <div className="min-h-0 overflow-y-auto border-t border-slate-200 bg-slate-100/60 p-4 lg:col-span-4 lg:border-t-0 lg:border-l">
            <SpInteractiveCartAndChecklist
              ctrl={ctrl}
              onSelectChecklistItem={handleChecklistSelect}
              saHighlightCategories={step.saCats}
            />
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
