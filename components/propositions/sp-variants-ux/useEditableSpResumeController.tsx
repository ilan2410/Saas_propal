'use client';

import { scheduleSpSave, flushSpSaves, hasPendingSpSave } from '@/lib/propositions/sp-save-queue';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Gift,
  History,
  Info,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  Search,
  ShoppingCart,
  Trash2,
  TrendingDown,
  Wrench,
  X,
} from 'lucide-react';
import type {
  CatalogueCategorie,
  CatalogueProduit,
  SpAdresse,
  SpBureautiqueSpecs,
  SpLibelleKey,
  SpMandatSepa,
  SpQuestion,
  SpQuestionReponse,
  SuggestionsSpCompletes,
} from '@/types';
import type { EditableSpResumePanelProps } from '@/components/propositions/EditableSpResumePanel';
import {
  buildLoopLabelsByGroup,
  calculateCartSummary,
  DIRECT_REMISE_PRODUITS_QUESTION_ID,
  DUREE_SP_QUESTION_ID,
  estimateSaMonthlyCopies,
  extractCatalogueBureautiqueSpecs,
  getBureautiqueSpecsOverride,
  MANUAL_PRODUCT_PREFIX,
  MOIS_OFFERTS_SP_QUESTION_ID,
  parseBureautiqueNumber,
  type CartLine,
} from '@/lib/sp/calculateCart';
import { calculateSaCartSummary } from '@/lib/sp/calculateSaCart';
import type { SaLineCategorie } from '@/lib/sp/saReference';
import { SaReferencePanel } from '@/components/propositions/sp-variants-ux/SaReference';
import { setCartReponseMapValue, updateCartLinePriceOrQuantity } from '@/lib/sp/cartLineEdits';
import { buildSpResumeBreakdown, type SpResumeBreakdownRow } from '@/lib/sp/spResumeBreakdown';
import {
  calculerMontantAnneeLissee,
  calculerMontantFinance,
  DEFAULT_CONFIG_LOYER,
  LOYER_MANUEL_QUESTION_ID,
  REMISE_MOIS_OFFERTS_MANUELLE_QUESTION_ID,
  sanitizeSpConfigLoyerForSecteur,
} from '@/lib/sp/calculLoyer';
import { synchroniserMargeAuto } from '@/lib/sp/calculMargeAuto';
import {
  calculerPrixRemiseProduit,
  getEligibleDiscountProducts,
} from '@/lib/sp/evaluateDiscountRules';
import { resolveBaremeFinancement } from '@/lib/sp/evaluateBareme';
import { isLibelleVisible, resolveLibelle } from '@/lib/sp/libelles';
import { repairSpCompletesFromQuestionnaire } from '@/lib/sp/repairSpCompletes';
import { evaluateObjectifsForRender } from '@/lib/sp/evaluateObjectifs';
import { SpIndemniteWidget } from '@/components/sp/SpIndemniteWidget';
import {
  ClientCoordonneesFields,
  type ClientEdit,
} from '@/components/propositions/FloatingClientCoordonnees';
import {
  findAddressQuestion,
  spAddressToClient,
  syncLinkedAddresses,
} from '@/lib/sp/questionVariables';
import { maskPhoneInput, normalizePhoneNumber } from '@/lib/utils/formatting';
import { QuickCreateProductModal } from '@/components/propositions/sp-variants-ux/QuickCreateProductModal';

export const TELECOM_CATEGORIES = new Set<CatalogueCategorie>(['fixe', 'mobile']);

export function genUid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function parseEuroValue(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return 0;
  const normalized = value
    .replace(/\s/g, '')
    .replace(/€/g, '')
    .replace(/,/g, '.')
    .replace(/[^\d.-]/g, '');
  const num = Number(normalized);
  return Number.isFinite(num) ? num : 0;
}

export function formatEuroValue(value: number): string {
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(value);
}

export function formatCopiesCount(value: number): string {
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(value);
}

export function formatFieldName(key: string): string {
  return key
    .replace(/_/g, ' ')
    .replace(/([A-Z])/g, ' $1')
    .replace(/^\w/, (c) => c.toUpperCase())
    .trim();
}

export function formatSpValue(value: SpQuestionReponse['valeur']): string {
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'boolean') return value ? 'Oui' : 'Non';
  if (isRecord(value)) {
    return Object.entries(value)
      .filter(([, v]) => v !== null && v !== undefined && v !== '')
      .map(([key, v]) => `${formatFieldName(key)} : ${String(v)}`)
      .join(' · ');
  }
  if (!value) return '-';
  const text = String(value);
  const trimmed = text.trim();
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) return parsed.map((item) => String(item)).join(', ');
      if (isRecord(parsed)) {
        return (
          Object.entries(parsed)
            .filter(([, v]) => v !== null && v !== undefined && v !== '' && v !== '0' && v !== 0)
            .map(([key, v]) => `${key} : ${String(v)}`)
            .join(' · ') || '-'
        );
      }
    } catch {
      return text;
    }
  }
  return text;
}

function isTechnicalSpResponse(reponse: SpQuestionReponse, questionsById: Map<string, SpQuestion>): boolean {
  const id = reponse.question_id.toLowerCase();
  if (!questionsById.has(reponse.question_id)) return true;
  if (id.startsWith('fas_') || id.startsWith('prix_') || id.startsWith('quantite_') || id.startsWith('libre_')) return true;
  if (id.startsWith('sp_prix_override_') || id.includes('_prix_override_')) return true;
  return false;
}

function parseJsonMap(value: SpQuestionReponse['valeur']): Record<string, string> | null {
  if (typeof value !== 'string') return null;
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        out[k] = String(v);
      }
      return out;
    }
  } catch {
    /* not JSON */
  }
  return null;
}

function setReponseMapStringValue(
  reponses: SpQuestionReponse[],
  questionId: string,
  key: string,
  value: string,
): SpQuestionReponse[] {
  const existing = reponses.find((r) => r.question_id === questionId);
  const currentMap: Record<string, string> = existing ? (parseJsonMap(existing.valeur) ?? {}) : {};
  currentMap[key] = value;
  const newValeur = JSON.stringify(currentMap);
  if (existing) {
    return reponses.map((r) => (r.question_id === questionId ? { ...r, valeur: newValeur } : r));
  }
  return [...reponses, { question_id: questionId, valeur: newValeur }];
}

function getSaNumeros(donneesExtraites?: Record<string, unknown>): string[] {
  const sa = donneesExtraites?.situation_actuelle;
  const out = new Set<string>();
  if (sa && typeof sa === 'object') {
    for (const key of ['lignes', 'abonnements']) {
      const arr = (sa as Record<string, unknown>)[key];
      if (!Array.isArray(arr)) continue;
      for (const item of arr) {
        if (item && typeof item === 'object') {
          const num = (item as Record<string, unknown>).numero_ligne;
          if (typeof num === 'string' && num.trim()) out.add(num.trim());
        }
      }
    }
  }
  const materielsSources = [
    donneesExtraites?.materiels,
    sa && typeof sa === 'object' ? (sa as Record<string, unknown>).materiels : undefined,
  ];
  for (const arr of materielsSources) {
    if (!Array.isArray(arr)) continue;
    for (const item of arr) {
      if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        const ref = typeof rec.numero_serie === 'string' && rec.numero_serie.trim()
          ? rec.numero_serie.trim()
          : typeof rec.modele === 'string' && rec.modele.trim()
            ? rec.modele.trim()
            : '';
        if (ref) out.add(ref);
      }
    }
  }
  return [...out];
}

function getStr(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === 'string' ? value : value == null ? '' : String(value);
}

function initClientEdit(
  donneesExtraites: Record<string, unknown>,
  adresseFactu?: SpAdresse,
): ClientEdit {
  const client = isRecord(donneesExtraites.client) ? donneesExtraites.client : {};
  return {
    raison_sociale: getStr(client, 'raison_sociale') || adresseFactu?.societe || '',
    nom: getStr(client, 'nom') || adresseFactu?.nom || adresseFactu?.contact || '',
    prenom: getStr(client, 'prenom') || adresseFactu?.prenom || '',
    fonction: getStr(client, 'fonction') || adresseFactu?.fonction || '',
    email: getStr(client, 'email') || adresseFactu?.email || '',
    mobile: getStr(client, 'mobile') || adresseFactu?.ligne_mobile || '',
    fixe: getStr(client, 'fixe') || adresseFactu?.ligne_fixe || '',
    adresse: getStr(client, 'adresse') || adresseFactu?.adresse || '',
    code_postal: getStr(client, 'code_postal') || adresseFactu?.code_postal || '',
    ville: getStr(client, 'ville') || adresseFactu?.ville || '',
    siret: getStr(client, 'siret') || getStr(client, 'siren') || adresseFactu?.siret || '',
  };
}

function clientEditToSpAddress(edit: ClientEdit, previous?: SpAdresse): SpAdresse {
  return {
    ...previous,
    societe: edit.raison_sociale,
    nom: edit.nom,
    prenom: edit.prenom,
    fonction: edit.fonction,
    contact: [edit.nom, edit.prenom].filter(Boolean).join(' '),
    email: edit.email,
    ligne_mobile: edit.mobile,
    ligne_fixe: edit.fixe,
    adresse: edit.adresse,
    code_postal: edit.code_postal,
    ville: edit.ville,
    siret: edit.siret,
  };
}

function spAddressToClientEdit(address?: SpAdresse | null): ClientEdit {
  return {
    raison_sociale: address?.societe ?? '',
    nom: address?.nom ?? address?.contact ?? '',
    prenom: address?.prenom ?? '',
    fonction: address?.fonction ?? '',
    email: address?.email ?? '',
    mobile: address?.ligne_mobile ?? '',
    fixe: address?.ligne_fixe ?? '',
    adresse: address?.adresse ?? '',
    code_postal: address?.code_postal ?? '',
    ville: address?.ville ?? '',
    siret: address?.siret ?? '',
  };
}

/** Formulaire plat du mandat de prélèvement SEPA (tous champs saisissables). */
export interface SepaMandatEdit {
  siren: string;
  titulaire: string;
  adresse: string;
  code_postal: string;
  ville: string;
  pays: string;
  iban: string;
  bic: string;
}

function deriveSirenFromSiret(siret: string): string {
  const digits = siret.replace(/\D/g, '');
  return digits.length >= 9 ? digits.slice(0, 9) : '';
}

function initMandatEdit(
  donneesExtraites: Record<string, unknown>,
  mandat?: SpMandatSepa | null,
  adresseFactu?: SpAdresse,
): SepaMandatEdit {
  const client = isRecord(donneesExtraites.client) ? donneesExtraites.client : {};
  return {
    siren:
      mandat?.siren ||
      deriveSirenFromSiret(getStr(client, 'siret') || getStr(client, 'siren') || adresseFactu?.siret || ''),
    titulaire:
      mandat?.titulaire ||
      getStr(client, 'raison_sociale') ||
      [getStr(client, 'prenom'), getStr(client, 'nom')].filter(Boolean).join(' ') ||
      adresseFactu?.societe ||
      '',
    adresse: mandat?.adresse || getStr(client, 'adresse') || adresseFactu?.adresse || '',
    code_postal:
      mandat?.code_postal || getStr(client, 'code_postal') || adresseFactu?.code_postal || '',
    ville: mandat?.ville || getStr(client, 'ville') || adresseFactu?.ville || '',
    pays: mandat?.pays || getStr(client, 'pays') || adresseFactu?.pays || 'France',
    // L'IBAN trouvé dans les documents SA (`facturation.iban`) peut être celui du
    // fournisseur actuel : on ne le pré-remplit pas, le commercial le saisit.
    iban: mandat?.iban || '',
    bic: mandat?.bic || '',
  };
}

function mandatEditToSp(edit: SepaMandatEdit): SpMandatSepa {
  return {
    siren: edit.siren,
    titulaire: edit.titulaire,
    adresse: edit.adresse,
    code_postal: edit.code_postal,
    ville: edit.ville,
    pays: edit.pays,
    iban: edit.iban,
    bic: edit.bic,
  };
}

function buildFallbackReponsesFromSp(
  sp: SuggestionsSpCompletes | null,
  catalogue: CatalogueProduit[],
): SpQuestionReponse[] {
  if (!sp) return [];
  const out: SpQuestionReponse[] = [];
  const findCat = (id?: string, nom?: string) =>
    (id ? catalogue.find((c) => c.id === id) : undefined) ??
    (nom ? catalogue.find((c) => c.nom === nom) : undefined);

  const pushTelecom = (
    rows: Array<{
      sp_produit?: string;
      sp_produit_id?: string;
      sp_quantite?: string;
      sp_numero?: string;
      _prix_propose_raw?: number;
    }>,
    fallbackCat: CatalogueCategorie,
  ) => {
    rows.forEach((row, idx) => {
      const cat = findCat(row.sp_produit_id, row.sp_produit);
      const iid = `manual_init_${fallbackCat}_${idx}`;
      const qty = Math.max(1, Number(row.sp_quantite) || 1);
      const total = typeof row._prix_propose_raw === 'number' ? row._prix_propose_raw : 0;
      if (cat) {
        out.push({ question_id: iid, valeur: cat.id });
        out.push({ question_id: `quantite_${iid}`, valeur: JSON.stringify({ [cat.nom]: String(qty) }) });
        out.push({ question_id: `prix_${iid}`, valeur: JSON.stringify({ [cat.id]: String(total) }) });
        if (row.sp_numero?.trim()) {
          out.push({ question_id: `numero_${iid}`, valeur: JSON.stringify({ [cat.id]: row.sp_numero.trim() }) });
        }
      }
    });
  };

  pushTelecom(sp.sp_lignes_mobiles ?? [], 'mobile');
  pushTelecom(sp.sp_lignes_fixes ?? [], 'fixe');
  pushTelecom(sp.sp_internet ?? [], 'internet');

  (sp.sp_materiel ?? []).forEach((m, idx) => {
    const cat = findCat(m.sp_materiel_produit_id, m.sp_materiel_nom);
    const iid = `manual_init_mat_${idx}`;
    const qty = Math.max(1, Number(m.sp_materiel_quantite) || 1);
    if (cat) {
      out.push({ question_id: iid, valeur: cat.id });
      out.push({ question_id: `quantite_${iid}`, valeur: JSON.stringify({ [cat.nom]: String(qty) }) });
      out.push({ question_id: `prix_${iid}`, valeur: JSON.stringify({ [cat.id]: String(m._prix_mensuel_raw || 0) }) });
    }
  });

  (sp.sp_cadeaux_table ?? []).forEach((c, idx) => {
    const cat = findCat(undefined, c.sp_cadeau_nom);
    const iid = `manual_init_cad_${idx}`;
    const qty = Math.max(1, Number(c.sp_cadeau_quantite) || 1);
    if (cat) {
      out.push({ question_id: iid, valeur: cat.id });
      out.push({ question_id: `quantite_${iid}`, valeur: JSON.stringify({ [cat.nom]: String(qty) }) });
      out.push({ question_id: `prix_${iid}`, valeur: JSON.stringify({ [cat.id]: String(c._valeur_raw || 0) }) });
    }
  });

  if (sp.sp_marge) {
    const margeNum = parseEuroValue(sp.sp_marge);
    if (margeNum !== 0) {
      out.push({ question_id: 'sp_marge_calculee', valeur: String(margeNum) });
    }
  }
  if (sp.sp_total_indemnites) {
    const indemNum = parseEuroValue(sp.sp_total_indemnites);
    if (indemNum > 0) {
      out.push({ question_id: 'sp_total_indemnites', valeur: String(indemNum) });
    }
  }

  return out;
}

export type FrameCategory = 'mobile' | 'fixe' | 'internet' | 'materiel' | 'options' | 'cadeaux';

export function matchesFrameCategory(
  product: CatalogueProduit,
  frame: FrameCategory,
  secteur?: string,
): boolean {
  const isBureautique =
    secteur === 'bureautique' ||
    product.secteur_catalogue === 'bureautique' ||
    product.categorie === 'copieur' ||
    product.categorie === 'maintenance' ||
    product.categorie === 'logiciel';

  switch (frame) {
    case 'mobile':
      return (product.categorie === 'mobile' || product.categorie === 'maintenance') && product.type_frequence === 'mensuel';
    case 'fixe':
      return (product.categorie === 'fixe' || product.categorie === 'copieur') && product.type_frequence === 'mensuel';
    case 'internet':
      return (product.categorie === 'internet' || product.categorie === 'logiciel' || (product.secteur_catalogue === 'bureautique' && product.categorie === 'cloud')) && product.type_frequence === 'mensuel';
    case 'cadeaux':
      return product.categorie === 'cadeau';
    case 'options':
      return (
        product.type_frequence === 'unique' &&
        product.categorie !== 'copieur' &&
        product.categorie !== 'cadeau'
      );
    case 'materiel':
      if (isBureautique) {
        return product.categorie === 'copieur' && product.type_frequence === 'unique';
      }
      return (
        product.categorie === 'equipement' ||
        (product.categorie === 'copieur' && product.type_frequence === 'unique') ||
        product.categorie === 'installation' ||
        (product.secteur_catalogue !== 'bureautique' && product.categorie === 'cloud') ||
        product.categorie === 'autre' ||
        (product.type_frequence === 'unique' && product.categorie !== 'cadeau')
      );
  }
}

export type SpChecklistStatus = 'complete' | 'warning' | 'zero' | 'partial';

export interface SpChecklistItem {
  id: 'mobile' | 'fixe' | 'internet' | 'materiel' | 'options' | 'fas' | 'cadeaux' | 'remises' | 'marge_loyer' | 'client';
  label: string;
  shortBadge: string;
  status: SpChecklistStatus;
  hint: string;
  sectionAnchor: string;
  tabTarget: 'telecom' | 'materiel' | 'remises' | 'financement' | 'client';
}

export interface ClientFieldsAudit {
  filledCount: number;
  totalCount: number;
  emptyLabels: string[];
  essentialMissing: string[];
}

export interface SaCopiesOption {
  value: string;
  label: string;
}

export interface SaCopiesSelectionContext {
  isMultipleCopieurs: boolean;
  noirOptions: SaCopiesOption[];
  couleurOptions: SaCopiesOption[];
  usedNoirCounts: Map<string, number>;
  usedCouleurCounts: Map<string, number>;
}

function setLineBureautiqueSpecsInReponses(
  reponses: SpQuestionReponse[],
  line: CartLine,
  catProd: CatalogueProduit | undefined,
  patch: Partial<SpBureautiqueSpecs>,
): SpQuestionReponse[] {
  const qid = `bureautique_${line.instanceId}`;
  const key = line.produitId ?? line.produitNom;
  const currentOverride = getBureautiqueSpecsOverride(reponses, line.instanceId, line.produitNom, line.produitId) ?? {};
  const baseSpecs = catProd ? extractCatalogueBureautiqueSpecs(catProd.caracteristiques) : {};
  const nextSpecs: SpBureautiqueSpecs = { ...baseSpecs, ...currentOverride, ...patch };
  const existingRep = reponses.find((r) => r.question_id === qid);
  let rootMap: Record<string, unknown> = {};
  if (existingRep && typeof existingRep.valeur === 'string') {
    try {
      const parsed = JSON.parse(existingRep.valeur);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        rootMap = { ...(parsed as Record<string, unknown>) };
      }
    } catch {
      /* ignore */
    }
  }
  rootMap[key] = nextSpecs;
  const valStr = JSON.stringify(rootMap);
  return existingRep
    ? reponses.map((r) => (r.question_id === qid ? { ...r, valeur: valStr } : r))
    : [...reponses, { question_id: qid, valeur: valStr }];
}

function inferInitialTrimestresRestants(
  reponses: SpQuestionReponse[],
  donneesExtraites: Record<string, unknown>,
  secteur?: string,
): string {
  if (secteur !== 'bureautique') return '';
  const estimate = estimateSaMonthlyCopies(donneesExtraites);
  if (!estimate) return '';
  const candidates = [
    estimate.noir * 3,
    estimate.couleur * 3,
    ...(estimate.machines ?? []).flatMap((m) => [m.noir * 3, m.couleur * 3]),
  ].filter((v) => v > 0);
  if (candidates.length === 0) return '';
  for (const r of reponses) {
    if (!r.question_id.startsWith('bureautique_') || typeof r.valeur !== 'string') continue;
    try {
      const parsed = JSON.parse(r.valeur);
      if (!parsed || typeof parsed !== 'object') continue;
      for (const entry of Object.values(parsed as Record<string, unknown>)) {
        if (!entry || typeof entry !== 'object') continue;
        const specs = entry as Record<string, unknown>;
        for (const raw of [specs.volume_inclus_nb, specs.volume_inclus_couleur]) {
          const num = parseBureautiqueNumber(typeof raw === 'string' ? raw : undefined);
          if (!(num > 0)) continue;
          for (const base of candidates) {
            const ratio = num / base;
            const rounded = Math.round(ratio);
            if (rounded > 1 && rounded <= 999 && Math.abs(ratio - rounded) < 1e-6) {
              return String(rounded);
            }
          }
        }
      }
    } catch {
      /* ignore */
    }
  }
  return '';
}

function getAvailableCopiesOptions(
  options: SaCopiesOption[],
  usedCounts: Map<string, number>,
  ownRawValue?: string,
): SaCopiesOption[] {
  const ownNum = parseBureautiqueNumber(ownRawValue);
  const ownNormalized = ownNum > 0 ? String(Math.round(ownNum)) : (ownRawValue?.trim() ?? '');
  const totalOccurrences = new Map<string, number>();
  for (const o of options) {
    totalOccurrences.set(o.value, (totalOccurrences.get(o.value) ?? 0) + 1);
  }
  const seenValues = new Set<string>();
  return options.filter((o) => {
    const usedByOthers = (usedCounts.get(o.value) ?? 0) - (ownNormalized === o.value ? 1 : 0);
    const allowed = o.value === ownNormalized || usedByOthers < (totalOccurrences.get(o.value) ?? 1);
    if (!allowed) return false;
    if (seenValues.has(o.value)) return false;
    seenValues.add(o.value);
    return true;
  });
}

function CopiesComboboxInput({
  value,
  placeholder,
  options,
  onChange,
  compact = false,
}: {
  value: string;
  placeholder: string;
  options: SaCopiesOption[] | null;
  onChange: (nextValue: string) => void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  const hasOptions = options != null && options.length > 0;
  const currentNum = parseBureautiqueNumber(value);
  const currentNorm = currentNum > 0 ? String(Math.round(currentNum)) : value.trim();

  return (
    <div
      ref={containerRef}
      className="relative w-24 shrink-0"
      onClick={(e) => e.stopPropagation()}
    >
      <input
        type="text"
        value={value}
        placeholder={placeholder}
        onFocus={() => hasOptions && setOpen(true)}
        onChange={(e) => onChange(e.target.value)}
        className={`w-full rounded border border-blue-300 bg-white ${
          hasOptions ? 'pl-1.5 pr-5' : 'px-2'
        } ${
          compact ? 'py-0.5 text-[11px] font-semibold' : 'py-1 text-xs'
        } text-slate-900 tabular-nums text-right focus:outline-none focus:ring-1 focus:ring-blue-500`}
      />
      {hasOptions && (
        <button
          type="button"
          tabIndex={-1}
          onClick={() => setOpen((v) => !v)}
          className="absolute inset-y-0 right-0 flex items-center pr-1 text-slate-400 hover:text-slate-600"
          title="Choisir un volume estimé d'après la SA"
        >
          <ChevronDown className="w-3 h-3" />
        </button>
      )}
      {hasOptions && open && (
        <div className="absolute right-0 z-30 mt-1 w-full rounded-md border border-slate-200 bg-white py-1 shadow-lg text-xs">
          {options.map((opt) => {
            const isSelected = opt.value === currentNorm;
            return (
              <button
                key={opt.value}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`w-full px-2.5 py-1 text-right tabular-nums transition-colors ${
                  isSelected
                    ? 'bg-blue-50 font-semibold text-blue-700'
                    : 'text-slate-800 hover:bg-slate-100'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function useEditableSpResumeController({
  propositionId,
  spVariantId,
  initialSp,
  initialReponses,
  questions,
  catalogue: initialCatalogue,
  initialDonneesExtraites,
  saTotalMensuel,
  spConfigLoyer,
  spConfigMoisOfferts,
  spPreferencesProduits,
  spConfigRemises,
  discountRules = [],
  spConfigModeDirect,
  spConfigResiliation,
  indemnitesReferenceDate,
  spLibelles,
  spCategoriesOrder,
  spTableProductOrders,
  spObjectifsConfig = [],
  templateId = '',
  sepaMandatActif = false,
  secteur: secteurProp,
}: EditableSpResumePanelProps) {
  const [catalogue, setCatalogue] = useState<CatalogueProduit[]>(initialCatalogue);
  const catalogueRef = useRef<CatalogueProduit[]>(initialCatalogue);
  useEffect(() => {
    catalogueRef.current = initialCatalogue;
    setCatalogue(initialCatalogue);
  }, [initialCatalogue]);

  const effectiveSecteur = useMemo<'telephonie' | 'bureautique'>(() => {
    if (secteurProp === 'bureautique' || secteurProp === 'telephonie') return secteurProp;
    if (catalogue.length > 0 && catalogue.every((p) => p.secteur_catalogue === 'bureautique')) return 'bureautique';
    if (
      Array.isArray(initialDonneesExtraites.materiels) ||
      Array.isArray(initialDonneesExtraites.facturation_clics) ||
      (isRecord(initialDonneesExtraites._sa_edit_context) && initialDonneesExtraites._sa_edit_context.secteur === 'bureautique')
    ) {
      return 'bureautique';
    }
    return 'telephonie';
  }, [secteurProp, catalogue, initialDonneesExtraites]);
  const [reponses, setReponses] = useState<SpQuestionReponse[]>(() =>
    initialReponses.length > 0 ? initialReponses : buildFallbackReponsesFromSp(initialSp, catalogue),
  );
  const [donneesExtraites, setDonneesExtraites] = useState<Record<string, unknown>>(initialDonneesExtraites);
  const [fournisseurPropose, setFournisseurPropose] = useState<string>(
    initialSp?.sp_fournisseur_propose ?? '',
  );
  const [clientEdit, setClientEdit] = useState<ClientEdit>(() =>
    initClientEdit(initialDonneesExtraites, initialSp?.sp_adresse_facturation),
  );
  const [livraisonIdentique, setLivraisonIdentique] = useState<boolean>(
    initialSp?.sp_livraison_identique ?? true,
  );
  const [adresseLivraisonEdit, setAdresseLivraisonEdit] = useState<ClientEdit>(() =>
    spAddressToClientEdit(initialSp?.sp_adresse_livraison),
  );
  const [mandatEdit, setMandatEdit] = useState<SepaMandatEdit>(() =>
    initMandatEdit(initialDonneesExtraites, initialSp?.sp_mandat_sepa, initialSp?.sp_adresse_facturation),
  );
  const [editingClientSection, setEditingClientSection] = useState(false);
  const [editingLoyer, setEditingLoyer] = useState(false);
  const [loyerDraft, setLoyerDraft] = useState('');
  const [editingMargeHero, setEditingMargeHero] = useState(false);
  const [margeDraft, setMargeDraft] = useState('');
  const [editingDiscountProductId, setEditingDiscountProductId] = useState<string | null>(null);
  const [discountOverrides, setDiscountOverrides] = useState<Record<string, string>>({});
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [trimestresRestantsDraft, setTrimestresRestantsDraft] = useState<string>(() =>
    inferInitialTrimestresRestants(
      initialReponses.length > 0 ? initialReponses : buildFallbackReponsesFromSp(initialSp, catalogue),
      initialDonneesExtraites,
      effectiveSecteur,
    ),
  );

  const effectiveSpConfigLoyer = useMemo(
    () => sanitizeSpConfigLoyerForSecteur(spConfigLoyer, effectiveSecteur),
    [spConfigLoyer, effectiveSecteur],
  );

  const lbl = useCallback(
    (key: SpLibelleKey) => resolveLibelle(spLibelles, key, effectiveSecteur),
    [spLibelles, effectiveSecteur],
  );
  const visible = useCallback(
    (key: SpLibelleKey) => isLibelleVisible(spLibelles, key, effectiveSecteur),
    [spLibelles, effectiveSecteur],
  );

  const catalogueMap = useMemo(() => {
    const map = new Map<string, CatalogueProduit>();
    for (const p of catalogue) map.set(p.id, p);
    return map;
  }, [catalogue]);

  const resolveCatalogueProduct = useCallback(
    (line: CartLine): CatalogueProduit | undefined =>
      (line.produitId ? catalogueMap.get(line.produitId) : undefined) ??
      catalogue.find((product) => product.nom === line.produitNom && product.categorie === line.categorie),
    [catalogue, catalogueMap],
  );

  const questionsById = useMemo(
    () => new Map(questions.map((question) => [question.id, question])),
    [questions],
  );

  const questionMargeIds = useMemo(
    () => questions.filter((q) => q.affichage === 'marge').map((q) => q.id),
    [questions],
  );

  const remiseQuestion = useMemo(
    () => questions.find((q) => q.affichage === 'remise_produits'),
    [questions],
  );

  const effectiveDiscountRules = useMemo(
    () => spConfigRemises?.regles ?? discountRules,
    [spConfigRemises, discountRules],
  );

  const modeDirect = spConfigModeDirect?.actif === true;
  const modeRemisesOperateur = spConfigModeDirect?.mode_remises_operateur ?? 'manuel';

  const appliedDiscountsMap = useMemo(() => {
    const out: Record<string, number> = {};
    for (const rep of reponses) {
      const isDirect = rep.question_id === DIRECT_REMISE_PRODUITS_QUESTION_ID;
      const isQuestionRemise =
        remiseQuestion &&
        (rep.question_id === `prix_${remiseQuestion.id}` ||
          rep.question_id.startsWith(`prix_${remiseQuestion.id}__iter_`));
      if (!isDirect && !isQuestionRemise) continue;
      const map = parseJsonMap(rep.valeur);
      if (!map) continue;
      for (const [k, v] of Object.entries(map)) {
        const num = Number(v);
        if (Number.isFinite(num)) out[k] = num;
      }
    }
    return out;
  }, [reponses, remiseQuestion]);

  const hasAppliedDiscounts = Object.keys(appliedDiscountsMap).length > 0;

  const cart = useMemo(
    () =>
      calculateCartSummary(
        reponses,
        questions,
        catalogue,
        donneesExtraites,
        effectiveSpConfigLoyer,
        spConfigMoisOfferts,
        spPreferencesProduits,
        modeDirect,
      ),
    [reponses, questions, catalogue, donneesExtraites, effectiveSpConfigLoyer, spConfigMoisOfferts, spPreferencesProduits, modeDirect],
  );

  const saCart = useMemo(
    () => calculateSaCartSummary(donneesExtraites),
    [donneesExtraites],
  );

  const eligibleDiscountProducts = useMemo(
    () =>
      getEligibleDiscountProducts({
        rules: effectiveDiscountRules,
        products: catalogue,
        reponses,
        donneesExtraites,
        spConfigRemises,
        context: { modeDirect, panier: cart.lines },
      }),
    [effectiveDiscountRules, catalogue, reponses, donneesExtraites, spConfigRemises, modeDirect, cart.lines],
  );

  const currentSp = useMemo(() => {
    const adresseFacturation = clientEditToSpAddress(clientEdit, initialSp?.sp_adresse_facturation);
    const adresseLivraison = livraisonIdentique
      ? undefined
      : clientEditToSpAddress(adresseLivraisonEdit, initialSp?.sp_adresse_livraison ?? undefined);

    return repairSpCompletesFromQuestionnaire(
      initialSp,
      reponses,
      questions,
      catalogue,
      donneesExtraites,
      effectiveSpConfigLoyer,
      spConfigMoisOfferts,
      spPreferencesProduits,
      spCategoriesOrder,
      spTableProductOrders,
      {
        allowEmptyCart: true,
        modeDirect,
        cart,
        clientOverrides: {
          sp_fournisseur_propose: fournisseurPropose.trim() || undefined,
          sp_adresse_facturation: adresseFacturation,
          sp_adresse_livraison: adresseLivraison,
          sp_livraison_identique: livraisonIdentique,
          ...(sepaMandatActif ? { sp_mandat_sepa: mandatEditToSp(mandatEdit) } : {}),
        },
      },
    );
  }, [
    initialSp,
    reponses,
    questions,
    catalogue,
    donneesExtraites,
    effectiveSpConfigLoyer,
    spConfigMoisOfferts,
    spPreferencesProduits,
    spCategoriesOrder,
    spTableProductOrders,
    clientEdit,
    livraisonIdentique,
    adresseLivraisonEdit,
    fournisseurPropose,
    mandatEdit,
    sepaMandatActif,
    modeDirect,
    cart,
  ]);

  const savedResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scheduleAutoSave = useCallback(
    (
      nextReponses: SpQuestionReponse[],
      nextDonnees: Record<string, unknown>,
      nextClientEdit: ClientEdit,
      nextFournisseur: string,
      nextLivraisonIdentique: boolean,
      nextLivraisonEdit: ClientEdit,
      nextMandatEdit: SepaMandatEdit,
    ) => {
      if (savedResetTimerRef.current) clearTimeout(savedResetTimerRef.current);
      setSaveStatus('saving');

      scheduleSpSave(async () => {
        try {
          const adresseFacturation = clientEditToSpAddress(nextClientEdit, initialSp?.sp_adresse_facturation);
          const adresseLivraison = nextLivraisonIdentique
            ? undefined
            : clientEditToSpAddress(nextLivraisonEdit, initialSp?.sp_adresse_livraison ?? undefined);

          const repairedSp = repairSpCompletesFromQuestionnaire(
            initialSp,
            nextReponses,
            questions,
            catalogueRef.current,
            nextDonnees,
            effectiveSpConfigLoyer,
            spConfigMoisOfferts,
            spPreferencesProduits,
            spCategoriesOrder,
            spTableProductOrders,
            {
              allowEmptyCart: true,
              modeDirect,
              clientOverrides: {
                sp_fournisseur_propose: nextFournisseur.trim() || undefined,
                sp_adresse_facturation: adresseFacturation,
                sp_adresse_livraison: adresseLivraison,
                sp_livraison_identique: nextLivraisonIdentique,
                ...(sepaMandatActif ? { sp_mandat_sepa: mandatEditToSp(nextMandatEdit) } : {}),
              },
            },
          );

          const payload: Record<string, unknown> = {
            sp_reponses: nextReponses,
            suggestions_sp_completes: repairedSp,
            filled_data: nextDonnees,
          };
          if (nextClientEdit.raison_sociale.trim()) {
            payload.nom_client = nextClientEdit.raison_sociale.trim();
          }

          const res = await fetch(
            `/api/propositions/${propositionId}/update${spVariantId ? `?variant=${encodeURIComponent(spVariantId)}` : ''}`,
            {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
            },
          );
          if (!res.ok) throw new Error('Erreur sauvegarde');
          setSaveStatus('saved');
          savedResetTimerRef.current = setTimeout(() => setSaveStatus('idle'), 2500);
        } catch (err) {
          console.error('Erreur auto-sauvegarde Résumé SP:', err);
          setSaveStatus('error');
          throw err;
        }
      });
    },
    [
      propositionId,
      spVariantId,
      modeDirect,
      initialSp,
      questions,
      catalogue,
      effectiveSpConfigLoyer,
      spConfigMoisOfferts,
      spPreferencesProduits,
      spCategoriesOrder,
      spTableProductOrders,
      sepaMandatActif,
    ],
  );

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (hasPendingSpSave()) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      void flushSpSaves().catch(() => {});
      if (savedResetTimerRef.current) clearTimeout(savedResetTimerRef.current);
    };
  }, []);

  const applyReponsesUpdate = useCallback(
    (rawReponses: SpQuestionReponse[]) => {
      let nextReponses = rawReponses;

      if (modeRemisesOperateur === 'automatique') {
        const eligibles = getEligibleDiscountProducts({
          rules: effectiveDiscountRules,
          products: catalogueRef.current,
          reponses: nextReponses,
          donneesExtraites,
          spPreferencesProduits,
          spConfigRemises,
          questions,
          context: { modeDirect },
        });
        const priceMap: Record<string, string> = {};
        for (const p of eligibles) {
          const computed = calculerPrixRemiseProduit(p);
          if (computed != null && Number.isFinite(computed)) {
            priceMap[p.id] = String(computed);
            priceMap[p.nom] = String(computed);
          }
        }
        nextReponses = nextReponses.filter(
          (r) =>
            r.question_id !== DIRECT_REMISE_PRODUITS_QUESTION_ID &&
            (!remiseQuestion ||
              (r.question_id !== remiseQuestion.id &&
                r.question_id !== `prix_${remiseQuestion.id}`)),
        );
        if (Object.keys(priceMap).length > 0) {
          const mapStr = JSON.stringify(priceMap);
          nextReponses.push({ question_id: DIRECT_REMISE_PRODUITS_QUESTION_ID, valeur: mapStr });
          if (remiseQuestion) {
            nextReponses.push({ question_id: remiseQuestion.id, valeur: true });
            nextReponses.push({ question_id: `prix_${remiseQuestion.id}`, valeur: mapStr });
          }
        }
      }

      if (effectiveSpConfigLoyer?.widget_marge?.mode === 'automatique') {
        const nextCart = calculateCartSummary(
          nextReponses,
          questions,
          catalogueRef.current,
          donneesExtraites,
          effectiveSpConfigLoyer,
          spConfigMoisOfferts,
          spPreferencesProduits,
          modeDirect,
        );
        nextReponses = synchroniserMargeAuto(nextReponses, nextCart, questionMargeIds);
      }
      setReponses(nextReponses);
      scheduleAutoSave(
        nextReponses,
        donneesExtraites,
        clientEdit,
        fournisseurPropose,
        livraisonIdentique,
        adresseLivraisonEdit,
        mandatEdit,
      );
    },
    [
      scheduleAutoSave,
      donneesExtraites,
      clientEdit,
      fournisseurPropose,
      livraisonIdentique,
      adresseLivraisonEdit,
      mandatEdit,
      effectiveSpConfigLoyer,
      questions,
      catalogue,
      spConfigMoisOfferts,
      spPreferencesProduits,
      questionMargeIds,
      modeRemisesOperateur,
      modeDirect,
      effectiveDiscountRules,
      spConfigRemises,
      remiseQuestion,
    ],
  );

  useEffect(() => {
    if (modeRemisesOperateur !== 'automatique') return;
    const expectedMap: Record<string, string> = {};
    for (const p of eligibleDiscountProducts) {
      const computed = calculerPrixRemiseProduit(p);
      if (computed != null && Number.isFinite(computed)) {
        expectedMap[p.id] = String(computed);
        expectedMap[p.nom] = String(computed);
      }
    }
    const existingRep = reponses.find((r) => r.question_id === DIRECT_REMISE_PRODUITS_QUESTION_ID);
    const expectedValue = Object.keys(expectedMap).length ? JSON.stringify(expectedMap) : undefined;
    if (existingRep?.valeur === expectedValue) return;
    applyReponsesUpdate(reponses);
  }, [modeRemisesOperateur, eligibleDiscountProducts, reponses, applyReponsesUpdate]);

  const handleApplyManualDiscounts = () => {
    const priceMap: Record<string, string> = {};
    for (const p of eligibleDiscountProducts) {
      const computed = calculerPrixRemiseProduit(p);
      const overrideRaw = discountOverrides[p.id];
      const effectivePrix =
        overrideRaw !== undefined && overrideRaw.trim() !== ''
          ? Number(overrideRaw.replace(',', '.'))
          : (appliedDiscountsMap[p.id] ?? appliedDiscountsMap[p.nom] ?? computed);
      if (effectivePrix != null && Number.isFinite(effectivePrix) && effectivePrix >= 0) {
        priceMap[p.id] = String(effectivePrix);
        priceMap[p.nom] = String(effectivePrix);
      }
    }
    const filtered = reponses.filter(
      (r) =>
        r.question_id !== DIRECT_REMISE_PRODUITS_QUESTION_ID &&
        (!remiseQuestion ||
          (r.question_id !== remiseQuestion.id &&
            r.question_id !== `prix_${remiseQuestion.id}`)),
    );
    if (Object.keys(priceMap).length === 0) {
      applyReponsesUpdate(filtered);
      return;
    }
    const mapStr = JSON.stringify(priceMap);
    const next: SpQuestionReponse[] = [
      ...filtered,
      { question_id: DIRECT_REMISE_PRODUITS_QUESTION_ID, valeur: mapStr },
    ];
    if (remiseQuestion) {
      next.push({ question_id: remiseQuestion.id, valeur: true });
      next.push({ question_id: `prix_${remiseQuestion.id}`, valeur: mapStr });
    }
    applyReponsesUpdate(next);
  };

  const handleRemoveDiscounts = () => {
    const filtered = reponses.filter(
      (r) =>
        r.question_id !== DIRECT_REMISE_PRODUITS_QUESTION_ID &&
        (!remiseQuestion ||
          (r.question_id !== remiseQuestion.id &&
            r.question_id !== `prix_${remiseQuestion.id}`)),
    );
    applyReponsesUpdate(filtered);
  };

  const saNumeros = useMemo(() => {
    if (effectiveSecteur === 'bureautique') return [];
    const fromSa = getSaNumeros(donneesExtraites);
    const reponsesWithoutEdits = reponses.filter((r) => !r.question_id.startsWith('loop_label__'));
    const originalLabels = buildLoopLabelsByGroup(questions, reponsesWithoutEdits, donneesExtraites);
    const finalLabels = buildLoopLabelsByGroup(questions, reponses, donneesExtraites);
    const out = new Set<string>(fromSa);
    for (const labels of originalLabels.values()) {
      for (const label of labels) {
        if (label.trim()) out.delete(label.trim());
      }
    }
    for (const labels of finalLabels.values()) {
      for (const label of labels) {
        if (label.trim()) out.add(label.trim());
      }
    }
    return [...out].map(normalizePhoneNumber);
  }, [effectiveSecteur, donneesExtraites, questions, reponses]);

  const usedNumeroDigits = useMemo(() => {
    const s = new Set<string>();
    for (const l of cart.lines) {
      const d = (l.numero ?? '').replace(/\D/g, '');
      if (d) s.add(d);
    }
    return s;
  }, [cart.lines]);

  const grouped = useMemo(() => {
    const mobile: CartLine[] = [];
    const fixe: CartLine[] = [];
    const internet: CartLine[] = [];
    const materiel: CartLine[] = [];
    const options: CartLine[] = [];
    const cadeaux: CartLine[] = [];
    const fas: CartLine[] = [];

    for (const line of cart.lines) {
      if (line.fasTotal > 0) fas.push(line);
      if (line.type_frequence === 'mensuel' && (line.categorie === 'mobile' || line.categorie === 'maintenance')) {
        mobile.push(line);
      } else if (line.type_frequence === 'mensuel' && (line.categorie === 'fixe' || line.categorie === 'copieur')) {
        fixe.push(line);
      } else if (
        line.type_frequence === 'mensuel' &&
        (line.categorie === 'internet' || line.categorie === 'logiciel' || (effectiveSecteur === 'bureautique' && line.categorie === 'cloud'))
      ) {
        internet.push(line);
      } else if (line.categorie === 'cadeau') {
        cadeaux.push(line);
      } else if (effectiveSecteur === 'bureautique') {
        const catProd = resolveCatalogueProduct(line);
        const effCat = catProd?.categorie ?? line.categorie;
        if (effCat === 'copieur') {
          materiel.push(line);
        } else {
          options.push(line);
        }
      } else {
        materiel.push(line);
      }
    }

    return { mobile, fixe, internet, materiel, options, cadeaux, fas };
  }, [cart.lines, effectiveSecteur, resolveCatalogueProduct]);

  const hasFrameCategory = useCallback(
    (frame: FrameCategory): boolean => {
      if (frame === 'options' && effectiveSecteur !== 'bureautique') return false;
      const libelleKey: SpLibelleKey = frame === 'options' ? 'installations' : frame;
      if (!visible(libelleKey)) return false;
      const currentLines = grouped[frame] ?? [];
      if (currentLines.length > 0) return true;
      if (modeDirect) return true;
      return catalogue.some(
        (p) => p.actif !== false && matchesFrameCategory(p, frame, effectiveSecteur),
      );
    },
    [effectiveSecteur, visible, grouped, catalogue, modeDirect],
  );

  const hasFasFrame = useMemo(() => {
    if (!visible('fas')) return false;
    if (grouped.fas.length > 0) return true;
    return catalogue.some((p) => p.actif !== false && (p.prix_installation ?? 0) > 0);
  }, [visible, grouped.fas.length, catalogue]);

  const handleUpdateLine = (
    line: CartLine,
    field: 'prix' | 'quantite' | 'fas',
    value: number,
  ) => {
    const updated =
      field === 'fas'
        ? setCartReponseMapValue(reponses, `fas_${line.instanceId}`, line.produitNom, value)
        : updateCartLinePriceOrQuantity(reponses, line, field, value);
    applyReponsesUpdate(updated);
  };

  const handleUpdateNumero = (line: CartLine, numero: string) => {
    const updated = setReponseMapStringValue(
      reponses,
      `numero_${line.instanceId}`,
      line.produitId ?? line.produitNom,
      normalizePhoneNumber(numero),
    );
    applyReponsesUpdate(updated);
  };

  const handleUpdateBureautiqueSpecs = (line: CartLine, patch: Partial<SpBureautiqueSpecs>) => {
    const nextReponses = setLineBureautiqueSpecsInReponses(
      reponses,
      line,
      resolveCatalogueProduct(line),
      patch,
    );
    applyReponsesUpdate(nextReponses);
  };

  const excludeAutoLine = (instanceId: string): SpQuestionReponse[] => {
    const existing = reponses.find((r) => r.question_id === 'auto_exclu');
    let list: string[] = [];
    if (existing && typeof existing.valeur === 'string') {
      try {
        const parsed = JSON.parse(existing.valeur);
        if (Array.isArray(parsed)) list = parsed.map(String);
      } catch {
        /* ignore */
      }
    }
    if (!list.includes(instanceId)) list.push(instanceId);
    const valeur = JSON.stringify(list);
    if (existing) {
      return reponses.map((r) => (r.question_id === 'auto_exclu' ? { ...r, valeur } : r));
    }
    return [...reponses, { question_id: 'auto_exclu', valeur }];
  };

  const handleDeleteLine = (line: CartLine) => {
    const iid = line.instanceId;

    if (iid.startsWith('auto_')) {
      applyReponsesUpdate(excludeAutoLine(iid));
      return;
    }

    const auxIds = new Set([
      `quantite_${iid}`,
      `prix_${iid}`,
      `prix_panier_${iid}`,
      `fas_${iid}`,
      `numero_${iid}`,
      `bureautique_${iid}`,
      `libre_${iid}`,
      `options_${iid}`,
      `quantite_options_${iid}`,
    ]);

    let next = [...reponses];
    const rep = next.find((r) => r.question_id === iid);

    if (iid.startsWith(MANUAL_PRODUCT_PREFIX)) {
      next = next.filter((r) => r.question_id !== iid && !auxIds.has(r.question_id));
      applyReponsesUpdate(next);
      return;
    }

    if (iid.startsWith('options_')) {
      if (rep) {
        const arr = Array.isArray(rep.valeur)
          ? rep.valeur.map(String)
          : typeof rep.valeur === 'string'
            ? (() => {
                try {
                  const p = JSON.parse(rep.valeur as string);
                  return Array.isArray(p) ? p.map(String) : [String(rep.valeur)];
                } catch {
                  return [String(rep.valeur)];
                }
              })()
            : [];
        const filtered = arr.filter((v) => v !== line.produitId && v !== line.produitNom);
        if (filtered.length === 0) {
          next = next.filter((r) => r.question_id !== iid);
        } else {
          next = next.map((r) => (r.question_id === iid ? { ...r, valeur: JSON.stringify(filtered) } : r));
        }
        next = next.flatMap((r) => {
          if (![`quantite_${iid}`, `prix_${iid}`, `prix_panier_${iid}`, `fas_${iid}`, `numero_${iid}`].includes(r.question_id)) return [r];
          const values = parseJsonMap(r.valeur);
          if (!values) return filtered.length ? [r] : [];
          delete values[line.produitId ?? ''];
          delete values[line.produitNom];
          return Object.keys(values).length ? [{ ...r, valeur: JSON.stringify(values) }] : [];
        });
      }
      applyReponsesUpdate(next);
      return;
    }

    const libreRep = next.find((r) => r.question_id === `libre_${iid}`);
    let isLibreLine = false;
    if (libreRep && typeof libreRep.valeur === 'string') {
      try {
        const parsed = JSON.parse(libreRep.valeur);
        isLibreLine = parsed?.label === line.produitNom;
      } catch {
        /* ignore */
      }
    }
    const removeToken = isLibreLine ? '__libre__' : line.produitNom;

    if (rep && Array.isArray(rep.valeur)) {
      const filtered = rep.valeur.map(String).filter((v) => v !== removeToken);
      if (filtered.length === 0) {
        next = next.filter((r) => r.question_id !== iid && !auxIds.has(r.question_id));
      } else {
        next = next.map((r) => (r.question_id === iid ? { ...r, valeur: filtered } : r));
        if (isLibreLine) next = next.filter((r) => r.question_id !== `libre_${iid}`);
      }
    } else {
      next = next.filter((r) => r.question_id !== iid && !auxIds.has(r.question_id));
    }
    applyReponsesUpdate(next);
  };

  const handleAddProduct = (produit: CatalogueProduit) => {
    const uid = genUid();
    const iid = `${MANUAL_PRODUCT_PREFIX}${uid}`;
    const next: SpQuestionReponse[] = [
      ...reponses,
      { question_id: iid, valeur: produit.id },
    ];
    if (produit.prix_installation && produit.prix_installation > 0) {
      next.push({
        question_id: `fas_${iid}`,
        valeur: JSON.stringify({ [produit.nom]: String(produit.prix_installation) }),
      });
    }
    applyReponsesUpdate(next);
  };

  const handleCreateAndAddProduct = (produit: CatalogueProduit) => {
    const updatedCatalogue = [
      ...catalogueRef.current.filter((p) => p.id !== produit.id),
      produit,
    ];
    catalogueRef.current = updatedCatalogue;
    setCatalogue(updatedCatalogue);
    handleAddProduct(produit);
  };

  const indemQuestion = useMemo(
    () =>
      questions.find(
        (q) =>
          q.affichage === 'nombre' &&
          q.nombre_config?.suggestion_source === 'indemnite_resiliation',
      ) ??
      questions.find((q) =>
        q.consequences?.some(
          (c) => c.type === 'renseigner_variable' && c.variable_cible === 'sp_total_indemnites',
        ),
      ),
    [questions],
  );

  const handleUpdateIndemnites = (amount: number) => {
    const valStr = String(Math.max(0, amount));
    const targetIds = new Set<string>(['sp_total_indemnites']);
    if (indemQuestion) targetIds.add(indemQuestion.id);

    const filtered = reponses.filter(
      (r) =>
        !targetIds.has(r.question_id) &&
        !(indemQuestion && r.question_id.startsWith(`${indemQuestion.id}__iter_`)),
    );
    const next: SpQuestionReponse[] = [
      ...filtered,
      { question_id: 'sp_total_indemnites', valeur: valStr },
    ];
    if (indemQuestion) {
      next.push({ question_id: indemQuestion.id, valeur: valStr });
    }
    applyReponsesUpdate(next);
  };

  const autoMargeMode = effectiveSpConfigLoyer?.widget_marge?.mode === 'automatique';
  const loyerModifiable = autoMargeMode && !!effectiveSpConfigLoyer?.widget_marge?.loyer_modifiable;

  const handleUpdateMarge = (amount: number) => {
    const valStr = String(amount);
    const filtered = reponses.filter((r) => r.question_id !== 'sp_marge_calculee');
    applyReponsesUpdate([...filtered, { question_id: 'sp_marge_calculee', valeur: valStr }]);
  };

  const handleUpdateLoyerManuel = (amount: number | null) => {
    const filtered = reponses.filter((r) => r.question_id !== LOYER_MANUEL_QUESTION_ID);
    if (amount == null) {
      applyReponsesUpdate(filtered);
    } else {
      applyReponsesUpdate([
        ...filtered,
        { question_id: LOYER_MANUEL_QUESTION_ID, valeur: String(Math.max(0, amount)) },
      ]);
    }
  };

  const handleUpdateRemiseMoisOfferts = (amount: number | null) => {
    const next = reponses.filter((r) => r.question_id !== REMISE_MOIS_OFFERTS_MANUELLE_QUESTION_ID);
    if (amount != null) {
      if (!Number.isFinite(amount) || amount < 0) return;
      next.push({ question_id: REMISE_MOIS_OFFERTS_MANUELLE_QUESTION_ID, valeur: amount.toFixed(2) });
    }
    applyReponsesUpdate(next);
  };

  // Durée d'engagement : override explicite du panier (réponses réservées sp_duree_mois / sp_mois_offerts),
  // recalcule automatiquement loyer, mois offerts, remise et marge via calculateCartSummary.
  const handleUpdateDuree = (months: number | null, moisOfferts?: number | null) => {
    const filtered = reponses.filter(
      (r) => r.question_id !== DUREE_SP_QUESTION_ID && r.question_id !== MOIS_OFFERTS_SP_QUESTION_ID,
    );
    if (months == null || !Number.isFinite(months) || months <= 0) {
      applyReponsesUpdate(filtered);
    } else {
      const next = [
        ...filtered,
        { question_id: DUREE_SP_QUESTION_ID, valeur: String(Math.round(months)) },
      ];
      if (moisOfferts != null && Number.isFinite(moisOfferts) && moisOfferts >= 0) {
        next.push({ question_id: MOIS_OFFERTS_SP_QUESTION_ID, valeur: String(Math.round(moisOfferts)) });
      }
      applyReponsesUpdate(next);
    }
  };

  const handleSelectDureeOption = (optionValue: string) => {
    const [dureeStr, moisOffertsStr] = optionValue.split(':');
    const duree = Number(dureeStr);
    const moisOfferts = moisOffertsStr !== undefined ? Number(moisOffertsStr) : undefined;
    handleUpdateDuree(duree, moisOfferts);
  };

  const dureeOverrideActif = reponses.some(
    (r) => r.question_id === DUREE_SP_QUESTION_ID || r.question_id === MOIS_OFFERTS_SP_QUESTION_ID,
  );

  const baremeFinancement = useMemo(
    () => resolveBaremeFinancement((effectiveSpConfigLoyer ?? DEFAULT_CONFIG_LOYER).baremes ?? []),
    [effectiveSpConfigLoyer],
  );

  // Durées proposées = combinaisons (durée, mois offerts) des barèmes (+ la combinaison courante si hors barème).
  const dureeOptions = useMemo(() => {
    const seen = new Set<string>();
    const entries: Array<{ value: string; duree: number; moisOfferts: number }> = [];
    const addEntry = (duree: number, moisOfferts = 0) => {
      if (!Number.isFinite(duree) || duree <= 0) return;
      const d = Math.round(duree);
      const mo =
        effectiveSecteur === 'bureautique'
          ? 0
          : Number.isFinite(moisOfferts) && moisOfferts >= 0
            ? Math.round(moisOfferts)
            : 0;
      const key = `${d}:${mo}`;
      if (seen.has(key)) return;
      seen.add(key);
      entries.push({ value: key, duree: d, moisOfferts: mo });
    };

    const baremes = [...((effectiveSpConfigLoyer ?? DEFAULT_CONFIG_LOYER).baremes ?? [])].sort(
      (a, b) => a.ordre - b.ordre,
    );
    const dureesFinancement = new Set(
      (baremeFinancement?.taux_durees ?? [])
        .filter((t) => Number.isFinite(t.duree_mois) && t.duree_mois > 0)
        .map((t) => Math.round(t.duree_mois)),
    );

    for (const bareme of baremes) {
      for (const t of bareme.taux_durees ?? []) {
        if (dureesFinancement.size > 0 && !dureesFinancement.has(Math.round(t.duree_mois))) continue;
        addEntry(t.duree_mois, t.mois_offerts);
      }
    }

    const currentDuree = cart.loyer?.duree_mois ?? cart.dureeMois;
    const currentMoisOfferts = effectiveSecteur === 'bureautique' ? 0 : (cart.loyer?.mois_offerts ?? 0);
    if (currentDuree > 0) {
      addEntry(currentDuree, currentMoisOfferts);
    }

    return entries.sort((a, b) => a.duree - b.duree || a.moisOfferts - b.moisOfferts);
  }, [effectiveSecteur, effectiveSpConfigLoyer, baremeFinancement, cart.dureeMois, cart.loyer?.duree_mois, cart.loyer?.mois_offerts]);

  const currentDureeOptionValue = `${cart.loyer?.duree_mois ?? cart.dureeMois}:${effectiveSecteur === 'bureautique' ? 0 : (cart.loyer?.mois_offerts ?? 0)}`;

  const handleClientFieldChange = (key: keyof ClientEdit, value: string) => {
    const nextClientEdit: ClientEdit = { ...clientEdit, [key]: value };
    setClientEdit(nextClientEdit);

    const address = clientEditToSpAddress(nextClientEdit, initialSp?.sp_adresse_facturation);
    const nextDonnees = spAddressToClient(donneesExtraites, address);
    setDonneesExtraites(nextDonnees);

    const nextClientRecord = isRecord(nextDonnees.client) ? nextDonnees.client : {};
    let nextReponses = syncLinkedAddresses(questions, reponses, nextClientRecord);
    const billingQ = findAddressQuestion(questions, 'sp_adresse_facturation');
    if (billingQ && !nextReponses.some((r) => r.question_id === billingQ.id)) {
      nextReponses = [...nextReponses, { question_id: billingQ.id, valeur: address }];
    }
    setReponses(nextReponses);

    // SIREN du mandat : suit le SIRET tant qu'il n'a pas été modifié à la main.
    let nextMandatEdit = mandatEdit;
    if (key === 'siret') {
      const prevDerived = deriveSirenFromSiret(clientEdit.siret);
      const nextDerived = deriveSirenFromSiret(value);
      if (!mandatEdit.siren.trim() || mandatEdit.siren === prevDerived) {
        nextMandatEdit = { ...mandatEdit, siren: nextDerived };
        setMandatEdit(nextMandatEdit);
      }
    }

    scheduleAutoSave(
      nextReponses,
      nextDonnees,
      nextClientEdit,
      fournisseurPropose,
      livraisonIdentique,
      adresseLivraisonEdit,
      nextMandatEdit,
    );
  };

  const handleFournisseurChange = (value: string) => {
    setFournisseurPropose(value);
    scheduleAutoSave(
      reponses,
      donneesExtraites,
      clientEdit,
      value,
      livraisonIdentique,
      adresseLivraisonEdit,
      mandatEdit,
    );
  };

  const handleLivraisonIdentiqueChange = (checked: boolean) => {
    setLivraisonIdentique(checked);
    let nextLivraison = adresseLivraisonEdit;
    if (!checked && !adresseLivraisonEdit.adresse && !adresseLivraisonEdit.ville) {
      nextLivraison = { ...clientEdit };
      setAdresseLivraisonEdit(nextLivraison);
    }
    const identQ = findAddressQuestion(questions, 'sp_livraison_identique');
    let nextReponses = reponses;
    if (identQ) {
      nextReponses = [
        ...reponses.filter((r) => r.question_id !== identQ.id),
        { question_id: identQ.id, valeur: checked },
      ];
      setReponses(nextReponses);
    }
    scheduleAutoSave(
      nextReponses,
      donneesExtraites,
      clientEdit,
      fournisseurPropose,
      checked,
      nextLivraison,
      mandatEdit,
    );
  };

  const handleLivraisonFieldChange = (key: keyof ClientEdit, value: string) => {
    const nextLivraison: ClientEdit = { ...adresseLivraisonEdit, [key]: value };
    setAdresseLivraisonEdit(nextLivraison);

    const deliveryQ = findAddressQuestion(questions, 'sp_adresse_livraison');
    let nextReponses = reponses;
    if (deliveryQ) {
      const addr = clientEditToSpAddress(nextLivraison, initialSp?.sp_adresse_livraison ?? undefined);
      nextReponses = [
        ...reponses.filter((r) => r.question_id !== deliveryQ.id),
        { question_id: deliveryQ.id, valeur: addr },
      ];
      setReponses(nextReponses);
    }

    scheduleAutoSave(
      nextReponses,
      donneesExtraites,
      clientEdit,
      fournisseurPropose,
      livraisonIdentique,
      nextLivraison,
      mandatEdit,
    );
  };

  const handleMandatFieldChange = (key: keyof SepaMandatEdit, value: string) => {
    const nextMandatEdit: SepaMandatEdit = { ...mandatEdit, [key]: value };
    setMandatEdit(nextMandatEdit);
    scheduleAutoSave(
      reponses,
      donneesExtraites,
      clientEdit,
      fournisseurPropose,
      livraisonIdentique,
      adresseLivraisonEdit,
      nextMandatEdit,
    );
  };

  const handleMandatReprendreClient = () => {
    const nextMandatEdit: SepaMandatEdit = {
      ...mandatEdit,
      siren: deriveSirenFromSiret(clientEdit.siret) || mandatEdit.siren,
      titulaire:
        clientEdit.raison_sociale ||
        [clientEdit.prenom, clientEdit.nom].filter(Boolean).join(' '),
      adresse: clientEdit.adresse,
      code_postal: clientEdit.code_postal,
      ville: clientEdit.ville,
    };
    setMandatEdit(nextMandatEdit);
    scheduleAutoSave(
      reponses,
      donneesExtraites,
      clientEdit,
      fournisseurPropose,
      livraisonIdentique,
      adresseLivraisonEdit,
      nextMandatEdit,
    );
  };

  const abosFixe = cart.abonnements.fixe;
  const abosMobile = cart.abonnements.mobile;
  const abosInternet = cart.abonnements.internet;
  const abosTotal = cart.abonnements.totalMensuel;
  const loyerMensuel = cart.loyer?.loyer_mensuel ?? null;
  const materielTotalFinal = cart.materiel;
  const installationsTotal = cart.installations;
  const fasTotalFinal = cart.fas;
  const cadeauxTotalFinal = cart.cadeaux;
  const indemnitesTotalFinal = cart.indemnites;
  const remiseMoisOffertFinal = cart.remiseMoisOffert;
  const totalPonctuelFinal = cart.totalPonctuel;
  const totalMensuelFinal = cart.totalMensuelFinal;
  const montantAnneeLissee =
    loyerMensuel != null
      ? calculerMontantAnneeLissee(abosTotal, effectiveSpConfigLoyer?.multiplicateur_annee_lissee)
      : undefined;
  const montantFinance = calculerMontantFinance(cart.loyer, effectiveSpConfigLoyer?.formule) ?? undefined;
  const saCopiesMensuelles = useMemo(
    () => (effectiveSecteur === 'bureautique' ? estimateSaMonthlyCopies(donneesExtraites) : null),
    [donneesExtraites, effectiveSecteur],
  );
  const trimestresRestants = useMemo(() => {
    const parsed = parseInt(trimestresRestantsDraft.replace(',', '.'), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }, [trimestresRestantsDraft]);
  const copiesMultiplier = 3 * (trimestresRestants ?? 1);
  const copiesUnit = trimestresRestants
    ? `/ ${trimestresRestants} trimestre${trimestresRestants > 1 ? 's' : ''}`
    : '/ trimestre';

  const copieurLines = useMemo(
    () =>
      effectiveSecteur === 'bureautique'
        ? cart.lines.filter((l) => (resolveCatalogueProduct(l)?.categorie ?? l.categorie) === 'copieur')
        : [],
    [cart.lines, effectiveSecteur, resolveCatalogueProduct],
  );

  const saCopiesSelection = useMemo<SaCopiesSelectionContext | undefined>(() => {
    if (effectiveSecteur !== 'bureautique' || !saCopiesMensuelles || saCopiesMensuelles.total <= 0) {
      return undefined;
    }
    const machines = saCopiesMensuelles.machines ?? [];
    const isMultipleCopieurs = copieurLines.length > 1 || machines.length > 1;
    const noirOptions: SaCopiesOption[] = [];
    const couleurOptions: SaCopiesOption[] = [];

    if (machines.length > 1) {
      for (const m of machines) {
        if (m.noir > 0) {
          const val = String(Math.round(m.noir * copiesMultiplier));
          noirOptions.push({
            value: val,
            label: formatCopiesCount(Number(val)),
          });
        }
        if (m.couleur > 0) {
          const val = String(Math.round(m.couleur * copiesMultiplier));
          couleurOptions.push({
            value: val,
            label: formatCopiesCount(Number(val)),
          });
        }
      }
    } else {
      if (saCopiesMensuelles.noir > 0) {
        const val = String(Math.round(saCopiesMensuelles.noir * copiesMultiplier));
        noirOptions.push({
          value: val,
          label: formatCopiesCount(Number(val)),
        });
      }
      if (saCopiesMensuelles.couleur > 0) {
        const val = String(Math.round(saCopiesMensuelles.couleur * copiesMultiplier));
        couleurOptions.push({
          value: val,
          label: formatCopiesCount(Number(val)),
        });
      }
    }

    const usedNoirCounts = new Map<string, number>();
    const usedCouleurCounts = new Map<string, number>();
    for (const l of copieurLines) {
      const nb = parseBureautiqueNumber(l.bureautiqueSpecs?.volume_inclus_nb);
      if (nb > 0) {
        const k = String(Math.round(nb));
        usedNoirCounts.set(k, (usedNoirCounts.get(k) ?? 0) + 1);
      }
      const coul = parseBureautiqueNumber(l.bureautiqueSpecs?.volume_inclus_couleur);
      if (coul > 0) {
        const k = String(Math.round(coul));
        usedCouleurCounts.set(k, (usedCouleurCounts.get(k) ?? 0) + 1);
      }
    }

    return {
      isMultipleCopieurs,
      noirOptions,
      couleurOptions,
      usedNoirCounts,
      usedCouleurCounts,
    };
  }, [effectiveSecteur, saCopiesMensuelles, copieurLines, copiesMultiplier]);

  useEffect(() => {
    if (
      effectiveSecteur !== 'bureautique' ||
      !saCopiesMensuelles ||
      saCopiesMensuelles.total <= 0 ||
      (saCopiesMensuelles.machines?.length ?? 0) > 1 ||
      copieurLines.length !== 1
    ) {
      return;
    }
    const line = copieurLines[0];
    const hasNb = Boolean(line.bureautiqueSpecs?.volume_inclus_nb?.trim());
    const hasCoul = Boolean(line.bureautiqueSpecs?.volume_inclus_couleur?.trim());
    if (hasNb || hasCoul) return;

    const patch: Partial<SpBureautiqueSpecs> = {};
    if (saCopiesMensuelles.noir > 0) {
      patch.volume_inclus_nb = String(Math.round(saCopiesMensuelles.noir * copiesMultiplier));
    }
    if (saCopiesMensuelles.couleur > 0) {
      patch.volume_inclus_couleur = String(Math.round(saCopiesMensuelles.couleur * copiesMultiplier));
    }
    if (Object.keys(patch).length === 0) return;

    const next = setLineBureautiqueSpecsInReponses(
      reponses,
      line,
      resolveCatalogueProduct(line),
      patch,
    );
    applyReponsesUpdate(next);
  }, [
    effectiveSecteur,
    saCopiesMensuelles,
    copieurLines,
    copiesMultiplier,
    reponses,
    resolveCatalogueProduct,
    applyReponsesUpdate,
  ]);

  const handleTrimestresRestantsChange = (nextDraft: string) => {
    const prevMultiplier = copiesMultiplier;
    const parsed = parseInt(nextDraft.replace(',', '.'), 10);
    const nextTrimestres = Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    const nextMultiplier = 3 * (nextTrimestres ?? 1);
    setTrimestresRestantsDraft(nextDraft);

    if (!saCopiesMensuelles || saCopiesMensuelles.total <= 0 || nextMultiplier === prevMultiplier) {
      return;
    }

    const machines = saCopiesMensuelles.machines ?? [];
    const isSingle = copieurLines.length === 1 && machines.length <= 1;

    const noirMap = new Map<string, string>();
    const couleurMap = new Map<string, string>();
    if (saCopiesMensuelles.noir > 0) {
      noirMap.set(
        String(Math.round(saCopiesMensuelles.noir * prevMultiplier)),
        String(Math.round(saCopiesMensuelles.noir * nextMultiplier)),
      );
    }
    if (saCopiesMensuelles.couleur > 0) {
      couleurMap.set(
        String(Math.round(saCopiesMensuelles.couleur * prevMultiplier)),
        String(Math.round(saCopiesMensuelles.couleur * nextMultiplier)),
      );
    }
    for (const m of machines) {
      if (m.noir > 0) {
        noirMap.set(
          String(Math.round(m.noir * prevMultiplier)),
          String(Math.round(m.noir * nextMultiplier)),
        );
      }
      if (m.couleur > 0) {
        couleurMap.set(
          String(Math.round(m.couleur * prevMultiplier)),
          String(Math.round(m.couleur * nextMultiplier)),
        );
      }
    }

    let nextReponses = reponses;
    let changed = false;
    for (const line of copieurLines) {
      const curNb = parseBureautiqueNumber(line.bureautiqueSpecs?.volume_inclus_nb);
      const curCoul = parseBureautiqueNumber(line.bureautiqueSpecs?.volume_inclus_couleur);
      const curNbKey = curNb > 0 ? String(Math.round(curNb)) : '';
      const curCoulKey = curCoul > 0 ? String(Math.round(curCoul)) : '';

      const patch: Partial<SpBureautiqueSpecs> = {};
      if (isSingle && saCopiesMensuelles.noir > 0) {
        patch.volume_inclus_nb = String(Math.round(saCopiesMensuelles.noir * nextMultiplier));
      } else if (curNbKey && noirMap.has(curNbKey)) {
        patch.volume_inclus_nb = noirMap.get(curNbKey);
      }

      if (isSingle && saCopiesMensuelles.couleur > 0) {
        patch.volume_inclus_couleur = String(Math.round(saCopiesMensuelles.couleur * nextMultiplier));
      } else if (curCoulKey && couleurMap.has(curCoulKey)) {
        patch.volume_inclus_couleur = couleurMap.get(curCoulKey);
      }

      if (Object.keys(patch).length > 0) {
        nextReponses = setLineBureautiqueSpecsInReponses(
          nextReponses,
          line,
          resolveCatalogueProduct(line),
          patch,
        );
        changed = true;
      }
    }
    if (changed) {
      applyReponsesUpdate(nextReponses);
    }
  };

  const breakdown = useMemo(
    () =>
      buildSpResumeBreakdown(
        {
          total_mensuel: abosTotal,
          fixe: abosFixe,
          mobile: abosMobile,
          internet: abosInternet,
          autres_mensuels: cart.autresMensuels,
          materiel: materielTotalFinal,
          installations: installationsTotal,
          fas: fasTotalFinal,
          cadeaux: cadeauxTotalFinal,
          autres_ponctuels: cart.autresPonctuels,
          total_ponctuel: totalPonctuelFinal > 0 ? totalPonctuelFinal : undefined,
          loyer_total_ponctuel: loyerMensuel != null ? totalPonctuelFinal : undefined,
          remise_mois_offert:
            effectiveSecteur !== 'bureautique' &&
            effectiveSpConfigLoyer?.mois_offerts_actifs !== false &&
            effectiveSpConfigLoyer?.composantes_base?.mois_offerts !== false
              ? remiseMoisOffertFinal
              : undefined,
          indemnites: indemnitesTotalFinal,
          marge:
            cart.marge !== 0 || effectiveSpConfigLoyer?.widget_marge?.mode === 'automatique'
              ? cart.marge
              : undefined,
          montant_annee_lissee: montantAnneeLissee,
          base_loyer: cart.loyer ? cart.baseLoyer : undefined,
          loyer_trimestriel: cart.loyer?.loyer_trimestriel,
          montant_finance: montantFinance,
        },
        loyerMensuel,
        effectiveSpConfigLoyer?.mode_total_mensuel,
        spLibelles,
        {
          afficherRemiseMoisOffertsNulle: modeDirect && effectiveSecteur !== 'bureautique',
          secteur: effectiveSecteur,
        },
      ),
    [
      abosTotal,
      abosFixe,
      abosMobile,
      abosInternet,
      cart.autresMensuels,
      materielTotalFinal,
      installationsTotal,
      fasTotalFinal,
      cadeauxTotalFinal,
      cart.autresPonctuels,
      totalPonctuelFinal,
      loyerMensuel,
      effectiveSecteur,
      effectiveSpConfigLoyer,
      remiseMoisOffertFinal,
      indemnitesTotalFinal,
      cart.marge,
      cart.loyer,
      cart.baseLoyer,
      montantAnneeLissee,
      montantFinance,
      spLibelles,
      modeDirect,
    ],
  );

  const firstLoyerRow = breakdown.find((row) => row.section === 'loyer')?.key;
  const economieMensuelle = saTotalMensuel > 0 ? saTotalMensuel - totalMensuelFinal : null;

  const questionResponses = useMemo(
    () =>
      spConfigModeDirect?.actif
        ? []
        : reponses.filter((reponse) => !isTechnicalSpResponse(reponse, questionsById)),
    [reponses, questionsById, spConfigModeDirect?.actif],
  );

  const resolvedObjectifs = useMemo(() => {
    if (!spObjectifsConfig.length || !templateId) return [];
    return evaluateObjectifsForRender(spObjectifsConfig, templateId, reponses, currentSp, catalogue, {
      modeDirect,
      panier: cart.lines,
    });
  }, [spObjectifsConfig, templateId, reponses, currentSp, catalogue, modeDirect, cart.lines]);

  // ── Audit complet des champs Coordonnées Client & Adresses ──
  const clientFieldsAudit = useMemo<ClientFieldsAudit>(() => {
    const allChecks: Array<{ label: string; filled: boolean; essential?: boolean }> = [
      { label: 'Raison sociale', filled: Boolean(clientEdit.raison_sociale.trim()), essential: true },
      { label: 'Nom', filled: Boolean(clientEdit.nom.trim()) },
      { label: 'Prénom', filled: Boolean(clientEdit.prenom.trim()) },
      { label: 'Fonction', filled: Boolean(clientEdit.fonction.trim()) },
      { label: 'E-mail', filled: Boolean(clientEdit.email.trim()) },
      { label: 'Ligne mobile', filled: Boolean(clientEdit.mobile.trim()) },
      { label: 'Ligne fixe', filled: Boolean(clientEdit.fixe.trim()) },
      { label: 'Adresse', filled: Boolean(clientEdit.adresse.trim()), essential: true },
      { label: 'Code postal', filled: Boolean(clientEdit.code_postal.trim()), essential: true },
      { label: 'Ville', filled: Boolean(clientEdit.ville.trim()), essential: true },
      { label: 'SIRET', filled: Boolean(clientEdit.siret.trim()) },
    ];

    if (!livraisonIdentique) {
      allChecks.push(
        { label: 'Adresse livraison', filled: Boolean(adresseLivraisonEdit.adresse.trim()), essential: true },
        { label: 'CP livraison', filled: Boolean(adresseLivraisonEdit.code_postal.trim()), essential: true },
        { label: 'Ville livraison', filled: Boolean(adresseLivraisonEdit.ville.trim()), essential: true },
      );
    }

    if (sepaMandatActif) {
      allChecks.push(
        { label: 'Titulaire (mandat SEPA)', filled: Boolean(mandatEdit.titulaire.trim()), essential: true },
        { label: 'Adresse (mandat SEPA)', filled: Boolean(mandatEdit.adresse.trim()), essential: true },
        { label: 'CP (mandat SEPA)', filled: Boolean(mandatEdit.code_postal.trim()), essential: true },
        { label: 'Ville (mandat SEPA)', filled: Boolean(mandatEdit.ville.trim()), essential: true },
        { label: 'Pays (mandat SEPA)', filled: Boolean(mandatEdit.pays.trim()) },
        { label: 'SIREN (mandat SEPA)', filled: Boolean(mandatEdit.siren.trim()) },
        { label: 'IBAN', filled: Boolean(mandatEdit.iban.trim()), essential: true },
        { label: 'BIC', filled: Boolean(mandatEdit.bic.trim()) },
      );
    }

    const emptyLabels = allChecks.filter((c) => !c.filled).map((c) => c.label);
    const essentialMissing = allChecks.filter((c) => c.essential && !c.filled).map((c) => c.label);
    if (!clientEdit.email.trim() && !clientEdit.mobile.trim() && !clientEdit.fixe.trim()) {
      essentialMissing.push('Au moins un contact (email ou tél)');
    }

    return {
      filledCount: allChecks.length - emptyLabels.length,
      totalCount: allChecks.length,
      emptyLabels,
      essentialMissing,
    };
  }, [clientEdit, livraisonIdentique, adresseLivraisonEdit, sepaMandatActif, mandatEdit]);

  // ── Checklist & Alertes Anti-oubli ──
  // Distingue explicitement :
  // - 'warning' : Présent dans la SA mais à 0 dans la SP (ou remises éligibles oubliées / champs essentiels manquants)
  // - 'zero'    : À 0 (en SA et en SP) — signale que la catégorie est à zéro au cas où le commercial souhaite en ajouter en SP
  // - 'partial' : Champs client partiellement remplis (tous les champs ne sont pas obligatoires, mais signale ceux qui sont vides)
  // - 'complete': Renseigné / Complet
  const checklistItems = useMemo<SpChecklistItem[]>(() => {
    const items: SpChecklistItem[] = [];
    const saMobileCount = saCart.details.filter((d) => d.categorie === 'mobile').length;
    const saFixeCount = saCart.details.filter((d) => d.categorie === 'fixe').length;
    const saInternetCount = saCart.details.filter((d) => d.categorie === 'internet').length;

    const pushTelecomItems = () => {
      if (hasFrameCategory('mobile')) {
        const count = grouped.mobile.length;
        const hasSa = saCart.lignesMobiles > 0 || saMobileCount > 0;
        items.push({
          id: 'mobile',
          label: lbl('mobile'),
          shortBadge:
            count > 0
              ? `${count} (${formatEuroValue(abosMobile)}/m)`
              : hasSa
                ? `SA (${saMobileCount || 1}) → 0 SP`
                : 'À zéro (0)',
          status: count > 0 ? 'complete' : hasSa ? 'warning' : 'zero',
          hint:
            count > 0
              ? `${count} ligne${count > 1 ? 's' : ''} (${formatEuroValue(abosMobile)}/mois)`
              : hasSa
                ? `Disponible dans la SA (${saMobileCount || 1} ligne${saMobileCount > 1 ? 's' : ''} · ${formatEuroValue(saCart.lignesMobiles)}/m) mais à 0 dans la SP`
                : 'À 0 (absent de la SA) — Vérifiez si vous souhaitez en ajouter dans la SP',
          sectionAnchor: 'sp-sec-mobile',
          tabTarget: 'telecom',
        });
      }

      if (hasFrameCategory('fixe')) {
        const count = grouped.fixe.length;
        const hasSa = saCart.lignesFixes > 0 || saFixeCount > 0;
        items.push({
          id: 'fixe',
          label: lbl('fixe'),
          shortBadge:
            count > 0
              ? `${count} (${formatEuroValue(abosFixe)}/m)`
              : hasSa
                ? `SA (${saFixeCount || 1}) → 0 SP`
                : 'À zéro (0)',
          status: count > 0 ? 'complete' : hasSa ? 'warning' : 'zero',
          hint:
            count > 0
              ? `${count} ligne${count > 1 ? 's' : ''} (${formatEuroValue(abosFixe)}/mois)`
              : hasSa
                ? `Disponible dans la SA (${saFixeCount || 1} ligne${saFixeCount > 1 ? 's' : ''} · ${formatEuroValue(saCart.lignesFixes)}/m) mais à 0 dans la SP`
                : 'À 0 (absent de la SA) — Vérifiez si vous souhaitez en ajouter dans la SP',
          sectionAnchor: 'sp-sec-fixe',
          tabTarget: 'telecom',
        });
      }

      if (hasFrameCategory('internet')) {
        const count = grouped.internet.length;
        const hasSa = saCart.lignesInternet > 0 || saInternetCount > 0;
        items.push({
          id: 'internet',
          label: lbl('internet'),
          shortBadge:
            count > 0
              ? `${count} (${formatEuroValue(abosInternet)}/m)`
              : hasSa
                ? `SA (${saInternetCount || 1}) → 0 SP`
                : 'À zéro (0)',
          status: count > 0 ? 'complete' : hasSa ? 'warning' : 'zero',
          hint:
            count > 0
              ? `${count} accès (${formatEuroValue(abosInternet)}/mois)`
              : hasSa
                ? `Disponible dans la SA (${formatEuroValue(saCart.lignesInternet)}/m) mais à 0 dans la SP`
                : 'À 0 (absent de la SA) — Vérifiez si vous souhaitez en ajouter dans la SP',
          sectionAnchor: 'sp-sec-internet',
          tabTarget: 'telecom',
        });
      }
    };

    const pushMaterielItems = () => {
      if (hasFrameCategory('materiel')) {
        const count = grouped.materiel.length;
        const hasSaLocations = saCart.locations > 0;
        const totalMat =
          effectiveSecteur === 'bureautique'
            ? materielTotalFinal
            : materielTotalFinal + installationsTotal;
        items.push({
          id: 'materiel',
          label: lbl('materiel'),
          shortBadge:
            count > 0
              ? `${count} (${formatEuroValue(totalMat)})`
              : hasSaLocations
                ? 'SA Locations → 0 SP'
                : 'À zéro (0)',
          status: count > 0 ? 'complete' : hasSaLocations ? 'warning' : 'zero',
          hint:
            count > 0
              ? `${count} élément${count > 1 ? 's' : ''} (${formatEuroValue(totalMat)})`
              : hasSaLocations
                ? `Locations présentes dans la SA (${formatEuroValue(saCart.locations)}/m) mais aucun matériel en SP`
                : `À 0 — Aucun élément dans ${lbl('materiel').toLowerCase()}`,
          sectionAnchor: 'sp-sec-materiel',
          tabTarget: 'materiel',
        });
      }

      if (hasFrameCategory('options')) {
        const count = grouped.options.length;
        items.push({
          id: 'options',
          label: lbl('installations'),
          shortBadge:
            count > 0
              ? `${count} (${formatEuroValue(installationsTotal)})`
              : 'À zéro (0)',
          status: count > 0 ? 'complete' : 'zero',
          hint:
            count > 0
              ? `${count} option${count > 1 ? 's' : ''} (${formatEuroValue(installationsTotal)})`
              : `À 0 — Aucune option ajoutée en SP`,
          sectionAnchor: 'sp-sec-options',
          tabTarget: 'materiel',
        });
      }

      if (hasFasFrame) {
        items.push({
          id: 'fas',
          label: lbl('fas'),
          shortBadge: fasTotalFinal > 0 ? formatEuroValue(fasTotalFinal) : 'À zéro (0 €)',
          status: fasTotalFinal > 0 ? 'complete' : 'zero',
          hint:
            fasTotalFinal > 0
              ? `${grouped.fas.length} produit${grouped.fas.length > 1 ? 's' : ''} avec FAS (${formatEuroValue(fasTotalFinal)})`
              : 'À 0,00 € — Aucun frais d’accès au service renseigné',
          sectionAnchor: 'sp-sec-fas',
          tabTarget: 'materiel',
        });
      }
    };

    if (effectiveSecteur === 'bureautique') {
      pushMaterielItems();
      pushTelecomItems();
    } else {
      pushTelecomItems();
      pushMaterielItems();
    }

    if (hasFrameCategory('cadeaux')) {
      const count = grouped.cadeaux.length;
      items.push({
        id: 'cadeaux',
        label: lbl('cadeaux'),
        shortBadge: count > 0 ? `${count} (${formatEuroValue(cadeauxTotalFinal)})` : 'À zéro (0)',
        status: count > 0 ? 'complete' : 'zero',
        hint:
          count > 0
            ? `${count} avantage${count > 1 ? 's' : ''} (${formatEuroValue(cadeauxTotalFinal)})`
            : `À 0 — Aucun élément dans ${lbl('cadeaux').toLowerCase()}`,
        sectionAnchor: 'sp-sec-cadeaux',
        tabTarget: 'remises',
      });
    }

    if (eligibleDiscountProducts.length > 0 || visible('indemnites')) {
      const unappliedManual =
        modeRemisesOperateur === 'manuel' &&
        eligibleDiscountProducts.length > 0 &&
        !hasAppliedDiscounts;
      const isIndemZero = visible('indemnites') && indemnitesTotalFinal === 0;

      items.push({
        id: 'remises',
        label: 'Indemnités & Remises',
        shortBadge: unappliedManual
          ? `${eligibleDiscountProducts.length} remise(s) à appliquer`
          : indemnitesTotalFinal > 0
            ? formatEuroValue(indemnitesTotalFinal)
            : hasAppliedDiscounts
              ? `${lbl('indemnites')} 0 € · Remises OK`
              : 'À zéro (0 €)',
        status: unappliedManual
          ? 'warning'
          : isIndemZero && !hasAppliedDiscounts
            ? 'zero'
            : 'complete',
        hint: unappliedManual
          ? `${eligibleDiscountProducts.length} remise${eligibleDiscountProducts.length > 1 ? 's' : ''} opérateur éligible${eligibleDiscountProducts.length > 1 ? 's' : ''} non appliquée${eligibleDiscountProducts.length > 1 ? 's' : ''} !`
          : isIndemZero
            ? `${lbl('indemnites')} à 0,00 €${hasAppliedDiscounts ? ' (Remises opérateur actives)' : ' — Vérifiez s’il y a un rachat à prévoir'}`
            : `${lbl('indemnites')} : ${formatEuroValue(indemnitesTotalFinal)}${hasAppliedDiscounts ? ' · Remises actives' : ''}`,
        sectionAnchor: 'sp-sec-indemnites',
        tabTarget: 'remises',
      });
    }

    if (visible('marge') || cart.loyer != null) {
      const margeNegative = visible('marge') && cart.marge < 0;
      const margeZero = visible('marge') && cart.marge === 0;
      items.push({
        id: 'marge_loyer',
        label: visible('marge') ? `${lbl('marge')} & Loyer` : 'Loyer & Financement',
        shortBadge: visible('marge')
          ? cart.marge === 0
            ? 'Marge à 0 €'
            : formatEuroValue(cart.marge)
          : formatEuroValue(loyerMensuel ?? 0),
        status:
          cart.margeErreur || margeNegative
            ? 'warning'
            : margeZero
              ? 'zero'
              : 'complete',
        hint:
          cart.margeErreur ||
          (margeNegative
            ? `Attention : ${lbl('marge')} négative (${formatEuroValue(cart.marge)})`
            : margeZero
              ? `${lbl('marge')} à 0,00 € — Vérifiez si la marge doit être renseignée`
              : `${lbl('marge')} : ${formatEuroValue(cart.marge)}${loyerMensuel != null ? ` · ${lbl('loyer_mensuel')} : ${formatEuroValue(loyerMensuel)}/mois` : ''}`),
        sectionAnchor: 'sp-sec-financement',
        tabTarget: 'financement',
      });
    }

    const { filledCount, totalCount, emptyLabels, essentialMissing } = clientFieldsAudit;
    items.push({
      id: 'client',
      label: 'Client & Adresses',
      shortBadge:
        emptyLabels.length === 0
          ? `Complet (${totalCount}/${totalCount})`
          : `${filledCount}/${totalCount} remplis`,
      status:
        essentialMissing.length > 0
          ? 'warning'
          : emptyLabels.length > 0
            ? 'partial'
            : 'complete',
      hint:
        emptyLabels.length === 0
          ? `Tous les champs sont remplis (${clientEdit.raison_sociale})`
          : `Champs non remplis (${emptyLabels.length}) : ${emptyLabels.join(', ')}`,
      sectionAnchor: 'sp-sec-client',
      tabTarget: 'client',
    });

    return items;
  }, [
    effectiveSecteur,
    hasFrameCategory,
    hasFasFrame,
    saCart,
    visible,
    lbl,
    grouped,
    abosMobile,
    abosFixe,
    abosInternet,
    materielTotalFinal,
    installationsTotal,
    fasTotalFinal,
    cadeauxTotalFinal,
    eligibleDiscountProducts.length,
    modeRemisesOperateur,
    hasAppliedDiscounts,
    indemnitesTotalFinal,
    cart.loyer,
    cart.marge,
    cart.margeErreur,
    loyerMensuel,
    clientEdit.raison_sociale,
    clientFieldsAudit,
  ]);

  const warningCount = useMemo(
    () => checklistItems.filter((item) => item.status === 'warning').length,
    [checklistItems],
  );
  const attentionCount = useMemo(
    () => checklistItems.filter((item) => item.status !== 'complete').length,
    [checklistItems],
  );

  return {
    propositionId,
    spVariantId,
    questions,
    catalogue,
    catalogueMap,
    resolveCatalogueProduct,
    reponses,
    donneesExtraites,
    fournisseurPropose,
    clientEdit,
    livraisonIdentique,
    adresseLivraisonEdit,
    sepaMandatActif,
    mandatEdit,
    editingClientSection,
    setEditingClientSection,
    editingLoyer,
    setEditingLoyer,
    loyerDraft,
    setLoyerDraft,
    editingMargeHero,
    setEditingMargeHero,
    margeDraft,
    setMargeDraft,
    editingDiscountProductId,
    setEditingDiscountProductId,
    discountOverrides,
    setDiscountOverrides,
    saveStatus,
    lbl,
    visible,
    secteur: effectiveSecteur,
    questionsById,
    modeDirect,
    modeRemisesOperateur,
    appliedDiscountsMap,
    hasAppliedDiscounts,
    cart,
    saCart,
    saTotalMensuel,
    eligibleDiscountProducts,
    currentSp,
    saNumeros,
    usedNumeroDigits,
    grouped,
    hasFrameCategory,
    hasFasFrame,
    handleUpdateLine,
    handleUpdateNumero,
    handleUpdateBureautiqueSpecs,
    handleDeleteLine,
    handleAddProduct,
    handleCreateAndAddProduct,
    handleUpdateIndemnites,
    autoMargeMode,
    loyerModifiable,
    handleUpdateMarge,
    handleUpdateLoyerManuel,
    handleUpdateRemiseMoisOfferts,
    handleUpdateDuree,
    handleSelectDureeOption,
    currentDureeOptionValue,
    dureeOverrideActif,
    dureeOptions,
    handleApplyManualDiscounts,
    handleRemoveDiscounts,
    handleClientFieldChange,
    handleFournisseurChange,
    handleLivraisonIdentiqueChange,
    handleLivraisonFieldChange,
    handleMandatFieldChange,
    handleMandatReprendreClient,
    abosFixe,
    abosMobile,
    abosInternet,
    abosTotal,
    loyerMensuel,
    materielTotalFinal,
    installationsTotal,
    fasTotalFinal,
    cadeauxTotalFinal,
    indemnitesTotalFinal,
    remiseMoisOffertFinal,
    totalPonctuelFinal,
    totalMensuelFinal,
    montantAnneeLissee,
    montantFinance,
    saCopiesMensuelles,
    saCopiesSelection,
    trimestresRestantsDraft,
    handleTrimestresRestantsChange,
    copiesMultiplier,
    copiesUnit,
    breakdown,
    firstLoyerRow,
    economieMensuelle,
    questionResponses,
    resolvedObjectifs,
    checklistItems,
    clientFieldsAudit,
    warningCount,
    attentionCount,
    spConfigLoyer: effectiveSpConfigLoyer,
    spConfigResiliation,
    indemnitesReferenceDate,
    spLibelles,
    applyReponsesUpdate,
  };
}

export type SpResumeController = ReturnType<typeof useEditableSpResumeController>;

// ─────────────────────────────────────────────────────────────────────────────
// Composants UI du Résumé SP
// ─────────────────────────────────────────────────────────────────────────────

export function CategoryStatusPill({ item }: { item?: SpChecklistItem }) {
  if (!item) return null;
  if (item.status === 'warning') {
    return (
      <span
        title={item.hint}
        className="inline-flex items-center gap-1 rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[11px] font-semibold text-amber-900"
      >
        <AlertTriangle className="w-3 h-3 text-amber-600 shrink-0" />
        Présent en SA → 0 en SP
      </span>
    );
  }
  if (item.status === 'zero') {
    return (
      <span
        title={item.hint}
        className="inline-flex items-center gap-1 rounded-full bg-blue-50 border border-blue-200 px-2 py-0.5 text-[11px] font-medium text-blue-800"
      >
        <Info className="w-3 h-3 text-blue-600 shrink-0" />
        À zéro (0)
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
      <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
      Rempli
    </span>
  );
}

export function SaveStatusBadge({ saveStatus }: { saveStatus: SpResumeController['saveStatus'] }) {
  if (saveStatus === 'idle') return null;
  return (
    <div className="inline-flex items-center text-xs">
      {saveStatus === 'saving' && (
        <span className="inline-flex items-center gap-1.5 text-slate-500 bg-slate-100 px-2.5 py-1 rounded-full">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          Enregistrement…
        </span>
      )}
      {saveStatus === 'saved' && (
        <span className="inline-flex items-center gap-1 text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full font-medium">
          <Check className="w-3.5 h-3.5" />
          Enregistré
        </span>
      )}
      {saveStatus === 'error' && (
        <span className="inline-flex items-center gap-1 text-red-700 bg-red-50 border border-red-200 px-2.5 py-1 rounded-full font-medium">
          Erreur de sauvegarde
        </span>
      )}
    </div>
  );
}

export function CompactTopKpiBanner({
  ctrl,
  onOpenDetailsModal,
}: {
  ctrl: SpResumeController;
  onOpenDetailsModal?: () => void;
}) {
  const [showAllBreakdown, setShowAllBreakdown] = useState(false);
  const [showNoirMachines, setShowNoirMachines] = useState(false);
  const [showCouleurMachines, setShowCouleurMachines] = useState(false);

  const deduplicatedBreakdown = useMemo(() => {
    const headerVisibleKeys = new Set<SpLibelleKey>();
    if (ctrl.visible('total_mensuel')) headerVisibleKeys.add('total_mensuel');
    if (ctrl.visible('total_ponctuel')) headerVisibleKeys.add('total_ponctuel');
    if (ctrl.loyerMensuel != null && ctrl.visible('loyer_mensuel')) headerVisibleKeys.add('loyer_mensuel');
    if (ctrl.visible('marge')) headerVisibleKeys.add('marge');

    const seenLabelValue = new Set<string>();
    return ctrl.breakdown.filter((row) => {
      if (headerVisibleKeys.has(row.key)) return false;
      if (
        row.key === 'loyer_total_ponctuel' &&
        headerVisibleKeys.has('total_ponctuel') &&
        row.value === ctrl.totalPonctuelFinal
      ) {
        return false;
      }
      const signature = `${row.label.toLowerCase().trim()}::${row.value}`;
      if (seenLabelValue.has(signature)) return false;
      seenLabelValue.add(signature);
      return true;
    });
  }, [ctrl]);

  const showCopiesBanner =
    ctrl.saCopiesMensuelles != null &&
    ctrl.saCopiesMensuelles.total > 0 &&
    ctrl.visible('copies_mensuelles');
  const copiesMachines = ctrl.saCopiesMensuelles?.machines ?? [];
  const hasMultipleMachines = copiesMachines.length > 1;
  const copiesMultiplier = ctrl.copiesMultiplier;
  const copiesUnit = ctrl.copiesUnit;

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-4">
        {/* Gauche : Total mensuel proposé + Économie + Engagement */}
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Total mensuel proposé
            </p>
            <div className="flex items-baseline gap-2">
              <p className="text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums">
                {formatEuroValue(ctrl.totalMensuelFinal)}
              </p>
              <span className="text-xs text-slate-400 font-medium">/mois HT</span>
            </div>
          </div>

          {ctrl.economieMensuelle !== null && Math.abs(ctrl.economieMensuelle) >= 0.01 && (
            <div
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-semibold ${
                ctrl.economieMensuelle > 0
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-red-50 border-red-200 text-red-700'
              }`}
            >
              <TrendingDown
                className={`w-3.5 h-3.5 ${
                  ctrl.economieMensuelle > 0 ? 'text-emerald-600' : 'text-red-600 rotate-180'
                }`}
              />
              <span>
                {ctrl.economieMensuelle > 0 ? 'Économie' : 'Surcoût'}{' '}
                {formatEuroValue(Math.abs(ctrl.economieMensuelle))}/mois
                <span className="hidden sm:inline opacity-80">
                  {' '}
                  ({formatEuroValue(Math.abs(ctrl.economieMensuelle) * 12)}/an)
                </span>
              </span>
            </div>
          )}

          {ctrl.cart.loyer && (
            <span
              className={`relative inline-flex items-center gap-1 text-xs bg-slate-100 text-slate-700 rounded-full font-medium ${
                ctrl.dureeOptions.length > 1 ? 'pl-2.5 pr-6 py-1' : 'px-2.5 py-1'
              }`}
            >
              Engagement <strong>{ctrl.cart.loyer.duree_mois} mois</strong>
              {ctrl.secteur !== 'bureautique' && ctrl.cart.loyer.mois_offerts
                ? ` · ${ctrl.cart.loyer.mois_offerts} mois offerts`
                : ''}
              {ctrl.dureeOptions.length > 1 && (
                <>
                  <ChevronDown className="absolute right-2 w-3 h-3 text-slate-500 pointer-events-none" />
                  <select
                    value={ctrl.currentDureeOptionValue}
                    onChange={(e) => ctrl.handleSelectDureeOption(e.target.value)}
                    title="Durée d'engagement"
                    aria-label="Durée d'engagement"
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer text-slate-900"
                  >
                    {ctrl.dureeOptions.map((o) => (
                      <option key={o.value} value={o.value} className="bg-white text-slate-900">
                        {o.duree} mois{ctrl.secteur !== 'bureautique' && o.moisOfferts ? ` · ${o.moisOfferts} offerts` : ''}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </span>
          )}
        </div>

        {/* Droite : Métriques clés en ligne + bouton Détails + statut sauvegarde */}
        <div className="flex flex-wrap items-center gap-4">
          <div className="hidden md:flex items-center gap-4 divide-x divide-slate-200 text-xs">
            {ctrl.visible('total_mensuel') && (
              <div className="pl-0">
                <p className="text-[10px] text-slate-400">{ctrl.lbl('total_mensuel')}</p>
                <p className="font-bold text-slate-800 tabular-nums">{formatEuroValue(ctrl.abosTotal)}/m</p>
              </div>
            )}
            {ctrl.visible('total_ponctuel') && (
              <div className="pl-4">
                <p className="text-[10px] text-slate-400">{ctrl.lbl('total_ponctuel')}</p>
                <p className="font-bold text-slate-800 tabular-nums">{formatEuroValue(ctrl.totalPonctuelFinal)}</p>
              </div>
            )}
            {ctrl.loyerMensuel != null && ctrl.visible('loyer_mensuel') && (
              <div className="pl-4">
                <p className="text-[10px] text-slate-400">{ctrl.lbl('loyer_mensuel')}</p>
                <p className="font-bold text-blue-700 tabular-nums">{formatEuroValue(ctrl.loyerMensuel)}/m</p>
              </div>
            )}
            {ctrl.visible('marge') && (
              <div className="pl-4">
                <p className="text-[10px] text-slate-400">{ctrl.lbl('marge')}</p>
                <p
                  className={`font-bold tabular-nums ${
                    ctrl.cart.marge > 0
                      ? 'text-emerald-700'
                      : ctrl.cart.marge < 0
                        ? 'text-red-600'
                        : 'text-slate-800'
                  }`}
                >
                  {formatEuroValue(ctrl.cart.marge)}
                </p>
              </div>
            )}
          </div>

          <SaveStatusBadge saveStatus={ctrl.saveStatus} />

          <button
            type="button"
            onClick={() => {
              if (onOpenDetailsModal) onOpenDetailsModal();
              else setShowAllBreakdown((v) => !v);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
          >
            <span>Détail financier</span>
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showAllBreakdown ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {showCopiesBanner && ctrl.saCopiesMensuelles && (
        <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-2.5 space-y-2">
          <div className="flex flex-col md:flex-row md:flex-nowrap md:items-start md:justify-between gap-2">
            <div className="flex items-center gap-2 pt-1 min-w-0">
              <span className="inline-flex items-center rounded-md bg-indigo-50 border border-indigo-200/80 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 whitespace-nowrap shrink-0">
                Estimé d&apos;après la SA
              </span>
              <span className="text-xs font-medium text-slate-600 whitespace-nowrap truncate">
                {ctrl.lbl('copies_mensuelles')} constatées sur le parc actuel
                {hasMultipleMachines ? ` (${copiesMachines.length} machines)` : ''}
              </span>
            </div>

            <div className="flex flex-nowrap items-start gap-2 shrink-0">
              {/* Bouton Copies Noir & Blanc + flèche en dessous si plusieurs machines */}
              <div className="flex flex-col items-stretch">
                <button
                  type="button"
                  disabled={!hasMultipleMachines}
                  onClick={() => hasMultipleMachines && setShowNoirMachines((v) => !v)}
                  className={`flex flex-col items-center rounded-lg bg-white border px-2.5 py-1.5 transition-colors ${
                    hasMultipleMachines
                      ? showNoirMachines
                        ? 'border-slate-400 bg-slate-50/80 cursor-pointer'
                        : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50/60 cursor-pointer'
                      : 'border-slate-200 cursor-default'
                  }`}
                >
                  <div className="flex items-center justify-between w-full gap-2 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                      <span className="w-2 h-2 rounded-full bg-slate-800 shrink-0" />
                      Copies Noir &amp; Blanc
                    </span>
                    <span className="text-xs sm:text-sm font-bold text-slate-900 tabular-nums">
                      {formatCopiesCount(ctrl.saCopiesMensuelles.noir * copiesMultiplier)}{' '}
                      <span className="text-[11px] font-normal text-slate-500">{copiesUnit}</span>
                    </span>
                  </div>
                  {hasMultipleMachines && (
                    <span className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] text-slate-400">
                      <span>Détail par machine</span>
                      <ChevronDown
                        className={`w-3 h-3 transition-transform ${showNoirMachines ? 'rotate-180 text-slate-700' : ''}`}
                      />
                    </span>
                  )}
                </button>

                {hasMultipleMachines && showNoirMachines && (
                  <div className="mt-1.5 rounded-lg bg-white border border-slate-200 divide-y divide-slate-100 text-xs shadow-xs">
                    {copiesMachines.map((m, idx) => (
                      <div key={`${m.materiel}-nb-${idx}`} className="px-2.5 py-1.5 flex items-center justify-between gap-3">
                        <span className="text-[11px] text-slate-700 font-medium truncate" title={m.materiel}>
                          {m.materiel}
                        </span>
                        <span className="text-[11px] font-bold text-slate-900 tabular-nums shrink-0">
                          {formatCopiesCount(m.noir * copiesMultiplier)} <span className="font-normal text-slate-400">{copiesUnit}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Bouton Copies Couleur + flèche en dessous si plusieurs machines */}
              <div className="flex flex-col items-stretch">
                <button
                  type="button"
                  disabled={!hasMultipleMachines}
                  onClick={() => hasMultipleMachines && setShowCouleurMachines((v) => !v)}
                  className={`flex flex-col items-center rounded-lg bg-white border px-2.5 py-1.5 transition-colors ${
                    hasMultipleMachines
                      ? showCouleurMachines
                        ? 'border-sky-400 bg-sky-50/40 cursor-pointer'
                        : 'border-slate-200 hover:border-sky-300 hover:bg-sky-50/30 cursor-pointer'
                      : 'border-slate-200 cursor-default'
                  }`}
                >
                  <div className="flex items-center justify-between w-full gap-2 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                      <span className="w-2 h-2 rounded-full bg-sky-500 shrink-0" />
                      Copies Couleur
                    </span>
                    <span className="text-xs sm:text-sm font-bold text-sky-700 tabular-nums">
                      {formatCopiesCount(ctrl.saCopiesMensuelles.couleur * copiesMultiplier)}{' '}
                      <span className="text-[11px] font-normal text-slate-500">{copiesUnit}</span>
                    </span>
                  </div>
                  {hasMultipleMachines && (
                    <span className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] text-sky-600/80">
                      <span>Détail par machine</span>
                      <ChevronDown
                        className={`w-3 h-3 transition-transform ${showCouleurMachines ? 'rotate-180 text-sky-700' : ''}`}
                      />
                    </span>
                  )}
                </button>

                {hasMultipleMachines && showCouleurMachines && (
                  <div className="mt-1.5 rounded-lg bg-white border border-sky-200/80 divide-y divide-slate-100 text-xs shadow-xs">
                    {copiesMachines.map((m, idx) => (
                      <div key={`${m.materiel}-coul-${idx}`} className="px-2.5 py-1.5 flex items-center justify-between gap-3">
                        <span className="text-[11px] text-slate-700 font-medium truncate" title={m.materiel}>
                          {m.materiel}
                        </span>
                        <span className="text-[11px] font-bold text-sky-700 tabular-nums shrink-0">
                          {formatCopiesCount(m.couleur * copiesMultiplier)} <span className="font-normal text-slate-400">{copiesUnit}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Champ trimestres restants : multiplie les volumes par la durée saisie */}
            <label className="flex items-center gap-1.5 rounded-lg bg-white border border-slate-200 px-2.5 py-1.5 shrink-0">
              <span className="text-[11px] text-slate-500 whitespace-nowrap">Trimestres restants</span>
              <input
                type="number"
                min={0}
                max={999}
                step={1}
                inputMode="numeric"
                placeholder="—"
                value={ctrl.trimestresRestantsDraft}
                onChange={(e) => ctrl.handleTrimestresRestantsChange(e.target.value)}
                className="w-12 text-right text-sm font-bold text-slate-900 tabular-nums outline-none bg-transparent placeholder:text-slate-300"
                title="Multiplie les volumes trimestriels estimés par le nombre de trimestres restants du contrat SA"
              />
            </label>
          </div>
        </div>
      )}

      {showAllBreakdown && (
        <div className="border-t border-slate-100 bg-slate-50/70 px-4 py-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
          {deduplicatedBreakdown.map((row) => (
            <div
              key={row.key}
              className="rounded-lg bg-white border border-slate-200/80 px-2.5 py-1.5 flex flex-col justify-between"
            >
              <span className="text-[11px] text-slate-500 truncate">{row.label}</span>
              <span
                className={`font-bold tabular-nums mt-0.5 ${
                  row.key === 'marge' && row.value > 0
                    ? 'text-emerald-700'
                    : row.key === 'marge' && row.value < 0
                      ? 'text-red-600'
                      : 'text-slate-900'
                }`}
              >
                {formatEuroValue(row.value)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ProductLineRow({
  line,
  catalogueProduct,
  badgeColorClass,
  saNumeros,
  usedNumeroDigits,
  saCopiesSelection,
  onUpdate,
  onUpdateNumero,
  onUpdateBureautiqueSpecs,
  onDelete,
}: {
  line: CartLine;
  catalogueProduct?: CatalogueProduit;
  badgeColorClass: string;
  saNumeros: string[];
  usedNumeroDigits: Set<string>;
  saCopiesSelection?: SaCopiesSelectionContext;
  onUpdate: (field: 'prix' | 'quantite' | 'fas', value: number) => void;
  onUpdateNumero?: (numero: string) => void;
  onUpdateBureautiqueSpecs?: (patch: Partial<SpBureautiqueSpecs>) => void;
  onDelete: () => void;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const qty = line.quantite > 0 ? line.quantite : 1;
  const prixUnitaire = line.prixTotal / qty;
  const hasRemise = line.prixOriginalTotal != null && line.prixOriginalTotal > line.prixTotal + 0.005;
  const prixUnitaireOriginal = hasRemise && line.prixOriginalTotal != null ? line.prixOriginalTotal / qty : null;
  const isTelecom = TELECOM_CATEGORIES.has(line.categorie);
  const isCopieurProduct = (catalogueProduct?.categorie ?? line.categorie) === 'copieur';
  const specs = isCopieurProduct ? line.bureautiqueSpecs : undefined;
  const availableNoir =
    isCopieurProduct && saCopiesSelection?.isMultipleCopieurs && saCopiesSelection.noirOptions.length > 0
      ? getAvailableCopiesOptions(
          saCopiesSelection.noirOptions,
          saCopiesSelection.usedNoirCounts,
          specs?.volume_inclus_nb,
        )
      : null;
  const availableCouleur =
    isCopieurProduct && saCopiesSelection?.isMultipleCopieurs && saCopiesSelection.couleurOptions.length > 0
      ? getAvailableCopiesOptions(
          saCopiesSelection.couleurOptions,
          saCopiesSelection.usedCouleurCounts,
          specs?.volume_inclus_couleur,
        )
      : null;
  const fournisseur = catalogueProduct?.fournisseur;
  const img = catalogueProduct?.image_url;
  const desc = catalogueProduct?.description;
  const numeroListId = `resume-sa-numeros-${line.instanceId}-${line.produitId ?? line.produitNom}`;
  const ownDigits = (line.numero ?? '').replace(/\D/g, '');
  const availableNumeros = saNumeros.filter((n) => {
    const d = n.replace(/\D/g, '');
    return d === ownDigits || !usedNumeroDigits.has(d);
  });

  return (
    <div className="px-3.5 py-2.5 space-y-2 hover:bg-slate-50/50 transition-colors">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          {img && !isTelecom && line.categorie !== 'internet' && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={img}
              alt={line.produitNom}
              loading="lazy"
              className="w-9 h-9 rounded-lg object-contain bg-white border border-slate-100 shrink-0"
            />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="text-sm font-medium text-slate-900 truncate">{line.produitNom}</p>
              {isTelecom && line.numero && (
                <span
                  className="text-[11px] px-2 py-0.5 bg-purple-50 text-purple-700 rounded-full font-medium"
                  title={`Numéro attribué : ${line.numero}`}
                >
                  {line.numero}
                </span>
              )}
            </div>
            {desc && !isTelecom && line.categorie !== 'internet' && (
              <p className="text-xs text-slate-500 mt-0.5 line-clamp-1">{desc}</p>
            )}
            <div className="flex items-center gap-2 mt-1 flex-wrap">
              {fournisseur && (
                <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${badgeColorClass}`}>
                  {fournisseur}
                </span>
              )}
              {!isTelecom && line.categorie !== 'internet' && line.categorie !== 'cadeau' && (
                <span
                  className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${
                    line.type_frequence === 'unique'
                      ? 'bg-slate-100 text-slate-600'
                      : 'bg-purple-50 text-purple-700'
                  }`}
                >
                  {line.type_frequence === 'unique' ? 'Achat unique' : 'Mensuel'}
                </span>
              )}
              <span className="text-xs text-slate-500">Qté : {qty}</span>
              {hasRemise && prixUnitaireOriginal != null && (
                <span className="text-xs text-slate-400 line-through">
                  {formatEuroValue(prixUnitaireOriginal * qty)}
                </span>
              )}
              {line.fasTotal > 0 && (
                <span className="text-xs text-slate-400">
                  FAS : {formatEuroValue(line.fasTotal)}
                </span>
              )}
              {specs?.volume_inclus_nb && (
                <span className="text-[11px] px-2 py-0.5 bg-slate-100 text-slate-700 rounded-full">
                  N&amp;B : {specs.volume_inclus_nb}
                </span>
              )}
              {specs?.volume_inclus_couleur && (
                <span className="text-[11px] px-2 py-0.5 bg-indigo-50 text-indigo-700 rounded-full">
                  Couleur : {specs.volume_inclus_couleur}
                </span>
              )}
              {specs?.prix_clic_nb && (
                <span className="text-[11px] px-2 py-0.5 bg-slate-100 text-slate-600 rounded-full">
                  Clic N&amp;B : {specs.prix_clic_nb}
                </span>
              )}
              {specs?.prix_clic_couleur && (
                <span className="text-[11px] px-2 py-0.5 bg-indigo-50 text-indigo-600 rounded-full">
                  Clic Coul. : {specs.prix_clic_couleur}
                </span>
              )}
              {(line.copiesCost ?? 0) > 0 && (
                <span className="text-[11px] px-2 py-0.5 bg-emerald-50 text-emerald-700 font-semibold rounded-full tabular-nums">
                  + {formatEuroValue(line.copiesCost ?? 0)} copies
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <div className="text-right">
            <p className="text-sm font-semibold text-slate-900 whitespace-nowrap tabular-nums">
              {formatEuroValue(line.prixTotal + (line.copiesCost ?? 0))}
            </p>
            {(line.copiesCost ?? 0) > 0 && (
              <p className="text-[10px] text-slate-400 whitespace-nowrap tabular-nums">
                Mat. {formatEuroValue(line.prixTotal)}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setIsEditing((v) => !v)}
            title={isEditing ? 'Fermer l’édition' : 'Modifier ce produit'}
            className={`rounded-md p-1.5 transition-colors ${
              isEditing
                ? 'bg-blue-50 text-blue-600'
                : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
            }`}
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onDelete}
            title="Supprimer ce produit"
            className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {isEditing && (
        <div className="rounded-lg border border-blue-100 bg-blue-50/40 p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <label className="text-slate-600 font-medium">
              Prix unitaire ({line.type_frequence === 'mensuel' ? '€/mois' : '€ HT'})
            </label>
            <input
              type="number"
              min={0}
              step={0.01}
              value={Math.round(prixUnitaire * 100) / 100}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                if (Number.isFinite(v) && v >= 0) onUpdate('prix', v * qty);
              }}
              className="w-24 rounded border border-blue-300 bg-white px-2 py-1 text-xs text-slate-900 tabular-nums text-right focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <label className="text-slate-600 font-medium">Quantité</label>
            <input
              type="number"
              min={1}
              step={1}
              value={qty}
              onChange={(e) => {
                const v = parseInt(e.target.value, 10);
                if (Number.isFinite(v) && v >= 1) onUpdate('quantite', Math.max(1, v));
              }}
              className="w-20 rounded border border-blue-300 bg-white px-2 py-1 text-xs text-slate-900 tabular-nums text-right focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <label className="text-slate-600 font-medium">FAS total (€)</label>
            <input
              type="number"
              min={0}
              step={0.01}
              value={Math.round(line.fasTotal * 100) / 100}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                if (Number.isFinite(v) && v >= 0) onUpdate('fas', v);
              }}
              className="w-24 rounded border border-blue-300 bg-white px-2 py-1 text-xs text-slate-900 tabular-nums text-right focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>

          {isTelecom && onUpdateNumero && (
            <div className="flex items-center justify-between gap-2">
              <label className="text-slate-600 font-medium">Numéro</label>
              <input
                type="text"
                inputMode="tel"
                list={numeroListId}
                defaultValue={line.numero ?? ''}
                placeholder="06 12 34 56 78"
                maxLength={20}
                onChange={(e) => {
                  e.currentTarget.value = maskPhoneInput(e.currentTarget.value);
                }}
                onBlur={(e) => onUpdateNumero(e.target.value.trim())}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                }}
                className="w-32 rounded border border-blue-300 bg-white px-2 py-1 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
              {availableNumeros.length > 0 && (
                <datalist id={numeroListId}>
                  {availableNumeros.map((n) => (
                    <option key={n} value={n} />
                  ))}
                </datalist>
              )}
            </div>
          )}

          {isCopieurProduct && onUpdateBureautiqueSpecs && (
            <>
              <div className="flex items-center justify-between gap-2">
                <label className="text-slate-600 font-medium">Copies N&amp;B incluses</label>
                <CopiesComboboxInput
                  value={specs?.volume_inclus_nb ?? ''}
                  placeholder="Ex: 20 200"
                  options={availableNoir}
                  onChange={(val) => onUpdateBureautiqueSpecs({ volume_inclus_nb: val })}
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <label className="text-slate-600 font-medium">Copies Couleur incl.</label>
                <CopiesComboboxInput
                  value={specs?.volume_inclus_couleur ?? ''}
                  placeholder="Ex: 6 000"
                  options={availableCouleur}
                  onChange={(val) => onUpdateBureautiqueSpecs({ volume_inclus_couleur: val })}
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <label className="text-slate-600 font-medium">Coût copie N&amp;B</label>
                <input
                  type="text"
                  value={specs?.prix_clic_nb ?? ''}
                  placeholder="Ex: 0,006 €"
                  onChange={(e) => onUpdateBureautiqueSpecs({ prix_clic_nb: e.target.value })}
                  className="w-24 rounded border border-blue-300 bg-white px-2 py-1 text-xs text-slate-900 text-right focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <label className="text-slate-600 font-medium">Coût copie Couleur</label>
                <input
                  type="text"
                  value={specs?.prix_clic_couleur ?? ''}
                  placeholder="Ex: 0,06 €"
                  onChange={(e) => onUpdateBureautiqueSpecs({ prix_clic_couleur: e.target.value })}
                  className="w-24 rounded border border-blue-300 bg-white px-2 py-1 text-xs text-slate-900 text-right focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function CategoryProductAdder({
  frameCategory,
  frameLabel,
  catalogue,
  onAddProduct,
  onCreateProduct,
  secteur,
  defaultFournisseur,
  defaultOpen = false,
}: {
  frameCategory: FrameCategory;
  frameLabel: string;
  catalogue: CatalogueProduit[];
  onAddProduct: (product: CatalogueProduit) => void;
  onCreateProduct?: (product: CatalogueProduit) => void;
  secteur?: 'telephonie' | 'bureautique';
  defaultFournisseur?: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [search, setSearch] = useState('');
  const [createModalOpen, setCreateModalOpen] = useState(false);

  const resolvedSecteur: 'telephonie' | 'bureautique' = useMemo(() => {
    if (secteur === 'bureautique' || secteur === 'telephonie') return secteur;
    if (frameCategory === 'options') return 'bureautique';
    if (catalogue.length > 0 && catalogue.every((p) => p.secteur_catalogue === 'bureautique')) {
      return 'bureautique';
    }
    return 'telephonie';
  }, [secteur, frameCategory, catalogue]);

  const eligibleProducts = useMemo(
    () =>
      catalogue
        .filter((p) => p.actif !== false && matchesFrameCategory(p, frameCategory, resolvedSecteur))
        .filter((p) => {
          const q = search.trim().toLowerCase();
          if (!q) return true;
          return (
            p.nom.toLowerCase().includes(q) ||
            (p.fournisseur ?? '').toLowerCase().includes(q) ||
            (p.description ?? '').toLowerCase().includes(q)
          );
        }),
    [catalogue, frameCategory, resolvedSecteur, search],
  );

  const handleCreated = (product: CatalogueProduit) => {
    if (onCreateProduct) {
      onCreateProduct(product);
    } else {
      onAddProduct(product);
    }
    setSearch('');
    setOpen(false);
  };

  if (!open) {
    return (
      <>
        <div className="px-3.5 py-2 bg-slate-50/50 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            Ajouter un produit ({frameLabel})
          </button>
          <button
            type="button"
            onClick={() => setCreateModalOpen(true)}
            className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50/70 px-2 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100 transition-colors"
          >
            <Plus className="w-3 h-3" />
            Créer un produit
          </button>
        </div>

        <QuickCreateProductModal
          open={createModalOpen}
          onClose={() => setCreateModalOpen(false)}
          secteur={resolvedSecteur}
          lockedFrameCategory={frameCategory}
          frameLabel={frameLabel}
          initialName=""
          defaultFournisseur={defaultFournisseur}
          onProductCreated={handleCreated}
        />
      </>
    );
  }

  return (
    <div className="p-3 bg-slate-50/70 border-t border-slate-200 space-y-2">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
          <input
            autoFocus
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Rechercher un produit ${frameLabel.toLowerCase()}…`}
            className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <button
          type="button"
          onClick={() => setCreateModalOpen(true)}
          className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-blue-300 bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          Créer un produit
        </button>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setSearch('');
          }}
          title="Fermer"
          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-600 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
        {eligibleProducts.length === 0 ? (
          <div className="px-3 py-2.5 flex items-center justify-between gap-2">
            <p className="text-xs text-slate-400 italic">
              Aucun produit {frameLabel.toLowerCase()} trouvé dans le catalogue.
            </p>
            <button
              type="button"
              onClick={() => setCreateModalOpen(true)}
              className="shrink-0 inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700 hover:underline"
            >
              <Plus className="w-3.5 h-3.5" />
              Créer « {search.trim() || frameLabel} »
            </button>
          </div>
        ) : (
          eligibleProducts.map((p) => {
            const unitPrice = p.type_frequence === 'mensuel' ? (p.prix_mensuel ?? 0) : (p.prix_vente ?? 0);
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  onAddProduct(p);
                  setSearch('');
                  setOpen(false);
                }}
                className="w-full flex items-center justify-between gap-3 px-3 py-2 text-left text-xs hover:bg-blue-50 transition-colors"
              >
                <div className="min-w-0">
                  <p className="font-medium text-slate-900 truncate">{p.nom}</p>
                  {p.fournisseur && (
                    <p className="text-[11px] text-slate-400 truncate">{p.fournisseur}</p>
                  )}
                </div>
                <span className="shrink-0 font-semibold text-slate-700 tabular-nums">
                  {formatEuroValue(unitPrice)}
                  {p.type_frequence === 'mensuel' && (
                    <span className="text-[10px] font-normal text-slate-400">/mois</span>
                  )}
                </span>
              </button>
            );
          })
        )}
      </div>

      <QuickCreateProductModal
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        secteur={resolvedSecteur}
        lockedFrameCategory={frameCategory}
        frameLabel={frameLabel}
        initialName={search.trim()}
        defaultFournisseur={defaultFournisseur}
        onProductCreated={handleCreated}
      />
    </div>
  );
}

export type IndemBlockSection = 'indemnites' | 'mois_offerts' | 'marge' | 'loyer' | 'remises_operateur';

export function IndemnitesEtRemisesBlock({
  ctrl,
  sections,
  title,
  anchorId = 'sp-sec-indemnites',
}: {
  ctrl: SpResumeController;
  /** Restreint le bloc à certaines sections (défaut : toutes). */
  sections?: IndemBlockSection[];
  title?: string;
  anchorId?: string;
}) {
  const want = (s: IndemBlockSection) => !sections || sections.includes(s);
  const loyer = ctrl.cart.loyer;
  const showIndemnites = want('indemnites') && ctrl.visible('indemnites');
  const showMoisOfferts =
    want('mois_offerts') &&
    ctrl.secteur !== 'bureautique' &&
    ctrl.visible('remise_mois_offert') &&
    ctrl.spConfigLoyer?.mois_offerts_actifs !== false &&
    ctrl.spConfigLoyer?.composantes_base?.mois_offerts !== false;
  const showMarge = want('marge') && ctrl.visible('marge');
  const showLoyer = want('loyer') && ctrl.visible('loyer_mensuel') && loyer != null;
  const showLoyerTrimestriel = want('loyer') && ctrl.visible('loyer_trimestriel') && loyer != null;
  const showDuree = want('loyer') && ctrl.dureeOptions.length > 0;
  const showRemises = want('remises_operateur') && ctrl.eligibleDiscountProducts.length > 0;

  if (
    !showIndemnites &&
    !showMoisOfferts &&
    !showMarge &&
    !showLoyer &&
    !showLoyerTrimestriel &&
    !showDuree &&
    !showRemises
  ) {
    return null;
  }

  return (
    <div id={anchorId} className="rounded-xl border border-slate-200 bg-white overflow-hidden scroll-mt-24">
      <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h3 className="font-semibold text-slate-900 text-sm">{title ?? 'Indemnités, remises & ajustements'}</h3>
          {ctrl.modeRemisesOperateur === 'manuel' &&
            showRemises &&
            !ctrl.hasAppliedDiscounts && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                <AlertTriangle className="w-3 h-3" />
                {ctrl.eligibleDiscountProducts.length} remise(s) à appliquer
              </span>
            )}
        </div>
        {ctrl.modeDirect && showIndemnites && (
          <SpIndemniteWidget
            inline
            spLibelles={ctrl.spLibelles}
            reponses={ctrl.reponses}
            questions={ctrl.questions}
            donneesExtraites={ctrl.donneesExtraites}
            spConfigResiliation={ctrl.spConfigResiliation}
            referenceDate={ctrl.indemnitesReferenceDate}
            montantActuel={ctrl.indemnitesTotalFinal}
            onMontantChange={ctrl.handleUpdateIndemnites}
            onUpdateReponses={ctrl.applyReponsesUpdate}
          />
        )}
      </div>

      <div className="divide-y divide-slate-100">
        {showIndemnites && (
          <div className="px-4 py-3 flex items-center justify-between gap-4 text-sm">
            <span className="text-slate-600">{ctrl.lbl('indemnites')}</span>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min={0}
                step={0.01}
                value={Math.round(ctrl.indemnitesTotalFinal * 100) / 100}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  ctrl.handleUpdateIndemnites(Number.isFinite(v) ? v : 0);
                }}
                className="w-28 rounded border border-slate-300 bg-white px-2.5 py-1 text-sm font-semibold text-slate-900 tabular-nums text-right focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
              <span className="text-sm font-semibold text-slate-700">€</span>
            </div>
          </div>
        )}

        {showMoisOfferts && (
          <div className="px-4 py-3 flex items-center justify-between gap-4 text-sm">
            <span className="text-slate-600">
              {ctrl.lbl('remise_mois_offert')}
              {ctrl.cart.loyer?.mois_offerts ? ` (${ctrl.cart.loyer.mois_offerts} mois)` : ''}
            </span>
            <span className="font-semibold text-slate-900 tabular-nums">
              -{formatEuroValue(ctrl.remiseMoisOffertFinal)}
            </span>
          </div>
        )}

        {showMarge && (
          <div className="px-4 py-3 flex items-center justify-between gap-4 text-sm">
            <div className="min-w-0">
              <span className="text-slate-600">{ctrl.lbl('marge')}</span>
              {ctrl.autoMargeMode && (
                <span className="ml-2 text-xs text-slate-400">(calcul automatique)</span>
              )}
            </div>
            {ctrl.autoMargeMode ? (
              <span
                className={`font-semibold tabular-nums ${
                  ctrl.cart.marge > 0
                    ? 'text-emerald-700'
                    : ctrl.cart.marge < 0
                      ? 'text-red-600'
                      : 'text-slate-900'
                }`}
              >
                {formatEuroValue(ctrl.cart.marge)}
              </span>
            ) : (
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  step={1}
                  value={Math.round(ctrl.cart.marge * 100) / 100}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    ctrl.handleUpdateMarge(Number.isFinite(v) ? v : 0);
                  }}
                  className="w-28 rounded border border-slate-300 bg-white px-2.5 py-1 text-sm font-semibold text-slate-900 tabular-nums text-right focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
                <span className="text-sm font-semibold text-slate-700">€</span>
              </div>
            )}
          </div>
        )}

        {showDuree && (
          <div className="px-4 py-3 flex items-center justify-between gap-4 text-sm">
            <div className="min-w-0">
              <span className="text-slate-600">Durée d&apos;engagement</span>
              {loyer && (
                <span className="ml-2 text-xs text-blue-600">
                  ({loyer.trimestres} trim.
                  {ctrl.secteur !== 'bureautique' && loyer.mois_offerts
                    ? ` · ${loyer.mois_offerts} mois offerts`
                    : ''})
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <select
                value={ctrl.currentDureeOptionValue}
                onChange={(e) => ctrl.handleSelectDureeOption(e.target.value)}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-sm font-semibold text-slate-900 tabular-nums focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                {ctrl.dureeOptions.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.duree} mois{ctrl.secteur !== 'bureautique' && o.moisOfferts ? ` · ${o.moisOfferts} offerts` : ''}
                  </option>
                ))}
              </select>
              {ctrl.dureeOverrideActif && (
                <button
                  type="button"
                  onClick={() => ctrl.handleUpdateDuree(null)}
                  className="text-xs text-blue-600 underline hover:text-blue-800"
                >
                  Rétablir
                </button>
              )}
            </div>
          </div>
        )}

        {showLoyer && loyer && (
          <div className="px-4 py-3 flex items-center justify-between gap-4 text-sm">
            <div className="min-w-0">
              <span className="text-slate-600">{ctrl.lbl('loyer_mensuel')}</span>
              {loyer.loyer_calcule != null && (
                <span className="ml-2 text-xs text-blue-600">
                  (calculé : {formatEuroValue(loyer.loyer_calcule)})
                </span>
              )}
            </div>
            {ctrl.loyerModifiable ? (
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  step={0.01}
                  value={Math.round(loyer.loyer_mensuel * 100) / 100}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (Number.isFinite(v) && v >= 0) ctrl.handleUpdateLoyerManuel(v);
                  }}
                  className="w-28 rounded border border-slate-300 bg-white px-2.5 py-1 text-sm font-semibold text-slate-900 tabular-nums text-right focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
                <span className="text-sm font-semibold text-slate-700">€/mois</span>
                {loyer.loyer_calcule != null && (
                  <button
                    type="button"
                    onClick={() => ctrl.handleUpdateLoyerManuel(null)}
                    className="text-xs text-blue-600 underline hover:text-blue-800"
                  >
                    Rétablir
                  </button>
                )}
              </div>
            ) : (
              <span className="font-semibold text-slate-900 tabular-nums">
                {formatEuroValue(loyer.loyer_mensuel)}/mois
              </span>
            )}
          </div>
        )}

        {showLoyerTrimestriel && loyer && (
          <div className="px-4 py-3 flex items-center justify-between gap-4 text-sm">
            <span className="text-slate-600">{ctrl.lbl('loyer_trimestriel')}</span>
            <span className="font-semibold text-slate-900 tabular-nums">
              {formatEuroValue(loyer.loyer_trimestriel)}/trim.
            </span>
          </div>
        )}

        {ctrl.modeRemisesOperateur === 'manuel' && showRemises && (
          <div className="p-4 space-y-3 bg-emerald-50/30">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
                  Remises opérateur éligibles ({ctrl.eligibleDiscountProducts.length})
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Vérifiez ou ajustez les prix mensuels remisés, puis cliquez sur « Appliquer les remises ».
                </p>
              </div>
              {ctrl.hasAppliedDiscounts && (
                <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                  Remises appliquées
                </span>
              )}
            </div>

            <div className="space-y-2">
              {ctrl.eligibleDiscountProducts.map((p) => {
                const computedPrix = calculerPrixRemiseProduit(p);
                const appliedPrix = ctrl.appliedDiscountsMap[p.id] ?? ctrl.appliedDiscountsMap[p.nom];
                const overrideStr = ctrl.discountOverrides[p.id];
                const effectivePrix =
                  overrideStr !== undefined && overrideStr.trim() !== ''
                    ? Number(overrideStr.replace(',', '.'))
                    : (appliedPrix ?? computedPrix);
                const remiseBadge =
                  p.remise_valeur != null
                    ? p.remise_type === 'fixe'
                      ? `-${formatEuroValue(p.remise_valeur)}/mois`
                      : `-${p.remise_valeur}%`
                    : '';
                const isEditingThis = ctrl.editingDiscountProductId === p.id;

                return (
                  <div
                    key={p.id}
                    className="rounded-lg border border-emerald-200 bg-white px-3 py-2 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-slate-900 truncate">{p.nom}</p>
                        <p className="text-xs text-slate-500">
                          {formatEuroValue(p.prix_mensuel ?? 0)}/mois →{' '}
                          <strong className="text-emerald-700">
                            {effectivePrix != null && Number.isFinite(effectivePrix)
                              ? `${formatEuroValue(effectivePrix)}/mois`
                              : '—'}
                          </strong>
                        </p>
                      </div>
                      {remiseBadge && (
                        <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                          {remiseBadge}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          ctrl.setEditingDiscountProductId((cur) => (cur === p.id ? null : p.id));
                          if (overrideStr === undefined && effectivePrix != null) {
                            ctrl.setDiscountOverrides((prev) => ({
                              ...prev,
                              [p.id]: String(Math.round(effectivePrix * 100) / 100),
                            }));
                          }
                        }}
                        title="Modifier le prix remisé"
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-slate-400 hover:text-slate-700 hover:border-slate-300 transition-colors"
                      >
                        {isEditingThis ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Pencil className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>

                    {isEditingThis && (
                      <div className="flex items-center gap-2 pt-1 border-t border-slate-100">
                        <label className="text-xs text-slate-600">
                          Prix unitaire remisé (€/mois) :
                        </label>
                        <input
                          type="number"
                          min={0}
                          step={0.01}
                          value={
                            overrideStr ??
                            (effectivePrix != null
                              ? String(Math.round(effectivePrix * 100) / 100)
                              : '')
                          }
                          onChange={(e) =>
                            ctrl.setDiscountOverrides((prev) => ({
                              ...prev,
                              [p.id]: e.target.value,
                            }))
                          }
                          className="h-7 w-24 rounded border border-emerald-300 bg-white px-2 text-xs font-semibold text-slate-900 tabular-nums text-right focus:outline-none focus:ring-1 focus:ring-emerald-500"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={ctrl.handleApplyManualDiscounts}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors"
              >
                <Check className="w-3.5 h-3.5" />
                {ctrl.hasAppliedDiscounts ? 'Mettre à jour les remises' : 'Appliquer les remises'}
              </button>
              {ctrl.hasAppliedDiscounts && (
                <button
                  type="button"
                  onClick={ctrl.handleRemoveDiscounts}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                >
                  Retirer les remises
                </button>
              )}
            </div>
          </div>
        )}

        {ctrl.modeRemisesOperateur === 'automatique' && showRemises && (
          <div className="px-4 py-3 flex items-center justify-between gap-4 text-sm bg-emerald-50/40">
            <span className="text-emerald-800 font-medium">
              Remises opérateur ({ctrl.eligibleDiscountProducts.length} produit
              {ctrl.eligibleDiscountProducts.length > 1 ? 's' : ''} remisé
              {ctrl.eligibleDiscountProducts.length > 1 ? 's' : ''} automatiquement)
            </span>
            <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
              Calcul automatique actif
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export function ClientEtAdressesBlock({
  ctrl,
  forceExpanded = false,
}: {
  ctrl: SpResumeController;
  forceExpanded?: boolean;
}) {
  const isEditing = forceExpanded || ctrl.editingClientSection;
  const { filledCount, totalCount, emptyLabels, essentialMissing } = ctrl.clientFieldsAudit;

  return (
    <div id="sp-sec-client" className="rounded-xl border border-slate-200 bg-white overflow-hidden scroll-mt-24">
      <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <MapPin className="w-4 h-4 text-slate-500" />
          <h3 className="font-semibold text-slate-900 text-sm">Client &amp; adresses</h3>
          {emptyLabels.length === 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
              <CheckCircle2 className="w-3 h-3" />
              Tous les champs sont remplis ({totalCount}/{totalCount})
            </span>
          ) : essentialMissing.length > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
              <AlertTriangle className="w-3 h-3" />
              {filledCount}/{totalCount} champs remplis · Essentiels manquants
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 px-2.5 py-0.5 text-[11px] font-semibold text-blue-800">
              <AlertTriangle className="w-3 h-3" />
              {filledCount}/{totalCount} champs remplis · {emptyLabels.length} non renseigné(s)
            </span>
          )}
        </div>
        {!forceExpanded && (
          <button
            type="button"
            onClick={() => ctrl.setEditingClientSection((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
              ctrl.editingClientSection
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 hover:bg-slate-200/70'
            }`}
          >
            {ctrl.editingClientSection ? (
              <>
                <Check className="w-3.5 h-3.5" />
                Terminer
              </>
            ) : (
              <>
                <Pencil className="w-3.5 h-3.5" />
                Modifier
              </>
            )}
          </button>
        )}
      </div>

      {/* Bandeau d'information si tous les champs ne sont pas remplis */}
      {emptyLabels.length > 0 && (
        <div
          className={`px-4 py-2.5 border-b text-xs flex items-start gap-2 ${
            essentialMissing.length > 0
              ? 'bg-amber-50/80 border-amber-200 text-amber-900'
              : 'bg-blue-50/60 border-blue-100 text-blue-900'
          }`}
        >
          <AlertTriangle
            className={`w-4 h-4 shrink-0 mt-0.5 ${
              essentialMissing.length > 0 ? 'text-amber-600' : 'text-blue-600'
            }`}
          />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">
              Tous les champs ne sont pas remplis ({emptyLabels.length} champ{emptyLabels.length > 1 ? 's' : ''} vide{emptyLabels.length > 1 ? 's' : ''}) :
            </p>
            <p className="text-[11px] mt-0.5 opacity-90">
              Non renseignés (certains sont facultatifs) : <strong>{emptyLabels.join(', ')}</strong>
            </p>
          </div>
        </div>
      )}

      {!isEditing ? (
        <div className="p-4 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <p className="text-xs text-slate-500 font-medium uppercase tracking-wide mb-1">
                Coordonnées du client
              </p>
              <div className="text-sm text-slate-800 space-y-0.5">
                {ctrl.clientEdit.raison_sociale ? (
                  <p className="font-semibold text-slate-900">{ctrl.clientEdit.raison_sociale}</p>
                ) : (
                  <p className="text-xs text-amber-700 italic">Raison sociale non renseignée</p>
                )}
                {(ctrl.clientEdit.prenom || ctrl.clientEdit.nom || ctrl.clientEdit.fonction) && (
                  <p>
                    {[ctrl.clientEdit.prenom, ctrl.clientEdit.nom].filter(Boolean).join(' ')}
                    {ctrl.clientEdit.fonction ? ` — ${ctrl.clientEdit.fonction}` : ''}
                  </p>
                )}
                {ctrl.clientEdit.email && <p className="text-slate-600">{ctrl.clientEdit.email}</p>}
                {(ctrl.clientEdit.mobile || ctrl.clientEdit.fixe) && (
                  <p className="text-slate-600">
                    {[
                      ctrl.clientEdit.mobile ? `Mob : ${ctrl.clientEdit.mobile}` : '',
                      ctrl.clientEdit.fixe ? `Fixe : ${ctrl.clientEdit.fixe}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}
                {ctrl.clientEdit.siret && (
                  <p className="text-xs text-slate-500">SIRET : {ctrl.clientEdit.siret}</p>
                )}
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <p className="text-xs text-slate-500 font-medium uppercase tracking-wide mb-0.5">
                  Adresse de facturation
                </p>
                <p className="text-sm text-slate-800">
                  {[
                    ctrl.clientEdit.raison_sociale,
                    ctrl.clientEdit.adresse,
                    [ctrl.clientEdit.code_postal, ctrl.clientEdit.ville].filter(Boolean).join(' '),
                  ]
                    .filter(Boolean)
                    .join(', ') || 'Non renseignée'}
                </p>
              </div>

              {!ctrl.livraisonIdentique && (
                <div>
                  <p className="text-xs text-slate-500 font-medium uppercase tracking-wide mb-0.5">
                    Adresse de livraison
                  </p>
                  <p className="text-sm text-slate-800">
                    {[
                      ctrl.adresseLivraisonEdit.raison_sociale,
                      ctrl.adresseLivraisonEdit.adresse,
                      [ctrl.adresseLivraisonEdit.code_postal, ctrl.adresseLivraisonEdit.ville]
                        .filter(Boolean)
                        .join(' '),
                    ]
                      .filter(Boolean)
                      .join(', ') || 'Non renseignée'}
                  </p>
                </div>
              )}
            </div>
          </div>

          {ctrl.sepaMandatActif && (
            <div className="pt-3 border-t border-slate-100">
              <p className="text-xs text-slate-500 font-medium uppercase tracking-wide mb-1">
                Mandat de prélèvement SEPA
              </p>
              <div className="text-sm text-slate-800 space-y-0.5">
                {ctrl.mandatEdit.titulaire ? (
                  <p className="font-semibold text-slate-900">{ctrl.mandatEdit.titulaire}</p>
                ) : (
                  <p className="text-xs text-amber-700 italic">Titulaire non renseigné</p>
                )}
                <p>
                  {[
                    ctrl.mandatEdit.adresse,
                    [ctrl.mandatEdit.code_postal, ctrl.mandatEdit.ville].filter(Boolean).join(' '),
                    ctrl.mandatEdit.pays,
                  ]
                    .filter(Boolean)
                    .join(', ') || 'Adresse non renseignée'}
                </p>
                <p className="text-xs text-slate-500">
                  {[
                    ctrl.mandatEdit.siren ? `SIREN : ${ctrl.mandatEdit.siren}` : '',
                    ctrl.mandatEdit.iban ? `IBAN : ${ctrl.mandatEdit.iban}` : 'IBAN non renseigné',
                    ctrl.mandatEdit.bic ? `BIC : ${ctrl.mandatEdit.bic}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="p-4 space-y-5">
          <div>
            <p className="text-xs font-semibold text-slate-700 uppercase tracking-wide mb-2">
              Coordonnées du client &amp; Adresse de facturation
            </p>
            <ClientCoordonneesFields
              idPrefix="resume-client-factu"
              value={ctrl.clientEdit}
              onChange={ctrl.handleClientFieldChange}
            />
          </div>

          <div className="pt-2 border-t border-slate-100 space-y-3">
            <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={ctrl.livraisonIdentique}
                onChange={(e) => ctrl.handleLivraisonIdentiqueChange(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              Adresse de livraison identique à l’adresse de facturation
            </label>

            {!ctrl.livraisonIdentique && (
              <div className="pt-2">
                <p className="text-xs font-semibold text-slate-700 uppercase tracking-wide mb-2">
                  Adresse de livraison
                </p>
                <ClientCoordonneesFields
                  idPrefix="resume-client-livr"
                  value={ctrl.adresseLivraisonEdit}
                  onChange={ctrl.handleLivraisonFieldChange}
                />
              </div>
            )}
          </div>

          {ctrl.sepaMandatActif && (
            <div className="pt-2 border-t border-slate-100 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
                  Mandat de prélèvement SEPA
                </p>
                <button
                  type="button"
                  onClick={ctrl.handleMandatReprendreClient}
                  className="text-[11px] font-medium text-blue-600 hover:text-blue-800 hover:underline shrink-0"
                  title="Reprendre le titulaire et l'adresse depuis les coordonnées client"
                >
                  Reprendre les infos client
                </button>
              </div>
              <SepaMandatFields
                idPrefix="resume-mandat-sepa"
                value={ctrl.mandatEdit}
                onChange={ctrl.handleMandatFieldChange}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function SepaMandatFields({ value, onChange, idPrefix }: {
  value: SepaMandatEdit;
  onChange: (key: keyof SepaMandatEdit, value: string) => void;
  idPrefix: string;
}) {
  const inputClass = 'h-8 text-sm border border-gray-300 rounded px-2 w-full';
  const labelClass = 'text-[11px] font-medium text-gray-500 mb-0.5 block';
  const field = (key: keyof SepaMandatEdit, label: string, placeholder: string) => (
    <div className="min-w-0 flex-1">
      <label className={labelClass} htmlFor={`${idPrefix}-${key}`}>{label}</label>
      <input
        id={`${idPrefix}-${key}`}
        type="text"
        value={value[key]}
        onChange={(e) => onChange(key, e.target.value)}
        className={inputClass}
        placeholder={placeholder}
      />
    </div>
  );

  return (
    <div className="space-y-2.5">
      <div className="flex gap-2">
        {field('titulaire', 'Raison sociale ou nom du titulaire', 'Titulaire du compte')}
        <div className="w-40 shrink-0">{field('siren', 'SIREN', '9 chiffres')}</div>
      </div>
      {field('adresse', 'Adresse', 'Adresse (rue, numéro)')}
      <div className="flex gap-2">
        <div className="w-28 shrink-0">{field('code_postal', 'Code postal', 'C.P.')}</div>
        {field('ville', 'Ville', 'Ville')}
        <div className="w-32 shrink-0">{field('pays', 'Pays', 'France')}</div>
      </div>
      <div className="flex gap-2">
        {field('iban', 'IBAN', 'FR76 …')}
        <div className="w-40 shrink-0">{field('bic', 'BIC', 'AGRIFRPP…')}</div>
      </div>
    </div>
  );
}

function CartEditableLineRow({
  line,
  catalogueProduct,
  suffix,
  saNumeros,
  usedNumeroDigits,
  saCopiesSelection,
  onUpdate,
  onUpdateNumero,
  onUpdateBureautiqueSpecs,
  onDelete,
}: {
  line: CartLine;
  catalogueProduct?: CatalogueProduit;
  suffix?: string;
  saNumeros: string[];
  usedNumeroDigits: Set<string>;
  saCopiesSelection?: SaCopiesSelectionContext;
  onUpdate: (field: 'prix' | 'quantite' | 'fas', value: number) => void;
  onUpdateNumero?: (numero: string) => void;
  onUpdateBureautiqueSpecs?: (patch: Partial<SpBureautiqueSpecs>) => void;
  onDelete: () => void;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const qty = line.quantite > 0 ? line.quantite : 1;
  const prixUnitaire = line.prixTotal / qty;
  const hasRemise =
    line.prixOriginalTotal != null && line.prixOriginalTotal > line.prixTotal + 0.005;
  const prixUnitaireOriginal =
    hasRemise && line.prixOriginalTotal != null ? line.prixOriginalTotal / qty : null;
  const isTelecom = TELECOM_CATEGORIES.has(line.categorie);
  const isCopieurProduct = (catalogueProduct?.categorie ?? line.categorie) === 'copieur';
  const specs = isCopieurProduct ? line.bureautiqueSpecs : undefined;
  const availableNoir =
    isCopieurProduct && saCopiesSelection?.isMultipleCopieurs && saCopiesSelection.noirOptions.length > 0
      ? getAvailableCopiesOptions(
          saCopiesSelection.noirOptions,
          saCopiesSelection.usedNoirCounts,
          specs?.volume_inclus_nb,
        )
      : null;
  const availableCouleur =
    isCopieurProduct && saCopiesSelection?.isMultipleCopieurs && saCopiesSelection.couleurOptions.length > 0
      ? getAvailableCopiesOptions(
          saCopiesSelection.couleurOptions,
          saCopiesSelection.usedCouleurCounts,
          specs?.volume_inclus_couleur,
        )
      : null;
  const numeroListId = `cart-sa-numeros-${line.instanceId}-${line.produitId ?? line.produitNom}`;
  const ownDigits = (line.numero ?? '').replace(/\D/g, '');
  const availableNumeros = saNumeros.filter((n) => {
    const d = n.replace(/\D/g, '');
    return d === ownDigits || !usedNumeroDigits.has(d);
  });

  return (
    <div className="flex flex-col gap-1 py-1 border-l-2 border-slate-100 pl-2">
      <div className="flex items-start justify-between gap-1.5 text-[11px] text-slate-800">
        <div className="min-w-0 flex items-center gap-1 flex-wrap">
          <span className="font-medium truncate" title={line.produitNom}>
            {line.produitNom}
          </span>
          {isTelecom && line.numero && (
            <span
              className="shrink-0 rounded-full bg-purple-100 px-1.5 py-0.2 text-[9px] font-medium text-purple-700"
              title={`Numéro : ${line.numero}`}
            >
              {line.numero}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <span className="font-semibold tabular-nums text-slate-900">
            {formatEuroValue(line.prixTotal + (line.copiesCost ?? 0))}
            {suffix && <span className="ml-0.5 text-[9px] font-normal text-slate-400">{suffix}</span>}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setIsEditing((v) => !v);
            }}
            title={isEditing ? 'Fermer l’édition' : 'Modifier ce produit'}
            className={`rounded p-0.5 transition-colors ${
              isEditing
                ? 'bg-blue-50 text-blue-600'
                : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
            }`}
          >
            <Pencil className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
            title="Supprimer le produit"
            className="rounded p-0.5 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {isEditing ? (
        <div className="mt-0.5 flex flex-col gap-1.5 rounded-md border border-blue-100 bg-blue-50/40 p-2 text-[10px] text-slate-600">
          <div className="flex items-center justify-between gap-2">
            <span>Prix unitaire ({line.type_frequence === 'mensuel' ? '€/mois' : '€ HT'})</span>
            <input
              type="number"
              min={0}
              step={0.01}
              value={Math.round(prixUnitaire * 100) / 100}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                if (Number.isFinite(v) && v >= 0) onUpdate('prix', v * qty);
              }}
              className="w-20 rounded border border-blue-300 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-slate-900 tabular-nums text-right focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <span>Quantité</span>
            <input
              type="number"
              min={1}
              step={1}
              value={qty}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => {
                const v = parseInt(e.target.value, 10);
                if (Number.isFinite(v) && v >= 1) onUpdate('quantite', Math.max(1, v));
              }}
              className="w-16 rounded border border-blue-300 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-slate-900 tabular-nums text-right focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <span>FAS (€)</span>
            <input
              type="number"
              min={0}
              step={0.01}
              value={Math.round(line.fasTotal * 100) / 100}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                if (Number.isFinite(v) && v >= 0) onUpdate('fas', v);
              }}
              className="w-20 rounded border border-blue-300 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-slate-900 tabular-nums text-right focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>

          {isTelecom && onUpdateNumero && (
            <div className="flex items-center justify-between gap-2">
              <span>Numéro</span>
              <input
                type="text"
                inputMode="tel"
                list={numeroListId}
                defaultValue={line.numero ?? ''}
                placeholder="06 12 34 56 78"
                maxLength={20}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => {
                  e.currentTarget.value = maskPhoneInput(e.currentTarget.value);
                }}
                onBlur={(e) => onUpdateNumero(e.target.value.trim())}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                }}
                className="w-28 rounded border border-blue-300 bg-white px-1.5 py-0.5 text-[11px] text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
              {availableNumeros.length > 0 && (
                <datalist id={numeroListId}>
                  {availableNumeros.map((n) => (
                    <option key={n} value={n} />
                  ))}
                </datalist>
              )}
            </div>
          )}

          {isCopieurProduct && onUpdateBureautiqueSpecs && (
            <>
              <div className="flex items-center justify-between gap-2">
                <span>Copies N&amp;B incl.</span>
                <CopiesComboboxInput
                  value={specs?.volume_inclus_nb ?? ''}
                  placeholder="Ex: 20 200"
                  options={availableNoir}
                  onChange={(val) => onUpdateBureautiqueSpecs({ volume_inclus_nb: val })}
                  compact
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>Copies Couleur incl.</span>
                <CopiesComboboxInput
                  value={specs?.volume_inclus_couleur ?? ''}
                  placeholder="Ex: 6 000"
                  options={availableCouleur}
                  onChange={(val) => onUpdateBureautiqueSpecs({ volume_inclus_couleur: val })}
                  compact
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>Coût copie N&amp;B</span>
                <input
                  type="text"
                  value={specs?.prix_clic_nb ?? ''}
                  placeholder="Ex: 0,006 €"
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => onUpdateBureautiqueSpecs({ prix_clic_nb: e.target.value })}
                  className="w-24 rounded border border-blue-300 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-slate-900 text-right focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>Coût copie Couleur</span>
                <input
                  type="text"
                  value={specs?.prix_clic_couleur ?? ''}
                  placeholder="Ex: 0,06 €"
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => onUpdateBureautiqueSpecs({ prix_clic_couleur: e.target.value })}
                  className="w-24 rounded border border-blue-300 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-slate-900 text-right focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
          <span className="tabular-nums">
            {hasRemise && prixUnitaireOriginal != null && (
              <span className="mr-1 text-slate-300 line-through">
                {formatEuroValue(prixUnitaireOriginal)}
              </span>
            )}
            {formatEuroValue(prixUnitaire)}
            {suffix && <span className="ml-0.5">{suffix}</span>}
            <span className="mx-1">×</span>
            {qty}
            {(line.copiesCost ?? 0) > 0 && (
              <span className="ml-1 text-emerald-700 font-medium">
                (+ {formatEuroValue(line.copiesCost ?? 0)} copies)
              </span>
            )}
          </span>
          {line.fasTotal > 0 && (
            <span className="tabular-nums">FAS&nbsp;{formatEuroValue(line.fasTotal)}</span>
          )}
        </div>
      )}
    </div>
  );
}

function CartBreakdownGroup({
  title,
  amount,
  unit,
  subtitle,
  detailsRef,
  children,
}: {
  title: string;
  amount?: number;
  unit?: string;
  subtitle?: string;
  detailsRef?: Ref<HTMLDetailsElement>;
  children?: ReactNode;
}) {
  const headingClass = `flex min-h-11 items-center gap-2 rounded-lg px-2.5 py-2 text-xs ${
    subtitle ? 'bg-indigo-50 text-indigo-900' : 'bg-slate-50 text-slate-900'
  }`;
  const heading = (
    <>
      <span className="min-w-0 flex-1 break-words font-semibold">
        {title}
        {subtitle && <span className="block text-[11px] font-normal text-indigo-700">{subtitle}</span>}
      </span>
      {amount != null && (
        <span className="shrink-0 whitespace-nowrap text-sm font-bold tabular-nums">
          {formatEuroValue(amount)}
          {unit && <span className="text-[11px] font-normal text-slate-600"> {unit}</span>}
        </span>
      )}
    </>
  );

  if (!children) {
    return <div className={`border border-slate-200 ${headingClass}`}>{heading}</div>;
  }

  return (
    <details ref={detailsRef} className="group rounded-lg border border-slate-200">
      <summary className={`${headingClass} cursor-pointer list-none hover:brightness-95 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-indigo-600 group-open:rounded-b-none [&::-webkit-details-marker]:hidden`}>
        {heading}
        <ChevronDown className="size-3.5 shrink-0 text-slate-500 group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="space-y-1 border-t border-slate-200 py-1.5 pl-3 pr-8">{children}</div>
    </details>
  );
}

/**
 * Panier SP & Checklist interactif (utilisé en colonne sticky dans les Solutions 1 et 2,
 * et dans la fenêtre flottante déplaçable de la Solution 3).
 */
export function SpInteractiveCartAndChecklist({
  ctrl,
  onSelectChecklistItem,
  compact = false,
  saHighlightCategories,
}: {
  ctrl: SpResumeController;
  onSelectChecklistItem?: (item: SpChecklistItem) => void;
  compact?: boolean;
  /** Catégories SA liées à l'étape en cours, mises en avant dans l'onglet SA. */
  saHighlightCategories?: SaLineCategorie[];
}) {
  const [activeSubTab, setActiveSubTab] = useState<'panier' | 'sa' | 'checklist'>('panier');
  const [expandedCat, setExpandedCat] = useState<string | null>(null);
  const [addingInCart, setAddingInCart] = useState(false);
  const [cartSearch, setCartSearch] = useState('');
  const [createInCartOpen, setCreateInCartOpen] = useState(false);
  const [remiseMoisOffertsDraft, setRemiseMoisOffertsDraft] = useState<string | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const loyerSectionRef = useRef<HTMLDivElement | null>(null);
  const loyerDetailsRef = useRef<HTMLDetailsElement | null>(null);

  const abonnementTotal = ctrl.breakdown.find((row) => row.key === 'total_mensuel');
  const abonnementRows = ctrl.breakdown.filter((row) => row.detail);
  const ponctuelTotal = ctrl.breakdown.find((row) => row.key === 'total_ponctuel');
  const ponctuelRows = ctrl.breakdown.filter(
    (row) => !row.detail && !row.section && row.key !== 'total_mensuel' && row.key !== 'total_ponctuel',
  );
  const baseLoyer = ctrl.breakdown.find((row) => row.key === 'base_loyer');
  const loyerRows = ctrl.breakdown.filter(
    (row) =>
      row.section === 'loyer' &&
      row.key !== 'base_loyer' &&
      !(row.key === 'loyer_total_ponctuel' && ponctuelTotal?.value === row.value),
  );
  const hasLoyerSummary = baseLoyer != null || loyerRows.length > 0;

  const cartSearchResults = useMemo(() => {
    const q = cartSearch.trim().toLowerCase();
    if (!q) return ctrl.catalogue.filter((p) => p.actif !== false).slice(0, 15);
    return ctrl.catalogue
      .filter((p) => p.actif !== false)
      .filter(
        (p) =>
          p.nom.toLowerCase().includes(q) ||
          (p.fournisseur ?? '').toLowerCase().includes(q) ||
          (p.description ?? '').toLowerCase().includes(q),
      )
      .slice(0, 20);
  }, [cartSearch, ctrl.catalogue]);

  const commitLoyerDraft = (currentVal: number) => {
    const v = parseFloat(ctrl.loyerDraft.replace(',', '.'));
    if (Number.isFinite(v) && v >= 0 && v !== currentVal) {
      ctrl.handleUpdateLoyerManuel(v);
    }
    ctrl.setEditingLoyer(false);
  };

  const commitMargeDraft = (currentVal: number) => {
    const v = parseFloat(ctrl.margeDraft.replace(',', '.'));
    if (Number.isFinite(v) && v !== currentVal) {
      ctrl.handleUpdateMarge(v);
    }
    ctrl.setEditingMargeHero(false);
  };

  const commitRemiseMoisOfferts = (montant: number, montantActuel: number) => {
    if (Number.isFinite(montant) && montant >= 0 && montant.toFixed(2) !== montantActuel.toFixed(2)) {
      ctrl.handleUpdateRemiseMoisOfferts(montant);
    }
    setRemiseMoisOffertsDraft(null);
  };

  const renderBreakdownRow = (row: SpResumeBreakdownRow) => {
    const isEditableLoyerRow = row.key === 'loyer_mensuel' && ctrl.loyerModifiable && ctrl.cart.loyer != null;
    const isEditableMargeRow = row.key === 'marge' && !ctrl.autoMargeMode;
    const isEditableIndemRow = row.key === 'indemnites' && ctrl.visible('indemnites');
    const isEditableRemiseRow = row.key === 'remise_mois_offert' && ctrl.modeDirect;
    const remiseCalculee = isEditableRemiseRow ? ctrl.cart.remiseMoisOffertCalculee : undefined;
    const loyerCalcule = ctrl.cart.loyer?.loyer_calcule;
    const isLoyerModified = isEditableLoyerRow && loyerCalcule != null;
    const rowClass = row.detail && !ctrl.modeDirect ? 'pl-2.5 text-[11px] text-slate-500' : 'py-1 text-xs';

    return (
      <div key={row.key} className={`flex flex-col ${rowClass}`}>
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1">
            {(row.key === 'fas' || row.key === 'installations') && (
              <Wrench className="w-3 h-3 shrink-0 text-slate-400" aria-hidden="true" />
            )}
            {row.key === 'cadeaux' && <Gift className="w-3 h-3 shrink-0 text-slate-400" aria-hidden="true" />}
            <span className="min-w-0 break-words">{row.label}</span>
          </span>
          <span className="shrink-0 flex items-center gap-1 tabular-nums">
            {isEditableIndemRow ? (
              <>
                <input
                  aria-label={row.label}
                  type="number"
                  min={0}
                  step={10}
                  value={Math.round(ctrl.indemnitesTotalFinal * 100) / 100}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    ctrl.handleUpdateIndemnites(Number.isFinite(v) ? v : 0);
                  }}
                  className="w-20 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-xs font-semibold text-slate-900 tabular-nums text-right focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
                <span className="text-[11px] text-slate-500">€</span>
              </>
            ) : isEditableRemiseRow && remiseMoisOffertsDraft != null ? (
              <input
                autoFocus
                aria-label={row.label}
                type="number"
                min={0}
                step={0.01}
                value={remiseMoisOffertsDraft}
                onChange={(e) => setRemiseMoisOffertsDraft(e.target.value)}
                onBlur={(e) => commitRemiseMoisOfferts(e.currentTarget.valueAsNumber, row.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitRemiseMoisOfferts(e.currentTarget.valueAsNumber, row.value);
                  }
                  if (e.key === 'Escape') setRemiseMoisOffertsDraft(null);
                }}
                className="w-20 rounded border border-blue-300 bg-blue-50 px-1.5 py-0.5 text-xs font-semibold text-blue-900 tabular-nums text-right"
              />
            ) : isEditableLoyerRow && ctrl.editingLoyer ? (
              <input
                autoFocus
                aria-label={row.label}
                type="number"
                min={0}
                step={0.01}
                value={ctrl.loyerDraft}
                onChange={(e) => ctrl.setLoyerDraft(e.target.value)}
                onBlur={() => commitLoyerDraft(row.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitLoyerDraft(row.value);
                  if (e.key === 'Escape') ctrl.setEditingLoyer(false);
                }}
                className="w-20 rounded border border-blue-300 bg-blue-50 px-1.5 py-0.5 text-xs font-semibold text-blue-900 tabular-nums text-right"
              />
            ) : isEditableMargeRow && ctrl.editingMargeHero ? (
              <input
                autoFocus
                aria-label={row.label}
                type="number"
                step={1}
                value={ctrl.margeDraft}
                onChange={(e) => ctrl.setMargeDraft(e.target.value)}
                onBlur={() => commitMargeDraft(row.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitMargeDraft(row.value);
                  if (e.key === 'Escape') ctrl.setEditingMargeHero(false);
                }}
                className="w-20 rounded border border-blue-300 bg-blue-50 px-1.5 py-0.5 text-xs font-semibold text-blue-900 tabular-nums text-right"
              />
            ) : (
              <span
                className={`${
                  row.key === 'marge' && row.value > 0
                    ? 'text-emerald-700'
                    : row.key === 'marge' && row.value < 0
                      ? 'text-red-600'
                      : 'text-slate-900'
                } ${row.detail ? '' : 'font-semibold'}`}
              >
                {formatEuroValue(row.value)}
              </span>
            )}
            {isEditableLoyerRow && !ctrl.editingLoyer && (
              <button
                type="button"
                onClick={() => {
                  ctrl.setLoyerDraft(String(Math.round(row.value * 100) / 100));
                  ctrl.setEditingLoyer(true);
                }}
                title="Modifier le loyer mensuel"
                className="rounded p-0.5 text-slate-400 hover:bg-blue-50 hover:text-blue-600"
              >
                <Pencil className="w-3 h-3" />
              </button>
            )}
            {isEditableMargeRow && !ctrl.editingMargeHero && (
              <button
                type="button"
                onClick={() => {
                  ctrl.setMargeDraft(String(Math.round(row.value * 100) / 100));
                  ctrl.setEditingMargeHero(true);
                }}
                title="Modifier la marge"
                className="rounded p-0.5 text-slate-400 hover:bg-blue-50 hover:text-blue-600"
              >
                <Pencil className="w-3 h-3" />
              </button>
            )}
            {isEditableRemiseRow && remiseMoisOffertsDraft == null && (
              <button
                type="button"
                onClick={() => setRemiseMoisOffertsDraft(row.value.toFixed(2))}
                title="Modifier la remise mois offerts"
                className="cursor-pointer rounded p-0.5 text-slate-400 hover:bg-blue-50 hover:text-blue-600"
              >
                <Pencil className="w-3 h-3" aria-hidden="true" />
              </button>
            )}
          </span>
        </div>
        {isLoyerModified && loyerCalcule != null && (
          <div className="flex items-center justify-between text-[11px] text-blue-600 mt-0.5">
            <span>Calculé : {formatEuroValue(loyerCalcule)}</span>
            <button
              type="button"
              onClick={() => ctrl.handleUpdateLoyerManuel(null)}
              className="underline hover:text-blue-800 font-medium"
            >
              Rétablir
            </button>
          </div>
        )}
        {remiseCalculee != null && remiseMoisOffertsDraft == null && (
          <div className="flex flex-wrap items-center justify-between gap-x-2 text-[11px] text-blue-600 mt-0.5">
            <span>Calcul automatique {formatEuroValue(remiseCalculee)}</span>
            <button
              type="button"
              aria-label="Rétablir le calcul automatique de la remise mois offerts"
              onClick={() => ctrl.handleUpdateRemiseMoisOfferts(null)}
              className="cursor-pointer underline hover:text-blue-800 font-medium"
            >
              Rétablir
            </button>
          </div>
        )}
      </div>
    );
  };

  const scrollHeightClass = compact
    ? 'max-h-[360px] overflow-y-scroll pr-1'
    : 'max-h-[360px] overflow-y-scroll pr-1';

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden flex flex-col">
      {/* En-tête Panier SP */}
      <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 px-4 py-3 text-white shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShoppingCart className="w-4 h-4 text-indigo-300" />
            <span className="text-xs font-semibold uppercase tracking-wider text-indigo-200">
              Panier SP temps réel
            </span>
          </div>
          <span className="text-[11px] bg-white/15 px-2 py-0.5 rounded-full tabular-nums">
            {ctrl.cart.lines.length} produit{ctrl.cart.lines.length > 1 ? 's' : ''}
          </span>
        </div>

        <div className="mt-2 flex items-baseline justify-between gap-2">
          <div>
            <p className="text-2xl font-extrabold tabular-nums leading-none">
              {formatEuroValue(ctrl.totalMensuelFinal)}
              <span className="text-xs font-normal text-slate-300 ml-1">/mois</span>
              {ctrl.visible('loyer_trimestriel') && ctrl.cart.loyer && (
                <span className="mt-1.5 block" title={ctrl.lbl('loyer_trimestriel')}>
                  {formatEuroValue(ctrl.cart.loyer.loyer_trimestriel)}
                  <span className="text-xs font-normal text-slate-300 ml-1">/trimestre</span>
                </span>
              )}
            </p>
            {ctrl.cart.loyer && (
              <p
                className={`relative inline-flex items-center text-[11px] text-slate-300 mt-1 ${
                  ctrl.dureeOptions.length > 1 ? 'pr-3.5' : ''
                }`}
              >
                Engagement {ctrl.cart.loyer.duree_mois} mois
                {ctrl.secteur !== 'bureautique' && ctrl.cart.loyer.mois_offerts
                  ? ` · ${ctrl.cart.loyer.mois_offerts} mois offerts`
                  : ''}
                {ctrl.dureeOptions.length > 1 && (
                  <>
                    <ChevronDown className="absolute right-0 w-3 h-3 pointer-events-none" />
                    <select
                      value={ctrl.currentDureeOptionValue}
                      onChange={(e) => ctrl.handleSelectDureeOption(e.target.value)}
                      title="Durée d'engagement"
                      aria-label="Durée d'engagement"
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer text-slate-900"
                    >
                      {ctrl.dureeOptions.map((o) => (
                        <option key={o.value} value={o.value} className="bg-white text-slate-900">
                          {o.duree} mois{ctrl.secteur !== 'bureautique' && o.moisOfferts ? ` · ${o.moisOfferts} offerts` : ''}
                        </option>
                      ))}
                    </select>
                  </>
                )}
              </p>
            )}
          </div>

          {ctrl.economieMensuelle !== null && Math.abs(ctrl.economieMensuelle) >= 0.01 && (
            <div
              className={`shrink-0 whitespace-nowrap rounded-xl px-2.5 py-1 text-right text-[11px] font-semibold tabular-nums ${
                ctrl.economieMensuelle > 0
                  ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/30'
                  : 'bg-red-500/20 text-red-200 border border-red-400/30'
              }`}
            >
              <p>
                {ctrl.economieMensuelle > 0 ? 'Éco.' : 'Surcoût'}{' '}
                {formatEuroValue(Math.abs(ctrl.economieMensuelle))}/mois
              </p>
              {ctrl.secteur === 'bureautique' && (
                <p>
                  {ctrl.economieMensuelle > 0 ? 'Éco.' : 'Surcoût'}{' '}
                  {formatEuroValue(Math.abs(ctrl.economieMensuelle) * 3)}/trimestre
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Onglets internes : Synthèse & Édition rapide | Situation actuelle | Checklist Anti-oubli */}
      <div className="grid grid-cols-3 border-b border-slate-200 bg-slate-50 text-xs font-semibold shrink-0">
        <button
          type="button"
          onClick={() => setActiveSubTab('panier')}
          className={`py-2 px-3 flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
            activeSubTab === 'panier'
              ? 'border-indigo-600 text-indigo-700 bg-white'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <ShoppingCart className="w-3.5 h-3.5" />
          <span>Calcul &amp; Panier</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveSubTab('sa')}
          title="Situation actuelle du client (lecture seule)"
          className={`py-2 px-3 flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
            activeSubTab === 'sa'
              ? 'border-indigo-600 text-indigo-700 bg-white'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <History className="w-3.5 h-3.5" />
          <span>SA actuelle</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveSubTab('checklist')}
          className={`py-2 px-3 flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
            activeSubTab === 'checklist'
              ? 'border-indigo-600 text-indigo-700 bg-white'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <span>Anti-oubli</span>
          {ctrl.warningCount > 0 ? (
            <span
              title={`${ctrl.warningCount} alerte(s) SA/SP ou oubli important`}
              className="inline-flex items-center justify-center rounded-full bg-amber-500 text-white text-[10px] font-bold px-1.5 py-0.2"
            >
              {ctrl.warningCount}
            </span>
          ) : ctrl.attentionCount > 0 ? (
            <span
              title={`${ctrl.attentionCount} point(s) à 0 ou champs partiels à vérifier`}
              className="inline-flex items-center justify-center rounded-full bg-blue-500 text-white text-[10px] font-bold px-1.5 py-0.2"
            >
              {ctrl.attentionCount}
            </span>
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
          )}
        </button>
      </div>

      {activeSubTab === 'panier' ? (
        <>
          {/* Mini barre d'ascenseur / accès rapide interne au Panier SP */}
          <div className="px-3.5 py-1.5 bg-slate-50/80 border-b border-slate-100 flex items-center justify-between text-[11px] text-slate-500 shrink-0">
            <span>Navigation panier :</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
                className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 font-medium"
              >
                ↑ Produits
              </button>
              {(!ctrl.modeDirect || hasLoyerSummary) && (
                <button
                  type="button"
                  onClick={() => {
                    const details = loyerDetailsRef.current;
                    if (details) {
                      details.open = true;
                      details.querySelector('summary')?.focus({ preventScroll: true });
                    }
                    loyerSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                  className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 font-medium"
                >
                  ↓ Loyer &amp; Marge
                </button>
              )}
            </div>
          </div>

          <div ref={scrollContainerRef} className={`p-3.5 space-y-3 ${scrollHeightClass}`}>
            {/* Alerte remises éligibles non appliquées */}
            {ctrl.modeRemisesOperateur === 'manuel' &&
              ctrl.eligibleDiscountProducts.length > 0 &&
              !ctrl.hasAppliedDiscounts && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-amber-900">
                      {ctrl.eligibleDiscountProducts.length} remise(s) éligible(s)
                    </p>
                    <p className="text-[11px] text-amber-700">Non appliquées au panier</p>
                  </div>
                  <button
                    type="button"
                    onClick={ctrl.handleApplyManualDiscounts}
                    className="shrink-0 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 transition-colors"
                  >
                    Appliquer
                  </button>
                </div>
              )}

            {ctrl.cart.margeErreur && (
              <p role="alert" className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2">
                {ctrl.cart.margeErreur}
              </p>
            )}

            {/* Accordéons rapides des produits du panier par catégorie */}
            <div className="space-y-1">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                Catégories du panier
              </p>
              {(
                ctrl.secteur === 'bureautique'
                  ? ([
                      { key: 'materiel' as FrameCategory, label: ctrl.lbl('materiel'), visible: ctrl.hasFrameCategory('materiel'), lines: ctrl.grouped.materiel, total: ctrl.materielTotalFinal, suffix: '' },
                      { key: 'options' as FrameCategory, label: ctrl.lbl('installations'), visible: ctrl.hasFrameCategory('options'), lines: ctrl.grouped.options, total: ctrl.installationsTotal, suffix: '' },
                      { key: 'mobile' as FrameCategory, label: ctrl.lbl('mobile'), visible: ctrl.hasFrameCategory('mobile'), lines: ctrl.grouped.mobile, total: ctrl.abosMobile, suffix: '/mois' },
                      { key: 'fixe' as FrameCategory, label: ctrl.lbl('fixe'), visible: ctrl.hasFrameCategory('fixe'), lines: ctrl.grouped.fixe, total: ctrl.abosFixe, suffix: '/mois' },
                      { key: 'internet' as FrameCategory, label: ctrl.lbl('internet'), visible: ctrl.hasFrameCategory('internet'), lines: ctrl.grouped.internet, total: ctrl.abosInternet, suffix: '/mois' },
                      { key: 'cadeaux' as FrameCategory, label: ctrl.lbl('cadeaux'), visible: ctrl.hasFrameCategory('cadeaux'), lines: ctrl.grouped.cadeaux, total: ctrl.cadeauxTotalFinal, suffix: '' },
                    ] as const)
                  : ([
                      { key: 'mobile' as FrameCategory, label: ctrl.lbl('mobile'), visible: ctrl.hasFrameCategory('mobile'), lines: ctrl.grouped.mobile, total: ctrl.abosMobile, suffix: '/mois' },
                      { key: 'fixe' as FrameCategory, label: ctrl.lbl('fixe'), visible: ctrl.hasFrameCategory('fixe'), lines: ctrl.grouped.fixe, total: ctrl.abosFixe, suffix: '/mois' },
                      { key: 'internet' as FrameCategory, label: ctrl.lbl('internet'), visible: ctrl.hasFrameCategory('internet'), lines: ctrl.grouped.internet, total: ctrl.abosInternet, suffix: '/mois' },
                      { key: 'materiel' as FrameCategory, label: ctrl.lbl('materiel'), visible: ctrl.hasFrameCategory('materiel'), lines: ctrl.grouped.materiel, total: ctrl.materielTotalFinal + ctrl.installationsTotal, suffix: '' },
                      { key: 'cadeaux' as FrameCategory, label: ctrl.lbl('cadeaux'), visible: ctrl.hasFrameCategory('cadeaux'), lines: ctrl.grouped.cadeaux, total: ctrl.cadeauxTotalFinal, suffix: '' },
                    ] as const)
              )
                .filter((c) => c.visible)
                .map((cat) => {
                  const isOpen = expandedCat === cat.key;
                  const checkItem = ctrl.checklistItems.find((i) => i.id === cat.key);
                  return (
                    <div key={cat.key} className="rounded-lg border border-slate-100 bg-slate-50/60 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setExpandedCat(isOpen ? null : cat.key)}
                        className="w-full px-2.5 py-1.5 flex items-center justify-between text-xs hover:bg-slate-100/80 transition-colors"
                      >
                        <span className="flex items-center gap-1.5 font-medium text-slate-700">
                          <ChevronRight className={`w-3.5 h-3.5 text-slate-400 transition-transform ${isOpen ? 'rotate-90' : ''}`} />
                          {cat.label}
                          <span
                            className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                              checkItem?.status === 'warning'
                                ? 'bg-amber-200 text-amber-900 font-semibold'
                                : cat.lines.length === 0
                                  ? 'bg-blue-100 text-blue-700 font-medium'
                                  : 'bg-emerald-100 text-emerald-800 font-semibold'
                            }`}
                          >
                            {checkItem?.status === 'warning'
                              ? 'SA → 0 SP'
                              : cat.lines.length === 0
                                ? 'À 0'
                                : cat.lines.length}
                          </span>
                        </span>
                        <span className="font-semibold text-slate-900 tabular-nums">
                          {formatEuroValue(cat.total)}
                          {cat.suffix && <span className="text-[10px] font-normal text-slate-400">{cat.suffix}</span>}
                        </span>
                      </button>
                      {isOpen && (
                        <div className="border-t border-slate-100 bg-white">
                          <div className="px-2.5 py-1.5 space-y-1">
                            {cat.lines.length === 0 ? (
                              <p className="text-[11px] text-slate-400 italic py-0.5">
                                {checkItem?.hint || 'Aucun produit'}
                              </p>
                            ) : (
                              cat.lines.map((l) => (
                                <CartEditableLineRow
                                  key={`${l.instanceId}-${l.produitId ?? l.produitNom}`}
                                  line={l}
                                  catalogueProduct={ctrl.resolveCatalogueProduct(l)}
                                  suffix={cat.suffix || undefined}
                                  saNumeros={ctrl.saNumeros}
                                  usedNumeroDigits={ctrl.usedNumeroDigits}
                                  saCopiesSelection={ctrl.saCopiesSelection}
                                  onUpdate={(field, value) => ctrl.handleUpdateLine(l, field, value)}
                                  onUpdateNumero={
                                    ctrl.secteur !== 'bureautique' && TELECOM_CATEGORIES.has(l.categorie)
                                      ? (num) => ctrl.handleUpdateNumero(l, num)
                                      : undefined
                                  }
                                  onUpdateBureautiqueSpecs={(patch) => ctrl.handleUpdateBureautiqueSpecs(l, patch)}
                                  onDelete={() => ctrl.handleDeleteLine(l)}
                                />
                              ))
                            )}
                          </div>
                          <CategoryProductAdder
                            frameCategory={cat.key}
                            frameLabel={cat.label}
                            catalogue={ctrl.catalogue}
                            onAddProduct={ctrl.handleAddProduct}
                            onCreateProduct={ctrl.handleCreateAndAddProduct}
                            secteur={ctrl.secteur}
                            defaultFournisseur={ctrl.fournisseurPropose}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}

              {/* Bouton global d'ajout de produit dans le panier (comme SpRealTimeCart) */}
              <div className="pt-1">
                {!addingInCart ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setAddingInCart(true)}
                      className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-dashed border-blue-300 px-2 py-1.5 text-xs font-medium text-blue-600 hover:bg-blue-50 transition-colors"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Ajouter un produit
                    </button>
                    <button
                      type="button"
                      onClick={() => setCreateInCartOpen(true)}
                      className="shrink-0 inline-flex items-center justify-center gap-1 rounded-lg border border-blue-200 bg-blue-50/70 px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition-colors"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Créer un produit
                    </button>
                  </div>
                ) : (
                  <div className="space-y-1.5 rounded-lg border border-blue-200 bg-blue-50/30 p-2">
                    <div className="flex items-center gap-1">
                      <div className="relative flex-1">
                        <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-slate-400" />
                        <input
                          autoFocus
                          type="text"
                          value={cartSearch}
                          onChange={(e) => setCartSearch(e.target.value)}
                          placeholder="Rechercher un produit…"
                          className="w-full rounded border border-slate-300 bg-white pl-7 pr-2 py-1 text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => setCreateInCartOpen(true)}
                        className="shrink-0 inline-flex items-center gap-1 rounded bg-blue-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-blue-700 transition-colors"
                      >
                        <Plus className="h-3 w-3" />
                        Créer
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAddingInCart(false);
                          setCartSearch('');
                        }}
                        title="Fermer"
                        className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-600"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="max-h-40 overflow-y-auto rounded border border-slate-200 bg-white divide-y divide-slate-100">
                      {cartSearchResults.length === 0 ? (
                        <div className="px-2.5 py-2 flex items-center justify-between gap-2">
                          <p className="text-[11px] italic text-slate-400">
                            Aucun produit trouvé.
                          </p>
                          <button
                            type="button"
                            onClick={() => setCreateInCartOpen(true)}
                            className="shrink-0 inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:underline"
                          >
                            <Plus className="h-3 w-3" />
                            Créer un produit
                          </button>
                        </div>
                      ) : (
                        cartSearchResults.map((p) => {
                          const unitPrice =
                            p.type_frequence === 'mensuel' ? (p.prix_mensuel ?? 0) : (p.prix_vente ?? 0);
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => {
                                ctrl.handleAddProduct(p);
                                setCartSearch('');
                                setAddingInCart(false);
                              }}
                              className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[11px] hover:bg-blue-50 transition-colors"
                            >
                              <span className="min-w-0">
                                <span className="block truncate font-medium text-slate-800">{p.nom}</span>
                                <span className="block truncate text-[9px] uppercase tracking-wide text-slate-400">
                                  {p.categorie}
                                  {p.fournisseur ? ` · ${p.fournisseur}` : ''}
                                </span>
                              </span>
                              <span className="shrink-0 font-semibold tabular-nums text-slate-700">
                                {formatEuroValue(unitPrice)}
                                <span className="text-[9px] font-normal text-slate-400">
                                  {p.type_frequence === 'mensuel' ? '/mois' : ''}
                                </span>
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
                <QuickCreateProductModal
                  open={createInCartOpen}
                  onClose={() => setCreateInCartOpen(false)}
                  secteur={ctrl.secteur}
                  initialName={cartSearch.trim()}
                  defaultFournisseur={ctrl.fournisseurPropose}
                  onProductCreated={(product) => {
                    ctrl.handleCreateAndAddProduct(product);
                    setCartSearch('');
                    setAddingInCart(false);
                  }}
                />
              </div>
            </div>

            {ctrl.modeDirect ? ctrl.breakdown.length > 0 && (
              <div className="space-y-2 border-t border-slate-200 pt-3">
                <h3 className="text-xs font-semibold text-slate-900">Récapitulatif du panier SP</h3>
                {(abonnementTotal || abonnementRows.length > 0) && (
                  <CartBreakdownGroup title={abonnementTotal?.label ?? 'Abonnements'} amount={abonnementTotal?.value} unit="/ mois">
                    {abonnementRows.length > 0 ? abonnementRows.map(renderBreakdownRow) : null}
                  </CartBreakdownGroup>
                )}
                {(ponctuelTotal || ponctuelRows.length > 0) && (
                  <CartBreakdownGroup title={ponctuelTotal?.label ?? 'Frais ponctuels'} amount={ponctuelTotal?.value}>
                    {ponctuelRows.length > 0 ? ponctuelRows.map(renderBreakdownRow) : null}
                  </CartBreakdownGroup>
                )}
                {hasLoyerSummary && (
                  <div ref={loyerSectionRef}>
                    <CartBreakdownGroup
                      title={baseLoyer ? ctrl.spLibelles?.base_loyer?.label?.trim() || 'Base du loyer' : 'Loyer et ajustements'}
                      amount={baseLoyer?.value}
                      subtitle={baseLoyer ? 'Loyer et ajustements' : undefined}
                      detailsRef={loyerDetailsRef}
                    >
                      {loyerRows.length > 0 ? loyerRows.map(renderBreakdownRow) : null}
                    </CartBreakdownGroup>
                  </div>
                )}
              </div>
            ) : (
              <div ref={loyerSectionRef} className="space-y-1.5 border-t border-slate-200 pt-2">
                {ctrl.breakdown.map((row) => (
                  <Fragment key={row.key}>
                    {row.key === ctrl.firstLoyerRow && (
                      <p className="pt-2 border-t border-slate-200 text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
                        Loyer et ajustements
                      </p>
                    )}
                    {renderBreakdownRow(row)}
                  </Fragment>
                ))}
              </div>
            )}
          </div>
        </>
      ) : activeSubTab === 'sa' ? (
        <SaReferencePanel
          summary={ctrl.saCart}
          saTotalMensuel={ctrl.saTotalMensuel}
          highlightCategories={saHighlightCategories}
          scrollClassName={scrollHeightClass}
        />
      ) : (
        /* Onglet Checklist Anti-oubli avec ascenseur de navigation */
        <div className={`p-3.5 space-y-2.5 ${scrollHeightClass}`}>
          {/* Légende des 3 niveaux d'alerte */}
          <div className="rounded-lg bg-slate-50 border border-slate-200/80 p-2 text-[11px] space-y-1">
            <div className="flex items-center gap-1.5 text-amber-800 font-medium">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span>Orange : Présent dans la SA mais pas dans la SP (ou oubli important)</span>
            </div>
            <div className="flex items-center gap-1.5 text-blue-800 font-medium">
              <Circle className="w-3.5 h-3.5 text-blue-500 shrink-0" />
              <span>Bleu : À zéro (0 en SA et SP) ou champs client non tous remplis</span>
            </div>
            <div className="flex items-center gap-1.5 text-emerald-800 font-medium">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>Vert : Catégorie ou section remplie</span>
            </div>
          </div>

          <div className="space-y-1.5">
            {ctrl.checklistItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (onSelectChecklistItem) {
                    onSelectChecklistItem(item);
                  } else {
                    const el = document.getElementById(item.sectionAnchor);
                    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }
                }}
                className={`w-full text-left rounded-lg border px-3 py-2 transition-colors flex items-start justify-between gap-2 ${
                  item.status === 'warning'
                    ? 'border-amber-300 bg-amber-50/80 hover:bg-amber-100/70'
                    : item.status === 'zero' || item.status === 'partial'
                      ? 'border-blue-200 bg-blue-50/50 hover:bg-blue-50'
                      : 'border-emerald-200/80 bg-emerald-50/30 hover:bg-emerald-50/60'
                }`}
              >
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  {item.status === 'complete' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : item.status === 'warning' ? (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-slate-900">{item.label}</p>
                      <span
                        className={`shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                          item.status === 'complete'
                            ? 'bg-emerald-100 text-emerald-800'
                            : item.status === 'warning'
                              ? 'bg-amber-200/90 text-amber-950'
                              : 'bg-blue-100 text-blue-800'
                        }`}
                      >
                        {item.shortBadge}
                      </span>
                    </div>
                    <p
                      className={`text-[11px] mt-0.5 leading-snug ${
                        item.status === 'warning'
                          ? 'text-amber-900 font-medium'
                          : item.status === 'zero' || item.status === 'partial'
                            ? 'text-blue-900'
                            : 'text-slate-500'
                      }`}
                    >
                      {item.hint}
                    </p>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
