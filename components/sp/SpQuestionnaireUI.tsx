'use client';

import { isSaConfirmed } from '@/lib/sa/direct-confirmation';
import { useState, useEffect, useRef, useCallback, useMemo, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Bot, User, ChevronLeft, ChevronRight, ChevronDown, Pencil, Check, X, Loader2, GripHorizontal, Eye, EyeOff, Info, ExternalLink, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ExportSaSpButtons } from '@/components/propositions/ExportSaSpButtons';
import { ClientCoordonneesFields, type ClientEdit } from '@/components/propositions/FloatingClientCoordonnees';
import { SpRealTimeCart } from '@/components/sp/SpRealTimeCart';
import { SaRealTimeCart } from '@/components/sp/SaRealTimeCart';
import { SpMargeWidget } from '@/components/sp/SpMargeWidget';
import { SpIndemniteWidget } from '@/components/sp/SpIndemniteWidget';
import {
  QuickCreateProductModal,
  resolveQuestionCatalogueCreateConfig,
} from '@/components/propositions/sp-variants-ux/QuickCreateProductModal';
import type { SpQuestion, SpQuestionReponse, SpAdresse, CatalogueProduit, CatalogueCategorie, SpFiltresCatalogue, SpConsequence, SpRegleRemise, SpCibleCodePromo, SpCodePromo, SpConfigLoyer, SpConfigRemises, SpConfigResiliation, SpProduitLibre, SpConfigMoisOfferts, SpObjectifConfig, SpConfigResumeRef, SpConfigModeClient, SpLibellesConfig, SpPreferencesProduits, SuggestionsSpCompletes } from '@/types';
import { evaluateQuestionVisibility, filterCatalogueByFiltre } from '@/lib/sp/evaluateConditions';
import { clientToSpAddress, findAddressQuestion, isDeliveryIdentical, spAddressToClient, syncLinkedAddresses } from '@/lib/sp/questionVariables';
import { getEligibleDiscountProducts } from '@/lib/sp/evaluateDiscountRules';
import { resolvePrixPourQuantite } from '@/lib/catalogue/resolvePrix';
import { resolveBaremeFinancement, resolveMoisOfferts } from '@/lib/sp/evaluateBareme';
import { calculerBaseLoyer, calculerMontantAnneeLissee, calculerLoyer, resolveTotalMensuelFinal, DEFAULT_CONFIG_LOYER, formatEuro } from '@/lib/sp/calculLoyer';
import { calculateCartSummary } from '@/lib/sp/calculateCart';
import { synchroniserMargeAuto } from '@/lib/sp/calculMargeAuto';
import { calculateSaCartSummary } from '@/lib/sp/calculateSaCart';
import { buildSpReference } from '@/lib/sp/buildReference';
import { normalizePhoneNumber, maskPhoneInput } from '@/lib/utils/formatting';
import { estimateResiliationFromSA } from '@/lib/sp/resiliation';
import { evaluateObjectifsForRender } from '@/lib/sp/evaluateObjectifs';
import SpObjectifsAccomplis from '@/components/sp/SpObjectifsAccomplis';
import { PopupPortal } from '@/components/ui/PopupPortal';
import {
  getDraftReponseValue,
  isDraftReponseId,
  mergeBackSnapshotReponses,
  restoreQuestionnaireState,
  setDraftReponseValue,
  stripDraftReponses,
} from '@/lib/sp/questionnaireState';

export interface SpQuestionnaireUIProps {
  questions: SpQuestion[];
  donneesExtraites: Record<string, unknown>;
  catalogue: CatalogueProduit[];
  discountRules?: SpRegleRemise[];
  spConfigRemises?: SpConfigRemises;
  fournisseurs: string[];
  onComplete: (reponses: SpQuestionReponse[]) => void;
  onReponsesChange?: (reponses: SpQuestionReponse[]) => void;
  /** Édition du panier SA : reçoit les `donneesExtraites` mis à jour pour persistance. */
  onUpdateDonneesExtraites?: (donneesExtraites: Record<string, unknown>) => void;
  initialReponses?: SpQuestionReponse[];
  isSimulation?: boolean;
  simulationPropositionId?: string;
  simulationExportStatus?: 'idle' | 'preparing' | 'ready' | 'error';
  simulationExportError?: string;
  startFromQuestionId?: string;
  spConfigLoyer?: SpConfigLoyer;
  spConfigResiliation?: SpConfigResiliation;
  /** Date de référence figée de la proposition pour le calcul d'indemnité. */
  spIndemnitesReferenceDate?: string;
  spConfigMoisOfferts?: SpConfigMoisOfferts;
  spCodesPromo?: SpCodePromo[];
  spCodesPromoMode?: 'addition' | 'soustraction';
  spCodesPromoCible?: SpCibleCodePromo;
  spCodesPromoMasquerSaisie?: boolean;
  objectifsConfig?: SpObjectifConfig[];
  templateId?: string;
  spConfigResumeRef?: SpConfigResumeRef;
  spConfigModeClient?: SpConfigModeClient;
  spLibelles?: SpLibellesConfig;
  spPreferencesProduits?: SpPreferencesProduits;
  /** Apparence du questionnaire : 'wizard' (assistant guidé, défaut) ou 'chat' (conversation). */
  design?: 'wizard' | 'chat';
  /** Secteur (téléphonie ou bureautique) pour la création rapide de produit. */
  secteur?: 'telephonie' | 'bureautique';
  /** Callback appelé lorsqu'un produit est créé à la volée depuis le questionnaire ou le panier. */
  onCatalogueProductCreated?: (product: CatalogueProduit) => void;
}

type MessageBubble =
  | { from: 'bot'; text: string; variant?: 'default' | 'success' }
  | { from: 'user'; text: string };

function getNestedValue(obj: Record<string, unknown>, path: string): unknown {
  const parts = path.split('.');
  let current: unknown = obj;
  for (const part of parts) {
    if (current == null || typeof current !== 'object' || Array.isArray(current)) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function formatSaTemplateValue(value: unknown): string {
  if (value == null) return 'Non renseigné';
  if (Array.isArray(value)) return String(value.length);
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function countTemplateValue(value: unknown): string {
  if (Array.isArray(value)) return String(value.length);
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'string') return value.trim() ? '1' : '0';
  if (value == null) return '0';
  return '1';
}

function getSpTemplateValue(
  reponses: SpQuestionReponse[],
  questionId: string,
  iterationIndex = -1,
): SpQuestionReponse['valeur'] | undefined {
  const cleanId = questionId.trim();
  const candidateIds = iterationIndex >= 0
    ? [`${cleanId}__iter_${iterationIndex}`, cleanId]
    : [cleanId];

  return reponses.find((reponse) => candidateIds.includes(reponse.question_id))?.valeur;
}

function resolveTemplateText(
  text: string,
  donneesExtraites: Record<string, unknown>,
  reponses: SpQuestionReponse[],
  iterationIndex = -1,
): string {
  return text.replace(/\{\{(sa|count|sp|sp_count):([^}|]+)(?:\|([^}]+))?\}\}/g, (_match, type, path, rawOptions) => {
    const cleanPath = String(path).trim();
    if (type === 'sa') return formatSaTemplateValue(getNestedValue(donneesExtraites, cleanPath));
    if (type === 'sp') return formatReponseText(getSpTemplateValue(reponses, cleanPath, iterationIndex) ?? 'Non renseigné');
    if (type === 'sp_count') return countTemplateValue(getSpTemplateValue(reponses, cleanPath, iterationIndex));

    const optionText = typeof rawOptions === 'string' ? rawOptions.trim() : '';
    const filterMatch = optionText.match(/^([^=]+)=(.+)$/);
    const filterField = filterMatch?.[1]?.trim();
    const filterValue = filterMatch?.[2]?.trim();

    const value = getNestedValue(donneesExtraites, cleanPath);
    if (!Array.isArray(value)) return '0';
    const items = value.filter(
      (item): item is Record<string, unknown> => item != null && typeof item === 'object' && !Array.isArray(item),
    );
    if (!filterField || !filterValue) return String(items.length);
    const expected = String(filterValue).trim().toLowerCase();
    return String(items.filter((item) => String(item[String(filterField).trim()] ?? '').trim().toLowerCase() === expected).length);
  });
}

function getLoopItemsFromSa(
  donneesExtraites: Record<string, unknown>,
  sourceSaArray?: string,
  filtreChamp?: string,
  filtreValeur?: string,
): Record<string, unknown>[] {
  if (!sourceSaArray) return [];
  const value = getNestedValue(donneesExtraites, sourceSaArray);
  if (!Array.isArray(value)) return [];

  const items = value.filter(
    (item): item is Record<string, unknown> => item != null && typeof item === 'object' && !Array.isArray(item),
  );

  if (!filtreChamp || !filtreValeur) return items;

  const expected = filtreValeur.trim().toLowerCase();
  return items.filter((item) => String(item[filtreChamp] ?? '').trim().toLowerCase() === expected);
}

function formatReponseText(valeur: SpQuestionReponse['valeur']): string {
  if (typeof valeur === 'boolean') return valeur ? 'Oui' : 'Non';
  if (typeof valeur === 'string') {
    if (valeur === FREE_ENTRY_MARKER) return FREE_ENTRY_LABEL;
    return valeur;
  }
  if (Array.isArray(valeur)) {
    const parts = valeur.map((v) => (v === FREE_ENTRY_MARKER ? FREE_ENTRY_LABEL : v));
    return parts.join(', ');
  }
  if (typeof valeur === 'object' && valeur !== null) {
    const a = valeur as SpAdresse;
    return [a.adresse, a.complement, `${a.code_postal} ${a.ville}`].filter(Boolean).join(', ');
  }
  return String(valeur);
}

function formatResiliationMoney(value: number | null | undefined): string {
  if (value == null) return 'Non trouvé';
  return `${value.toFixed(2)} EUR`;
}

function hasGroupedResiliationCalculation(estimation: {
  groupes_calcul: Array<{ sous_total: number | null }>;
}): boolean {
  return estimation.groupes_calcul.some((group) => group.sous_total !== null);
}

function formatResiliationRemainingMonths(
  moisRestants: number | null | undefined,
  moisAvantPreavis: number | null | undefined,
  preavisMois: number,
): string | null {
  if (moisRestants == null) return null;
  if (moisAvantPreavis != null) {
    return `${moisRestants} mois restants (${moisAvantPreavis} - ${preavisMois} de preavis)`;
  }
  return `${moisRestants} mois restants`;
}

function getResiliationFiabiliteClasses(fiabilite: string): string {
  switch (fiabilite) {
    case 'forte':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'moyenne':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    case 'faible':
      return 'bg-orange-50 text-orange-700 border-orange-200';
    default:
      return 'bg-gray-50 text-gray-600 border-gray-200';
  }
}

function remapReponsesForIteration(
  reponses: SpQuestionReponse[],
  allQuestions: SpQuestion[],
  groupeBoucleId: string,
  iterationIndex: number,
): SpQuestionReponse[] {
  const groupQuestionIds = new Set(
    allQuestions.filter((q) => q.groupe_boucle_id === groupeBoucleId).map((q) => q.id),
  );
  return reponses.map((r) => {
    const baseId = r.question_id.replace(/__iter_\d+$/, '');
    if (groupQuestionIds.has(baseId)) {
      const expectedId = `${baseId}__iter_${iterationIndex}`;
      if (r.question_id === expectedId) {
        return { ...r, question_id: baseId };
      }
      return { ...r, question_id: `__skip__${r.question_id}` };
    }
    return r;
  });
}

function formatPrixProduit(p: CatalogueProduit): string | null {
  if (p.type_frequence === 'mensuel' && p.prix_mensuel != null)
    return `${p.prix_mensuel.toFixed(2).replace('.', ',')} €/mois`;
  if (p.type_frequence === 'unique' && p.prix_vente != null)
    return `${p.prix_vente.toFixed(2).replace('.', ',')} €`;
  return null;
}

function extractDetailProduit(description?: string | null): string | null {
  const match = description?.match(/\*([^*]+)\*/);
  const detail = match?.[1]?.trim();
  return detail ? detail : null;
}

function getProduitPrixValue(p: CatalogueProduit): string {
  if (p.type_frequence === 'mensuel' && p.prix_mensuel != null) return p.prix_mensuel.toString();
  if (p.type_frequence === 'unique' && p.prix_vente != null) return p.prix_vente.toString();
  return '';
}

function getProduitPrixLabel(p: CatalogueProduit): string {
  return p.type_frequence === 'mensuel' ? 'Prix (€/mois)' : 'Prix (€)';
}

function formatProduitPrixValue(value: string, p: CatalogueProduit): string | null {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return null;
  return p.type_frequence === 'mensuel'
    ? `${amount.toFixed(2).replace('.', ',')} €/mois`
    : `${amount.toFixed(2).replace('.', ',')} €`;
}

function formatProduitFasValue(value: string): string {
  const amount = Number(value || 0);
  if (!Number.isFinite(amount)) return '0,00 €';
  return `FAS ${amount.toFixed(2).replace('.', ',')} €`;
}

function shouldMultiplyFas(product: CatalogueProduit): boolean {
  return product.mode_fas === 'multiplie_par_quantite';
}

function getQuantityValue(value: string | number | undefined): number {
  const parsed = Number.parseInt(String(value ?? '1'), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

function formatProduitTotalValue(value: string, p: CatalogueProduit, quantity: string | number): string | null {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return null;
  const total = amount * getQuantityValue(quantity);
  return p.type_frequence === 'mensuel'
    ? `${total.toFixed(2).replace('.', ',')} €/mois`
    : `${total.toFixed(2).replace('.', ',')} €`;
}

function formatProduitFasTotalValue(value: string, quantity: string | number): string {
  const amount = Number(value || 0);
  if (!Number.isFinite(amount)) return 'FAS 0,00 €';
  const total = amount * getQuantityValue(quantity);
  return `FAS ${total.toFixed(2).replace('.', ',')} €`;
}

// ── Saisie libre (option "Autre valeur") ──────────────────────────────────────
const FREE_ENTRY_MARKER = '__libre__';
const FREE_ENTRY_LABEL = 'Autre valeur';
const FREE_ENTRY_CATEGORIES: { value: CatalogueCategorie; label: string }[] = [
  { value: 'mobile', label: 'Mobile' },
  { value: 'internet', label: 'Internet' },
  { value: 'fixe', label: 'Fixe' },
  { value: 'cloud', label: 'Cloud' },
  { value: 'equipement', label: 'Équipement' },
  { value: 'cadeau', label: 'Cadeau' },
  { value: 'installation', label: 'Installation' },
];

interface FreeEntryDraft {
  label: string;
  prix: string;
  categorie: CatalogueCategorie;
  type_frequence?: 'mensuel' | 'unique';
}

function FreeEntryForm({
  draft,
  onChange,
  hidePrix = false,
  hideCategorie = false,
}: {
  draft: FreeEntryDraft;
  onChange: (next: FreeEntryDraft) => void;
  hidePrix?: boolean;
  hideCategorie?: boolean;
}) {
  const canBeMensuel = ['mobile', 'fixe', 'internet', 'cloud'].includes(draft.categorie);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <label className="text-xs text-gray-600 shrink-0 w-24">Libellé :</label>
        <input
          type="text"
          value={draft.label}
          onChange={(e) => onChange({ ...draft, label: e.target.value })}
          placeholder="Ex: Forfait sur-mesure"
          className="h-7 flex-1 text-sm border border-gray-300 rounded px-2"
        />
      </div>
      {!hidePrix && (
        <div className="flex items-center gap-2">
          <label className="text-xs text-gray-600 shrink-0 w-24">
            {draft.type_frequence === 'mensuel' ? 'Prix mensuel (€) :' : 'Prix (€) :'}
          </label>
          <input
            type="number" min="0" step="0.01"
            value={draft.prix}
            onChange={(e) => onChange({ ...draft, prix: e.target.value })}
            placeholder="0"
            className="h-7 w-28 text-sm border border-gray-300 rounded px-2"
          />
        </div>
      )}
      {!hideCategorie && (
        <div className="flex items-center gap-2">
          <label className="text-xs text-gray-600 shrink-0 w-24">Catégorie :</label>
          <select
            value={draft.categorie}
            onChange={(e) => {
              const categorie = e.target.value as CatalogueCategorie;
              onChange({
                ...draft,
                categorie,
                type_frequence: ['mobile', 'fixe', 'internet', 'cloud'].includes(categorie)
                  ? draft.type_frequence
                  : 'unique',
              });
            }}
            className="h-7 text-sm border border-gray-300 rounded px-2 bg-white"
          >
            {FREE_ENTRY_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>{c.label}</option>
            ))}
          </select>
          {canBeMensuel && (
            <label className="flex items-center gap-1 text-xs text-gray-600 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.type_frequence === 'mensuel'}
                onChange={(e) => onChange({ ...draft, type_frequence: e.target.checked ? 'mensuel' : 'unique' })}
                className="h-3.5 w-3.5"
              />
              Mensuel
            </label>
          )}
        </div>
      )}
    </div>
  );
}

function isValidFreeEntry(draft: FreeEntryDraft | null): draft is FreeEntryDraft {
  if (!draft) return false;
  if (!draft.label.trim()) return false;
  const prix = Number(draft.prix);
  return Number.isFinite(prix) && prix >= 0;
}

function buildDefaultFreeEntryDraft(products: CatalogueProduit[]): FreeEntryDraft {
  const allSameCat = products.length > 0 && products.every((p) => p.categorie === products[0].categorie);
  let categorie: CatalogueCategorie;
  if (allSameCat) {
    categorie = products[0].categorie;
  } else if (products.length > 0) {
    const counts = new Map<CatalogueCategorie, number>();
    products.forEach((p) => counts.set(p.categorie, (counts.get(p.categorie) ?? 0) + 1));
    const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    categorie = sorted[0][0];
  } else {
    categorie = 'equipement';
  }
  const canBeMensuel = ['mobile', 'fixe', 'internet', 'cloud'].includes(categorie);
  return {
    label: '',
    prix: '',
    categorie,
    type_frequence: canBeMensuel ? 'mensuel' : 'unique',
  };
}

function buildFreeEntryReponses(
  instanceId: string,
  draft: FreeEntryDraft,
): SpQuestionReponse[] {
  const produit: SpProduitLibre = {
    label: draft.label.trim(),
    prix: Number(draft.prix) || 0,
    categorie: draft.categorie,
    type_frequence: draft.type_frequence ?? 'unique',
  };
  return [{ question_id: 'libre_' + instanceId, valeur: JSON.stringify(produit) }];
}

/**
 * Recherche stricte : le terme doit apparaître dans la valeur, mais si le terme
 * commence/finit par un chiffre, il ne doit pas être collé à un autre chiffre.
 * Ainsi "10" ne matche pas "100", et "50" ne matche pas "500" ni "150".
 */
function matchesSearchTerm(value: string, search: string): boolean {
  const haystack = value.toLowerCase();
  const needle = search.toLowerCase();
  if (!needle) return true;
  const startsWithDigit = /\d/.test(needle[0]);
  const endsWithDigit = /\d/.test(needle[needle.length - 1]);
  let fromIndex = 0;
  for (;;) {
    const idx = haystack.indexOf(needle, fromIndex);
    if (idx === -1) return false;
    const before = idx > 0 ? haystack[idx - 1] : '';
    const after = idx + needle.length < haystack.length ? haystack[idx + needle.length] : '';
    const beforeOk = !startsWithDigit || !/\d/.test(before);
    const afterOk = !endsWithDigit || !/\d/.test(after);
    if (beforeOk && afterOk) return true;
    fromIndex = idx + 1;
  }
}

function CatalogueMultipleChoiceInput({
  products,
  catalogue = [],
  onSubmit,
  display = 'buttons',
  allowFreeEntry = false,
  hidePrice = false,
  hidePrixEditing = false,
  hideCategorie = false,
  initialSelectedNames,
  initialReponses,
  instanceId,
  onOpenCreateProduct,
  createdProducts,
}: {
  products: CatalogueProduit[];
  catalogue?: CatalogueProduit[];
  onSubmit: (selectedNames: string[], extraReponses?: SpQuestionReponse[]) => void;
  display?: 'buttons' | 'select';
  allowFreeEntry?: boolean;
  hidePrice?: boolean;
  hidePrixEditing?: boolean;
  hideCategorie?: boolean;
  initialSelectedNames?: string[];
  initialReponses?: SpQuestionReponse[];
  instanceId?: string;
  onOpenCreateProduct?: (initialSearch?: string) => void;
  createdProducts?: CatalogueProduit[];
}) {
  const [selected, setSelected] = useState<Set<string>>(() => {
    const names = (initialSelectedNames ?? []).filter((n) => n !== FREE_ENTRY_MARKER);
    return new Set(names);
  });
  const [selectedOptions, setSelectedOptions] = useState<Record<string, string[]>>(() => {
    if (!instanceId || !initialReponses) return {};
    const optRep = initialReponses.find((r) => r.question_id === `options_${instanceId}`);
    if (!optRep || typeof optRep.valeur !== 'string') return {};
    try {
      const parsed = JSON.parse(optRep.valeur);
      if (Array.isArray(parsed)) {
        const result: Record<string, string[]> = {};
        products.forEach((p) => {
          const matching = (p.options_produits_ids ?? []).filter((oid) => parsed.includes(oid));
          if (matching.length > 0) result[p.nom] = matching;
        });
        return result;
      }
    } catch { /* ignore */ }
    return {};
  });
  const [optionQuantityValues, setOptionQuantityValues] = useState<Record<string, string>>(() => {
    if (!instanceId || !initialReponses) return {};
    const qtyOptRep = initialReponses.find((r) => r.question_id === `quantite_options_${instanceId}`);
    if (!qtyOptRep || typeof qtyOptRep.valeur !== 'string') return {};
    try {
      const parsed = JSON.parse(qtyOptRep.valeur);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, string>;
      }
    } catch { /* ignore */ }
    return {};
  });
  const [freeEntryEnabled, setFreeEntryEnabled] = useState<boolean>(
    () => (initialSelectedNames ?? []).includes(FREE_ENTRY_MARKER),
  );
  const [freeEntryDraft, setFreeEntryDraft] = useState<FreeEntryDraft>(() => {
    if (instanceId && initialReponses) {
      const libreRep = initialReponses.find((r) => r.question_id === `libre_${instanceId}`);
      if (libreRep && typeof libreRep.valeur === 'string') {
        try {
          const parsed = JSON.parse(libreRep.valeur) as SpProduitLibre;
          if (parsed && typeof parsed === 'object') {
            return {
              label: parsed.label ?? '',
              prix: String(parsed.prix ?? ''),
              categorie: parsed.categorie ?? 'equipement',
              type_frequence: parsed.type_frequence ?? 'unique',
            };
          }
        } catch { /* ignore */ }
      }
    }
    return buildDefaultFreeEntryDraft(products);
  });
  const [search, setSearch] = useState('');
  const [quantityValues, setQuantityValues] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    products.forEach((p) => { init[p.nom] = '1'; });
    if (instanceId && initialReponses) {
      const qRep = initialReponses.find((r) => r.question_id === `quantite_${instanceId}`);
      if (qRep && typeof qRep.valeur === 'string') {
        try {
          const parsed = JSON.parse(qRep.valeur) as Record<string, string>;
          if (parsed && typeof parsed === 'object') {
            Object.entries(parsed).forEach(([k, v]) => { init[k] = String(v); });
          }
        } catch { /* ignore */ }
      }
    }
    return init;
  });
  const [fasValues, setFasValues] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    products.forEach((p) => { init[p.nom] = p.prix_installation != null ? p.prix_installation.toString() : '0'; });
    if (instanceId && initialReponses) {
      const fRep = initialReponses.find((r) => r.question_id === `fas_${instanceId}`);
      if (fRep && typeof fRep.valeur === 'string') {
        try {
          const parsed = JSON.parse(fRep.valeur) as Record<string, string>;
          if (parsed && typeof parsed === 'object') {
            products.forEach((p) => {
              if (parsed[p.nom] !== undefined) {
                const qty = getQuantityValue(quantityValues[p.nom]);
                const totalFas = Number(parsed[p.nom]) || 0;
                init[p.nom] = String(shouldMultiplyFas(p) && qty > 0 ? totalFas / qty : totalFas);
              }
            });
          }
        } catch { /* ignore */ }
      }
    }
    return init;
  });
  const [prixValues, setPrixValues] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    products.forEach((p) => { init[p.nom] = getProduitPrixValue(p); });
    if (instanceId && initialReponses) {
      const pRep = initialReponses.find((r) => r.question_id === `prix_${instanceId}`);
      if (pRep && typeof pRep.valeur === 'string') {
        try {
          const parsed = JSON.parse(pRep.valeur) as Record<string, string>;
          if (parsed && typeof parsed === 'object') {
            products.forEach((p) => {
              if (parsed[p.nom] !== undefined) {
                const qty = getQuantityValue(quantityValues[p.nom]);
                const totalPrix = Number(parsed[p.nom]) || 0;
                init[p.nom] = String(qty > 0 ? totalPrix / qty : totalPrix);
              }
            });
          }
        } catch { /* ignore */ }
      }
    }
    return init;
  });
  const [editingPrixFor, setEditingPrixFor] = useState<string | null>(null);
  const seenCreatedIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!createdProducts || createdProducts.length === 0) return;
    for (const p of createdProducts) {
      if (seenCreatedIdsRef.current.has(p.id)) continue;
      seenCreatedIdsRef.current.add(p.id);
      setSelected((prev) => {
        const next = new Set(prev);
        next.add(p.nom);
        return next;
      });
      setQuantityValues((prev) => ({ ...prev, [p.nom]: prev[p.nom] ?? '1' }));
      setFasValues((prev) => ({
        ...prev,
        [p.nom]: prev[p.nom] ?? (p.prix_installation != null ? p.prix_installation.toString() : '0'),
      }));
      setPrixValues((prev) => ({ ...prev, [p.nom]: prev[p.nom] ?? getProduitPrixValue(p) }));
    }
  }, [createdProducts]);

  const toggle = (nom: string) =>
    setSelected((prev) => {
      const s = new Set(prev);
      if (s.has(nom)) s.delete(nom);
      else s.add(nom);
      return s;
    });

  const selectedProducts = products.filter((p) => selected.has(p.nom));
  const normalizedSearch = search.trim().toLowerCase();
  const filteredProducts = normalizedSearch
    ? products.filter((p) => [
      p.nom,
      p.fournisseur,
      p.categorie,
      p.description,
      ...(p.tags ?? []),
    ].filter(Boolean).some((value) => matchesSearchTerm(String(value), normalizedSearch)))
    : products;

  return (
    <div className="space-y-3">
      {display === 'select' ? (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher un produit (min. 2 caractères)..."
              className="h-8 flex-1 text-sm border border-gray-300 rounded px-2 bg-white"
            />
            {onOpenCreateProduct && (
              <button
                type="button"
                onClick={() => onOpenCreateProduct(search.trim())}
                className="shrink-0 inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50/70 px-2.5 h-8 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Créer un produit
              </button>
            )}
          </div>
          {search.trim().length < 2 ? (
            <p className="text-sm text-gray-500">Saisissez au moins 2 caractères pour afficher les produits</p>
          ) : (
            <div className="max-h-56 overflow-y-auto rounded border border-gray-300 bg-white p-1 space-y-1">
              {filteredProducts.map((p) => {
                const prix = formatPrixProduit(p);
                const fas = p.prix_installation != null ? `FAS: ${p.prix_installation.toFixed(2).replace('.', ',')} €` : null;
                const detail = extractDetailProduit(p.description);
                const isSelected = selected.has(p.nom);
                return (
                  <button
                    key={p.nom}
                    type="button"
                    onClick={() => toggle(p.nom)}
                    className={`w-full text-left px-3 py-2 rounded text-sm transition-colors ${
                      isSelected ? 'bg-blue-600 text-white' : 'text-gray-700 hover:bg-blue-50'
                    }`}
                  >
                    <div className="font-medium">{p.nom}</div>
                    {!hidePrice && (prix || fas) && (
                      <div className={`text-xs ${isSelected ? 'text-blue-100' : 'text-gray-400'}`}>
                        {[prix, fas].filter(Boolean).join(' · ')}
                      </div>
                    )}
                    {detail && (
                      <div className={`text-[11px] italic mt-0.5 ${isSelected ? 'text-blue-100' : 'text-gray-400'}`}>
                        {detail}
                      </div>
                    )}
                  </button>
                );
              })}
              {filteredProducts.length === 0 && (
                <div className="px-3 py-2 flex items-center justify-between gap-2 text-sm text-gray-400">
                  <span>Aucun produit trouvé</span>
                  {onOpenCreateProduct && (
                    <button
                      type="button"
                      onClick={() => onOpenCreateProduct(search.trim())}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Créer « {search.trim()} »
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {products.map((p) => {
            const prix = formatPrixProduit(p);
            const fas = p.prix_installation != null ? `FAS: ${p.prix_installation.toFixed(2).replace('.', ',')} €` : null;
            const detail = extractDetailProduit(p.description);
            const isSelected = selected.has(p.nom);
            return (
              <button key={p.nom} type="button" onClick={() => toggle(p.nom)}
                className={`text-left px-3 py-2 rounded-md border transition-colors ${
                  isSelected ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-700 border-gray-300 hover:border-blue-400'
                }`}
              >
                <div className="text-sm font-medium">{p.nom}</div>
                {!hidePrice && (prix || fas) && (
                  <div className={`text-xs mt-0.5 ${isSelected ? 'text-blue-100' : 'text-gray-400'}`}>
                    {[prix, fas].filter(Boolean).join(' · ')}
                  </div>
                )}
                {detail && (
                  <div className={`text-[11px] italic mt-0.5 ${isSelected ? 'text-blue-100' : 'text-gray-400'}`}>
                    {detail}
                  </div>
                )}
              </button>
            );
          })}
          {onOpenCreateProduct && (
            <button
              type="button"
              onClick={() => onOpenCreateProduct('')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-dashed border-blue-300 bg-blue-50/60 text-sm font-semibold text-blue-700 hover:bg-blue-100 hover:border-blue-400 transition-colors"
            >
              <Plus className="w-4 h-4" />
              Créer un produit
            </button>
          )}
        </div>
      )}

      {allowFreeEntry && (
        <label className="flex items-center gap-2 text-sm font-medium text-blue-800 cursor-pointer px-1">
          <input
            type="checkbox"
            checked={freeEntryEnabled}
            onChange={(e) => setFreeEntryEnabled(e.target.checked)}
          />
          {FREE_ENTRY_LABEL} (saisie libre)
        </label>
      )}

      {(selectedProducts.length > 0 || (allowFreeEntry && freeEntryEnabled)) && (
        <div className="space-y-2 p-3 bg-white border border-gray-200 rounded-lg">
          {selectedProducts.map((p) => (
            <div key={p.nom} className="space-y-2 rounded-md border border-gray-100 px-2 py-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm text-gray-700 flex-1 min-w-0 truncate">{p.nom}</span>
                <button
                  type="button"
                  onClick={() => toggle(p.nom)}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-gray-200 text-gray-400 hover:text-red-600 hover:border-red-300 transition-colors"
                  aria-label={`Retirer ${p.nom}`}
                  title={`Retirer ${p.nom}`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
                <span className="text-xs text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">
                  Qté {getQuantityValue(quantityValues[p.nom])}
                </span>
                {!hidePrice && formatProduitPrixValue(prixValues[p.nom] ?? '', p) && (
                  <span className="text-xs text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">
                    Unitaire: {formatProduitPrixValue(prixValues[p.nom] ?? '', p)}
                  </span>
                )}
                {!hidePrice && (
                  <span className="text-xs text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">
                    Total: {formatProduitTotalValue(prixValues[p.nom] ?? '', p, quantityValues[p.nom]) ?? '0,00 €'}
                  </span>
                )}
                {!hidePrice && (
                  <span className="text-xs text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">
                    {shouldMultiplyFas(p)
                      ? formatProduitFasTotalValue(fasValues[p.nom] ?? '0', quantityValues[p.nom])
                      : formatProduitFasValue(fasValues[p.nom] ?? '0')}
                  </span>
                )}
                {!hidePrixEditing && (
                  <button
                    type="button"
                    onClick={() => setEditingPrixFor((current) => current === p.nom ? null : p.nom)}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-gray-200 text-gray-400 hover:text-gray-600 hover:border-gray-300 transition-colors"
                    aria-label={`Modifier le prix et le FAS de ${p.nom}`}
                    title={`Modifier le prix et le FAS de ${p.nom}`}
                  >
                    {editingPrixFor === p.nom ? <Check className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs text-gray-500 shrink-0">Quantité</label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={quantityValues[p.nom] ?? '1'}
                  onChange={(e) => setQuantityValues((prev) => ({ ...prev, [p.nom]: e.target.value }))}
                  className="h-7 w-20 text-sm border border-gray-300 rounded px-2"
                />
              </div>
              {editingPrixFor === p.nom && !hidePrixEditing && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-gray-500 shrink-0">{getProduitPrixLabel(p)}</label>
                    <input
                      type="number" min="0" step="0.01"
                      value={prixValues[p.nom] ?? ''}
                      onChange={(e) => setPrixValues((prev) => ({ ...prev, [p.nom]: e.target.value }))}
                      placeholder="0"
                      className="h-7 w-28 text-sm border border-gray-300 rounded px-2"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-gray-500 shrink-0">FAS (€)</label>
                    <input
                      type="number" min="0" step="0.01"
                      value={fasValues[p.nom] ?? ''}
                      onChange={(e) => setFasValues((prev) => ({ ...prev, [p.nom]: e.target.value }))}
                      placeholder="0"
                      className="h-7 w-24 text-sm border border-gray-300 rounded px-2"
                    />
                  </div>
                </div>
              )}
              {(() => {
                const optionIds = p.options_produits_ids ?? [];
                if (optionIds.length === 0) return null;
                const optionProducts = optionIds
                  .map((oid) => catalogue.find((c) => c.id === oid))
                  .filter((c): c is CatalogueProduit => !!c);
                if (optionProducts.length === 0) return null;
                const selectedForP = selectedOptions[p.nom] ?? [];
                return (
                  <div className="space-y-1.5 rounded-md border border-gray-200 bg-gray-50/60 p-2">
                    <p className="text-xs font-medium text-gray-700">Options disponibles</p>
                    {optionProducts.map((opt) => {
                      const checked = selectedForP.includes(opt.id);
                      const prix = !hidePrice ? formatPrixProduit(opt) : null;
                      return (
                        <div key={opt.id} className="flex flex-wrap items-center gap-2 text-sm text-gray-700">
                          <label className="flex min-w-0 flex-1 items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => setSelectedOptions((prev) => {
                                const cur = prev[p.nom] ?? [];
                                return {
                                  ...prev,
                                  [p.nom]: cur.includes(opt.id)
                                    ? cur.filter((x) => x !== opt.id)
                                    : [...cur, opt.id],
                                };
                              })}
                              className="h-4 w-4 shrink-0"
                            />
                            <span className="min-w-0 break-words">{opt.nom}</span>
                          </label>
                          {prix && <span className="text-xs text-gray-500">{prix}</span>}
                          {checked && (
                            <label className="flex items-center gap-1 text-xs text-gray-700">
                              Qté
                              <input type="number" min="1" step="1" aria-label={`Quantité de ${opt.nom}`}
                                value={optionQuantityValues[opt.id] ?? '1'}
                                onChange={(e) => setOptionQuantityValues((prev) => ({ ...prev, [opt.id]: e.target.value }))}
                                className="h-8 w-16 rounded border border-gray-300 bg-white px-2 text-sm text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                              />
                            </label>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          ))}
          {allowFreeEntry && freeEntryEnabled && (
            <div className="rounded-md border border-blue-200 bg-blue-50/40 px-3 py-2">
              <p className="text-xs font-medium text-blue-800 mb-1">{FREE_ENTRY_LABEL}</p>
              <FreeEntryForm draft={freeEntryDraft} onChange={setFreeEntryDraft} hidePrix={hidePrice} hideCategorie={hideCategorie} />
            </div>
          )}
          <Button
            size="sm"
            disabled={selectedProducts.length === 0 && !(allowFreeEntry && freeEntryEnabled && isValidFreeEntry(freeEntryDraft))}
            onClick={() => {
            const names = selectedProducts.map((p) => p.nom);
            const fasMap: Record<string, string> = {};
            const prixMap: Record<string, string> = {};
            const quantiteMap: Record<string, string> = {};
            selectedProducts.forEach((p) => {
              const quantite = getQuantityValue(quantityValues[p.nom]);
              quantiteMap[p.nom] = String(quantite);
              fasMap[p.nom] = String(
                shouldMultiplyFas(p)
                  ? (Number(fasValues[p.nom] ?? '0') || 0) * quantite
                  : (Number(fasValues[p.nom] ?? '0') || 0)
              );
              if (prixValues[p.nom]?.trim()) {
                prixMap[p.nom] = String((Number(prixValues[p.nom]) || 0) * quantite);
              }
            });
            const optionIds: string[] = [];
            selectedProducts.forEach((p) => {
              (selectedOptions[p.nom] ?? []).forEach((oid) => {
                if (!optionIds.includes(oid)) optionIds.push(oid);
              });
            });
            const extraReponses: SpQuestionReponse[] = [];
            if (Object.keys(fasMap).length > 0) {
              extraReponses.push({ question_id: '__fas_placeholder__', valeur: JSON.stringify(fasMap) });
            }
            if (optionIds.length > 0) {
              extraReponses.push({ question_id: '__options_placeholder__', valeur: JSON.stringify(optionIds) });
              extraReponses.push({ question_id: '__option_quantities_placeholder__', valeur: JSON.stringify(
                Object.fromEntries(optionIds.map((id) => [id, String(getQuantityValue(optionQuantityValues[id]))])),
              ) });
            }
            if (Object.keys(prixMap).length > 0) {
              extraReponses.push({ question_id: '__prix_placeholder__', valeur: JSON.stringify(prixMap) });
            }
            if (Object.keys(quantiteMap).length > 0) {
              extraReponses.push({ question_id: '__quantite_placeholder__', valeur: JSON.stringify(quantiteMap) });
            }
            if (allowFreeEntry && freeEntryEnabled && isValidFreeEntry(freeEntryDraft)) {
              names.push(FREE_ENTRY_MARKER);
              extraReponses.push({ question_id: '__libre_placeholder__', valeur: JSON.stringify({
                label: freeEntryDraft.label.trim(),
                prix: Number(freeEntryDraft.prix) || 0,
                categorie: freeEntryDraft.categorie,
                type_frequence: freeEntryDraft.type_frequence ?? 'unique',
              } satisfies SpProduitLibre) });
            }
            onSubmit(names, extraReponses.length > 0 ? extraReponses : undefined);
          }}>
            Valider ({selected.size + (allowFreeEntry && freeEntryEnabled && isValidFreeEntry(freeEntryDraft) ? 1 : 0)} sélectionné{(selected.size + (allowFreeEntry && freeEntryEnabled && isValidFreeEntry(freeEntryDraft) ? 1 : 0)) > 1 ? 's' : ''})
          </Button>
        </div>
      )}
    </div>
  );
}

function MultipleChoiceInput({
  options,
  onSubmit,
  initialSelected,
}: {
  options: string[];
  onSubmit: (selected: string[]) => void;
  initialSelected?: string[];
}) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(initialSelected ?? []));

  const toggle = (opt: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(opt)) next.delete(opt);
      else next.add(opt);
      return next;
    });
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {options.map((opt) => (
          <button
            key={opt}
            type="button"
            onClick={() => toggle(opt)}
            className={`px-3 py-1.5 text-sm rounded-md border transition-colors ${
              selected.has(opt)
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-white text-gray-700 border-gray-300 hover:border-blue-400'
            }`}
          >
            {opt}
          </button>
        ))}
      </div>
      {selected.size > 0 && (
        <Button size="sm" onClick={() => onSubmit(Array.from(selected))}>
          Valider ({selected.size} sélectionné{selected.size > 1 ? 's' : ''})
        </Button>
      )}
    </div>
  );
}

function MultipleSelectInput({
  options,
  onSubmit,
  initialSelected,
}: {
  options: string[];
  onSubmit: (selected: string[]) => void;
  initialSelected?: string[];
}) {
  const [selected, setSelected] = useState<string[]>(() => initialSelected ?? []);

  return (
    <div className="space-y-2">
      <div className="max-h-56 overflow-y-auto rounded border border-gray-300 bg-white p-1 space-y-1">
        {options.map((opt) => {
          const isSelected = selected.includes(opt);
          return (
            <button
              key={opt}
              type="button"
              onClick={() => setSelected((prev) => isSelected ? prev.filter((item) => item !== opt) : [...prev, opt])}
              className={`w-full text-left px-3 py-2 rounded text-sm transition-colors ${
                isSelected ? 'bg-blue-600 text-white' : 'text-gray-700 hover:bg-blue-50'
              }`}
            >
              {opt}
            </button>
          );
        })}
      </div>
      {selected.length > 0 && (
        <Button size="sm" onClick={() => onSubmit(selected)}>
          Valider ({selected.length} sélectionné{selected.length > 1 ? 's' : ''})
        </Button>
      )}
    </div>
  );
}

interface ExpandedQuestion {
  question: SpQuestion;
  instanceId: string;
  displayLabel: string;
  iterationIndex: number;
  iterationLabel?: string;
}

interface QuestionnaireSnapshot {
  reponses: SpQuestionReponse[];
  messages: MessageBubble[];
  hiddenByConsequence: Set<string>;
  shownByConsequence: Set<string>;
  dynamicFilters: Map<string, SpFiltresCatalogue>;
  currentIdx: number;
}

function hasVisibilityConditions(question: SpQuestion): boolean {
  return (question.groupes_conditions?.length ?? 0) > 0;
}

/**
 * Liste « libellé → réponse » des questions déjà renseignées.
 * Mutualisée entre le récapitulatif repliable du wizard et la popup resume_ref.
 */
function ReponsesRecapList({
  items,
  reponses,
  donneesExtraites,
}: {
  items: ExpandedQuestion[];
  reponses: SpQuestionReponse[];
  donneesExtraites: Record<string, unknown>;
}) {
  if (items.length === 0) {
    return <p className="text-sm text-gray-400 italic">Aucune réponse pour l’instant.</p>;
  }
  return (
    <div className="space-y-1">
      {items.map((eq) => {
        const rep = reponses.find((r) => r.question_id === eq.instanceId);
        return (
          <div key={eq.instanceId} className="flex items-start gap-3 py-1.5 border-b border-gray-100 last:border-0">
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-gray-500 truncate">
                {resolveTemplateText(eq.displayLabel, donneesExtraites, reponses, eq.iterationIndex)}
              </p>
              <p className="text-sm text-gray-900 mt-0.5">
                {rep ? formatReponseText(rep.valeur) : '—'}
              </p>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function SpQuestionnaireUI({
  questions,
  donneesExtraites: donneesExtraitesProp,
  catalogue: catalogueProp,
  discountRules = [],
  spConfigRemises,
  fournisseurs,
  onComplete,
  onReponsesChange,
  onUpdateDonneesExtraites,
  initialReponses,
  isSimulation = false,
  simulationPropositionId,
  simulationExportStatus = 'idle',
  simulationExportError,
  startFromQuestionId,
  spConfigLoyer,
  spConfigResiliation,
  spIndemnitesReferenceDate,
  spConfigMoisOfferts,
  spCodesPromo = [],
  spCodesPromoMode = 'addition',
  spCodesPromoCible = 'totalite',
  spCodesPromoMasquerSaisie = false,
  objectifsConfig = [],
  templateId,
  spConfigResumeRef,
  spConfigModeClient,
  spLibelles,
  spPreferencesProduits,
  design = 'wizard',
  secteur,
  onCatalogueProductCreated,
}: SpQuestionnaireUIProps) {
  const isChat = design === 'chat';
  const [reponses, setReponses] = useState<SpQuestionReponse[]>(initialReponses ?? []);
  const [catalogue, setCatalogue] = useState<CatalogueProduit[]>(catalogueProp);
  const [createdProductsByQuestion, setCreatedProductsByQuestion] = useState<
    Record<string, CatalogueProduit[]>
  >({});
  const [quickCreateModalOpen, setQuickCreateModalOpen] = useState(false);
  const [quickCreateInitialName, setQuickCreateInitialName] = useState('');

  useEffect(() => {
    setCatalogue((prev) => {
      const incomingIds = new Set(catalogueProp.map((p) => p.id));
      const localExtras = prev.filter((p) => !incomingIds.has(p.id));
      return localExtras.length > 0 ? [...catalogueProp, ...localExtras] : catalogueProp;
    });
  }, [catalogueProp]);

  const handleCatalogueProductCreated = useCallback(
    (product: CatalogueProduit) => {
      setCatalogue((prev) => (prev.some((p) => p.id === product.id) ? prev : [...prev, product]));
      onCatalogueProductCreated?.(product);
    },
    [onCatalogueProductCreated],
  );
  // Données SA éditables (panier SA). Initialisées depuis la prop, resynchronisées
  // si la prop change (ex : changement de site/proposition).
  const [donneesExtraites, setDonneesExtraites] = useState<Record<string, unknown>>(
    donneesExtraitesProp ?? {},
  );
  const autoModeMarge = spConfigLoyer?.widget_marge?.mode === 'automatique';
  const questionMargeIds = useMemo(() => questions.filter((q) => q.affichage === 'marge').map((q) => q.id), [questions]);
  const autoSummaryMarge = useMemo(() => autoModeMarge
    ? calculateCartSummary(reponses, questions, catalogue, donneesExtraites, spConfigLoyer, spConfigMoisOfferts, spPreferencesProduits)
    : null,
  [autoModeMarge, reponses, questions, catalogue, donneesExtraites, spConfigLoyer, spConfigMoisOfferts, spPreferencesProduits]);
  // Snapshot de `situation_actuelle` à l'ouverture, pour réinitialiser le panier SA.
  const saBaselineRef = useRef<unknown>(
    JSON.parse(JSON.stringify((donneesExtraitesProp ?? {}).situation_actuelle ?? {})),
  );
  // Dernière valeur émise vers le parent : permet d'ignorer l'echo de nos propres
  // éditions (qui reviennent via la prop) pour ne pas écraser le snapshot baseline.
  const lastEmittedRef = useRef<unknown>(null);
  const lastReportedReponsesRef = useRef<SpQuestionReponse[] | null>(reponses);
  const onReponsesChangeRef = useRef(onReponsesChange);
  useEffect(() => {
    const fresh = donneesExtraitesProp ?? {};
    if (fresh === lastEmittedRef.current) return; // echo d'une édition locale → ignorer
    setDonneesExtraites(fresh);
    saBaselineRef.current = JSON.parse(JSON.stringify(fresh.situation_actuelle ?? {}));
  }, [donneesExtraitesProp]);
  useEffect(() => {
    onReponsesChangeRef.current = onReponsesChange;
  }, [onReponsesChange]);
  useEffect(() => {
    if (lastReportedReponsesRef.current === reponses) return;
    lastReportedReponsesRef.current = reponses;
    onReponsesChangeRef.current?.(reponses);
  }, [reponses]);
  useEffect(() => {
    if (reponses.length === 0 && (initialReponses?.length ?? 0) > 0) {
      hasInitialized.current = false;
      lastReportedReponsesRef.current = initialReponses!;
      setReponses(initialReponses!);
    }
  }, [initialReponses, reponses.length]);
  const handleUpdateSaData = useCallback(
    (situationActuelle: Record<string, unknown>) => {
      const next = { ...donneesExtraites, situation_actuelle: situationActuelle };
      lastEmittedRef.current = next;
      setDonneesExtraites(next);
      onUpdateDonneesExtraites?.(next);
    },
    [donneesExtraites, onUpdateDonneesExtraites],
  );
  const handleResetSaData = useCallback(() => {
    const restored = JSON.parse(JSON.stringify(saBaselineRef.current ?? {}));
    handleUpdateSaData(restored as Record<string, unknown>);
  }, [handleUpdateSaData]);
  const lastClientRef = useRef(donneesExtraitesProp.client);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [messages, setMessages] = useState<MessageBubble[]>([]);
  const [isTyping, setIsTyping] = useState(false);
  const [showRecap, setShowRecap] = useState(false);
  const [inputValue, setInputValue] = useState('');
  const EMPTY_ADRESSE: SpAdresse = { societe: '', adresse: '', code_postal: '', ville: '', contact: '', ligne_fixe: '', ligne_mobile: '', email: '', siret: '' };
  const [adresseEdit, setAdresseEdit] = useState<SpAdresse>(EMPTY_ADRESSE);
  // Marge : durée éditable directement dans la question (défaut = config template, sinon 63 mois)
  const [margeDureeMoisOverride, setMargeDureeMoisOverride] = useState<number>(
    spConfigLoyer?.duree_mois_par_defaut ?? 63,
  );
  const [promoPopupData, setPromoPopupData] = useState<{
    nom: string;
    valeur: number;
    loyerMensuel: number | null;
    totalMensuelFinal: number | null;
    abonnementsTotalMensuel: number;
    margeVal: string;
    extras: SpQuestionReponse[];
  } | null>(null);
  const [promoError, setPromoError] = useState<string>('');
  const [hiddenByConsequence, setHiddenByConsequence] = useState<Set<string>>(new Set());
  const [shownByConsequence, setShownByConsequence] = useState<Set<string>>(new Set());
  const [dynamicFilters, setDynamicFilters] = useState<Map<string, SpFiltresCatalogue>>(new Map());
  const [pendingCatalogueSelection, setPendingCatalogueSelection] = useState<{
    instanceId: string;
    product: CatalogueProduit;
    fasValue: string;
    prixValue: string;
    quantityValue: string;
    prixEditing: boolean;
    selectedOptions: string[];
    optionQuantityValues: Record<string, string>;
  } | null>(null);
  const [pendingFreeEntry, setPendingFreeEntry] = useState<{
    instanceId: string;
    draft: FreeEntryDraft;
  } | null>(null);
  const [catalogueSearch, setCatalogueSearch] = useState('');
  const [editingDiscountFor, setEditingDiscountFor] = useState<string | null>(null);
  const [discountPrixOverrides, setDiscountPrixOverrides] = useState<Record<string, string>>({});
  const [editingLoopLabel, setEditingLoopLabel] = useState<{
    instanceId: string;
    groupId: string;
    iterIndex: number;
    value: string;
  } | null>(null);
  const [history, setHistory] = useState<QuestionnaireSnapshot[]>([]);
  const bottomRef = useRef<HTMLDivElement>(null);
  const activeQuestionRef = useRef<HTMLDivElement>(null);
  const pendingLoopScrollRef = useRef<string | null>(null);
  const hasInitialized = useRef(false);
  const hasReportedCompletion = useRef(false);
  const showTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [objectifsResolved, setObjectifsResolved] = useState<import('@/lib/sp/evaluateObjectifs').ResolvedObjectif[]>([]);
  const [objectifsOverlayState, setObjectifsOverlayState] = useState<'hidden' | 'loading' | 'visible'>('hidden');

  const [showResumeRefPopup, setShowResumeRefPopup] = useState(false);
  const [showLoyerPopup, setShowLoyerPopup] = useState(false);
  // Loader « le système réfléchit » affiché ~2 s avant l'ouverture d'un popup :
  // - questionPopupLoading : popups déclenchés par une question (resume_ref / affichage_loyer)
  // - promoPopupLoading    : popup de confirmation du code promo (déclenché par le bouton)
  const [questionPopupLoading, setQuestionPopupLoading] = useState(false);
  const [promoPopupLoading, setPromoPopupLoading] = useState(false);
  // Étape du loader code promo : 0 = « Analyse de vos réponses… », 1 = « Application du code promo… »
  const [promoLoaderStep, setPromoLoaderStep] = useState<0 | 1>(0);
  const promoPopupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const promoPopupStepTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Mode client
  const [modeClientActif, setModeClientActif] = useState(spConfigModeClient?.actif ?? false);
  const [widgetsVisibles, setWidgetsVisibles] = useState(
    !(spConfigModeClient?.actif && spConfigModeClient?.masquer_widgets_par_defaut),
  );

  // Drag state for the widget container
  const [widgetPos, setWidgetPos] = useState<{ x: number; y: number } | null>(null);
  const widgetContainerRef = useRef<HTMLDivElement>(null);
  const isDraggingWidget = useRef(false);
  const widgetDragOffset = useRef({ x: 0, y: 0 });

  // Détachement des widgets sur une fenêtre séparée (visio : les cacher du
  // partage d'écran tout en gardant un accès permanent sur un 2e écran).
  const [widgetsDetached, setWidgetsDetached] = useState(false);
  const [popupBlockedMessage, setPopupBlockedMessage] = useState(false);

  const confettiPieces = useMemo(() => {
    const colors = ['#10b981','#3b82f6','#8b5cf6','#f59e0b','#ef4444','#ec4899','#14b8a6','#f97316'];
    return Array.from({ length: 60 }, (_, i) => ({
      id: i,
      x: Math.random() * 100,
      color: colors[Math.floor(Math.random() * colors.length)],
      size: 6 + Math.random() * 8,
      duration: 2.5 + Math.random() * 2,
      delay: Math.random() * 1.5,
      rotate: Math.random() * 360,
      isCircle: Math.random() > 0.5,
    }));
  }, []);

  // Reset when questions change
  useEffect(() => {
    // Cancel any pending show animation to prevent ghost messages
    if (showTimerRef.current) {
      clearTimeout(showTimerRef.current);
      showTimerRef.current = null;
    }
    hasInitialized.current = false;
    const initReps = initialReponses ?? [];
    lastReportedReponsesRef.current = initReps;
    setReponses(initReps);
    setCurrentIdx(0);
    setMessages([]);
    setIsTyping(false);
    setShowRecap(false);
    setInputValue('');
    setAdresseEdit(EMPTY_ADRESSE);
    setHiddenByConsequence(new Set());
    setShownByConsequence(new Set());
    setDynamicFilters(new Map());
    setPendingCatalogueSelection(null);
    setPendingFreeEntry(null);
    setPromoPopupData(null);
    if (promoPopupTimerRef.current) { clearTimeout(promoPopupTimerRef.current); promoPopupTimerRef.current = null; }
    if (promoPopupStepTimerRef.current) { clearTimeout(promoPopupStepTimerRef.current); promoPopupStepTimerRef.current = null; }
    setPromoPopupLoading(false);
    setPromoLoaderStep(0);
    setPromoError('');
    setHistory([]);
    hasReportedCompletion.current = false;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questions]);

  useEffect(() => {
    if (!autoSummaryMarge || autoSummaryMarge.margeErreur) return;
    const next = synchroniserMargeAuto(reponses, autoSummaryMarge, questionMargeIds);
    if (next !== reponses) setReponses(next);
  }, [autoSummaryMarge, reponses, questionMargeIds]);

  // Cleanup timer on unmount
  useEffect(() => {
    return () => {
      if (showTimerRef.current) clearTimeout(showTimerRef.current);
      if (promoPopupTimerRef.current) clearTimeout(promoPopupTimerRef.current);
      if (promoPopupStepTimerRef.current) clearTimeout(promoPopupStepTimerRef.current);
    };
  }, []);

  // Annule un loader de code promo en cours (navigation avant/arrière, reset).
  const cancelPromoPopupLoading = () => {
    if (promoPopupTimerRef.current) {
      clearTimeout(promoPopupTimerRef.current);
      promoPopupTimerRef.current = null;
    }
    if (promoPopupStepTimerRef.current) {
      clearTimeout(promoPopupStepTimerRef.current);
      promoPopupStepTimerRef.current = null;
    }
    setPromoPopupLoading(false);
    setPromoLoaderStep(0);
  };

  // Widget drag — mouse events on window to support moving outside the element
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isDraggingWidget.current || !widgetContainerRef.current) return;
      const { width, height } = widgetContainerRef.current.getBoundingClientRect();
      const x = Math.max(0, Math.min(window.innerWidth - width, e.clientX - widgetDragOffset.current.x));
      const y = Math.max(0, Math.min(window.innerHeight - height, e.clientY - widgetDragOffset.current.y));
      setWidgetPos({ x, y });
    };
    const handleMouseUp = () => { isDraggingWidget.current = false; };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, []);

  // Message "popup bloqué" éphémère.
  useEffect(() => {
    if (!popupBlockedMessage) return;
    const timer = window.setTimeout(() => setPopupBlockedMessage(false), 4000);
    return () => window.clearTimeout(timer);
  }, [popupBlockedMessage]);

  // ── Expand questions: handle loop groups ──────────────────────────
  const expandedQuestions: ExpandedQuestion[] = (() => {
    const result: ExpandedQuestion[] = [];
    const processed = new Set<string>();

    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      if (processed.has(q.id)) continue;

      if (q.boucle && q.groupe_boucle_id) {
        const groupId = q.groupe_boucle_id;
        const loopQuestions = questions.filter((lq) => lq.groupe_boucle_id === groupId);
        loopQuestions.forEach((lq) => processed.add(lq.id));

        let iterationCount = q.boucle.nombre_fixe ?? 1;
        const labels: string[] = [];
        const loopItemsFromSa = getLoopItemsFromSa(
          donneesExtraites,
          q.boucle.source_sa_array,
          q.boucle.source_sa_filtre_champ,
          q.boucle.source_sa_filtre_valeur,
        );

        if (q.boucle.source_nombre_question_id) {
          const rep = reponses.find((r) => r.question_id === q.boucle!.source_nombre_question_id);
          if (rep) {
            const n = Number(rep.valeur);
            if (Number.isFinite(n) && n > 0) iterationCount = n;
          }
        } else if (loopItemsFromSa.length > 0) {
          iterationCount = loopItemsFromSa.length;
        }

        if (q.boucle.source_labels_question_id) {
          const rep = reponses.find((r) => r.question_id === q.boucle!.source_labels_question_id);
          if (rep && Array.isArray(rep.valeur)) {
            labels.push(...rep.valeur.map(String));
          } else if (rep && typeof rep.valeur === 'string') {
            labels.push(...rep.valeur.split(',').map((s) => s.trim()).filter(Boolean));
          }
        } else if (q.boucle.source_sa_label_champ && loopItemsFromSa.length > 0) {
          labels.push(
            ...loopItemsFromSa.map((item, index) => {
              const value = item[q.boucle!.source_sa_label_champ!];
              return value != null && String(value).trim()
                ? String(value).trim()
                : `${q.boucle?.label_prefix || 'Item'} ${index + 1}`;
            }),
          );
        }

        for (let iter = 0; iter < iterationCount; iter++) {
          const editedLabelRep = reponses.find(
            (r) => r.question_id === `loop_label__${groupId}__iter_${iter}`,
          );
          const editedLabel =
            editedLabelRep && typeof editedLabelRep.valeur === 'string'
              ? editedLabelRep.valeur.trim()
              : '';
          const rawLabel = editedLabel || labels[iter] || `${q.boucle.label_prefix || 'Item'} ${iter + 1}`;
          const iterLabel = /^\+?[\d\s().-]+$/.test(rawLabel.trim())
            ? normalizePhoneNumber(rawLabel)
            : rawLabel;
          for (const lq of loopQuestions) {
            result.push({
              question: lq,
              instanceId: `${lq.id}__iter_${iter}`,
              displayLabel: resolveTemplateText(`[${iterLabel}] ${lq.libelle}`, donneesExtraites, reponses, iter),
              iterationIndex: iter,
              iterationLabel: iterLabel,
            });
          }
        }
      } else if (!q.groupe_boucle_id) {
        result.push({
          question: q,
          instanceId: q.id,
          displayLabel: resolveTemplateText(q.libelle, donneesExtraites, reponses),
          iterationIndex: -1,
        });
      }
    }
    return result;
  })();

  // ── Visibility check — accepts explicit reponses + explicit sets to avoid stale closure ──
  const isQuestionVisibleWith = useCallback((
    eq: ExpandedQuestion,
    reps: SpQuestionReponse[],
    hidden = hiddenByConsequence,
    shown = shownByConsequence,
  ): boolean => {
    const effectiveReponses = eq.iterationIndex >= 0
      ? remapReponsesForIteration(reps, questions, eq.question.groupe_boucle_id!, eq.iterationIndex)
      : reps;

    // Une question "remise produits" sans produit éligible n'a rien à afficher :
    // on la masque entièrement (pas d'intitulé ni d'UI), dans tous les modes.
    if (eq.question.affichage === 'remise_produits') {
      const eligibles = getEligibleDiscountProducts({
        rules: discountRules,
        products: catalogue,
        reponses: effectiveReponses,
        questions,
        donneesExtraites,
        spPreferencesProduits,
        spConfigRemises,
      });
      if (eligibles.length === 0) return false;
    }

    const usesCartConditions = eq.question.groupes_conditions?.some((group) =>
      group.conditions.some((condition) => condition.source === 'catalogue' || condition.source === 'panier_mot'),
    );
    const conditionCart = usesCartConditions
      ? calculateCartSummary(effectiveReponses, questions, catalogue, donneesExtraites, undefined, undefined, spPreferencesProduits)
      : undefined;
    const visibleByConditions = evaluateQuestionVisibility(
      eq.question,
      effectiveReponses,
      donneesExtraites,
      catalogue,
      { panier: conditionCart?.lines },
    );

    // Questions with explicit visibility conditions must remain driven by those
    // conditions. Unconditional show/hide consequences are only applied to
    // questions that do not define their own `groupes_conditions`.
    if (hasVisibilityConditions(eq.question)) {
      return visibleByConditions;
    }

    if (hidden.has(eq.question.id) || hidden.has(eq.instanceId)) return false;
    if (shown.has(eq.question.id) || shown.has(eq.instanceId)) return true;

    return visibleByConditions;
  }, [hiddenByConsequence, shownByConsequence, questions, donneesExtraites, catalogue, discountRules, spPreferencesProduits, spConfigRemises]);

  const isQuestionVisible = (eq: ExpandedQuestion): boolean => isQuestionVisibleWith(eq, reponses);

  const findNextVisibleIndex = (
    fromIdx: number,
    reps: SpQuestionReponse[],
    hidden = hiddenByConsequence,
    shown = shownByConsequence,
  ): number => {
    for (let i = fromIdx + 1; i < expandedQuestions.length; i++) {
      if (isQuestionVisibleWith(expandedQuestions[i], reps, hidden, shown)) return i;
    }
    return expandedQuestions.length;
  };

  useEffect(() => {
    if (questions.length > 0 && expandedQuestions.length > 0 && !hasInitialized.current) {
      hasInitialized.current = true;
      const initReponses = reponses.length > 0 ? reponses : (initialReponses ?? []);
      const restored = restoreQuestionnaireState({
        expandedQuestions,
        initialReponses: initReponses,
        isQuestionVisibleWith,
        resolveQuestionText: (eq, reps) =>
          resolveTemplateText(eq.displayLabel, donneesExtraites, reps, eq.iterationIndex),
        formatReponseText,
        startFromQuestionId,
      });
      setHistory(restored.history);
      setHiddenByConsequence(restored.hiddenByConsequence);
      setShownByConsequence(restored.shownByConsequence);
      setDynamicFilters(restored.dynamicFilters);
      setMessages(restored.messages);
      if (restored.currentIdx >= 0 && restored.currentIdx < expandedQuestions.length) {
        showQuestion(restored.currentIdx, initReponses);
      } else {
        setCurrentIdx(expandedQuestions.length);
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questions, expandedQuestions.length, reponses.length]);

  // Mode chat : auto-scroll vers le bas du fil de discussion.
  useEffect(() => {
    if (isChat) bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isTyping, isChat]);

  // Auto-advance when the displayed question becomes invisible (consequence or condition-based).
  // currentIdx is included so the effect also fires after the index updates — without it, a
  // condition-based invisible last question is never skipped over.
  useEffect(() => {
    const eq = expandedQuestions[currentIdx];
    if (eq && !isTyping && !isQuestionVisibleWith(eq, reponses)) {
      const nextIdx = findNextVisibleIndex(currentIdx, reponses);
      if (nextIdx < expandedQuestions.length) {
        showQuestion(nextIdx);
      } else {
        setCurrentIdx(expandedQuestions.length);
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hiddenByConsequence, shownByConsequence, currentIdx]);

  // ── Mode client : skip silencieux des questions sensibles ────────────────────
  const autoSkipQuestion = useCallback((
    eq: ExpandedQuestion,
    skipValue: SpQuestionReponse['valeur'],
    extraReponses: SpQuestionReponse[] = [],
  ) => {
    if (showTimerRef.current) { clearTimeout(showTimerRef.current); showTimerRef.current = null; }
    const rep: SpQuestionReponse = { question_id: eq.instanceId, valeur: skipValue };
    const nextReps = [
      ...reponses.filter((r) => r.question_id !== eq.instanceId && !extraReponses.some((er) => er.question_id === r.question_id)),
      rep,
      ...extraReponses,
    ];
    setReponses(nextReps);
    const { newHidden, newShown } = processConsequences(eq.question.consequences ?? [], skipValue, hiddenByConsequence, shownByConsequence);
    const nextIdx = findNextVisibleIndex(currentIdx, nextReps, newHidden, newShown);
    if (nextIdx < expandedQuestions.length) showQuestion(nextIdx, nextReps);
    else setCurrentIdx(expandedQuestions.length);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reponses, currentIdx, hiddenByConsequence, shownByConsequence, expandedQuestions]);

  useEffect(() => {
    if ((!modeClientActif && !autoModeMarge) || isTyping) return;
    const eq = currentIdx < expandedQuestions.length ? expandedQuestions[currentIdx] : null;
    if (!eq) return;
    const aff = eq.question.affichage;
    if (autoModeMarge && aff === 'marge') {
      autoSkipQuestion(eq, String(autoSummaryMarge?.marge ?? 0));
    } else if (autoModeMarge && aff === 'code_promo' && spCodesPromoCible !== 'abonnements') {
      autoSkipQuestion(eq, '');
    } else if (modeClientActif && spConfigModeClient?.passer_question_marge && aff === 'marge') {
      autoSkipQuestion(eq, '0', [{ question_id: 'sp_marge_calculee', valeur: '0' }]);
    } else if (modeClientActif && spConfigModeClient?.passer_question_code_promo && aff === 'code_promo') {
      autoSkipQuestion(eq, '');
    } else if (modeClientActif && spConfigModeClient?.passer_question_remises && aff === 'remise_produits') {
      const eligibles = getEligibleDiscountProducts({
        rules: discountRules,
        products: catalogue,
        reponses,
        questions,
        donneesExtraites,
        spPreferencesProduits,
        spConfigRemises,
      });
      if (eligibles.length === 0) {
        autoSkipQuestion(eq, false);
      } else {
        const priceMap: Record<string, string> = {};
        for (const p of eligibles) {
          const prix = !p.prix_mensuel || !p.remise_valeur ? null
            : p.remise_type === 'fixe' ? p.prix_mensuel - p.remise_valeur
            : p.remise_type === 'pourcentage' ? p.prix_mensuel * (1 - p.remise_valeur / 100)
            : null;
          if (prix != null && Number.isFinite(prix)) {
            priceMap[p.nom] = String(prix);
            priceMap[p.id] = String(prix);
          }
        }
        const remiseRep = { question_id: 'prix_' + eq.instanceId, valeur: JSON.stringify(priceMap) };

        // Valoriser la remise dans le chat : on compare le total mensuel avec/sans
        // remise (quantités comprises) pour annoncer l'économie réelle au client.
        const cartArgs = [questions, catalogue, donneesExtraites, spConfigLoyer, spConfigMoisOfferts, spPreferencesProduits] as const;
        const sansRemise = calculateCartSummary(reponses, ...cartArgs);
        const avecRemise = calculateCartSummary(
          [...reponses.filter((r) => r.question_id !== remiseRep.question_id), remiseRep],
          ...cartArgs,
        );
        const economieMensuelle = sansRemise.abonnements.totalMensuel - avecRemise.abonnements.totalMensuel;
        if (economieMensuelle > 0.005) {
          setMessages((prev) => [...prev, {
            from: 'bot',
            variant: 'success',
            text: `🎉 Bonne nouvelle ! Vous bénéficiez de ${formatEuro(economieMensuelle)} de remise mensuelle sur votre offre.`,
          }]);
        }

        autoSkipQuestion(eq, true, [remiseRep]);
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentIdx, modeClientActif, autoModeMarge]);

  // Affiche la question demandée.
  // - Mode wizard : affichage immédiat dans la carte active.
  // - Mode chat : simulation de « frappe » (délai 500 ms) puis ajout d'une bulle bot.
  const showQuestion = (idx: number, activeReponses: SpQuestionReponse[] = reponses) => {
    if (idx >= expandedQuestions.length) return;
    if (showTimerRef.current) {
      clearTimeout(showTimerRef.current);
      showTimerRef.current = null;
    }
    if (!isChat) {
      const previous = expandedQuestions[currentIdx];
      const next = expandedQuestions[idx];
      pendingLoopScrollRef.current = previous?.question.groupe_boucle_id &&
        previous.question.groupe_boucle_id === next.question.groupe_boucle_id &&
        previous.iterationIndex !== next.iterationIndex
        ? next.instanceId : null;
      if (pendingLoopScrollRef.current) setCatalogueSearch('');
      setCurrentIdx(idx);
      return;
    }
    const eq = expandedQuestions[idx];
    setIsTyping(true);
    showTimerRef.current = setTimeout(() => {
      showTimerRef.current = null;
      setIsTyping(false);
      setCurrentIdx(idx);
      setMessages((prev) => [...prev, {
        from: 'bot',
        text: resolveTemplateText(eq.displayLabel, donneesExtraites, activeReponses, eq.iterationIndex),
      }]);
    }, 500);
  };

  // ── Process consequences — returns updated sets synchronously ────────────────
  const processConsequences = (
    consequences: SpConsequence[],
    answeredValue: SpQuestionReponse['valeur'],
    currentHidden: Set<string>,
    currentShown: Set<string>,
  ): { jumpTo: string | null; newHidden: Set<string>; newShown: Set<string> } => {
    let jumpToQuestionId: string | null = null;
    // Clone sets so we can apply changes synchronously for immediate use
    const newHidden = new Set(currentHidden);
    const newShown = new Set(currentShown);

    const matchesDeclencheur = (c: SpConsequence): boolean => {
      if (!c.valeur_declencheur) return true;
      return formatReponseText(answeredValue).toLowerCase() === c.valeur_declencheur.trim().toLowerCase();
    };

    for (const c of consequences) {
      if (!matchesDeclencheur(c)) continue;
      switch (c.type) {
        case 'afficher_question':
          if (c.question_id) {
            newShown.add(c.question_id);
            newHidden.delete(c.question_id);
          }
          break;
        case 'masquer_question':
          if (c.question_id) {
            newHidden.add(c.question_id);
            newShown.delete(c.question_id);
          }
          break;
        case 'aller_question':
          if (c.question_id) jumpToQuestionId = c.question_id;
          break;
        case 'filtrer_question':
          if (c.question_id && c.filtre) {
            setDynamicFilters((prev) => new Map(prev).set(c.question_id!, c.filtre!));
          }
          break;
        case 'afficher_message':
          if (c.message_texte?.trim()) {
            setMessages((prev) => [...prev, { from: 'bot', text: c.message_texte! }]);
          }
          break;
        case 'renseigner_variable':
          break;
      }
    }

    // Apply to React state (for future renders)
    setHiddenByConsequence(newHidden);
    setShownByConsequence(newShown);

    return { jumpTo: jumpToQuestionId, newHidden, newShown };
  };

  const goBack = () => {
    if (history.length === 0) return;
    if (showTimerRef.current) { clearTimeout(showTimerRef.current); showTimerRef.current = null; }

    // Dépiler l'historique en sautant les questions popup (resume_ref / affichage_loyer),
    // qui se ré-affichent automatiquement et ne sont pas répondables manuellement.
    const stack = [...history];
    let snapshot = stack.pop()!;
    while (stack.length > 0) {
      const aff = expandedQuestions[snapshot.currentIdx]?.question.affichage;
      if (aff === 'resume_ref' || aff === 'affichage_loyer') {
        snapshot = stack.pop()!;
      } else {
        break;
      }
    }

    const targetEq = expandedQuestions[snapshot.currentIdx];
    const mergedSnapshotReponses = mergeBackSnapshotReponses(
      snapshot.reponses,
      reponses,
      targetEq?.instanceId,
    );
    // Nettoyer les réponses auxiliaires prix_* si on revient depuis ou sur une question de type remise_produits
    const eq = expandedQuestions[currentIdx];
    const cleanedReponses = mergedSnapshotReponses.filter((r) => {
      if (eq && eq.question.affichage === 'remise_produits' && r.question_id.startsWith('prix_' + eq.instanceId)) {
        return false;
      }
      if (targetEq && targetEq.question.affichage === 'remise_produits' && r.question_id.startsWith('prix_' + targetEq.instanceId)) {
        return false;
      }
      return true;
    });

    setHistory(stack);
    const client = donneesExtraites.client;
    setReponses(client && typeof client === 'object' && !Array.isArray(client)
      ? syncLinkedAddresses(questions, cleanedReponses, client as Record<string, unknown>)
      : cleanedReponses);
    setMessages(snapshot.messages);
    setHiddenByConsequence(snapshot.hiddenByConsequence);
    setShownByConsequence(snapshot.shownByConsequence);
    setDynamicFilters(snapshot.dynamicFilters);
    setCurrentIdx(snapshot.currentIdx);
    setIsTyping(false);
    setInputValue('');
    setAdresseEdit(EMPTY_ADRESSE);
    setPendingCatalogueSelection(null);
    setPendingFreeEntry(null);
    setPromoPopupData(null);
    cancelPromoPopupLoading();
    setPromoError('');
  };

  const skipCurrentQuestion = () => {
    if (!currentExpanded || !currentQuestion || currentQuestion.obligatoire) return;

    const cleanReponses = setDraftReponseValue(reponses, currentExpanded.instanceId, null);
    if (cleanReponses !== reponses) {
      setReponses(cleanReponses);
    }

    setHistory((prev) => [...prev, {
      reponses: [...cleanReponses],
      messages: [...messages],
      hiddenByConsequence: new Set(hiddenByConsequence),
      shownByConsequence: new Set(shownByConsequence),
      dynamicFilters: new Map(dynamicFilters),
      currentIdx,
    }]);

    setMessages((prev) => [
      ...prev.filter((m) => !(m.from === 'bot' && m.variant === 'success')),
      { from: 'user', text: 'Passer' },
    ]);
    setInputValue('');
    setCatalogueSearch('');
    setAdresseEdit(EMPTY_ADRESSE);
    setPendingCatalogueSelection(null);
    setPendingFreeEntry(null);
    setPromoPopupData(null);
    cancelPromoPopupLoading();
    setPromoError('');

    const nextIdx = findNextVisibleIndex(currentIdx, cleanReponses, hiddenByConsequence, shownByConsequence);
    if (nextIdx < expandedQuestions.length) {
      showQuestion(nextIdx, cleanReponses);
    } else {
      setCurrentIdx(expandedQuestions.length);
    }
  };

  const recordAnswer = (instanceId: string, valeur: SpQuestionReponse['valeur'], extraReponses?: SpQuestionReponse[]) => {
    const preAnswerReponses = setDraftReponseValue(reponses, instanceId, null);
    // Save snapshot before changing state so "back" can restore this exact moment
    setHistory((prev) => [...prev, {
      reponses: [...preAnswerReponses],
      messages: [...messages],
      hiddenByConsequence: new Set(hiddenByConsequence),
      shownByConsequence: new Set(shownByConsequence),
      dynamicFilters: new Map(dynamicFilters),
      currentIdx,
    }]);

    const rep: SpQuestionReponse = { question_id: instanceId, valeur };
    const extra = extraReponses ?? [];
    const auxiliaryQuestionIds = [`fas_${instanceId}`, `prix_${instanceId}`, `prix_panier_${instanceId}`, `quantite_${instanceId}`, `options_${instanceId}`, `quantite_options_${instanceId}`, `libre_${instanceId}`, `draft_${instanceId}`];
    const eq = expandedQuestions[currentIdx];
    // Build updated reponses synchronously
    let nextReps = [
      ...reponses.filter((r) =>
        r.question_id !== instanceId &&
        !auxiliaryQuestionIds.includes(r.question_id) &&
        !extra.some((er) => er.question_id === r.question_id)
      ),
      rep,
      ...extra,
    ];
    const address = valeur && typeof valeur === 'object' && !Array.isArray(valeur) ? valeur as SpAdresse : null;
    const linkedAddress = eq?.question.id === findAddressQuestion(questions, 'sp_adresse_facturation')?.id ||
      (eq?.question.id === findAddressQuestion(questions, 'sp_adresse_livraison')?.id && isDeliveryIdentical(questions, nextReps));
    if (address && linkedAddress) {
      const nextData = spAddressToClient(donneesExtraites, address);
      lastEmittedRef.current = nextData;
      setDonneesExtraites(nextData);
      onUpdateDonneesExtraites?.(nextData);
      nextReps = syncLinkedAddresses(questions, nextReps, nextData.client as Record<string, unknown>);
    } else if (eq?.question.id === findAddressQuestion(questions, 'sp_livraison_identique')?.id && isDeliveryIdentical(questions, nextReps)) {
      const client = donneesExtraites.client;
      if (client && typeof client === 'object' && !Array.isArray(client))
        nextReps = syncLinkedAddresses(questions, nextReps, client as Record<string, unknown>);
    }
    setReponses(nextReps);
    setMessages((prev) => [
      ...prev.filter((m) => !(m.from === 'bot' && m.variant === 'success')),
      { from: 'user', text: formatReponseText(valeur) },
    ]);

    // Process consequences synchronously so findNextVisibleIndex sees updated sets
    const { jumpTo, newHidden, newShown } = processConsequences(
      eq?.question.consequences ?? [],
      valeur,
      hiddenByConsequence,
      shownByConsequence,
    );

    if (jumpTo) {
      const jumpIdx = expandedQuestions.findIndex(
        (e) => e.question.id === jumpTo || e.instanceId === jumpTo,
      );
      if (jumpIdx >= 0) { showQuestion(jumpIdx, nextReps); return; }
    }

    // Use freshly computed sets so consequence-hidden questions are correctly skipped
    const nextIdx = findNextVisibleIndex(currentIdx, nextReps, newHidden, newShown);
    if (nextIdx < expandedQuestions.length) {
      showQuestion(nextIdx, nextReps);
    } else {
      setCurrentIdx(expandedQuestions.length);
    }
  };

  const currentExpanded = currentIdx < expandedQuestions.length ? expandedQuestions[currentIdx] : null;
  const currentQuestionVisible = currentExpanded !== null && isQuestionVisible(currentExpanded);
  const currentQuestion = currentQuestionVisible ? currentExpanded.question : null;
  const currentLoopGroupId = currentExpanded?.question.groupe_boucle_id;
  const currentLoopCount = currentLoopGroupId
    ? expandedQuestions.reduce((count, eq) => eq.question.groupe_boucle_id === currentLoopGroupId ? Math.max(count, eq.iterationIndex + 1) : count, 0)
    : 0;
  const currentLoopPrefix = currentLoopGroupId
    ? questions.find((q) => q.groupe_boucle_id === currentLoopGroupId && q.boucle)?.boucle?.label_prefix?.trim() || 'Élément'
    : '';

  useEffect(() => {
    if (isChat || pendingLoopScrollRef.current !== currentExpanded?.instanceId || !currentQuestion) return;
    pendingLoopScrollRef.current = null;
    const frame = requestAnimationFrame(() => {
      const target = activeQuestionRef.current;
      if (!target) return;
      let container = target.parentElement;
      while (container) {
        const overflow = window.getComputedStyle(container).overflowY;
        if (/(auto|scroll)/.test(overflow) && container.scrollHeight > container.clientHeight) break;
        container = container.parentElement;
      }
      if (container) {
        container.scrollTop += target.getBoundingClientRect().top - container.getBoundingClientRect().top - 12;
      } else {
        const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
        target.scrollIntoView({ behavior, block: 'start' });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [currentExpanded?.instanceId, currentQuestion, isChat]);

  // Sync inputValue when landing on a "marge" or "indemnite_resiliation" question (bidirectional sync with widgets)
  useEffect(() => {
    if (!currentQuestion || !currentExpanded) return;
    if (currentQuestion.affichage === 'marge') {
      const margeRep = reponses.find((r) => r.question_id === 'sp_marge_calculee')
        ?? reponses.find((r) => r.question_id === currentExpanded.instanceId);
      if (margeRep) {
        setInputValue(String(margeRep.valeur));
      }
      return;
    }
    if (
      currentQuestion.affichage === 'nombre' &&
      currentQuestion.nombre_config?.suggestion_source === 'indemnite_resiliation'
    ) {
      const indemRep =
        reponses.find((r) => r.question_id === 'sp_total_indemnites') ??
        reponses.find((r) => r.question_id === currentExpanded.instanceId);
      if (indemRep && String(indemRep.valeur).trim() !== '') {
        setInputValue(String(indemRep.valeur));
      }
    }
  }, [currentQuestion, currentExpanded, reponses]);

  // Restore draft / previous answer when landing on a question (e.g. after reload or "Revenir à la question précédente")
  useEffect(() => {
    if (!currentQuestion || !currentExpanded) return;
    const instanceId = currentExpanded.instanceId;
    const draftVal = getDraftReponseValue(reponses, instanceId);
    const savedVal = reponses.find((r) => r.question_id === instanceId)?.valeur;

    if (
      currentQuestion.affichage === 'nombre' ||
      currentQuestion.affichage === 'texte_court' ||
      currentQuestion.affichage === 'texte_long' ||
      currentQuestion.affichage === 'date' ||
      currentQuestion.affichage === 'code_promo'
    ) {
      const candidate =
        draftVal ??
        savedVal ??
        (currentQuestion.affichage === 'nombre' &&
        currentQuestion.nombre_config?.suggestion_source === 'indemnite_resiliation'
          ? reponses.find((r) => r.question_id === 'sp_total_indemnites')?.valeur
          : undefined);
      setInputValue(candidate !== undefined && candidate !== null ? String(candidate) : '');
      return;
    }

    if (currentQuestion.affichage === 'marge') {
      const candidate =
        draftVal ??
        reponses.find((r) => r.question_id === 'sp_marge_calculee')?.valeur ??
        savedVal;
      setInputValue(candidate !== undefined && candidate !== null ? String(candidate) : '');
      return;
    }

    if (
      (currentQuestion.affichage === 'boutons_choix_unique' ||
        currentQuestion.affichage === 'liste_deroulante') &&
      currentQuestion.source === 'catalogue'
    ) {
      const prevSelection = draftVal ?? savedVal;
      if (prevSelection === FREE_ENTRY_MARKER) {
        const libreRep = reponses.find((r) => r.question_id === `libre_${instanceId}`);
        if (libreRep && typeof libreRep.valeur === 'string') {
          try {
            const parsed = JSON.parse(libreRep.valeur) as SpProduitLibre;
            if (parsed && typeof parsed === 'object') {
              setPendingFreeEntry({
                instanceId,
                draft: {
                  label: parsed.label ?? '',
                  prix: String(parsed.prix ?? ''),
                  categorie: parsed.categorie ?? 'equipement',
                  type_frequence: parsed.type_frequence ?? 'unique',
                },
              });
            }
          } catch { /* ignore */ }
        }
        return;
      }
      if (typeof prevSelection === 'string' && prevSelection.trim()) {
        const prod = catalogue.find((p) => p.nom === prevSelection);
        if (prod) {
          const qtyRep = reponses.find((r) => r.question_id === `quantite_${instanceId}`);
          const qtyNum = getQuantityValue(qtyRep ? String(qtyRep.valeur) : '1');
          const prixRep = reponses.find((r) => r.question_id === `prix_${instanceId}`);
          const fasRep = reponses.find((r) => r.question_id === `fas_${instanceId}`);
          const optRep = reponses.find((r) => r.question_id === `options_${instanceId}`);
          const optQtyRep = reponses.find((r) => r.question_id === `quantite_options_${instanceId}`);

          let selectedOptions: string[] = [];
          if (optRep && typeof optRep.valeur === 'string') {
            try {
              const parsed = JSON.parse(optRep.valeur);
              if (Array.isArray(parsed)) selectedOptions = parsed.map(String);
            } catch { /* ignore */ }
          }
          let optionQuantityValues: Record<string, string> = {};
          if (optQtyRep && typeof optQtyRep.valeur === 'string') {
            try {
              const parsed = JSON.parse(optQtyRep.valeur);
              if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                optionQuantityValues = parsed as Record<string, string>;
              }
            } catch { /* ignore */ }
          }

          const unitPrix = prixRep
            ? String((Number(prixRep.valeur) || 0) / qtyNum)
            : getProduitPrixValue(prod);
          const unitFas = fasRep
            ? String(
                shouldMultiplyFas(prod)
                  ? (Number(fasRep.valeur) || 0) / qtyNum
                  : Number(fasRep.valeur) || 0,
              )
            : (prod.prix_installation != null ? prod.prix_installation.toString() : '0');

          setPendingCatalogueSelection({
            instanceId,
            product: prod,
            fasValue: unitFas,
            prixValue: unitPrix,
            quantityValue: String(qtyNum),
            prixEditing: false,
            selectedOptions,
            optionQuantityValues,
          });
        }
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentExpanded?.instanceId]);

  useEffect(() => {
    if (!currentQuestion || currentQuestion.affichage !== 'adresse_complete') return;
    const get = (path: string) => {
      const v = getNestedValue(donneesExtraites, path);
      return typeof v === 'string' ? v : (v != null ? String(v) : '');
    };
    const draftVal = currentExpanded ? getDraftReponseValue(reponses, currentExpanded.instanceId) : undefined;
    const saved = draftVal ?? reponses.find((r) => r.question_id === currentExpanded?.instanceId)?.valeur;
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      const savedAdresse = saved as SpAdresse;
      setAdresseEdit({ ...savedAdresse, nom: savedAdresse.nom ?? savedAdresse.contact ?? '' });
      return;
    }
    if (currentQuestion.sa_prefill === false) {
      setAdresseEdit(EMPTY_ADRESSE);
      return;
    }
    const nom = get('client.nom');
    const prenom = get('client.prenom');
    setAdresseEdit({
      societe:       get('client.raison_sociale'),
      nom,
      prenom,
      fonction:      get('client.fonction'),
      adresse:       get('client.adresse'),
      code_postal:   get('client.code_postal'),
      ville:         get('client.ville'),
      contact:       [nom, prenom].filter(Boolean).join(' '),
      ligne_fixe:    get('client.fixe'),
      ligne_mobile:  get('client.mobile'),
      email:         get('client.email'),
      siret:         get('client.siret') || get('client.siren'),
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentExpanded?.instanceId]);
  useEffect(() => {
    const client = donneesExtraitesProp.client;
    if (lastClientRef.current === client) return;
    lastClientRef.current = client;
    if (!client || typeof client !== 'object' || Array.isArray(client)) return;
    const clientFields = client as Record<string, unknown>;
    setReponses((previous) => syncLinkedAddresses(questions, previous, clientFields));
    if (currentQuestion?.affichage === 'adresse_complete' && (
      currentQuestion.id === findAddressQuestion(questions, 'sp_adresse_facturation')?.id ||
      (currentQuestion.id === findAddressQuestion(questions, 'sp_adresse_livraison')?.id && isDeliveryIdentical(questions, reponses))
    )) setAdresseEdit((previous) => clientToSpAddress(clientFields, previous));
  }, [donneesExtraitesProp.client, currentQuestion, questions, reponses]);
  const resiliationEstimation = useMemo(() => {
    if (
      !currentQuestion ||
      currentQuestion.affichage !== 'nombre' ||
      currentQuestion.nombre_config?.suggestion_source !== 'indemnite_resiliation'
    ) {
      return null;
    }

    return estimateResiliationFromSA(
      donneesExtraites?.situation_actuelle
        ? donneesExtraites
        : { situation_actuelle: donneesExtraites },
      spConfigResiliation,
      spIndemnitesReferenceDate,
    );
  }, [currentQuestion, donneesExtraites, spConfigResiliation, spIndemnitesReferenceDate]);

  const currentCatalogueOptions: CatalogueProduit[] = (() => {
    if (!currentQuestion || currentQuestion.source !== 'catalogue') return [];
    let filtered = catalogue.filter((p) => p.actif);
    if (currentQuestion.filtres_catalogue) filtered = filterCatalogueByFiltre(filtered, currentQuestion.filtres_catalogue);
    const dynFilter = currentExpanded ? dynamicFilters.get(currentQuestion.id) ?? dynamicFilters.get(currentExpanded.instanceId) : undefined;
    if (dynFilter) filtered = filterCatalogueByFiltre(filtered, dynFilter);
    if (currentQuestion.nombre_max_resultats) filtered = filtered.slice(0, currentQuestion.nombre_max_resultats);
    const createdForQuestion = currentExpanded
      ? (createdProductsByQuestion[currentExpanded.instanceId] ?? createdProductsByQuestion[currentQuestion.id] ?? [])
      : [];
    if (createdForQuestion.length > 0) {
      const existingIds = new Set(filtered.map((p) => p.id));
      for (const cp of createdForQuestion) {
        if (!existingIds.has(cp.id)) {
          filtered = [...filtered, cp];
          existingIds.add(cp.id);
        }
      }
    }
    return filtered;
  })();

  const isCatalogueQuestion = currentQuestion?.source === 'catalogue';

  const resolvedSecteur: 'telephonie' | 'bureautique' = useMemo(() => {
    if (secteur === 'bureautique' || secteur === 'telephonie') return secteur;
    const qCats = currentQuestion?.filtres_catalogue?.categories ?? [];
    if (qCats.some((c) => c === 'copieur' || c === 'maintenance' || c === 'logiciel')) {
      return 'bureautique';
    }
    if (catalogue.length > 0 && catalogue.every((p) => p.secteur_catalogue === 'bureautique')) {
      return 'bureautique';
    }
    return 'telephonie';
  }, [secteur, currentQuestion, catalogue]);

  const currentQuestionCreateConfig = useMemo(() => {
    let inferredFournisseur = '';
    if (fournisseurs.length > 0) {
      const fSet = new Set(fournisseurs.map((f) => f.toLowerCase()));
      for (const r of reponses) {
        if (typeof r.valeur === 'string' && fSet.has(r.valeur.trim().toLowerCase())) {
          inferredFournisseur = r.valeur.trim();
        }
      }
    }
    if (!currentQuestion || currentQuestion.source !== 'catalogue') {
      return {
        lockedFrameCategory: undefined,
        initialFrameCategory: undefined,
        defaultFournisseur: inferredFournisseur,
      };
    }
    const dynFilter = currentExpanded
      ? dynamicFilters.get(currentQuestion.id) ?? dynamicFilters.get(currentExpanded.instanceId)
      : undefined;
    const categories = dynFilter?.categories?.length
      ? dynFilter.categories
      : currentQuestion.filtres_catalogue?.categories;
    const typeFacturation =
      dynFilter?.type_facturation && dynFilter.type_facturation !== 'tous'
        ? dynFilter.type_facturation
        : currentQuestion.filtres_catalogue?.type_facturation;
    const filterFournisseurs = dynFilter?.fournisseurs?.length
      ? dynFilter.fournisseurs
      : currentQuestion.filtres_catalogue?.fournisseurs;

    if (filterFournisseurs?.length === 1) {
      inferredFournisseur = filterFournisseurs[0];
    }

    const frameCfg = resolveQuestionCatalogueCreateConfig({
      secteur: resolvedSecteur,
      categories,
      typeFacturation,
      candidateProducts: currentCatalogueOptions,
    });

    return {
      ...frameCfg,
      defaultFournisseur: inferredFournisseur,
    };
  }, [
    currentQuestion,
    currentExpanded,
    dynamicFilters,
    fournisseurs,
    reponses,
    resolvedSecteur,
    currentCatalogueOptions,
  ]);

  const openQuickCreateForQuestion = useCallback((initialSearch = '') => {
    setQuickCreateInitialName(initialSearch);
    setQuickCreateModalOpen(true);
  }, []);

  const handleQuestionProductCreated = useCallback(
    (createdProduct: CatalogueProduit) => {
      handleCatalogueProductCreated(createdProduct);
      if (!currentExpanded || !currentQuestion) return;
      const instId = currentExpanded.instanceId;
      setCreatedProductsByQuestion((prev) => ({
        ...prev,
        [instId]: [...(prev[instId] ?? []), createdProduct],
      }));

      if (
        currentQuestion.affichage === 'boutons_choix_unique' ||
        currentQuestion.affichage === 'choix_liste_manuelle' ||
        currentQuestion.affichage === 'liste_deroulante'
      ) {
        setPendingCatalogueSelection({
          instanceId: instId,
          product: createdProduct,
          fasValue:
            createdProduct.prix_installation != null
              ? createdProduct.prix_installation.toString()
              : '0',
          prixValue: getProduitPrixValue(createdProduct),
          quantityValue: '1',
          prixEditing: false,
          selectedOptions: [],
          optionQuantityValues: {},
        });
        setPendingFreeEntry(null);
      }
    },
    [currentExpanded, currentQuestion, handleCatalogueProductCreated],
  );
  const currentDiscountProducts = currentQuestion?.affichage === 'remise_produits'
    ? getEligibleDiscountProducts({
      rules: discountRules,
      products: catalogue,
      reponses,
      questions,
      donneesExtraites,
      spPreferencesProduits,
      spConfigRemises,
    })
    : [];
  const normalizedCatalogueSearch = catalogueSearch.trim().toLowerCase();
  const filteredCatalogueOptions = normalizedCatalogueSearch
    ? currentCatalogueOptions.filter((p) => [
      p.nom,
      p.fournisseur,
      p.categorie,
      p.description,
      ...(p.tags ?? []),
    ].filter(Boolean).some((value) => matchesSearchTerm(String(value), normalizedCatalogueSearch)))
    : currentCatalogueOptions;

  const allObligatoryAnswered = expandedQuestions
    .filter((eq) => eq.question.obligatoire && isQuestionVisible(eq))
    .every((eq) => reponses.some((r) => r.question_id === eq.instanceId));

  const isDone = allObligatoryAnswered && !currentQuestion && !isTyping;

  // ── Wizard : progression, récapitulatif et notices ───────────────────────────
  // Questions « répondables » visibles (on exclut les écrans auto resume_ref / loyer).
  const progressQuestions = expandedQuestions.filter((eq) =>
    eq.question.affichage !== 'resume_ref' &&
    eq.question.affichage !== 'affichage_loyer' &&
    isQuestionVisible(eq),
  );
  const progressTotal = progressQuestions.length;
  const progressAnswered = progressQuestions.filter((eq) =>
    reponses.some((r) => r.question_id === eq.instanceId),
  ).length;
  const progressStep = currentQuestion ? Math.min(progressAnswered + 1, progressTotal) : progressTotal;
  const progressPct = progressTotal > 0 ? Math.round((progressAnswered / progressTotal) * 100) : 0;
  // Réponses déjà données (récap repliable) — dérivées des réponses, pas du fil de chat.
  const recapItems = expandedQuestions.slice(0, currentIdx).filter((eq) =>
    eq.question.affichage !== 'resume_ref' &&
    reponses.some((r) => r.question_id === eq.instanceId),
  );
  // Messages déclenchés par les conséquences (afficher_message) + valorisation remise mode client.
  const notices = messages.filter((m) => m.from === 'bot');

  useEffect(() => {
    if (!isSimulation || !isDone || hasReportedCompletion.current || autoSummaryMarge?.margeErreur) return;
    hasReportedCompletion.current = true;
    const cleaned = stripDraftReponses(reponses);
    onComplete(autoSummaryMarge ? synchroniserMargeAuto(cleaned, autoSummaryMarge, questionMargeIds) : cleaned);
  }, [isSimulation, isDone, onComplete, reponses, autoSummaryMarge, questionMargeIds]);

  // Popups déclenchés par une question (resume_ref / affichage_loyer) : on affiche
  // d'abord un loader ~2 s « le système réfléchit » avant d'ouvrir le popup.
  useEffect(() => {
    const affichage = currentQuestion?.affichage;
    const isPopupQuestion = affichage === 'resume_ref' || affichage === 'affichage_loyer';
    const alreadyOpen =
      (affichage === 'resume_ref' && showResumeRefPopup) ||
      (affichage === 'affichage_loyer' && showLoyerPopup);
    if (!isPopupQuestion || isTyping || alreadyOpen) {
      setQuestionPopupLoading(false);
      return;
    }
    setQuestionPopupLoading(true);
    const timer = window.setTimeout(() => {
      setQuestionPopupLoading(false);
      if (affichage === 'resume_ref') setShowResumeRefPopup(true);
      else setShowLoyerPopup(true);
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [currentQuestion, isTyping, showResumeRefPopup, showLoyerPopup]);

  // Objectifs popup: trigger when questionnaire completes
  useEffect(() => {
    if (!isDone) {
      setObjectifsOverlayState('hidden');
      return;
    }
    if (objectifsConfig.length === 0 || !templateId) return;

    const totalActuelSa = calculateSaCartSummary(donneesExtraites).totalMensuel;
    const cart = calculateCartSummary(reponses, questions, catalogue, donneesExtraites, spConfigLoyer, spConfigMoisOfferts, spPreferencesProduits);
    const totalPropose = cart.totalMensuelFinal;
    const economieMensuelle = totalActuelSa - totalPropose;
    const partialSp = {
      sp_est_economie: economieMensuelle > 0 ? 'Oui' : 'Non',
      sp_taux_economie_pct: totalActuelSa > 0 ? Math.round((economieMensuelle / totalActuelSa) * 100 * 10) / 10 : 0,
      sp_economie_mensuelle: economieMensuelle > 0 ? `${economieMensuelle.toFixed(2).replace('.', ',')} €` : '',
      sp_economie_annuelle: economieMensuelle > 0 ? `${(economieMensuelle * 12).toFixed(2).replace('.', ',')} €` : '',
      sp_total_actuel: `${totalActuelSa.toFixed(2).replace('.', ',')} €`,
      sp_total_propose: `${totalPropose.toFixed(2).replace('.', ',')} €`,
      sp_lignes_mobiles: [], sp_lignes_fixes: [], sp_internet: [], sp_materiel: [],
    } as unknown as SuggestionsSpCompletes;

    const resolved = evaluateObjectifsForRender(objectifsConfig, templateId, reponses, partialSp, catalogue, { panier: cart.lines });
    if (resolved.length === 0) return;

    setObjectifsResolved(resolved);
    setObjectifsOverlayState('loading');

    const timer = setTimeout(() => setObjectifsOverlayState('visible'), 2000);
    return () => clearTimeout(timer);
  }, [isDone, objectifsConfig, templateId, reponses, questions, catalogue, donneesExtraites, spConfigLoyer, spConfigMoisOfferts, spPreferencesProduits]);

  // Référence affichée dans le popup resume_ref — même calcul que la variable
  // Word {{sp_reference}}. On force `etat_final` ici pour toujours afficher la
  // valeur live (même en mode « figé » et même en repassant le popup) ; la
  // valeur vue est ensuite enregistrée telle quelle à la validation du popup
  // (réponse `sp_reference_figee`) et consommée par buildSpReference à la génération.
  // Mémoisé pour qu'une partie variable aléatoire ne change pas entre deux renders.
  const resumeRefText = useMemo(
    () => showResumeRefPopup
      ? buildSpReference(
          spConfigResumeRef ? { ...spConfigResumeRef, moment_calcul: 'etat_final' } : undefined,
          reponses,
          questions,
          catalogue,
          donneesExtraites,
          spConfigLoyer,
          spConfigMoisOfferts,
          spPreferencesProduits,
        )
      : null,
    [showResumeRefPopup, spConfigResumeRef, reponses, questions, catalogue, donneesExtraites, spConfigLoyer, spConfigMoisOfferts, spPreferencesProduits],
  );

  return (
    <div className="space-y-4">
      {/* Objectifs Accomplis — portal popup rendered at document.body to escape stacking context */}
      {objectifsOverlayState !== 'hidden' && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center">
          {/* Backdrop */}
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" />

          {/* Confetti layer */}
          {objectifsOverlayState === 'visible' && (
            <div className="absolute inset-0 overflow-hidden pointer-events-none">
              {confettiPieces.map((p) => (
                <div
                  key={p.id}
                  style={{
                    position: 'absolute',
                    left: `${p.x}%`,
                    top: '-20px',
                    width: `${p.size}px`,
                    height: `${p.size}px`,
                    backgroundColor: p.color,
                    borderRadius: p.isCircle ? '50%' : '2px',
                    animation: `spConfettiFall ${p.duration}s ${p.delay}s ease-in both`,
                    transform: `rotate(${p.rotate}deg)`,
                  }}
                />
              ))}
            </div>
          )}

          {/* Card */}
          <div className="relative z-10 w-full max-w-2xl mx-4 max-h-[85vh] overflow-y-auto rounded-2xl shadow-2xl">
            {objectifsOverlayState === 'loading' ? (
              <div className="flex flex-col items-center gap-4 py-16 bg-white rounded-2xl">
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100">
                  <Loader2 className="w-8 h-8 animate-spin text-emerald-600" />
                </div>
                <p className="text-sm font-medium text-gray-600">Analyse de vos objectifs…</p>
              </div>
            ) : (
              <div className="bg-white rounded-2xl p-1">
                <SpObjectifsAccomplis resolvedObjectifs={objectifsResolved} />
                <div className="px-4 pb-4 pt-4 flex justify-center">
                  <Button
                    onClick={() => setObjectifsOverlayState('hidden')}
                    className="px-8 bg-gradient-to-r from-emerald-500 to-blue-600 hover:from-emerald-600 hover:to-blue-700 text-white border-0"
                  >
                    Continuer
                  </Button>
                </div>
              </div>
            )}
          </div>

          <style>{`
            @keyframes spConfettiFall {
              0%   { transform: translateY(0) rotate(0deg); opacity: 1; }
              100% { transform: translateY(110vh) rotate(720deg); opacity: 0.3; }
            }
          `}</style>
        </div>,
        document.body
      )}

      {/* Loader « le système réfléchit » avant l'ouverture d'un popup (question ou code promo) */}
      {(questionPopupLoading || promoPopupLoading) && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
          <div className="relative z-10 flex flex-col items-center gap-4 rounded-2xl bg-white px-12 py-14 shadow-2xl">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-blue-100">
              <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
            </div>
            <p className="text-sm font-medium text-gray-600">
              {promoPopupLoading && promoLoaderStep === 1
                ? 'Application du code promo…'
                : 'Analyse de vos réponses…'}
            </p>
          </div>
        </div>,
        document.body
      )}

      {/* Résumé+Ref popup */}
      {showResumeRefPopup && currentExpanded && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
          <div className="relative z-10 w-full max-w-xl bg-white rounded-2xl shadow-2xl overflow-hidden">
            {/* Header */}
            <div className="bg-gradient-to-r from-blue-600 to-indigo-600 px-6 py-5">
              <h2 className="text-lg font-bold text-white">Récapitulatif de vos réponses</h2>
              <p className="text-sm text-blue-100 mt-0.5">Voici un résumé de vos réponses avant de continuer</p>
            </div>

            {/* Corps — liste des réponses précédentes */}
            <div className="px-6 py-4 max-h-72 overflow-y-auto">
              <ReponsesRecapList items={recapItems} reponses={reponses} donneesExtraites={donneesExtraites} />
            </div>

            {/* Section référence */}
            {resumeRefText && (
              <div className="mx-6 mb-4 px-4 py-3 bg-blue-50 border border-blue-200 rounded-lg">
                <p className="text-xs font-medium text-blue-600 mb-1">Référence de la proposition</p>
                <p className="text-sm font-semibold text-blue-900">{resumeRefText}</p>
              </div>
            )}

            {/* Footer */}
            <div className="px-6 pb-6 pt-2 flex justify-center">
              <Button
                onClick={() => {
                  setShowResumeRefPopup(false);
                  recordAnswer(
                    currentExpanded.instanceId,
                    'vu',
                    resumeRefText
                      ? [{ question_id: 'sp_reference_figee', valeur: resumeRefText }]
                      : undefined,
                  );
                }}
                className="px-10 bg-blue-600 hover:bg-blue-700 text-white"
              >
                Continuer
              </Button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Loyer popup */}
      {showLoyerPopup && currentExpanded && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
          <div className="relative z-10 w-full max-w-sm bg-white rounded-2xl shadow-2xl overflow-hidden">
            <div className="bg-gradient-to-r from-blue-600 to-indigo-600 px-6 py-5">
              <h2 className="text-lg font-bold text-white">
                {resolveTemplateText(currentExpanded.displayLabel, donneesExtraites, reponses, currentExpanded.iterationIndex)}
              </h2>
              {currentQuestion?.description && (
                <p className="text-sm text-blue-100 mt-0.5">
                  {resolveTemplateText(currentQuestion.description, donneesExtraites, reponses, currentExpanded.iterationIndex)}
                </p>
              )}
            </div>
            <div className="px-6 py-6 flex flex-col items-center gap-1">
              {(() => {
                const cart = calculateCartSummary(reponses, questions, catalogue, donneesExtraites, spConfigLoyer, spConfigMoisOfferts, spPreferencesProduits);
                const loyer = cart.loyer?.loyer_mensuel;
                if (loyer == null) {
                  return <p className="text-sm text-gray-400 italic">Loyer non calculé</p>;
                }
                const inclutAbonnements = Math.abs(cart.totalMensuelFinal - loyer) > 0.005;
                return (
                  <>
                    <p className="text-4xl font-bold text-gray-900">
                      {cart.totalMensuelFinal.toFixed(2).replace('.', ',')} €
                    </p>
                    {inclutAbonnements && (
                      <p className="text-xs text-gray-400">
                        dont {cart.abonnements.totalMensuel.toFixed(2).replace('.', ',')} € abonnements + {loyer.toFixed(2).replace('.', ',')} € loyer
                      </p>
                    )}
                  </>
                );
              })()}
              <p className="text-xs text-gray-400">par mois</p>
            </div>
            <div className="px-6 pb-6 flex justify-center">
              <Button
                onClick={() => {
                  setShowLoyerPopup(false);
                  recordAnswer(currentExpanded.instanceId, 'vu');
                }}
                className="px-10 bg-blue-600 hover:bg-blue-700 text-white"
              >
                Continuer
              </Button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Code promo popup */}
      {promoPopupData && currentExpanded && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
          <div className="relative z-10 w-full max-w-sm bg-white rounded-2xl shadow-2xl overflow-hidden">
            <div className="bg-gradient-to-r from-emerald-500 to-green-600 px-6 py-5 flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-white/20 flex items-center justify-center shrink-0">
                <Check className="w-6 h-6 text-white" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-white">Code promo bien appliqué</h2>
                {!spCodesPromoMasquerSaisie && (
                  <p className="text-sm text-emerald-100 mt-0.5">
                    Code <span className="font-mono font-semibold">{promoPopupData.nom}</span> appliqué
                  </p>
                )}
              </div>
            </div>
            <div className="px-6 py-6 flex flex-col items-center gap-1">
              {promoPopupData.totalMensuelFinal != null ? (
                <>
                  <p className="text-xs text-gray-400">
                    {currentExpanded.question?.description
                      ? resolveTemplateText(currentExpanded.question.description, donneesExtraites, reponses, currentExpanded.iterationIndex)
                      : 'Nouveau loyer mensuel'}
                  </p>
                  <p className="text-4xl font-bold text-gray-900">
                    {promoPopupData.totalMensuelFinal.toFixed(2).replace('.', ',')} €
                  </p>
                  {promoPopupData.loyerMensuel != null &&
                    Math.abs(promoPopupData.totalMensuelFinal - promoPopupData.loyerMensuel) > 0.005 && (
                      <p className="text-xs text-gray-400">
                        dont {promoPopupData.abonnementsTotalMensuel.toFixed(2).replace('.', ',')} € abonnements + {promoPopupData.loyerMensuel.toFixed(2).replace('.', ',')} € loyer
                      </p>
                    )}
                </>
              ) : (
                <p className="text-sm text-gray-400 italic">Loyer non calculé</p>
              )}
            </div>
            <div className="px-6 pb-6 flex justify-center">
              <Button
                onClick={() => {
                  const data = promoPopupData;
                  setPromoPopupData(null);
                  setInputValue('');
                  setPromoError('');
                  if (data) recordAnswer(currentExpanded.instanceId, data.margeVal, data.extras);
                }}
                className="px-10 bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                Continuer
              </Button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {modeClientActif && spConfigModeClient?.afficher_indicateur_mode_client && (
        <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200">
          <EyeOff className="w-3.5 h-3.5 text-amber-600 shrink-0" />
          <span className="text-xs font-medium text-amber-700">Mode client actif — tarifs masqués</span>
        </div>
      )}

      {/* ── Mode chat : fil de discussion (bulles bot/user + indicateur de frappe) ── */}
      {isChat && (
        <div className="border border-gray-200 rounded-lg bg-gray-50 p-4 min-h-48 max-h-80 overflow-y-auto space-y-3">
          {messages.map((msg, i) => (
            <div key={i} className={`flex gap-2 ${msg.from === 'user' ? 'justify-end' : 'justify-start'}`}>
              {msg.from === 'bot' && (
                <div className="w-7 h-7 rounded-full bg-blue-100 flex items-center justify-center shrink-0 mt-0.5">
                  <Bot className="w-4 h-4 text-blue-600" />
                </div>
              )}
              <div className={`max-w-xs md:max-w-sm px-3 py-2 rounded-lg text-sm leading-relaxed ${
                msg.from === 'bot'
                  ? msg.variant === 'success'
                    ? 'bg-green-50 border border-green-300 text-green-800 font-medium'
                    : 'bg-white border border-gray-200 text-gray-800'
                  : 'bg-blue-600 text-white'
              }`}>
                {msg.text}
              </div>
              {msg.from === 'user' && (
                <div className="w-7 h-7 rounded-full bg-green-100 flex items-center justify-center shrink-0 mt-0.5">
                  <User className="w-4 h-4 text-green-600" />
                </div>
              )}
            </div>
          ))}
          {isTyping && (
            <div className="flex gap-2 justify-start">
              <div className="w-7 h-7 rounded-full bg-blue-100 flex items-center justify-center shrink-0">
                <Bot className="w-4 h-4 text-blue-600" />
              </div>
              <div className="bg-white border border-gray-200 rounded-lg px-3 py-2">
                <span className="flex gap-1 items-center">
                  {[0, 1, 2].map((i) => (
                    <span
                      key={i}
                      className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce"
                      style={{ animationDelay: `${i * 0.15}s` }}
                    />
                  ))}
                </span>
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>
      )}

      {/* ── Mode wizard : progression + récapitulatif + bandeaux d'information ── */}
      {!isChat && (
        <>
          {/* Progression */}
          {progressTotal > 0 && !isDone && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-gray-500">
                <span className="font-medium text-gray-600">Question {progressStep} sur {progressTotal}</span>
                <span>{progressPct}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-gray-100 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-blue-500 to-indigo-600 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}

          {/* Récapitulatif repliable des réponses déjà données */}
          {recapItems.length > 0 && (
            <div className="rounded-xl border border-gray-200 bg-white overflow-hidden">
              <button
                type="button"
                onClick={() => setShowRecap((v) => !v)}
                className="flex w-full items-center justify-between px-4 py-2.5 text-left hover:bg-gray-50 transition-colors"
              >
                <span className="text-sm font-medium text-gray-700">
                  Réponses précédentes ({recapItems.length})
                </span>
                <ChevronDown className={`w-4 h-4 text-gray-400 transition-transform ${showRecap ? 'rotate-180' : ''}`} />
              </button>
              {showRecap && (
                <div className="px-4 pb-3 pt-1 max-h-64 overflow-y-auto border-t border-gray-100">
                  <ReponsesRecapList items={recapItems} reponses={reponses} donneesExtraites={donneesExtraites} />
                </div>
              )}
            </div>
          )}

          {/* Messages déclenchés par une conséquence (afficher_message) ou la valorisation des remises */}
          {notices.length > 0 && (
            <div className="space-y-2">
              {notices.map((msg, i) => (
                <div
                  key={i}
                  className={`flex items-start gap-2 rounded-xl border px-4 py-2.5 text-sm ${
                    msg.from === 'bot' && msg.variant === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800 font-medium'
                      : 'bg-blue-50 border-blue-200 text-blue-800'
                  }`}
                >
                  <Info className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{msg.text}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* Bouton retour */}
      {history.length > 0 && !isTyping && (
        <div className="flex">
          <button
            onClick={goBack}
            className={isChat
              ? 'flex items-center gap-1 text-xs text-gray-400 hover:text-gray-600 transition-colors py-0.5'
              : 'inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800 transition-colors py-0.5'
            }
          >
            <ChevronLeft className={isChat ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
            Revenir à la question précédente
          </button>
        </div>
      )}

      {/* Question active */}
      {currentQuestion && currentExpanded && !isTyping && currentQuestion.affichage !== 'resume_ref' && currentQuestion.affichage !== 'affichage_loyer' && (
        <div ref={activeQuestionRef} className={isChat
          ? 'border border-blue-200 rounded-lg bg-blue-50 p-4 space-y-3'
          : 'rounded-2xl border border-gray-200 bg-white p-5 sm:p-6 shadow-sm space-y-4'
        }>
          {currentLoopGroupId && currentExpanded.iterationLabel !== undefined && (
            <div className={`z-10 flex flex-wrap items-center gap-2 rounded-lg border border-purple-200 bg-purple-50 px-3 py-2 text-sm text-purple-950 ${isChat ? '' : 'sticky top-0'}`}>
              <span role="status" aria-live="polite" aria-atomic="true" className="font-semibold">
                {currentLoopPrefix} {currentExpanded.iterationIndex + 1} sur {currentLoopCount}
                <span className="sr-only">, {currentExpanded.iterationLabel}</span>
              </span>
              <span aria-hidden="true" className="text-purple-400">·</span>
              {editingLoopLabel?.instanceId === currentExpanded.instanceId ? (
                <input
                  autoFocus
                  aria-label={`Libellé de ${currentLoopPrefix.toLowerCase()} ${currentExpanded.iterationIndex + 1}`}
                  value={editingLoopLabel.value}
                  onChange={(e) => setEditingLoopLabel((p) => p && { ...p, value: maskPhoneInput(e.target.value) })}
                  onBlur={() => {
                    if (!editingLoopLabel) return;
                    const { groupId, iterIndex, value } = editingLoopLabel;
                    const qId = `loop_label__${groupId}__iter_${iterIndex}`;
                    setReponses((prev) => [
                      ...prev.filter((r) => r.question_id !== qId),
                      { question_id: qId, valeur: normalizePhoneNumber(value) },
                    ]);
                    setEditingLoopLabel(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      if (!editingLoopLabel) return;
                      const { groupId, iterIndex, value } = editingLoopLabel;
                      const qId = `loop_label__${groupId}__iter_${iterIndex}`;
                      setReponses((prev) => [
                        ...prev.filter((r) => r.question_id !== qId),
                        { question_id: qId, valeur: normalizePhoneNumber(value) },
                      ]);
                      setEditingLoopLabel(null);
                    }
                    if (e.key === 'Escape') setEditingLoopLabel(null);
                  }}
                  className="w-44 rounded border border-purple-400 bg-white px-2 py-1 text-sm text-purple-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                />
              ) : (
                <button
                  type="button"
                  className="max-w-full break-words rounded px-1 text-left font-medium text-purple-900 hover:bg-purple-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                  title="Modifier le libellé"
                  aria-label={`Modifier le libellé ${currentExpanded.iterationLabel}`}
                  onClick={() => setEditingLoopLabel({
                    instanceId: currentExpanded.instanceId,
                    groupId: currentLoopGroupId,
                    iterIndex: currentExpanded.iterationIndex,
                    value: currentExpanded.iterationLabel!,
                  })}
                >
                  {currentExpanded.iterationLabel}
                </button>
              )}
            </div>
          )}
          <p className={isChat ? 'text-sm font-medium text-blue-900' : 'text-lg font-semibold text-gray-900 leading-snug'}>
            {resolveTemplateText(currentExpanded.displayLabel, donneesExtraites, reponses, currentExpanded.iterationIndex)}
          </p>
          {currentQuestion.description && (
            <p className={isChat ? 'text-xs text-blue-600' : 'text-sm text-gray-500 -mt-2'}>
              {resolveTemplateText(currentQuestion.description, donneesExtraites, reponses, currentExpanded.iterationIndex)}
            </p>
          )}
          {currentQuestion.affichage === 'oui_non' && (
            <div className="flex gap-2">
              {['Oui', 'Non'].map((opt) => (
                <Button key={opt} size="sm" variant="outline" className="bg-white"
                  onClick={() => recordAnswer(currentExpanded.instanceId, opt === 'Oui')}>
                  {opt}
                </Button>
              ))}
            </div>
          )}

          {currentQuestion.affichage === 'remise_produits' && (
            <div className="space-y-3">
              {currentDiscountProducts.length > 0 ? (
                <div className="space-y-2">
                  {currentDiscountProducts.map((p) => {
                    const computedPrixRemise = (() => {
                      if (!p.prix_mensuel || !p.remise_valeur) return null;
                      if (p.remise_type === 'fixe') return p.prix_mensuel - p.remise_valeur;
                      if (p.remise_type === 'pourcentage') return p.prix_mensuel * (1 - p.remise_valeur / 100);
                      return null;
                    })();
                    const overrideValue = discountPrixOverrides[p.id];
                    const effectivePrix = overrideValue !== undefined && overrideValue !== ''
                      ? Number(overrideValue.replace(',', '.'))
                      : computedPrixRemise;
                    const remiseLabel = (() => {
                      if (!p.remise_valeur) return '';
                      if (p.remise_type === 'fixe') return `-${p.remise_valeur.toFixed(2).replace('.', ',')} €/mois`;
                      if (p.remise_type === 'pourcentage') return `-${p.remise_valeur}%`;
                      return '';
                    })();
                    const isEditing = editingDiscountFor === p.id;
                    return (
                      <div key={p.id} className="flex flex-col gap-2 rounded-lg border border-green-200 bg-white px-3 py-2">
                        <div className="flex items-center gap-3">
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium text-gray-800 truncate">{p.nom}</p>
                            {!(modeClientActif && spConfigModeClient?.masquer_prix_remises) && (
                              <p className="text-xs text-gray-500">
                                {formatPrixProduit(p)} → {effectivePrix != null && Number.isFinite(effectivePrix) ? `${effectivePrix.toFixed(2).replace('.', ',')} €/mois` : '—'}
                              </p>
                            )}
                          </div>
                          {!(modeClientActif && spConfigModeClient?.masquer_prix_remises) && (
                            <span className="text-xs font-medium text-green-700 bg-green-50 px-2 py-1 rounded-full">
                              {remiseLabel}
                            </span>
                          )}
                          {!(modeClientActif && spConfigModeClient?.masquer_bouton_modifier_prix) && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingDiscountFor((current) => current === p.id ? null : p.id);
                                if (overrideValue === undefined && computedPrixRemise != null) {
                                  setDiscountPrixOverrides((prev) => ({ ...prev, [p.id]: String(computedPrixRemise) }));
                                }
                              }}
                              className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-gray-200 text-gray-400 hover:text-gray-600 hover:border-gray-300 transition-colors"
                              aria-label={`Modifier le prix remisé de ${p.nom}`}
                              title={`Modifier le prix remisé de ${p.nom}`}
                            >
                              {isEditing ? <Check className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
                            </button>
                          )}
                        </div>
                        {isEditing && !(modeClientActif && spConfigModeClient?.masquer_bouton_modifier_prix) && (
                          <div className="flex items-center gap-2">
                            <label className="text-xs text-gray-500 shrink-0">Prix remisé (€ / mois)</label>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={overrideValue ?? (computedPrixRemise != null ? String(computedPrixRemise) : '')}
                              onChange={(e) => setDiscountPrixOverrides((prev) => ({ ...prev, [p.id]: e.target.value }))}
                              className="h-7 w-24 text-sm border border-gray-300 rounded px-2"
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                  <div className="flex gap-2">
                    <Button size="sm" className="bg-green-600 hover:bg-green-700" onClick={() => {
                      const priceMap: Record<string, string> = {};
                      currentDiscountProducts.forEach((p) => {
                        const computedPrixRemise = (() => {
                          if (!p.prix_mensuel || !p.remise_valeur) return null;
                          if (p.remise_type === 'fixe') return p.prix_mensuel - p.remise_valeur;
                          if (p.remise_type === 'pourcentage') return p.prix_mensuel * (1 - p.remise_valeur / 100);
                          return null;
                        })();
                        const overrideValue = discountPrixOverrides[p.id];
                        const effectivePrix = overrideValue !== undefined && overrideValue !== ''
                          ? Number(overrideValue.replace(',', '.'))
                          : computedPrixRemise;
                        if (effectivePrix != null && Number.isFinite(effectivePrix)) {
                          priceMap[p.nom] = String(effectivePrix);
                          priceMap[p.id] = String(effectivePrix);
                        }
                      });
                      recordAnswer(currentExpanded.instanceId, true, [{
                        question_id: 'prix_' + currentExpanded.instanceId,
                        valeur: JSON.stringify(priceMap),
                      }]);
                    }}>
                      Appliquer les remises
                    </Button>
                    <Button size="sm" variant="outline" className="bg-white" onClick={() => recordAnswer(currentExpanded.instanceId, false)}>
                      Ne pas appliquer
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <p className="text-sm text-gray-500">Aucun produit sélectionné n’est éligible à une remise.</p>
                  <Button size="sm" variant="outline" className="bg-white" onClick={() => recordAnswer(currentExpanded.instanceId, false)}>
                    Continuer
                  </Button>
                </div>
              )}
            </div>
          )}

          {(currentQuestion.affichage === 'boutons_choix_unique' || currentQuestion.affichage === 'choix_liste_manuelle') && (
            <div className="space-y-2">
              {currentCatalogueOptions.length > 0 ? (
                <div className="grid grid-cols-2 gap-2">
                  {currentCatalogueOptions.map((p) => {
                    const prix = formatPrixProduit(p);
                    const fas = p.prix_installation != null ? `FAS: ${p.prix_installation.toFixed(2).replace('.', ',')} €` : null;
                    const detail = extractDetailProduit(p.description);
                    const isPending = pendingCatalogueSelection?.product.nom === p.nom
                      && pendingCatalogueSelection?.instanceId === currentExpanded.instanceId;
                    return (
                      <button key={p.nom} type="button"
                        onClick={() => setPendingCatalogueSelection({
                          instanceId: currentExpanded.instanceId,
                          product: p,
                          fasValue: p.prix_installation != null ? p.prix_installation.toString() : '0',
                          prixValue: getProduitPrixValue(p),
                          quantityValue: '1',
                          prixEditing: false,
                          selectedOptions: [],
                          optionQuantityValues: {},
                        })}
                        className={`text-left px-3 py-2 rounded-md border transition-colors ${
                          isPending ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-700 border-gray-300 hover:border-blue-400'
                        }`}
                      >
                        <div className="text-sm font-medium">{p.nom}</div>
                        {!(modeClientActif && spConfigModeClient?.masquer_prix_produits) && (prix || fas) && (
                          <div className={`text-xs mt-0.5 ${isPending ? 'text-blue-100' : 'text-gray-400'}`}>
                            {[prix, fas].filter(Boolean).join(' · ')}
                          </div>
                        )}
                        {detail && (
                          <div className={`text-[11px] italic mt-0.5 ${isPending ? 'text-blue-100' : 'text-gray-400'}`}>
                            {detail}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {(currentQuestion.options_manuelles?.length
                    ? currentQuestion.options_manuelles
                    : isCatalogueQuestion ? [] : fournisseurs
                  ).map((opt) => (
                    <Button key={opt} size="sm" variant="outline" className="bg-white"
                      onClick={() => recordAnswer(currentExpanded.instanceId, opt)}>
                      {opt}
                    </Button>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {currentQuestion.options_libres && (
                  <button
                    type="button"
                    onClick={() => setPendingFreeEntry({
                      instanceId: currentExpanded.instanceId,
                      draft: buildDefaultFreeEntryDraft(currentCatalogueOptions),
                    })}
                    className={`text-left px-3 py-2 rounded-md border border-dashed transition-colors ${
                      pendingFreeEntry?.instanceId === currentExpanded.instanceId
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white text-blue-700 border-blue-300 hover:border-blue-500'
                    }`}
                  >
                    <div className="text-sm font-medium">{FREE_ENTRY_LABEL}</div>
                  </button>
                )}
                {isCatalogueQuestion && (
                  <button
                    type="button"
                    onClick={() => openQuickCreateForQuestion('')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-dashed border-blue-300 bg-blue-50/60 text-sm font-semibold text-blue-700 hover:bg-blue-100 hover:border-blue-400 transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                    Créer un produit
                  </button>
                )}
              </div>
            </div>
          )}

          {currentQuestion.affichage === 'liste_deroulante' && (
            <div className="space-y-2">
              {(currentCatalogueOptions.length > 0 || isCatalogueQuestion) && (
                <div className="flex items-center gap-2">
                  {currentCatalogueOptions.length > 0 && (
                    <input
                      type="search"
                      value={catalogueSearch}
                      onChange={(e) => setCatalogueSearch(e.target.value)}
                      placeholder="Rechercher un produit (min. 2 caractères)..."
                      className="h-8 flex-1 text-sm border border-gray-300 rounded px-2 bg-white"
                    />
                  )}
                  {isCatalogueQuestion && (
                    <button
                      type="button"
                      onClick={() => openQuickCreateForQuestion(catalogueSearch.trim())}
                      className="shrink-0 inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50/70 px-2.5 h-8 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Créer un produit
                    </button>
                  )}
                </div>
              )}
              {currentCatalogueOptions.length > 0 && catalogueSearch.trim().length < 2 ? (
                <p className="text-sm text-gray-500">Saisissez au moins 2 caractères pour afficher les produits</p>
              ) : currentCatalogueOptions.length > 0 ? (
                <div className="max-h-48 overflow-y-auto rounded border border-gray-200 divide-y divide-gray-100">
                  {filteredCatalogueOptions.length === 0 ? (
                    <div className="px-3 py-2 flex items-center justify-between gap-2 text-sm text-gray-400">
                      <span>Aucun produit trouvé</span>
                      {isCatalogueQuestion && (
                        <button
                          type="button"
                          onClick={() => openQuickCreateForQuestion(catalogueSearch.trim())}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Créer « {catalogueSearch.trim()} »
                        </button>
                      )}
                    </div>
                  ) : (
                    filteredCatalogueOptions.map((p) => {
                      const prix = !(modeClientActif && spConfigModeClient?.masquer_prix_produits) ? formatPrixProduit(p) : null;
                      const fas = !(modeClientActif && spConfigModeClient?.masquer_prix_produits) && p.prix_installation != null ? `FAS: ${p.prix_installation.toFixed(2).replace('.', ',')} €` : null;
                      const detail = extractDetailProduit(p.description);
                      const isPending = pendingCatalogueSelection?.product.nom === p.nom
                        && pendingCatalogueSelection?.instanceId === currentExpanded.instanceId;
                      return (
                        <button
                          key={p.nom}
                          type="button"
                          onClick={() => setPendingCatalogueSelection({
                            instanceId: currentExpanded.instanceId,
                            product: p,
                            fasValue: p.prix_installation != null ? p.prix_installation.toString() : '0',
                            prixValue: getProduitPrixValue(p),
                            quantityValue: '1',
                            prixEditing: false,
                            selectedOptions: [],
                            optionQuantityValues: {},
                          })}
                          className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm transition-colors ${
                            isPending ? 'bg-blue-50 text-blue-700' : 'hover:bg-gray-50 text-gray-800'
                          }`}
                        >
                          <span className="min-w-0">
                            <span className="block truncate font-medium">{p.nom}</span>
                            {(prix || fas) && (
                              <span className="block truncate text-xs text-gray-400">{[prix, fas].filter(Boolean).join(' · ')}</span>
                            )}
                            {detail && (
                              <span className="block truncate text-[11px] italic text-gray-400">{detail}</span>
                            )}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              ) : !isCatalogueQuestion ? (
                <select
                  value={(() => {
                    if (pendingFreeEntry?.instanceId === currentExpanded.instanceId) return FREE_ENTRY_MARKER;
                    return '';
                  })()}
                  onChange={(e) => {
                    if (!e.target.value) return;
                    if (e.target.value === FREE_ENTRY_MARKER) {
                      setPendingFreeEntry({
                        instanceId: currentExpanded.instanceId,
                        draft: buildDefaultFreeEntryDraft(currentCatalogueOptions),
                      });
                      return;
                    }
                    recordAnswer(currentExpanded.instanceId, e.target.value);
                  }}
                  className="h-8 text-sm border border-gray-300 rounded px-2 flex-1 bg-white">
                  <option value="">Sélectionnez...</option>
                  {(currentQuestion.options_manuelles ?? (isCatalogueQuestion ? [] : fournisseurs)).map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                  {currentQuestion.options_libres && (
                    <option value={FREE_ENTRY_MARKER}>{FREE_ENTRY_LABEL}</option>
                  )}
                </select>
              ) : (
                <p className="text-sm text-gray-400 italic">Aucun produit dans le catalogue pour cette question.</p>
              )}
              {currentCatalogueOptions.length > 0 && currentQuestion.options_libres && (
                <label className="flex items-center gap-2 text-sm font-medium text-blue-800 cursor-pointer px-1">
                  <input
                    type="checkbox"
                    checked={pendingFreeEntry?.instanceId === currentExpanded.instanceId}
                    onChange={(e) => setPendingFreeEntry(e.target.checked ? {
                      instanceId: currentExpanded.instanceId,
                      draft: buildDefaultFreeEntryDraft(currentCatalogueOptions),
                    } : null)}
                  />
                  {FREE_ENTRY_LABEL} (saisie libre)
                </label>
              )}
            </div>
          )}

          {currentQuestion.affichage === 'boutons_choix_multiple' && (() => {
            const draftVal = getDraftReponseValue(reponses, currentExpanded.instanceId);
            const initialArr = Array.isArray(draftVal) ? draftVal.map(String) : undefined;
            const createdForQuestion = createdProductsByQuestion[currentExpanded.instanceId] ?? [];
            return currentCatalogueOptions.length > 0 || isCatalogueQuestion ? (
              <CatalogueMultipleChoiceInput
                key={currentExpanded.instanceId}
                products={currentCatalogueOptions}
                catalogue={catalogue}
                allowFreeEntry={!!currentQuestion.options_libres}
                hidePrice={modeClientActif && (spConfigModeClient?.masquer_prix_produits ?? true)}
                hidePrixEditing={modeClientActif && (spConfigModeClient?.masquer_bouton_modifier_prix ?? true)}
                hideCategorie={modeClientActif && (spConfigModeClient?.masquer_categorie_saisie_libre ?? false)}
                initialSelectedNames={initialArr}
                initialReponses={reponses}
                instanceId={currentExpanded.instanceId}
                onOpenCreateProduct={isCatalogueQuestion ? openQuickCreateForQuestion : undefined}
                createdProducts={createdForQuestion}
                onSubmit={(selectedNames, extraReponses) => {
                  const nextExtras = (extraReponses ?? []).map((r) => {
                    if (r.question_id === '__fas_placeholder__') {
                      return { ...r, question_id: 'fas_' + currentExpanded.instanceId };
                    }
                    if (r.question_id === '__prix_placeholder__') {
                      return { ...r, question_id: 'prix_' + currentExpanded.instanceId };
                    }
                    if (r.question_id === '__quantite_placeholder__') {
                      return { ...r, question_id: 'quantite_' + currentExpanded.instanceId };
                    }
                    if (r.question_id === '__options_placeholder__') {
                      return { ...r, question_id: 'options_' + currentExpanded.instanceId };
                    }
                    if (r.question_id === '__option_quantities_placeholder__') {
                      return { ...r, question_id: 'quantite_options_' + currentExpanded.instanceId };
                    }
                    if (r.question_id === '__libre_placeholder__') {
                      return { ...r, question_id: 'libre_' + currentExpanded.instanceId };
                    }
                    return r;
                  });
                  recordAnswer(currentExpanded.instanceId, selectedNames, nextExtras);
                }}
              />
            ) : (
              <MultipleChoiceInput
                key={currentExpanded.instanceId}
                options={currentQuestion.options_manuelles ?? (isCatalogueQuestion ? [] : fournisseurs)}
                initialSelected={initialArr}
                onSubmit={(selected) => recordAnswer(currentExpanded.instanceId, selected)}
              />
            );
          })()}

          {currentQuestion.affichage === 'liste_deroulante_choix_multiple' && (() => {
            const draftVal = getDraftReponseValue(reponses, currentExpanded.instanceId);
            const initialArr = Array.isArray(draftVal) ? draftVal.map(String) : undefined;
            const createdForQuestion = createdProductsByQuestion[currentExpanded.instanceId] ?? [];
            return currentCatalogueOptions.length > 0 || isCatalogueQuestion ? (
              <CatalogueMultipleChoiceInput
                key={currentExpanded.instanceId}
                products={currentCatalogueOptions}
                catalogue={catalogue}
                display="select"
                allowFreeEntry={!!currentQuestion.options_libres}
                hidePrice={modeClientActif && (spConfigModeClient?.masquer_prix_produits ?? true)}
                hidePrixEditing={modeClientActif && (spConfigModeClient?.masquer_bouton_modifier_prix ?? true)}
                hideCategorie={modeClientActif && (spConfigModeClient?.masquer_categorie_saisie_libre ?? false)}
                initialSelectedNames={initialArr}
                initialReponses={reponses}
                instanceId={currentExpanded.instanceId}
                onOpenCreateProduct={isCatalogueQuestion ? openQuickCreateForQuestion : undefined}
                createdProducts={createdForQuestion}
                onSubmit={(selectedNames, extraReponses) => {
                  const nextExtras = (extraReponses ?? []).map((r) => {
                    if (r.question_id === '__fas_placeholder__') {
                      return { ...r, question_id: 'fas_' + currentExpanded.instanceId };
                    }
                    if (r.question_id === '__prix_placeholder__') {
                      return { ...r, question_id: 'prix_' + currentExpanded.instanceId };
                    }
                    if (r.question_id === '__quantite_placeholder__') {
                      return { ...r, question_id: 'quantite_' + currentExpanded.instanceId };
                    }
                    if (r.question_id === '__options_placeholder__') {
                      return { ...r, question_id: 'options_' + currentExpanded.instanceId };
                    }
                    if (r.question_id === '__option_quantities_placeholder__') {
                      return { ...r, question_id: 'quantite_options_' + currentExpanded.instanceId };
                    }
                    if (r.question_id === '__libre_placeholder__') {
                      return { ...r, question_id: 'libre_' + currentExpanded.instanceId };
                    }
                    return r;
                  });
                  recordAnswer(currentExpanded.instanceId, selectedNames, nextExtras);
                }}
              />
            ) : (
              <MultipleSelectInput
                key={currentExpanded.instanceId}
                options={currentQuestion.options_manuelles ?? (isCatalogueQuestion ? [] : fournisseurs)}
                initialSelected={initialArr}
                onSubmit={(selected) => recordAnswer(currentExpanded.instanceId, selected)}
              />
            );
          })()}

          {currentQuestion.affichage === 'date' && (
            <div className="flex gap-2">
              <input
                value={inputValue}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                  const v = e.target.value;
                  setInputValue(v);
                  setReponses((prev) => setDraftReponseValue(prev, currentExpanded.instanceId, v));
                }}
                type="date"
                className="h-8 text-sm border border-gray-300 rounded px-2"
              />
              <Button size="sm" onClick={() => { if (inputValue.trim()) { recordAnswer(currentExpanded.instanceId, inputValue.trim()); setInputValue(''); } }}>
                Valider
              </Button>
            </div>
          )}

          {(currentQuestion.affichage === 'texte_court' || currentQuestion.affichage === 'nombre') && (
            <div className="space-y-3">
              {currentQuestion.affichage === 'nombre' && resiliationEstimation && (
                <div className="space-y-2">
                  {(() => {
                    const groupedCalculation = hasGroupedResiliationCalculation(resiliationEstimation);
                    const groupedCount = resiliationEstimation.groupes_calcul.filter((group) => group.sous_total !== null).length;
                    const remainingMonthsLabel = formatResiliationRemainingMonths(
                      resiliationEstimation.mois_restants,
                      resiliationEstimation.mois_restants_avant_preavis,
                      resiliationEstimation.preavis_mois,
                    );
                    return (
                      <>
                  {currentQuestion.nombre_config?.afficher_estimation !== false && !(modeClientActif && spConfigModeClient?.masquer_estimation_resiliation) && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1">
                          <p className="text-xs font-semibold text-amber-800">Estimation indemnité de résiliation</p>
                          <p className="text-lg font-semibold text-amber-950">
                            {resiliationEstimation.montant_retenu !== null
                              ? formatResiliationMoney(resiliationEstimation.montant_retenu)
                              : 'Aucune estimation disponible'}
                          </p>
                          <p className="text-xs text-amber-700">{resiliationEstimation.calcul_resume}</p>
                        </div>
                        <span className={`text-xs px-2 py-1 rounded-full border ${getResiliationFiabiliteClasses(resiliationEstimation.fiabilite)}`}>
                          Fiabilité {resiliationEstimation.fiabilite}
                        </span>
                      </div>

                      <div className="grid gap-2 md:grid-cols-3">
                        <div className="rounded-md bg-white/80 border border-amber-100 px-3 py-2">
                          <p className="text-[11px] font-medium uppercase tracking-wide text-amber-700">Source retenue</p>
                          <p className="text-sm text-gray-800 mt-1">{resiliationEstimation.source_retenue_label}</p>
                        </div>
                        <div className="rounded-md bg-white/80 border border-amber-100 px-3 py-2">
                          <p className="text-[11px] font-medium uppercase tracking-wide text-amber-700">Date de référence</p>
                          <p className="text-sm text-gray-800 mt-1">{resiliationEstimation.date_reference}</p>
                        </div>
                        <div className="rounded-md bg-white/80 border border-amber-100 px-3 py-2">
                          <p className="text-[11px] font-medium uppercase tracking-wide text-amber-700">Préavis retenu</p>
                          <p className="text-sm text-gray-800 mt-1">{resiliationEstimation.preavis_mois} mois</p>
                        </div>
                      </div>
                      {remainingMonthsLabel && (
                        <div className="rounded-md bg-white/80 border border-amber-100 px-3 py-2">
                          <p className="text-[11px] font-medium uppercase tracking-wide text-amber-700">Mois restants retenus</p>
                          <p className="text-sm text-gray-800 mt-1">{remainingMonthsLabel}</p>
                        </div>
                      )}

                      <div className="space-y-1 text-xs text-amber-800">
                        <p>{resiliationEstimation.explication_fiabilite}</p>
                        {groupedCalculation && groupedCount > 0 && (
                          <p>
                            Calcul retenu: somme de {groupedCount} groupe{groupedCount > 1 ? 's' : ''} engagé{groupedCount > 1 ? 's' : ''} avec leur propre base mensuelle et leurs mois restants.
                          </p>
                        )}
                        {resiliationEstimation.composants
                          .filter((component) => component.id !== 'total' && component.inclus && component.disponible)
                          .slice(0, 3)
                          .map((component) => (
                            <p key={component.id}>
                              {component.label}: {component.formule ?? formatResiliationMoney(component.montant)}
                              {component.formule && component.montant !== null ? ` = ${formatResiliationMoney(component.montant)}` : ''}
                            </p>
                          ))}
                      </div>
                    </div>
                  )}

                  {currentQuestion.nombre_config?.afficher_detail_calcul && !(modeClientActif && spConfigModeClient?.masquer_estimation_resiliation) && (
                    <details className="rounded-lg border border-gray-200 bg-white p-3 group">
                      <summary className="cursor-pointer list-none flex items-center justify-between gap-3">
                        <div>
                          <p className="text-sm font-semibold text-gray-800">Détail du calcul</p>
                          <p className="text-xs text-gray-500 mt-0.5">
                            Décomposition, hypothèses, preuves SA et groupes d&apos;engagement
                          </p>
                        </div>
                        <span className="text-xs text-blue-600 group-open:hidden">Afficher</span>
                        <span className="text-xs text-blue-600 hidden group-open:inline">Masquer</span>
                      </summary>

                      <div className="mt-4 space-y-4">
                        <div className="rounded-lg border border-gray-100 bg-gray-50 p-3">
                          <p className="text-xs font-semibold text-gray-700">Décomposition du montant</p>
                          <div className="mt-2 space-y-2">
                            {resiliationEstimation.composants
                              .filter((component) => component.inclus)
                              .map((component) => (
                                <div key={component.id} className="flex items-start justify-between gap-3 text-xs">
                                  <div className="min-w-0">
                                    <p className="font-medium text-gray-800">{component.label}</p>
                                    {component.formule && (
                                      <p className="text-gray-500 mt-0.5">{component.formule}</p>
                                    )}
                                    {!component.disponible && component.id !== 'total' && (
                                      <p className="text-gray-400 mt-0.5">Non trouvé dans la SA</p>
                                    )}
                                  </div>
                                  <span className="shrink-0 font-medium text-gray-800">
                                    {formatResiliationMoney(component.montant)}
                                  </span>
                                </div>
                              ))}
                          </div>
                        </div>

                        {resiliationEstimation.hypotheses.length > 0 && (
                          <div className="rounded-lg border border-gray-100 bg-white p-3">
                            <p className="text-xs font-semibold text-gray-700">Hypothèses retenues</p>
                            <div className="mt-2 grid gap-2 md:grid-cols-2">
                              {resiliationEstimation.hypotheses.map((hypothese) => (
                                <div key={`${hypothese.label}-${hypothese.valeur}`} className="rounded-md border border-gray-100 bg-gray-50 px-3 py-2">
                                  <p className="text-[11px] uppercase tracking-wide text-gray-500">{hypothese.label}</p>
                                  <p className="text-xs text-gray-800 mt-1">{hypothese.valeur}</p>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {resiliationEstimation.groupes_calcul.length > 0 && (
                          <div className="rounded-lg border border-gray-100 bg-white p-3">
                            <p className="text-xs font-semibold text-gray-700">Groupes de calcul</p>
                            {groupedCalculation && (
                              <p className="text-xs text-gray-500 mt-1">
                                Chaque groupe applique sa propre mensualité SA et ses propres mois restants, puis les sous-totaux sont additionnés.
                              </p>
                            )}
                            <div className="mt-2 space-y-3">
                              {resiliationEstimation.groupes_calcul.map((groupe) => {
                                const groupRemainingMonthsLabel = formatResiliationRemainingMonths(
                                  groupe.mois_restants,
                                  groupe.mois_avant_preavis,
                                  resiliationEstimation.preavis_mois,
                                );

                                return (
                                  <div key={groupe.id} className="rounded-md border border-gray-100 bg-gray-50 px-3 py-3">
                                    <div className="flex items-start justify-between gap-3">
                                      <div className="min-w-0">
                                        <p className="text-sm font-medium text-gray-800">{groupe.libelle}</p>
                                        <p className="text-xs text-gray-500 mt-1">{groupe.methode}</p>
                                      </div>
                                      {groupe.sous_total !== null && (
                                        <span className="text-xs font-semibold text-gray-800 whitespace-nowrap">
                                          {formatResiliationMoney(groupe.sous_total)}
                                        </span>
                                      )}
                                    </div>
                                    <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-gray-600">
                                      {groupRemainingMonthsLabel && (
                                        <span className="rounded-full border border-gray-200 bg-white px-2 py-1">
                                          {groupRemainingMonthsLabel}
                                        </span>
                                      )}
                                      {groupe.base_mensuelle !== null && (
                                        <span className="rounded-full border border-gray-200 bg-white px-2 py-1">
                                          Base {formatResiliationMoney(groupe.base_mensuelle)} / mois
                                        </span>
                                      )}
                                    </div>
                                    {groupe.preuves.length > 0 && (
                                      <div className="mt-3 space-y-2">
                                        {groupe.preuves.map((preuve) => (
                                          <div key={preuve.id} className="rounded-md border border-white bg-white px-3 py-2">
                                            <p className="text-xs font-medium text-gray-800">{preuve.label}</p>
                                            <p className="text-xs text-gray-700 mt-1">{preuve.valeur}</p>
                                            {preuve.contexte && (
                                              <p className="text-[11px] text-gray-500 mt-1">{preuve.contexte}</p>
                                            )}
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {resiliationEstimation.preuves.length > 0 && (
                          <div className="rounded-lg border border-gray-100 bg-white p-3">
                            <p className="text-xs font-semibold text-gray-700">Preuves trouvées dans la SA</p>
                            <div className="mt-2 grid gap-2 md:grid-cols-2">
                              {resiliationEstimation.preuves.map((preuve) => (
                                <div key={preuve.id} className="rounded-md border border-gray-100 bg-gray-50 px-3 py-2">
                                  <p className="text-xs font-medium text-gray-800">{preuve.label}</p>
                                  <p className="text-xs text-gray-700 mt-1">{preuve.valeur}</p>
                                  {preuve.contexte && (
                                    <p className="text-[11px] text-gray-500 mt-1">{preuve.contexte}</p>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {resiliationEstimation.motifs_manquants.length > 0 && (
                          <div className="rounded-lg border border-red-100 bg-red-50 p-3">
                            <p className="text-xs font-semibold text-red-700">Informations manquantes</p>
                            <ul className="text-xs text-red-700 mt-2 space-y-1">
                              {resiliationEstimation.motifs_manquants.map((detail) => (
                                <li key={detail}>- {detail}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    </details>
                  )}
                      </>
                    );
                  })()}
                </div>
              )}

              <div className="flex gap-2">
                <input
                  value={inputValue}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                    const v = e.target.value;
                    setInputValue(v);
                    setReponses((prev) => {
                      let next = setDraftReponseValue(prev, currentExpanded.instanceId, v);
                      if (
                        currentQuestion.affichage === 'nombre' &&
                        currentQuestion.nombre_config?.suggestion_source === 'indemnite_resiliation'
                      ) {
                        const num = Number(v) || 0;
                        next = next.filter((r) => r.question_id !== 'sp_total_indemnites');
                        if (v.trim() !== '' && num > 0) {
                          next = [...next, { question_id: 'sp_total_indemnites', valeur: String(num) }];
                        }
                      }
                      return next;
                    });
                  }}
                  placeholder={currentQuestion.affichage === 'nombre' && resiliationEstimation?.montant_retenu != null ? String(resiliationEstimation.montant_retenu) : 'Votre réponse...'}
                  type={currentQuestion.affichage === 'nombre' ? 'number' : 'text'}
                  className="h-8 text-sm border border-gray-300 rounded px-2 flex-1"
                  onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
                    if (e.key === 'Enter' && inputValue.trim()) {
                      const val = inputValue.trim();
                      const extras =
                        currentQuestion.affichage === 'nombre' &&
                        currentQuestion.nombre_config?.suggestion_source === 'indemnite_resiliation'
                          ? [{ question_id: 'sp_total_indemnites', valeur: val }]
                          : undefined;
                      recordAnswer(currentExpanded.instanceId, val, extras);
                      setInputValue('');
                    }
                  }}
                />
                <Button
                  size="sm"
                  onClick={() => {
                    if (inputValue.trim()) {
                      const val = inputValue.trim();
                      const extras =
                        currentQuestion.affichage === 'nombre' &&
                        currentQuestion.nombre_config?.suggestion_source === 'indemnite_resiliation'
                          ? [{ question_id: 'sp_total_indemnites', valeur: val }]
                          : undefined;
                      recordAnswer(currentExpanded.instanceId, val, extras);
                      setInputValue('');
                    }
                  }}
                >
                  Valider
                </Button>
              </div>
            </div>
          )}

          {currentQuestion.affichage === 'texte_long' && (
            <div className="space-y-2">
              <textarea
                value={inputValue}
                onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => {
                  const v = e.target.value;
                  setInputValue(v);
                  setReponses((prev) => setDraftReponseValue(prev, currentExpanded.instanceId, v));
                }}
                placeholder="Votre réponse..."
                rows={3}
                className="text-sm border border-gray-300 rounded px-2 py-1 w-full"
              />
              <Button size="sm" onClick={() => { if (inputValue.trim()) { recordAnswer(currentExpanded.instanceId, inputValue.trim()); setInputValue(''); } }}>
                Valider
              </Button>
            </div>
          )}

          {currentQuestion.affichage === 'marge' && !autoModeMarge && (() => {
            // 1. Priorité : config template "duree_depends_question" → lit la réponse à la question SP choisie.
            // 2. Fallback compat : ancienne détection via conséquence renseigner_variable=sp_duree_mois.
            // 3. Sinon : override local (initialisé sur duree_mois_par_defaut du template).
            let dureeQuestionId: string | undefined;
            if (spConfigLoyer?.duree_depends_question && spConfigLoyer.duree_question_id) {
              dureeQuestionId = spConfigLoyer.duree_question_id;
            } else {
              const dureeQuestion = questions.find((q) =>
                q.consequences?.some(
                  (c) => c.type === 'renseigner_variable' && c.variable_cible === 'sp_duree_mois'
                )
              );
              dureeQuestionId = dureeQuestion?.id;
            }
            const dureeRep = dureeQuestionId
              ? reponses.find(
                  (r) =>
                    r.question_id === dureeQuestionId ||
                    r.question_id.startsWith(`${dureeQuestionId}__iter_`),
                )
              : undefined;
            let dureeFromReponse = 0;
            if (dureeRep) {
              const raw = Array.isArray(dureeRep.valeur) ? dureeRep.valeur[0] : dureeRep.valeur;
              const match = String(raw ?? '').match(/-?\d+(?:[.,]\d+)?/);
              const parsed = match ? Number(match[0].replace(',', '.')) : NaN;
              if (Number.isFinite(parsed) && parsed > 0) dureeFromReponse = parsed;
            }
            const dureeMois = dureeFromReponse || margeDureeMoisOverride;

            const margeNum = Number(inputValue) || 0;
            // Calcule la base loyer en excluant la marge déjà enregistrée (on utilise la saisie courante)
            const reponsesSansMarge = reponses.filter((r) => r.question_id !== 'sp_marge_calculee');
            const baseSummary = calculateCartSummary(
              reponsesSansMarge,
              questions,
              catalogue,
              donneesExtraites,
              spConfigLoyer,
              spConfigMoisOfferts,
              spPreferencesProduits,
            );
            const configLoyer = spConfigLoyer ?? DEFAULT_CONFIG_LOYER;
            const baremeFinancement = resolveBaremeFinancement(configLoyer.baremes);
            const moisOfferts = resolveMoisOfferts(configLoyer.baremes, dureeMois, reponses, donneesExtraites, catalogue, { panier: baseSummary.lines });
            const remisePourCalculLoyer = baseSummary.abonnements.totalMensuel * moisOfferts;
            const baseCalculLoyer = calculerBaseLoyer({
              materiel: baseSummary.materiel,
              cadeaux: baseSummary.cadeaux,
              installations: baseSummary.installations,
              fas: baseSummary.fas,
              autres_ponctuels: baseSummary.autresPonctuels,
              mois_offerts: remisePourCalculLoyer,
              indemnites: baseSummary.indemnites,
              marge: margeNum,
              annee_lissee: calculerMontantAnneeLissee(baseSummary.abonnements.totalMensuel, configLoyer.multiplicateur_annee_lissee),
            }, configLoyer);
            const loyer = baremeFinancement ? calculerLoyer(baremeFinancement, baseCalculLoyer, dureeMois, undefined, configLoyer.formule, moisOfferts) : null;
            const remiseMoisOffert = configLoyer.mois_offerts_actifs === false ||
              configLoyer.composantes_base?.mois_offerts === false ? 0 : remisePourCalculLoyer;
            const baseLoyer = baseCalculLoyer;

            return (
              <div className="space-y-3">
                {/* Champ Marge */}
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    step="1"
                    value={inputValue}
                    onChange={(e) => {
                      const v = e.target.value;
                      setInputValue(v);
                      const nextMargeNum = Number(v) || 0;
                      const nextBaseLoyer = calculerBaseLoyer({
                        materiel: baseSummary.materiel,
                        cadeaux: baseSummary.cadeaux,
                        installations: baseSummary.installations,
                        fas: baseSummary.fas,
                        autres_ponctuels: baseSummary.autresPonctuels,
                        mois_offerts: remisePourCalculLoyer,
                        indemnites: baseSummary.indemnites,
                        marge: nextMargeNum,
                        annee_lissee: calculerMontantAnneeLissee(baseSummary.abonnements.totalMensuel, configLoyer.multiplicateur_annee_lissee),
                      }, configLoyer);
                      const nextLoyer = baremeFinancement
                        ? calculerLoyer(baremeFinancement, nextBaseLoyer, dureeMois, undefined, configLoyer.formule, moisOfferts)
                        : null;
                      setReponses((prev) => {
                        const filtered = setDraftReponseValue(prev, currentExpanded.instanceId, v).filter(
                          (r) =>
                            r.question_id !== 'sp_marge_calculee' &&
                            r.question_id !== 'sp_loyer_mensuel_calculee' &&
                            r.question_id !== 'sp_loyer_trimestriel_calculee',
                        );
                        if (v.trim() === '') return filtered;
                        const extras: SpQuestionReponse[] = [
                          { question_id: 'sp_marge_calculee', valeur: v === '-' ? '-' : String(nextMargeNum) },
                        ];
                        if (nextLoyer) {
                          extras.push({ question_id: 'sp_loyer_mensuel_calculee', valeur: String(nextLoyer.loyer_mensuel) });
                          extras.push({ question_id: 'sp_loyer_trimestriel_calculee', valeur: String(nextLoyer.loyer_trimestriel) });
                        }
                        return [...filtered, ...extras];
                      });
                    }}
                    placeholder="Ex : 500"
                    className={`h-8 w-32 text-sm border rounded px-2 ${
                      margeNum < 0 ? 'border-red-300 text-red-600 font-semibold' : 'border-gray-300'
                    }`}
                  />
                  <span className="text-sm text-gray-500">€ de marge</span>
                </div>

                {/* Durée éditable si pas renseignée par une question */}
                {!dureeFromReponse && (
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-gray-500">Durée du contrat :</label>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={margeDureeMoisOverride}
                      onChange={(e) => setMargeDureeMoisOverride(Number(e.target.value) || 63)}
                      className="h-7 w-20 text-sm border border-gray-300 rounded px-2"
                    />
                    <span className="text-xs text-gray-500">mois</span>
                  </div>
                )}

                {/* Détail base loyer — masqué en mode client si masquer_details_marge */}
                {!(modeClientActif && spConfigModeClient?.masquer_details_marge) && (
                  <>
                    <div className="rounded-lg bg-gray-50 border border-gray-200 p-3 space-y-1 text-xs">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500 mb-1">
                        Base du calcul
                      </p>
                      <div className="flex items-center justify-between">
                        <span className="text-gray-600">Total ponctuel (matériel + FAS + installations + cadeaux)</span>
                        <span className="tabular-nums">{baseSummary.totalPonctuel.toFixed(2)} €</span>
                      </div>
                      {remiseMoisOffert > 0 && (
                        <div className="flex items-center justify-between">
                          <span className="text-gray-600">
                            Remise mois offert ({moisOfferts} × {baseSummary.abonnements.totalMensuel.toFixed(2)} €)
                          </span>
                          <span className="tabular-nums">{remiseMoisOffert.toFixed(2)} €</span>
                        </div>
                      )}
                      {baseSummary.indemnites > 0 && (
                        <div className="flex items-center justify-between">
                          <span className="text-gray-600">Indemnités de résiliation</span>
                          <span className="tabular-nums">{baseSummary.indemnites.toFixed(2)} €</span>
                        </div>
                      )}
                      <div className="flex items-center justify-between">
                        <span className="text-gray-600">Marge saisie</span>
                        <span className={`tabular-nums ${margeNum < 0 ? 'text-red-600 font-semibold' : ''}`}>
                          {margeNum.toFixed(2)} €
                        </span>
                      </div>
                      <div className="flex items-center justify-between pt-1 border-t border-gray-200 font-semibold text-gray-900">
                        <span>Base loyer</span>
                        <span className="tabular-nums">{baseLoyer.toFixed(2)} €</span>
                      </div>
                    </div>

                    {loyer ? (
                      <div className="rounded-lg bg-blue-50 border border-blue-100 p-3 space-y-1">
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-gray-600">
                            Loyer mensuel HT
                            <span className="block text-[10px] text-gray-400">
                              ({baseCalculLoyer.toFixed(2)} × {(loyer.taux_utilise * 100).toFixed(2)}%) / {configLoyer.formule?.diviseur ?? 3}
                            </span>
                          </span>
                          <span className="font-semibold text-blue-800">{loyer.loyer_mensuel.toFixed(2)} €</span>
                        </div>
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-gray-600">Loyer trimestriel HT</span>
                          <span className="font-semibold text-blue-800">{loyer.loyer_trimestriel.toFixed(2)} €</span>
                        </div>
                        <div className="flex gap-4 text-xs text-gray-500 pt-1 border-t border-blue-100">
                          <span>Durée : {loyer.duree_mois} mois</span>
                          <span>Trimestres : {loyer.trimestres}</span>
                          <span>Mois offerts : {loyer.mois_offerts}</span>
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-amber-600">
                        Aucun barème applicable pour {dureeMois} mois. Configurez-en un dans Paramètres → Calculer Loyer.
                      </p>
                    )}
                  </>
                )}

                <Button
                  size="sm"
                  onClick={() => {
                    const margeVal = inputValue || '0';
                    const extras: SpQuestionReponse[] = [
                      { question_id: 'sp_marge_calculee', valeur: margeVal },
                    ];
                    if (loyer) {
                      extras.push({ question_id: 'sp_loyer_mensuel_calculee', valeur: String(loyer.loyer_mensuel) });
                      extras.push({ question_id: 'sp_loyer_trimestriel_calculee', valeur: String(loyer.loyer_trimestriel) });
                    }
                    recordAnswer(currentExpanded.instanceId, margeVal, extras);
                    setInputValue('');
                  }}
                >
                  Valider
                </Button>
              </div>
            );
          })()}

          {currentQuestion.affichage === 'code_promo' && (() => {
            let dureeQuestionId: string | undefined;
            if (spConfigLoyer?.duree_depends_question && spConfigLoyer.duree_question_id) {
              dureeQuestionId = spConfigLoyer.duree_question_id;
            } else {
              const dureeQuestion = questions.find((q) =>
                q.consequences?.some((c) => c.type === 'renseigner_variable' && c.variable_cible === 'sp_duree_mois')
              );
              dureeQuestionId = dureeQuestion?.id;
            }
            const dureeRep = dureeQuestionId
              ? reponses.find((r) => r.question_id === dureeQuestionId)
              : undefined;
            let dureeFromReponse = 0;
            if (dureeRep) {
              const raw = Array.isArray(dureeRep.valeur) ? dureeRep.valeur[0] : dureeRep.valeur;
              const match = String(raw ?? '').match(/-?\d+(?:[.,]\d+)?/);
              const parsed = match ? Number(match[0].replace(',', '.')) : NaN;
              if (Number.isFinite(parsed) && parsed > 0) dureeFromReponse = parsed;
            }
            const dureeMois = dureeFromReponse || margeDureeMoisOverride;

            const applyPromo = (code: string) => {
              if (promoPopupLoading) return;
              if (autoModeMarge && spCodesPromoCible !== 'abonnements') {
                setPromoError('Ce code promo modifie la marge, calculée automatiquement pour ce template.');
                return;
              }
              const found = spCodesPromo.find((c) => c.nom.toLowerCase() === code.trim().toLowerCase());
              if (!found) { setPromoError('Code promo invalide'); return; }
              setPromoError('');
              const configLoyer = spConfigLoyer ?? DEFAULT_CONFIG_LOYER;

              let margeVal: string;
              let loyer: ReturnType<typeof calculerLoyer>;
              let abonnementsApresPromo: number;
              const extras: SpQuestionReponse[] = [
                // Détail du code promo (pour affichage panier + export comparatif)
                { question_id: 'sp_code_promo_nom', valeur: found.nom },
                { question_id: 'sp_code_promo_valeur', valeur: String(found.valeur) },
                { question_id: 'sp_code_promo_mode', valeur: spCodesPromoMode },
                { question_id: 'sp_code_promo_cible', valeur: spCodesPromoCible },
              ];

              if (spCodesPromoCible === 'abonnements') {
                // Cible "abonnements" : remise directe 1:1 € sur le total des abonnements,
                // la marge/le loyer ne sont pas modifiés.
                const existingRemiseRep = reponses.find((r) => r.question_id === 'sp_remise_abonnements_promo');
                const existingRemise = existingRemiseRep ? Number(existingRemiseRep.valeur) || 0 : 0;
                const newRemise = spCodesPromoMode === 'soustraction' ? existingRemise - found.valeur : existingRemise + found.valeur;
                margeVal = String(newRemise);
                const reponsesSansRemise = reponses.filter((r) => r.question_id !== 'sp_remise_abonnements_promo');
                const baseSummary = calculateCartSummary(reponsesSansRemise, questions, catalogue, donneesExtraites, spConfigLoyer, spConfigMoisOfferts, spPreferencesProduits);
                loyer = baseSummary.loyer;
                abonnementsApresPromo = baseSummary.abonnements.totalMensuel + newRemise;
                extras.push({ question_id: 'sp_remise_abonnements_promo', valeur: margeVal });
                extras.push({ question_id: 'sp_abonnements_avant_promo', valeur: String(baseSummary.abonnements.totalMensuel) });
                if (autoModeMarge) {
                  const avecPromo = calculateCartSummary(
                    [...reponsesSansRemise, { question_id: 'sp_remise_abonnements_promo', valeur: margeVal }],
                    questions, catalogue, donneesExtraites, spConfigLoyer, spConfigMoisOfferts, spPreferencesProduits,
                  );
                  loyer = avecPromo.loyer;
                  abonnementsApresPromo = avecPromo.abonnements.totalMensuel;
                }
              } else {
                // Cible "totalité" / "loyer" (même mécanisme) : la valeur passe par la marge,
                // puis par la formule du loyer.
                const existingMargeRep = reponses.find((r) => r.question_id === 'sp_marge_calculee');
                const existingMarge = existingMargeRep ? Number(existingMargeRep.valeur) || 0 : 0;
                const margeNum = spCodesPromoMode === 'soustraction' ? existingMarge - found.valeur : existingMarge + found.valeur;
                margeVal = String(margeNum);
                const reponsesSansPromo = reponses.filter((r) => r.question_id !== 'sp_marge_calculee');
                const baseSummary = calculateCartSummary(reponsesSansPromo, questions, catalogue, donneesExtraites, spConfigLoyer, spConfigMoisOfferts, spPreferencesProduits);
                const baremeFinancement = resolveBaremeFinancement(configLoyer.baremes);
                const moisOfferts = resolveMoisOfferts(configLoyer.baremes, dureeMois, reponses, donneesExtraites, catalogue, { panier: baseSummary.lines });
                const remisePourCalculLoyer = baseSummary.abonnements.totalMensuel * moisOfferts;
                const baseCalculLoyer = calculerBaseLoyer({
                  materiel: baseSummary.materiel,
                  cadeaux: baseSummary.cadeaux,
                  installations: baseSummary.installations,
                  fas: baseSummary.fas,
                  autres_ponctuels: baseSummary.autresPonctuels,
                  mois_offerts: remisePourCalculLoyer,
                  indemnites: baseSummary.indemnites,
                  marge: margeNum,
                  annee_lissee: calculerMontantAnneeLissee(baseSummary.abonnements.totalMensuel, configLoyer.multiplicateur_annee_lissee),
                }, configLoyer);
                loyer = baremeFinancement ? calculerLoyer(baremeFinancement, baseCalculLoyer, dureeMois, undefined, configLoyer.formule, moisOfferts) : null;
                abonnementsApresPromo = baseSummary.abonnements.totalMensuel;
                extras.push({ question_id: 'sp_marge_calculee', valeur: margeVal });
                extras.push({ question_id: 'sp_marge_avant_promo', valeur: String(existingMarge) });
              }

              if (loyer) {
                extras.push({ question_id: 'sp_loyer_mensuel_calculee', valeur: String(loyer.loyer_mensuel) });
                extras.push({ question_id: 'sp_loyer_trimestriel_calculee', valeur: String(loyer.loyer_trimestriel) });
              }
              // Loader ~4 s avant le popup de confirmation :
              //   0–2 s : « Analyse de vos réponses… »
              //   2–4 s : « Application du code promo… »
              if (promoPopupTimerRef.current) clearTimeout(promoPopupTimerRef.current);
              if (promoPopupStepTimerRef.current) clearTimeout(promoPopupStepTimerRef.current);
              setPromoLoaderStep(0);
              setPromoPopupLoading(true);
              promoPopupStepTimerRef.current = setTimeout(() => {
                promoPopupStepTimerRef.current = null;
                setPromoLoaderStep(1);
              }, 2000);
              promoPopupTimerRef.current = setTimeout(() => {
                promoPopupTimerRef.current = null;
                setPromoPopupLoading(false);
                setPromoLoaderStep(0);
                setPromoPopupData({
                  nom: found.nom,
                  valeur: found.valeur,
                  loyerMensuel: loyer?.loyer_mensuel ?? null,
                  totalMensuelFinal: loyer
                    ? resolveTotalMensuelFinal(abonnementsApresPromo, loyer.loyer_mensuel, configLoyer.mode_total_mensuel)
                    : null,
                  abonnementsTotalMensuel: abonnementsApresPromo,
                  margeVal,
                  extras,
                });
              }, 4000);
            };

            return (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <input
                    type={spCodesPromoMasquerSaisie ? 'password' : 'text'}
                    value={inputValue}
                    onChange={(e) => { setInputValue(e.target.value); setPromoError(''); }}
                    placeholder="Entrez votre code promo"
                    className={`h-8 text-sm border border-gray-300 rounded px-2 flex-1 font-mono${spCodesPromoMasquerSaisie ? '' : ' uppercase'}`}
                    onKeyDown={(e) => { if (e.key === 'Enter') applyPromo(inputValue); }}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={promoPopupLoading}
                    onClick={() => applyPromo(inputValue)}
                  >
                    Appliquer votre code promo
                  </Button>
                </div>
                {promoError && (
                  <p className="text-xs text-red-600">{promoError}</p>
                )}
              </div>
            );
          })()}

          {currentQuestion.affichage === 'adresse_complete' && (
            <div className="space-y-3">
              <ClientCoordonneesFields
                idPrefix={`sp-${currentExpanded.instanceId}`}
                value={{
                  raison_sociale: adresseEdit.societe ?? '',
                  nom: adresseEdit.nom ?? '',
                  prenom: adresseEdit.prenom ?? '',
                  fonction: adresseEdit.fonction ?? '',
                  email: adresseEdit.email ?? '',
                  mobile: adresseEdit.ligne_mobile ?? '',
                  fixe: adresseEdit.ligne_fixe ?? '',
                  adresse: adresseEdit.adresse,
                  code_postal: adresseEdit.code_postal,
                  ville: adresseEdit.ville,
                  siret: adresseEdit.siret ?? '',
                }}
                onChange={(key: keyof ClientEdit, value: string) => setAdresseEdit((previous) => {
                  const mapped = { raison_sociale: 'societe', mobile: 'ligne_mobile', fixe: 'ligne_fixe' } as const;
                  const target = key in mapped ? mapped[key as keyof typeof mapped] : key;
                  const next = { ...previous, [target]: value };
                  const updated = key === 'nom' || key === 'prenom'
                    ? { ...next, contact: [next.nom, next.prenom].filter(Boolean).join(' ') }
                    : next;
                  setReponses((prev) => setDraftReponseValue(prev, currentExpanded.instanceId, updated));
                  return updated;
                })}
              />
              <Button size="sm" disabled={!adresseEdit.adresse.trim() || !adresseEdit.code_postal.trim() || !adresseEdit.ville.trim()}
                onClick={() => { recordAnswer(currentExpanded.instanceId, { ...adresseEdit }); setAdresseEdit(EMPTY_ADRESSE); }}>
                Valider
              </Button>
            </div>
          )}


          {/* Zone de confirmation pour sélection catalogue (unique + liste_deroulante) */}
          {pendingCatalogueSelection?.instanceId === currentExpanded.instanceId && (
            <div className="mt-1 p-3 bg-white border border-blue-300 rounded-lg space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-medium text-gray-800">{pendingCatalogueSelection.product.nom}</span>
                <span className="text-xs text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">
                  Qté {getQuantityValue(pendingCatalogueSelection.quantityValue)}
                </span>
                {!(modeClientActif && spConfigModeClient?.masquer_prix_confirmation) && formatProduitPrixValue(pendingCatalogueSelection.prixValue, pendingCatalogueSelection.product) && (
                  <span className="text-xs text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">
                    Unitaire: {formatProduitPrixValue(pendingCatalogueSelection.prixValue, pendingCatalogueSelection.product)}
                  </span>
                )}
                {!(modeClientActif && spConfigModeClient?.masquer_prix_confirmation) && (
                  <span className="text-xs text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">
                    Total: {formatProduitTotalValue(
                      pendingCatalogueSelection.prixValue,
                      pendingCatalogueSelection.product,
                      pendingCatalogueSelection.quantityValue,
                    ) ?? '0,00 €'}
                  </span>
                )}
                {!(modeClientActif && spConfigModeClient?.masquer_prix_confirmation) && (
                  <span className="text-xs text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">
                    {shouldMultiplyFas(pendingCatalogueSelection.product)
                      ? formatProduitFasTotalValue(pendingCatalogueSelection.fasValue, pendingCatalogueSelection.quantityValue)
                      : formatProduitFasValue(pendingCatalogueSelection.fasValue)}
                  </span>
                )}
                {!(modeClientActif && spConfigModeClient?.masquer_bouton_modifier_prix) && (
                  <button
                    type="button"
                    onClick={() => setPendingCatalogueSelection((prev) => prev ? { ...prev, prixEditing: !prev.prixEditing } : null)}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-gray-200 text-gray-400 hover:text-gray-600 hover:border-gray-300 transition-colors"
                    aria-label="Modifier le prix et le FAS"
                    title="Modifier le prix et le FAS"
                  >
                    {pendingCatalogueSelection.prixEditing ? <Check className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs text-gray-600 shrink-0">Quantité :</label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={pendingCatalogueSelection.quantityValue}
                  onChange={(e) => {
                    const newQty = e.target.value;
                    setPendingCatalogueSelection((prev) => {
                      if (!prev) return null;
                      if (!prev.prixEditing) {
                        const resolved = resolvePrixPourQuantite(prev.product, Number(newQty) || 1);
                        const prixValue = prev.product.type_frequence === 'mensuel'
                          ? (resolved.prix_mensuel?.toString() ?? '')
                          : (resolved.prix_vente?.toString() ?? '');
                        const fasValue = resolved.prix_installation?.toString() ?? '0';
                        return { ...prev, quantityValue: newQty, prixValue, fasValue };
                      }
                      return { ...prev, quantityValue: newQty };
                    });
                  }}
                  className="h-7 w-20 text-sm border border-gray-300 rounded px-2"
                />
              </div>
              {(() => {
                const resolved = resolvePrixPourQuantite(
                  pendingCatalogueSelection.product,
                  Number(pendingCatalogueSelection.quantityValue) || 1,
                );
                return resolved.tranche_active && !pendingCatalogueSelection.prixEditing ? (
                  <p className="text-xs text-blue-600">
                    Prix appliqué selon tranche ({resolved.tranche_label})
                  </p>
                ) : null;
              })()}
              {pendingCatalogueSelection.prixEditing && !(modeClientActif && spConfigModeClient?.masquer_bouton_modifier_prix) && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-gray-600 shrink-0">{getProduitPrixLabel(pendingCatalogueSelection.product)} :</label>
                    <input
                      type="number" min="0" step="0.01"
                      value={pendingCatalogueSelection.prixValue}
                      onChange={(e) => setPendingCatalogueSelection((prev) => prev ? { ...prev, prixValue: e.target.value } : null)}
                      placeholder="0"
                      className="h-7 w-28 text-sm border border-gray-300 rounded px-2"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-gray-600 shrink-0">FAS (€) :</label>
                    <input
                      type="number" min="0" step="0.01"
                      value={pendingCatalogueSelection.fasValue}
                      onChange={(e) => setPendingCatalogueSelection((prev) => prev ? { ...prev, fasValue: e.target.value } : null)}
                      placeholder="0"
                      className="h-7 w-28 text-sm border border-gray-300 rounded px-2"
                    />
                  </div>
                </div>
              )}
              {(() => {
                const optionIds = pendingCatalogueSelection.product.options_produits_ids ?? [];
                if (optionIds.length === 0) return null;
                const optionProducts = optionIds
                  .map((oid) => catalogue.find((c) => c.id === oid))
                  .filter((c): c is CatalogueProduit => !!c);
                if (optionProducts.length === 0) return null;
                return (
                  <div className="space-y-2 rounded-md border border-gray-200 bg-gray-50/60 p-2">
                    <p className="text-xs font-medium text-gray-700">Options disponibles</p>
                    {optionProducts.map((opt) => {
                      const checked = pendingCatalogueSelection.selectedOptions.includes(opt.id);
                      const prix = !(modeClientActif && spConfigModeClient?.masquer_prix_produits)
                        ? formatPrixProduit(opt)
                        : null;
                      return (
                        <div key={opt.id} className="flex flex-wrap items-center gap-2 text-sm text-gray-700">
                          <label className="flex min-w-0 flex-1 items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => setPendingCatalogueSelection((prev) => prev ? {
                                ...prev,
                                selectedOptions: prev.selectedOptions.includes(opt.id)
                                  ? prev.selectedOptions.filter((x) => x !== opt.id)
                                  : [...prev.selectedOptions, opt.id],
                              } : null)}
                              className="h-4 w-4 shrink-0"
                            />
                            <span className="min-w-0 break-words">{opt.nom}</span>
                          </label>
                          {prix && <span className="text-xs text-gray-500">{prix}</span>}
                          {checked && (
                            <label className="flex items-center gap-1 text-xs text-gray-700">
                              Qté
                              <input type="number" min="1" step="1" aria-label={`Quantité de ${opt.nom}`}
                                value={pendingCatalogueSelection.optionQuantityValues[opt.id] ?? '1'}
                                onChange={(e) => setPendingCatalogueSelection((prev) => prev ? {
                                  ...prev,
                                  optionQuantityValues: { ...prev.optionQuantityValues, [opt.id]: e.target.value },
                                } : null)}
                                className="h-8 w-16 rounded border border-gray-300 bg-white px-2 text-sm text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                              />
                            </label>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
              <Button size="sm" onClick={() => {
                const fasVal = pendingCatalogueSelection.fasValue.trim();
                const prixVal = pendingCatalogueSelection.prixValue.trim();
                const quantiteVal = String(getQuantityValue(pendingCatalogueSelection.quantityValue));
                const quantite = getQuantityValue(pendingCatalogueSelection.quantityValue);
                const extras: SpQuestionReponse[] = [];
                if (fasVal) extras.push({
                  question_id: 'fas_' + pendingCatalogueSelection.instanceId,
                  valeur: String(
                    shouldMultiplyFas(pendingCatalogueSelection.product)
                      ? (Number(fasVal) || 0) * quantite
                      : (Number(fasVal) || 0)
                  ),
                });
                if (prixVal) extras.push({
                  question_id: 'prix_' + pendingCatalogueSelection.instanceId,
                  valeur: String((Number(prixVal) || 0) * quantite),
                });
                extras.push({
                  question_id: 'quantite_' + pendingCatalogueSelection.instanceId,
                  valeur: quantiteVal,
                });
                if (pendingCatalogueSelection.selectedOptions.length > 0) {
                  extras.push({
                    question_id: 'options_' + pendingCatalogueSelection.instanceId,
                    valeur: JSON.stringify(pendingCatalogueSelection.selectedOptions),
                  });
                  extras.push({
                    question_id: 'quantite_options_' + pendingCatalogueSelection.instanceId,
                    valeur: JSON.stringify(Object.fromEntries(pendingCatalogueSelection.selectedOptions.map((id) => [
                      id, String(getQuantityValue(pendingCatalogueSelection.optionQuantityValues[id])),
                    ]))),
                  });
                }
                recordAnswer(pendingCatalogueSelection.instanceId, pendingCatalogueSelection.product.nom, extras.length > 0 ? extras : undefined);
                setPendingCatalogueSelection(null);
                setPendingFreeEntry(null);
              }}>
                Valider
              </Button>
            </div>
          )}

          {/* Zone de confirmation pour saisie libre ("Autre valeur") */}
          {pendingFreeEntry?.instanceId === currentExpanded.instanceId && (
            <div className="mt-1 p-3 bg-white border border-blue-300 rounded-lg space-y-3">
              <p className="text-sm font-medium text-blue-900">{FREE_ENTRY_LABEL}</p>
              <FreeEntryForm
                draft={pendingFreeEntry.draft}
                onChange={(next) => setPendingFreeEntry((prev) => prev ? { ...prev, draft: next } : null)}
                hidePrix={modeClientActif && (spConfigModeClient?.masquer_prix_saisie_libre ?? true)}
                hideCategorie={modeClientActif && (spConfigModeClient?.masquer_categorie_saisie_libre ?? false)}
              />
              <div className="flex gap-2">
                <Button
                  size="sm"
                  disabled={!isValidFreeEntry(pendingFreeEntry.draft)}
                  onClick={() => {
                    if (!isValidFreeEntry(pendingFreeEntry.draft)) return;
                    recordAnswer(
                      pendingFreeEntry.instanceId,
                      FREE_ENTRY_MARKER,
                      buildFreeEntryReponses(pendingFreeEntry.instanceId, pendingFreeEntry.draft),
                    );
                    setPendingFreeEntry(null);
                  }}
                >
                  Valider
                </Button>
                <Button size="sm" variant="outline" className="bg-white" onClick={() => setPendingFreeEntry(null)}>
                  Annuler
                </Button>
              </div>
            </div>
          )}

          {!currentQuestion.obligatoire && (
            <div className="flex justify-end pt-1">
              <Button size="sm" variant="ghost" onClick={skipCurrentQuestion}>
                Passer
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Completion zone */}
      {isDone && (
        <div className="border border-green-200 rounded-lg bg-green-50 p-4 space-y-3">
          {autoSummaryMarge?.margeErreur && <p role="alert" className="text-sm text-red-600">{autoSummaryMarge.margeErreur}</p>}
          <p className="font-medium text-green-900">
            ✓ Toutes les questions obligatoires ont été répondues.
          </p>
          {isSimulation && modeClientActif && (spConfigModeClient?.masquer_resume_final ?? false) ? (
            <p className="text-sm text-green-700">Simulation terminée.</p>
          ) : isSimulation ? (
            <div className="space-y-2">
              <p className="text-sm text-green-700">Résumé de la simulation :</p>
              <ul className="text-sm text-gray-700 space-y-1 max-h-40 overflow-y-auto">
                {reponses
                  .filter((r) => !isDraftReponseId(r.question_id) && !r.question_id.startsWith('prix_') && !r.question_id.startsWith('fas_') && !r.question_id.startsWith('quantite_') && !r.question_id.startsWith('options_'))
                  .map((r) => {
                    const q = expandedQuestions.find((eq) => eq.instanceId === r.question_id);
                    const isRemiseQuestion = q?.question.affichage === 'remise_produits';
                    let valueDisplay: ReactNode = formatReponseText(r.valeur);

                    if (isRemiseQuestion && r.valeur === true) {
                      const prixReponse = reponses.find((rep) => rep.question_id === `prix_${r.question_id}`);
                      if (prixReponse && typeof prixReponse.valeur === 'string') {
                        try {
                          const priceMap = JSON.parse(prixReponse.valeur) as Record<string, string>;
                          const items: Array<{ nom: string; prix: string }> = [];
                          const seen = new Set<string>();
                          Object.entries(priceMap).forEach(([key, value]) => {
                            const product = catalogue.find((p) => p.id === key || p.nom === key);
                            const nom = product?.nom ?? key;
                            if (seen.has(nom)) return;
                            seen.add(nom);
                            items.push({ nom, prix: value });
                          });
                          if (items.length > 0) {
                            valueDisplay = (
                              <span className="font-medium">
                                {items.map((item, idx) => (
                                  <span key={item.nom}>
                                    {idx > 0 && ', '}
                                    {item.nom} ({Number(item.prix).toFixed(2).replace('.', ',')} €/mois)
                                  </span>
                                ))}
                              </span>
                            );
                          }
                        } catch {
                          // ignore JSON parse errors
                        }
                      }
                    }

                    return (
                      <li key={r.question_id} className="flex gap-2">
                        <span className="text-gray-500 shrink-0">
                          {q ? resolveTemplateText(q.displayLabel, donneesExtraites, reponses, q.iterationIndex) : r.question_id} :
                        </span>
                        {typeof valueDisplay === 'string' ? <span className="font-medium">{valueDisplay}</span> : valueDisplay}
                      </li>
                    );
                  })}
              </ul>
              {simulationExportStatus === 'preparing' && (
                <p className="text-sm text-amber-700">
                  Préparation des données d&apos;export SA / SP...
                </p>
              )}
              {simulationExportStatus === 'error' && simulationExportError && (
                <p className="text-sm text-red-600">
                  {simulationExportError}
                </p>
              )}
              {simulationExportStatus === 'ready' && simulationPropositionId && (
                <div className="pt-2">
                  <p className="text-sm text-green-700 mb-2">Exports SA / SP :</p>
                  <ExportSaSpButtons propositionId={simulationPropositionId} />
                </div>
              )}
            </div>
          ) : (
            <Button onClick={() => {
              const cleaned = stripDraftReponses(reponses);
              onComplete(autoSummaryMarge ? synchroniserMargeAuto(cleaned, autoSummaryMarge, questionMargeIds) : cleaned);
            }} disabled={!!autoSummaryMarge?.margeErreur} className="bg-green-600 hover:bg-green-700">
              <ChevronRight className="w-4 h-4 mr-2" />
              Générer la Situation Proposée
            </Button>
          )}
        </div>
      )}

      {/* Real-time carts : Situation Actuelle (au-dessus) + Situation Proposée (en-dessous) */}
      {(() => {
        const spSummary = calculateCartSummary(
          reponses,
          questions,
          catalogue,
          donneesExtraites,
          spConfigLoyer,
          spConfigMoisOfferts,
          spPreferencesProduits,
        );
        // Pour la comparaison, on aligne sur le total mensuel final SP (loyer et/ou
        // abonnements selon `mode_total_mensuel`).
        const spReference = spSummary.totalMensuelFinal;
        const widgetGroupContent = (
          <div className="flex flex-col gap-3 items-end max-h-[calc(100vh-2rem)] overflow-y-auto">
            {(spConfigLoyer?.widget_marge?.mode !== 'automatique' || spConfigLoyer.widget_marge.visible_auto !== false) && (() => {
              const margeRemplie = reponses.some(
                (r) => r.question_id === 'sp_marge_calculee' && Number.isFinite(Number(r.valeur)),
              );
              const seuilId = spConfigModeClient?.garde_fou_marge_seuil_question_id;
              const seuilIdx = seuilId
                ? expandedQuestions.findIndex((eq) => eq.question.id === seuilId)
                : -1;
              const gardeFouVisible =
                !margeRemplie && seuilIdx >= 0 && currentIdx >= seuilIdx;
              return (
                <SpMargeWidget
                  spLibelles={spLibelles}
                  reponses={reponses}
                  questions={questions}
                  catalogue={catalogue}
                  donneesExtraites={donneesExtraites}
                  spConfigLoyer={spConfigLoyer}
                  spConfigMoisOfferts={spConfigMoisOfferts}
                  spPreferencesProduits={spPreferencesProduits}
                  onUpdateReponses={(nextReponses) => {
                    setReponses(nextReponses);
                  }}
                  gardeFouActif={!autoModeMarge && (spConfigModeClient?.garde_fou_marge_actif ?? false)}
                  gardeFouVisible={gardeFouVisible}
                />
              );
            })()}
            {(() => {
              const indemQuestion = questions.find(
                (q) =>
                  q.affichage === 'nombre' &&
                  q.nombre_config?.suggestion_source === 'indemnite_resiliation',
              );
              // Id de repli `sp_total_indemnites` quand aucune question
              // d'indemnité n'existe (aligné sur le widget Indemnité), afin
              // que le garde-fou fonctionne comme celui de la marge.
              const indemTargetId = indemQuestion?.id ?? 'sp_total_indemnites';
              const indemRemplie = reponses.some(
                (r) => (r.question_id === indemTargetId || r.question_id === 'sp_total_indemnites') && Number(r.valeur) > 0,
              );
              const seuilIndemId = spConfigModeClient?.garde_fou_indemnite_seuil_question_id;
              const seuilIndemIdx = seuilIndemId
                ? expandedQuestions.findIndex((eq) => eq.question.id === seuilIndemId)
                : -1;
              const gardeFouIndemVisible =
                !indemRemplie && seuilIndemIdx >= 0 && currentIdx >= seuilIndemIdx;
              return (
                <SpIndemniteWidget
                  spLibelles={spLibelles}
                  reponses={reponses}
                  questions={questions}
                  donneesExtraites={donneesExtraites}
                  spConfigResiliation={spConfigResiliation}
                  referenceDate={spIndemnitesReferenceDate}
                  onUpdateReponses={(nextReponses) => {
                    setReponses(nextReponses);
                  }}
                  gardeFouActif={spConfigModeClient?.garde_fou_indemnite_actif ?? false}
                  gardeFouVisible={gardeFouIndemVisible}
                />
              );
            })()}
            <SaRealTimeCart
              donneesExtraites={donneesExtraites}
              spTotalMensuel={spReference}
              onUpdateSaData={isSaConfirmed(donneesExtraites) ? undefined : handleUpdateSaData}
              onResetSaData={isSaConfirmed(donneesExtraites) ? undefined : handleResetSaData}
            />
            <SpRealTimeCart
              reponses={reponses}
              questions={questions}
              catalogue={catalogue}
              donneesExtraites={donneesExtraites}
              spConfigLoyer={spConfigLoyer}
              spConfigMoisOfferts={spConfigMoisOfferts}
              spPreferencesProduits={spPreferencesProduits}
              modeClientActif={modeClientActif}
              spConfigModeClient={spConfigModeClient}
              spLibelles={spLibelles}
              secteur={resolvedSecteur}
              defaultFournisseur={currentQuestionCreateConfig.defaultFournisseur}
              onCreateProduct={handleCatalogueProductCreated}
              onUpdateReponses={(nextReponses) => setReponses(nextReponses)}
            />
          </div>
        );

        if (widgetsDetached) {
          return (
            <>
              <PopupPortal
                isOpen={widgetsDetached}
                onClose={() => setWidgetsDetached(false)}
                onOpenBlocked={() => {
                  setWidgetsDetached(false);
                  setPopupBlockedMessage(true);
                }}
                title="Widgets SP"
                windowName="sp-widgets-detached"
                width={340}
                height={760}
              >
                <div className="p-3">{widgetGroupContent}</div>
              </PopupPortal>
            </>
          );
        }

        return (
          <div
            ref={widgetContainerRef}
            className="fixed z-40 group"
            style={
              !widgetsVisibles
                ? { display: 'none' }
                : widgetPos
                ? { left: widgetPos.x, top: widgetPos.y }
                : { bottom: 16, right: 16 }
            }
          >
            {/* Discrete drag handle — top-right corner, appears on hover */}
            <div
              onMouseDown={(e) => {
                e.preventDefault();
                if (!widgetContainerRef.current) return;
                const rect = widgetContainerRef.current.getBoundingClientRect();
                widgetDragOffset.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
                setWidgetPos({ x: rect.left, y: rect.top });
                isDraggingWidget.current = true;
              }}
              className="absolute top-1 right-8 z-10 flex items-center justify-center w-6 h-6 rounded-full bg-black/20 hover:bg-black/40 opacity-0 group-hover:opacity-100 cursor-grab active:cursor-grabbing select-none transition-all"
              title="Déplacer les widgets"
            >
              <GripHorizontal className="h-3.5 w-3.5 text-white" />
            </div>

            {/* Détacher — ouvre les widgets dans une fenêtre séparée à glisser sur un 2e écran */}
            <div
              onClick={() => {
                setPopupBlockedMessage(false);
                setWidgetsDetached(true);
              }}
              className="absolute top-1 right-1 z-10 flex items-center justify-center w-6 h-6 rounded-full bg-black/20 hover:bg-black/40 opacity-0 group-hover:opacity-100 cursor-pointer select-none transition-all"
              title="Détacher les widgets dans une fenêtre séparée"
            >
              <ExternalLink className="h-3.5 w-3.5 text-white" />
            </div>

            {popupBlockedMessage && (
              <div className="absolute -top-8 right-1 z-10 whitespace-nowrap rounded-md bg-red-600 px-2 py-1 text-[11px] text-white shadow-lg">
                Autorise les popups pour détacher les widgets
              </div>
            )}

            {widgetGroupContent}
          </div>
        );
      })()}

      {/* Boutons de contrôle mode client (visibles uniquement si toggle autorisé) */}
      {spConfigModeClient?.permettre_toggle_depuis_questionnaire && (
        <div className="fixed bottom-4 left-4 z-50 flex flex-col gap-2 items-start">
          <button
            type="button"
            onClick={() => {
              const next = !modeClientActif;
              setModeClientActif(next);
              if (next && spConfigModeClient.masquer_widgets_par_defaut) setWidgetsVisibles(false);
            }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border shadow-sm transition-colors ${
              modeClientActif
                ? 'bg-amber-100 text-amber-800 border-amber-300 hover:bg-amber-200'
                : 'bg-white text-gray-600 border-gray-300 hover:border-gray-400'
            }`}
          >
            {modeClientActif
              ? <><EyeOff className="w-3 h-3" />Mode client ON</>
              : <><Eye className="w-3 h-3" />Mode client OFF</>
            }
          </button>
          <button
            type="button"
            onClick={() => setWidgetsVisibles((v) => !v)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border shadow-sm bg-white text-gray-600 border-gray-300 hover:border-gray-400 transition-colors"
          >
            {widgetsVisibles ? <><EyeOff className="w-3 h-3" />Cacher widgets</> : <><Eye className="w-3 h-3" />Afficher widgets</>}
          </button>
        </div>
      )}

      <QuickCreateProductModal
        open={quickCreateModalOpen}
        onClose={() => setQuickCreateModalOpen(false)}
        secteur={resolvedSecteur}
        lockedFrameCategory={currentQuestionCreateConfig.lockedFrameCategory}
        initialFrameCategory={currentQuestionCreateConfig.initialFrameCategory}
        initialName={quickCreateInitialName}
        defaultFournisseur={currentQuestionCreateConfig.defaultFournisseur}
        onProductCreated={handleQuestionProductCreated}
      />
    </div>
  );
}
