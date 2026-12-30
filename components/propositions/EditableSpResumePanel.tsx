'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Gift,
  Info,
  ListChecks,
  MapPin,
  Phone,
  Plus,
  Trash2,
  Wrench,
} from 'lucide-react';
import type {
  CatalogueProduit,
  SpCategorie,
  SpConfigLoyer,
  SpConfigModeDirect,
  SpConfigMoisOfferts,
  SpConfigRemises,
  SpConfigResiliation,
  SpLibellesConfig,
  SpObjectifConfig,
  SpPreferencesProduits,
  SpQuestion,
  SpQuestionReponse,
  SpRegleRemise,
  SpTableProductOrders,
  SuggestionsSpCompletes,
} from '@/types';
import SpObjectifsAccomplis from '@/components/sp/SpObjectifsAccomplis';
import {
  CategoryProductAdder,
  CategoryStatusPill,
  ClientEtAdressesBlock,
  CompactTopKpiBanner,
  formatEuroValue,
  formatFieldName,
  formatSpValue,
  IndemnitesEtRemisesBlock,
  ProductLineRow,
  type SpChecklistItem,
  type SpChecklistStatus,
  SpInteractiveCartAndChecklist,
  useEditableSpResumeController,
} from '@/components/propositions/sp-variants-ux/useEditableSpResumeController';
import { HeaderSpTotal } from '@/components/propositions/HeaderTotals';
import { SaCategoryReference } from '@/components/propositions/sp-variants-ux/SaReference';
import { SpGuidedWizard } from '@/components/propositions/sp-variants-ux/SpGuidedWizard';
import { SA_CATEGORIES_BY_STEP } from '@/lib/sp/saReference';

export interface EditableSpResumePanelProps {
  spVariantId?: string;
  propositionId: string;
  initialSp: SuggestionsSpCompletes | null;
  initialReponses: SpQuestionReponse[];
  questions: SpQuestion[];
  catalogue: CatalogueProduit[];
  initialDonneesExtraites: Record<string, unknown>;
  saTotalMensuel: number;
  spConfigLoyer?: SpConfigLoyer;
  spConfigMoisOfferts?: SpConfigMoisOfferts;
  spPreferencesProduits?: SpPreferencesProduits;
  spConfigRemises?: SpConfigRemises;
  discountRules?: SpRegleRemise[];
  spConfigModeDirect?: SpConfigModeDirect;
  spConfigResiliation?: SpConfigResiliation;
  /** Date de référence du calcul d'indemnité (format de `sp_indemnites_calcul.date_reference`). */
  indemnitesReferenceDate?: string;
  spLibelles?: SpLibellesConfig;
  spCategoriesOrder?: SpCategorie[];
  spTableProductOrders?: SpTableProductOrders;
  spObjectifsConfig?: SpObjectifConfig[];
  templateId?: string;
  /** Affiche le bloc « Mandat de prélèvement SEPA » (option RUM SEPA de l'organisation). */
  sepaMandatActif?: boolean;
  secteur?: 'telephonie' | 'bureautique';
}

type StepTabId = 'telecom' | 'materiel' | 'remises' | 'financement' | 'client';

export function EditableSpResumePanel(props: EditableSpResumePanelProps) {
  const ctrl = useEditableSpResumeController(props);
  const [activeTab, setActiveTab] = useState<StepTabId>(() =>
    ctrl.secteur === 'bureautique' ? 'materiel' : 'telecom',
  );
  const [guidedOpen, setGuidedOpen] = useState(false);
  const stepTopAnchorRef = useRef<HTMLDivElement | null>(null);
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  // Ouverture automatique du mode guidé après la confirmation SA (mode direct).
  useEffect(() => {
    if (!ctrl.modeDirect || searchParams.get('guided') !== '1') return;
    setGuidedOpen(true);
    const params = new URLSearchParams(searchParams.toString());
    params.delete('guided');
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, ctrl.modeDirect]);

  const handleStepChange = (nextTabId: StepTabId, scrollUpToCategory = false) => {
    setActiveTab(nextTabId);
    if (scrollUpToCategory && typeof window !== 'undefined') {
      requestAnimationFrame(() => {
        const targetEl = stepTopAnchorRef.current;
        if (!targetEl) return;
        const headerEl = document.querySelector('[data-proposition-detail-header]');
        const headerHeight = headerEl ? headerEl.getBoundingClientRect().height : 88;
        const targetTop =
          targetEl.getBoundingClientRect().top + window.scrollY - headerHeight - 16;
        window.scrollTo({
          top: Math.max(0, targetTop),
          behavior: 'smooth',
        });
      });
    }
  };

  const navigateToItem = (item: SpChecklistItem) => {
    setActiveTab(item.tabTarget);
    setTimeout(() => {
      const el = document.getElementById(item.sectionAnchor);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  };

  const mobileCheck = ctrl.checklistItems.find((i) => i.id === 'mobile');
  const fixeCheck = ctrl.checklistItems.find((i) => i.id === 'fixe');
  const internetCheck = ctrl.checklistItems.find((i) => i.id === 'internet');
  const materielCheck = ctrl.checklistItems.find((i) => i.id === 'materiel');
  const optionsCheck = ctrl.checklistItems.find((i) => i.id === 'options');
  const fasCheck = ctrl.checklistItems.find((i) => i.id === 'fas');
  const cadeauxCheck = ctrl.checklistItems.find((i) => i.id === 'cadeaux');
  const remisesCheck = ctrl.checklistItems.find((i) => i.id === 'remises');
  const margeCheck = ctrl.checklistItems.find((i) => i.id === 'marge_loyer');
  const clientCheck = ctrl.checklistItems.find((i) => i.id === 'client');

  const telecomItems = [mobileCheck, fixeCheck, internetCheck].filter(Boolean) as SpChecklistItem[];
  const telecomCount =
    ctrl.grouped.mobile.length + ctrl.grouped.fixe.length + ctrl.grouped.internet.length;
  const telecomWarn = telecomItems.some((i) => i.status === 'warning');
  const telecomZeroCount = telecomItems.filter((i) => i.status === 'zero').length;

  const materielItems = [materielCheck, optionsCheck, fasCheck].filter(Boolean) as SpChecklistItem[];
  const materielCount =
    ctrl.grouped.materiel.length + ctrl.grouped.options.length + ctrl.grouped.fas.length;
  const materielWarn = materielItems.some((i) => i.status === 'warning');
  const materielZeroCount = materielItems.filter((i) => i.status === 'zero').length;

  const remisesItems = [cadeauxCheck, remisesCheck].filter(Boolean) as SpChecklistItem[];
  const remisesWarn = remisesItems.some((i) => i.status === 'warning');
  const remisesZero = remisesItems.some((i) => i.status === 'zero');

  const financementStatus: SpChecklistStatus = margeCheck?.status ?? 'complete';

  const { filledCount, totalCount, emptyLabels, essentialMissing } = ctrl.clientFieldsAudit;
  const clientStatus: SpChecklistStatus =
    clientCheck?.status ??
    (essentialMissing.length > 0 ? 'warning' : emptyLabels.length > 0 ? 'partial' : 'complete');

  const telecomTab = {
    id: 'telecom' as const,
    label: ctrl.secteur === 'bureautique' ? 'Maintenance' : 'Télécom',
    sublabel: ctrl.secteur === 'bureautique' ? 'Maintenance · Copieurs · Logiciels' : 'Mobile · Fixe · Internet',
    badge: telecomWarn
      ? 'SA non repris en SP'
      : telecomZeroCount > 0
        ? `${telecomCount} prod. · ${telecomZeroCount} cat. à 0`
        : `${telecomCount} produit${telecomCount > 1 ? 's' : ''}`,
    status: (telecomWarn ? 'warning' : telecomZeroCount > 0 ? 'zero' : 'complete') as SpChecklistStatus,
    icon: ctrl.secteur === 'bureautique' ? Wrench : Phone,
  };

  const materielTab = {
    id: 'materiel' as const,
    label: 'Matériel & FAS',
    sublabel: 'Équipements & Frais',
    badge: materielWarn
      ? 'Locations SA → 0 SP'
      : materielZeroCount > 0
        ? `${materielCount} élém. · ${materielZeroCount} à 0`
        : `${materielCount} élément${materielCount > 1 ? 's' : ''}`,
    status: (materielWarn ? 'warning' : materielZeroCount > 0 ? 'zero' : 'complete') as SpChecklistStatus,
    icon: Cpu,
  };

  const orderedProductTabs =
    ctrl.secteur === 'bureautique' ? [materielTab, telecomTab] : [telecomTab, materielTab];

  const tabs: Array<{
    id: StepTabId;
    stepNum: number;
    label: string;
    sublabel: string;
    badge: string;
    status: SpChecklistStatus;
    icon: typeof Phone;
  }> = [
    { ...orderedProductTabs[0], stepNum: 1 },
    { ...orderedProductTabs[1], stepNum: 2 },
    {
      id: 'remises',
      stepNum: 3,
      label: 'Indemnités & Remises',
      sublabel: 'Rachat, Cadeaux & Remises',
      badge:
        ctrl.modeRemisesOperateur === 'manuel' &&
        ctrl.eligibleDiscountProducts.length > 0 &&
        !ctrl.hasAppliedDiscounts
          ? `${ctrl.eligibleDiscountProducts.length} remise(s) à appliquer`
          : ctrl.indemnitesTotalFinal === 0 && ctrl.cadeauxTotalFinal === 0
            ? 'À zéro (0 €)'
            : formatEuroValue(ctrl.indemnitesTotalFinal + ctrl.cadeauxTotalFinal),
      status: remisesWarn ? 'warning' : remisesZero ? 'zero' : 'complete',
      icon: Gift,
    },
    {
      id: 'financement',
      stepNum: 4,
      label: 'Loyer & Marge',
      sublabel: 'Ajustements financiers',
      badge: ctrl.visible('marge')
        ? ctrl.cart.marge === 0
          ? 'Marge à 0 €'
          : `Marge ${formatEuroValue(ctrl.cart.marge)}`
        : formatEuroValue(ctrl.loyerMensuel ?? 0),
      status: financementStatus,
      icon: Calculator,
    },
    {
      id: 'client',
      stepNum: 5,
      label: 'Client & Adresses',
      sublabel: 'Facturation & Livraison',
      badge:
        emptyLabels.length === 0
          ? `Complet (${totalCount}/${totalCount})`
          : `${filledCount}/${totalCount} remplis (${emptyLabels.length} vide${emptyLabels.length > 1 ? 's' : ''})`,
      status: clientStatus,
      icon: MapPin,
    },
  ];

  const currentIdx = tabs.findIndex((t) => t.id === activeTab);
  const prevTab = currentIdx > 0 ? tabs[currentIdx - 1] : null;
  const nextTab = currentIdx < tabs.length - 1 ? tabs[currentIdx + 1] : null;

  return (
    <div className="space-y-4">
      {/* 1. Bandeau KPI supérieur compact */}
      <CompactTopKpiBanner ctrl={ctrl} />

      {/* Bouton Mode guidé (mode direct uniquement) */}
      {ctrl.modeDirect && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/60 px-4 py-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <ListChecks className="w-4 h-4 text-indigo-600 shrink-0" />
            <p className="text-xs text-indigo-900">
              <strong>Mode guidé</strong> — parcourez chaque catégorie une par une pour monter
              l&apos;offre sans rien oublier.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setGuidedOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 transition-colors shrink-0"
          >
            <ListChecks className="w-3.5 h-3.5" />
            Lancer le mode guidé
          </button>
        </div>
      )}

      {/* 2. Barre d'onglets par étapes (Stepper horizontal) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`text-left rounded-xl border p-3 transition-all flex flex-col justify-between gap-2 ${
                isActive
                  ? 'border-indigo-600 bg-indigo-50/40 ring-1 ring-indigo-600 shadow-sm'
                  : tab.status === 'warning'
                    ? 'border-amber-300 bg-amber-50/40 hover:bg-amber-50/70'
                    : tab.status === 'zero' || tab.status === 'partial'
                      ? 'border-blue-200 bg-blue-50/20 hover:bg-blue-50/40'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-bold ${
                    isActive ? 'text-indigo-700' : 'text-slate-700'
                  }`}
                >
                  <span
                    className={`w-5 h-5 rounded-full text-[11px] inline-flex items-center justify-center font-bold ${
                      isActive
                        ? 'bg-indigo-600 text-white'
                        : tab.status === 'warning'
                          ? 'bg-amber-500 text-white'
                          : tab.status === 'zero' || tab.status === 'partial'
                            ? 'bg-blue-100 text-blue-800'
                            : 'bg-emerald-100 text-emerald-700'
                    }`}
                  >
                    {tab.stepNum}
                  </span>
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{tab.label}</span>
                </span>

                {tab.status === 'warning' ? (
                  <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                ) : tab.status === 'zero' || tab.status === 'partial' ? (
                  <Info className="w-4 h-4 text-blue-500 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                )}
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500 truncate">{tab.sublabel}</span>
                <span
                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${
                    tab.status === 'warning'
                      ? 'bg-amber-100 text-amber-900'
                      : tab.status === 'zero' || tab.status === 'partial'
                        ? 'bg-blue-100 text-blue-800'
                        : 'bg-emerald-50 text-emerald-700'
                  }`}
                >
                  {tab.badge}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      <HeaderSpTotal mensuel={ctrl.totalMensuelFinal} secteur={ctrl.secteur} />

      {/* 3. Zone centrale (8 col) + Colonne sticky avec ascenseur de navigation interne (4 col) */}
      <div ref={stepTopAnchorRef} className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start scroll-mt-28">
        <div className="lg:col-span-8 space-y-4">
          {/* ONGLET 1 : TÉLÉCOM */}
          {activeTab === 'telecom' && (
            <div className="space-y-4">
              {telecomWarn && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 flex items-start gap-2.5 text-xs text-amber-950">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">
                      Catégorie(s) présente(s) dans la Situation Actuelle (SA) mais à 0 dans la SP :
                    </p>
                    <p className="text-[11px] mt-0.5">
                      {telecomItems
                        .filter((i) => i.status === 'warning')
                        .map((i) => `${i.label} (${i.hint})`)
                        .join(' · ')}
                    </p>
                  </div>
                </div>
              )}

              {!telecomWarn && telecomZeroCount > 0 && (
                <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-2.5 flex items-start gap-2.5 text-xs text-blue-900">
                  <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">
                      Catégorie(s) actuellement à zéro (0 en SA et 0 en SP) :
                    </p>
                    <p className="text-[11px] mt-0.5">
                      {telecomItems
                        .filter((i) => i.status === 'zero')
                        .map((i) => i.label)
                        .join(', ')}{' '}
                      — Vérifiez si vous souhaitez tout de même ajouter un produit dans la SP.
                    </p>
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
                <label htmlFor="sp-fournisseur-propose" className="text-sm font-semibold text-slate-900 shrink-0">
                  Fournisseur de l&apos;offre proposée
                </label>
                <input
                  id="sp-fournisseur-propose"
                  type="text"
                  value={ctrl.fournisseurPropose}
                  onChange={(e) => ctrl.handleFournisseurChange(e.target.value)}
                  placeholder={ctrl.secteur === 'bureautique' ? 'Ex : Ricoh, Konica Minolta, Canon, Xerox…' : 'Ex : Orange, Bouygues Telecom, SFR…'}
                  className="h-8 text-sm border border-slate-300 rounded px-2 w-full max-w-md focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {ctrl.hasFrameCategory('mobile') && (
                  <div
                    id="sp-sec-mobile"
                    className={`rounded-xl border bg-white overflow-hidden flex flex-col scroll-mt-24 ${
                      mobileCheck?.status === 'warning'
                        ? 'border-amber-300 ring-1 ring-amber-200'
                        : mobileCheck?.status === 'zero'
                          ? 'border-blue-200'
                          : 'border-slate-200'
                    }`}
                  >
                    <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-semibold text-slate-900">
                          {ctrl.lbl('mobile')} ({ctrl.grouped.mobile.length})
                        </h3>
                        <CategoryStatusPill item={mobileCheck} />
                      </div>
                      <span className="text-xs font-semibold text-slate-600 tabular-nums">
                        {formatEuroValue(ctrl.abosMobile)}/mois
                      </span>
                    </div>
                    <SaCategoryReference summary={ctrl.saCart} categorie="mobile" spTotal={ctrl.abosMobile} />
                    <div className="divide-y divide-slate-100 flex-1">
                      {ctrl.grouped.mobile.length === 0 ? (
                        <p className="px-4 py-3 text-xs text-slate-500">
                          {mobileCheck?.hint || `Aucun produit ${ctrl.lbl('mobile').toLowerCase()}.`}
                        </p>
                      ) : (
                        ctrl.grouped.mobile.map((line) => (
                          <ProductLineRow
                            key={`${line.instanceId}-${line.produitId ?? line.produitNom}`}
                            line={line}
                            catalogueProduct={line.produitId ? ctrl.catalogueMap.get(line.produitId) : undefined}
                            badgeColorClass="bg-blue-50 text-blue-700"
                            saNumeros={ctrl.saNumeros}
                            usedNumeroDigits={ctrl.usedNumeroDigits}
                            saCopiesSelection={ctrl.saCopiesSelection}
                            onUpdate={(field, value) => ctrl.handleUpdateLine(line, field, value)}
                            onUpdateNumero={
                              ctrl.secteur === 'bureautique'
                                ? undefined
                                : (num) => ctrl.handleUpdateNumero(line, num)
                            }
                            onUpdateBureautiqueSpecs={(patch) => ctrl.handleUpdateBureautiqueSpecs(line, patch)}
                            onDelete={() => ctrl.handleDeleteLine(line)}
                          />
                        ))
                      )}
                    </div>
                    <CategoryProductAdder
                      frameCategory="mobile"
                      frameLabel={ctrl.lbl('mobile')}
                      catalogue={ctrl.catalogue}
                      onAddProduct={ctrl.handleAddProduct}
                      onCreateProduct={ctrl.handleCreateAndAddProduct}
                      secteur={ctrl.secteur}
                      defaultFournisseur={ctrl.fournisseurPropose}
                    />
                  </div>
                )}

                {ctrl.hasFrameCategory('fixe') && (
                  <div
                    id="sp-sec-fixe"
                    className={`rounded-xl border bg-white overflow-hidden flex flex-col scroll-mt-24 ${
                      fixeCheck?.status === 'warning'
                        ? 'border-amber-300 ring-1 ring-amber-200'
                        : fixeCheck?.status === 'zero'
                          ? 'border-blue-200'
                          : 'border-slate-200'
                    }`}
                  >
                    <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-semibold text-slate-900">
                          {ctrl.lbl('fixe')} ({ctrl.grouped.fixe.length})
                        </h3>
                        <CategoryStatusPill item={fixeCheck} />
                      </div>
                      <span className="text-xs font-semibold text-slate-600 tabular-nums">
                        {formatEuroValue(ctrl.abosFixe)}/mois
                      </span>
                    </div>
                    <SaCategoryReference summary={ctrl.saCart} categorie="fixe" spTotal={ctrl.abosFixe} />
                    <div className="divide-y divide-slate-100 flex-1">
                      {ctrl.grouped.fixe.length === 0 ? (
                        <p className="px-4 py-3 text-xs text-slate-500">
                          {fixeCheck?.hint || `Aucun produit ${ctrl.lbl('fixe').toLowerCase()}.`}
                        </p>
                      ) : (
                        ctrl.grouped.fixe.map((line) => (
                          <ProductLineRow
                            key={`${line.instanceId}-${line.produitId ?? line.produitNom}`}
                            line={line}
                            catalogueProduct={line.produitId ? ctrl.catalogueMap.get(line.produitId) : undefined}
                            badgeColorClass="bg-indigo-50 text-indigo-700"
                            saNumeros={ctrl.saNumeros}
                            usedNumeroDigits={ctrl.usedNumeroDigits}
                            saCopiesSelection={ctrl.saCopiesSelection}
                            onUpdate={(field, value) => ctrl.handleUpdateLine(line, field, value)}
                            onUpdateNumero={
                              ctrl.secteur === 'bureautique'
                                ? undefined
                                : (num) => ctrl.handleUpdateNumero(line, num)
                            }
                            onUpdateBureautiqueSpecs={(patch) => ctrl.handleUpdateBureautiqueSpecs(line, patch)}
                            onDelete={() => ctrl.handleDeleteLine(line)}
                          />
                        ))
                      )}
                    </div>
                    <CategoryProductAdder
                      frameCategory="fixe"
                      frameLabel={ctrl.lbl('fixe')}
                      catalogue={ctrl.catalogue}
                      onAddProduct={ctrl.handleAddProduct}
                      onCreateProduct={ctrl.handleCreateAndAddProduct}
                      secteur={ctrl.secteur}
                      defaultFournisseur={ctrl.fournisseurPropose}
                    />
                  </div>
                )}
              </div>

              {ctrl.hasFrameCategory('internet') && (
                <div
                  id="sp-sec-internet"
                  className={`rounded-xl border bg-white overflow-hidden flex flex-col scroll-mt-24 ${
                    internetCheck?.status === 'warning'
                      ? 'border-amber-300 ring-1 ring-amber-200'
                      : internetCheck?.status === 'zero'
                        ? 'border-blue-200'
                        : 'border-slate-200'
                  }`}
                >
                  <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold text-slate-900">
                        {ctrl.lbl('internet')} ({ctrl.grouped.internet.length})
                      </h3>
                      <CategoryStatusPill item={internetCheck} />
                    </div>
                    <span className="text-xs font-semibold text-slate-600 tabular-nums">
                      {formatEuroValue(ctrl.abosInternet)}/mois
                    </span>
                  </div>
                  <SaCategoryReference summary={ctrl.saCart} categorie="internet" spTotal={ctrl.abosInternet} />
                  <div className="divide-y divide-slate-100 flex-1">
                    {ctrl.grouped.internet.length === 0 ? (
                      <p className="px-4 py-3 text-xs text-slate-500">
                        {internetCheck?.hint || `Aucun produit ${ctrl.lbl('internet').toLowerCase()}.`}
                      </p>
                    ) : (
                      ctrl.grouped.internet.map((line) => (
                        <ProductLineRow
                          key={`${line.instanceId}-${line.produitId ?? line.produitNom}`}
                          line={line}
                          catalogueProduct={line.produitId ? ctrl.catalogueMap.get(line.produitId) : undefined}
                          badgeColorClass="bg-teal-50 text-teal-700"
                          saNumeros={ctrl.saNumeros}
                          usedNumeroDigits={ctrl.usedNumeroDigits}
                          onUpdate={(field, value) => ctrl.handleUpdateLine(line, field, value)}
                          onDelete={() => ctrl.handleDeleteLine(line)}
                        />
                      ))
                    )}
                  </div>
                  <CategoryProductAdder
                    frameCategory="internet"
                    frameLabel={ctrl.lbl('internet')}
                    catalogue={ctrl.catalogue}
                    onAddProduct={ctrl.handleAddProduct}
                    onCreateProduct={ctrl.handleCreateAndAddProduct}
                    secteur={ctrl.secteur}
                    defaultFournisseur={ctrl.fournisseurPropose}
                  />
                </div>
              )}
            </div>
          )}

          {/* ONGLET MATÉRIEL & FAS */}
          {activeTab === 'materiel' && (
            <div className="space-y-4">
              {ctrl.secteur === 'bureautique' && (
                <div className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
                  <label htmlFor="sp-fournisseur-propose-mat" className="text-sm font-semibold text-slate-900 shrink-0">
                    Fournisseur de l&apos;offre proposée
                  </label>
                  <input
                    id="sp-fournisseur-propose-mat"
                    type="text"
                    value={ctrl.fournisseurPropose}
                    onChange={(e) => ctrl.handleFournisseurChange(e.target.value)}
                    placeholder="Ex : Ricoh, Konica Minolta, Canon, Xerox…"
                    className="h-8 text-sm border border-slate-300 rounded px-2 w-full max-w-md focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {ctrl.hasFrameCategory('materiel') && (
                <div
                  id="sp-sec-materiel"
                  className="rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col scroll-mt-24"
                >
                  <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold text-slate-900">
                        {ctrl.lbl('materiel')} ({ctrl.grouped.materiel.length})
                      </h3>
                      <CategoryStatusPill item={materielCheck} />
                    </div>
                    <span className="text-xs font-semibold text-slate-600 tabular-nums">
                      {formatEuroValue(
                        ctrl.secteur === 'bureautique'
                          ? ctrl.materielTotalFinal
                          : ctrl.materielTotalFinal + ctrl.installationsTotal + ctrl.cart.autresPonctuels,
                      )}
                    </span>
                  </div>
                  <SaCategoryReference summary={ctrl.saCart} categorie="location" unitLabel="location" />
                  <div className="divide-y divide-slate-100 flex-1">
                    {ctrl.grouped.materiel.length === 0 ? (
                      <p className="px-4 py-3 text-xs text-slate-500">
                        {materielCheck?.hint || `Aucun produit ${ctrl.lbl('materiel').toLowerCase()}.`}
                      </p>
                    ) : (
                      ctrl.grouped.materiel.map((line) => (
                        <ProductLineRow
                          key={`${line.instanceId}-${line.produitId ?? line.produitNom}`}
                          line={line}
                          catalogueProduct={ctrl.resolveCatalogueProduct(line)}
                          badgeColorClass="bg-orange-50 text-orange-700"
                          saNumeros={ctrl.saNumeros}
                          usedNumeroDigits={ctrl.usedNumeroDigits}
                          saCopiesSelection={ctrl.saCopiesSelection}
                          onUpdate={(field, value) => ctrl.handleUpdateLine(line, field, value)}
                          onUpdateBureautiqueSpecs={(patch) => ctrl.handleUpdateBureautiqueSpecs(line, patch)}
                          onDelete={() => ctrl.handleDeleteLine(line)}
                        />
                      ))
                    )}
                  </div>
                  <CategoryProductAdder
                    frameCategory="materiel"
                    frameLabel={ctrl.lbl('materiel')}
                    catalogue={ctrl.catalogue}
                    onAddProduct={ctrl.handleAddProduct}
                    onCreateProduct={ctrl.handleCreateAndAddProduct}
                    secteur={ctrl.secteur}
                    defaultFournisseur={ctrl.fournisseurPropose}
                  />
                </div>
              )}

              {ctrl.hasFrameCategory('options') && (
                <div
                  id="sp-sec-options"
                  className="rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col scroll-mt-24"
                >
                  <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold text-slate-900">
                        {ctrl.lbl('installations')} ({ctrl.grouped.options.length})
                      </h3>
                      <CategoryStatusPill item={optionsCheck} />
                    </div>
                    <span className="text-xs font-semibold text-slate-600 tabular-nums">
                      {formatEuroValue(ctrl.installationsTotal + ctrl.cart.autresPonctuels)}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-100 flex-1">
                    {ctrl.grouped.options.length === 0 ? (
                      <p className="px-4 py-3 text-xs text-slate-500">
                        {optionsCheck?.hint || `Aucune option dans ${ctrl.lbl('installations').toLowerCase()}.`}
                      </p>
                    ) : (
                      ctrl.grouped.options.map((line) => (
                        <ProductLineRow
                          key={`${line.instanceId}-${line.produitId ?? line.produitNom}`}
                          line={line}
                          catalogueProduct={ctrl.resolveCatalogueProduct(line)}
                          badgeColorClass="bg-amber-50 text-amber-700"
                          saNumeros={ctrl.saNumeros}
                          usedNumeroDigits={ctrl.usedNumeroDigits}
                          onUpdate={(field, value) => ctrl.handleUpdateLine(line, field, value)}
                          onDelete={() => ctrl.handleDeleteLine(line)}
                        />
                      ))
                    )}
                  </div>
                  <CategoryProductAdder
                    frameCategory="options"
                    frameLabel={ctrl.lbl('installations')}
                    catalogue={ctrl.catalogue}
                    onAddProduct={ctrl.handleAddProduct}
                    onCreateProduct={ctrl.handleCreateAndAddProduct}
                    secteur={ctrl.secteur}
                    defaultFournisseur={ctrl.fournisseurPropose}
                  />
                </div>
              )}

              {ctrl.hasFasFrame && (
                <div
                  id="sp-sec-fas"
                  className="rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col scroll-mt-24"
                >
                  <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Wrench className="w-4 h-4 text-slate-500" />
                      <h3 className="text-sm font-semibold text-slate-900">{ctrl.lbl('fas')}</h3>
                      <CategoryStatusPill item={fasCheck} />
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
                            key={`fas-${line.instanceId}-${line.produitId ?? line.produitNom}`}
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
                        {fasCheck?.hint || 'Aucun FAS actif. Sélectionnez un produit ci-dessous pour en ajouter.'}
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
              )}
              </div>
            </div>
          )}

          {/* ONGLET 3 : CADEAUX, INDEMNITÉS & REMISES */}
          {activeTab === 'remises' && (
            <div className="space-y-4">
              {ctrl.hasFrameCategory('cadeaux') && (
                <div
                  id="sp-sec-cadeaux"
                  className="rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col scroll-mt-24"
                >
                  <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Gift className="w-4 h-4 text-slate-500" />
                      <h3 className="text-sm font-semibold text-slate-900">
                        {ctrl.lbl('cadeaux')} ({ctrl.grouped.cadeaux.length})
                      </h3>
                      <CategoryStatusPill item={cadeauxCheck} />
                    </div>
                    <span className="text-xs font-semibold text-slate-900 bg-slate-100 px-2 py-0.5 rounded-full tabular-nums">
                      {formatEuroValue(ctrl.cadeauxTotalFinal)}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-100 flex-1">
                    {ctrl.grouped.cadeaux.length === 0 ? (
                      <p className="px-4 py-3 text-xs text-slate-500">
                        {cadeauxCheck?.hint || `Aucun élément dans ${ctrl.lbl('cadeaux').toLowerCase()}.`}
                      </p>
                    ) : (
                      ctrl.grouped.cadeaux.map((line) => (
                        <ProductLineRow
                          key={`${line.instanceId}-${line.produitId ?? line.produitNom}`}
                          line={line}
                          catalogueProduct={ctrl.resolveCatalogueProduct(line)}
                          badgeColorClass="bg-pink-50 text-pink-700"
                          saNumeros={ctrl.saNumeros}
                          usedNumeroDigits={ctrl.usedNumeroDigits}
                          onUpdate={(field, value) => ctrl.handleUpdateLine(line, field, value)}
                          onDelete={() => ctrl.handleDeleteLine(line)}
                        />
                      ))
                    )}
                  </div>
                  <CategoryProductAdder
                    frameCategory="cadeaux"
                    frameLabel={ctrl.lbl('cadeaux')}
                    catalogue={ctrl.catalogue}
                    onAddProduct={ctrl.handleAddProduct}
                    onCreateProduct={ctrl.handleCreateAndAddProduct}
                    secteur={ctrl.secteur}
                    defaultFournisseur={ctrl.fournisseurPropose}
                  />
                </div>
              )}

              <IndemnitesEtRemisesBlock
                ctrl={ctrl}
                sections={
                  ctrl.secteur === 'bureautique'
                    ? ['indemnites', 'remises_operateur']
                    : ['indemnites', 'mois_offerts', 'remises_operateur']
                }
                title="Indemnités & remises"
                anchorId="sp-sec-indemnites"
              />
            </div>
          )}

          {/* ONGLET 4 : FINANCEMENT, LOYER & MARGE */}
          {activeTab === 'financement' && (
            <div className="space-y-4">
              <IndemnitesEtRemisesBlock
                ctrl={ctrl}
                sections={['marge', 'loyer']}
                title="Loyer, marge & financement"
                anchorId="sp-sec-financement"
              />
            </div>
          )}

          {/* ONGLET 5 : CLIENT & ADRESSES */}
          {activeTab === 'client' && (
            <div className="space-y-4">
              <ClientEtAdressesBlock ctrl={ctrl} forceExpanded />

              {ctrl.questionResponses.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="px-4 py-3 bg-slate-50 border-b border-slate-200">
                    <h3 className="font-semibold text-slate-900 text-sm">
                      Réponses au questionnaire SP ({ctrl.questionResponses.length})
                    </h3>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {ctrl.questionResponses.map((reponse, index) => {
                      const question = ctrl.questionsById.get(reponse.question_id);
                      return (
                        <div key={`${reponse.question_id}-${index}`} className="p-4">
                          <p className="text-sm font-semibold text-slate-900">
                            {question?.libelle || formatFieldName(reponse.question_id)}
                          </p>
                          <p className="text-sm text-slate-600 mt-1">{formatSpValue(reponse.valeur)}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {ctrl.resolvedObjectifs.length > 0 && (
                <SpObjectifsAccomplis resolvedObjectifs={ctrl.resolvedObjectifs} />
              )}
            </div>
          )}

          {/* Barre de navigation Précédent / Suivant en bas de l'onglet actif */}
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 flex items-center justify-between gap-3">
            {prevTab ? (
              <button
                type="button"
                onClick={() => handleStepChange(prevTab.id, true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>
                  Étape {prevTab.stepNum} : {prevTab.label}
                </span>
              </button>
            ) : (
              <div />
            )}

            <span className="text-xs text-slate-400">
              Étape {currentIdx + 1} sur {tabs.length}
            </span>

            {nextTab ? (
              <button
                type="button"
                onClick={() => handleStepChange(nextTab.id, true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 transition-colors"
              >
                <span>
                  Suivant : {nextTab.label}
                </span>
                <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-lg">
                <CheckCircle2 className="w-4 h-4" />
                Toutes les étapes parcourues
              </span>
            )}
          </div>
        </div>

        {/* Colonne droite sticky avec ascenseur de navigation interne */}
        <div className="lg:col-span-4 lg:sticky lg:top-24">
          <SpInteractiveCartAndChecklist
            ctrl={ctrl}
            onSelectChecklistItem={navigateToItem}
            saHighlightCategories={SA_CATEGORIES_BY_STEP[activeTab]}
          />
        </div>
      </div>

      {/* Mode guidé : parcours pas-à-pas de chaque catégorie dans une modale */}
      {guidedOpen && <SpGuidedWizard ctrl={ctrl} onClose={() => setGuidedOpen(false)} />}
    </div>
  );
}
