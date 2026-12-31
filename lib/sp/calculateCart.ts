import type {
  CatalogueProduit,
  CatalogueCategorie,
  SpQuestion,
  SpQuestionReponse,
  SpConfigLoyer,
  SpConfigMoisOfferts,
  SpProduitLibre,
  SpCodePromoInfo,
  SpPreferencesProduits,
  SpBureautiqueSpecs,
  SpBureautiqueWordFields,
} from '@/types';
import {
  calculerBaseLoyer,
  calculerMontantAnneeLissee,
  calculerLoyer,
  appliquerLoyerManuel,
  lireLoyerManuel,
  lireRemiseMoisOffertsManuelle,
  resolveTotalMensuelFinal,
  sanitizeSpConfigLoyerForSecteur,
  DEFAULT_CONFIG_LOYER,
  type ResultatLoyer,
} from './calculLoyer';
import { resolvePrixPourQuantite } from '@/lib/catalogue/resolvePrix';
import { MOIS_OFFERTS_SP_QUESTION_ID, resolveBaremeFinancement, resolveMoisOfferts } from './evaluateBareme';
import { calculerMargeAuto } from './calculMargeAuto';
import { collectQuestionVariableValues } from './questionVariables';
import { evaluateGroupes } from './evaluateConditions';

// ── Types ────────────────────────────────────────────────────────────

export interface CartLine {
  produitNom: string;
  produitId?: string;
  categorie: CatalogueCategorie;
  type_frequence: 'mensuel' | 'unique';
  quantite: number;
  /** Total price already multiplied by quantity (mensuel = €/mois, unique = € HT). */
  prixTotal: number;
  fasTotal: number;
  instanceId: string;
  /** Numéro de ligne rattaché (override panier, ou label de boucle). */
  numero?: string;
  /** Total avant remise produit, présent uniquement si une remise_produits a été appliquée sur cette ligne. */
  prixOriginalTotal?: number;
  /** Prix de base total (saisi ou calculé), avant remise opérateur et modification du prix final. */
  prixAvantRemiseTotal?: number;
  /** Caractéristiques bureautique (volumes copies inclus, coûts clics, format, vitesse) issues du catalogue + overrides panier. */
  bureautiqueSpecs?: SpBureautiqueSpecs;
  /** Coût total HT des copies incluses sur la ligne (Copies N&B × Coût N&B + Copies Couleur × Coût Couleur) × quantité. */
  copiesCost?: number;
}

export interface SpCartSummary {
  abonnements: {
    fixe: number;
    mobile: number;
    internet: number;
    totalMensuel: number;
  };
  materiel: number;
  cadeaux: number;
  installations: number;
  fas: number;
  autresMensuels: number;
  ajustementPromoAbonnements?: number;
  autresPonctuels: number;
  totalPonctuel: number;
  remiseMoisOffert: number;
  /** Montant issu du barème lorsque la remise en euros a été modifiée. */
  remiseMoisOffertCalculee?: number;
  indemnites: number;
  marge: number;
  margeErreur?: string | null;
  baseLoyer: number;
  dureeMois: number;
  loyer: ResultatLoyer | null;
  /** Montant mensuel à afficher au client (combine abonnements et loyer selon `SpConfigLoyer.mode_total_mensuel`). */
  totalMensuelFinal: number;
  lines: CartLine[];
  /** Code promo appliqué sur la marge (null si aucun). */
  codePromo: SpCodePromoInfo | null;
}

// ── Helpers ──────────────────────────────────────────────────────────

function findProduct(catalogue: CatalogueProduit[], key: string): CatalogueProduit | undefined {
  if (!key) return undefined;
  return catalogue.find((p) => p.id === key) ?? catalogue.find((p) => p.nom === key);
}

function parseJsonRecord(value: SpQuestionReponse['valeur']): Record<string, string> | null {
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

function getQuantite(reponses: SpQuestionReponse[], instanceId: string, produitNom: string, produitId?: string): number {
  const rep = reponses.find((r) => r.question_id === `quantite_${instanceId}`);
  if (!rep) return 1;
  const asMap = parseJsonRecord(rep.valeur);
  if (asMap) {
    const q = Number(asMap[produitNom] ?? (produitId && asMap[produitId]));
    return Number.isFinite(q) && q > 0 ? q : 1;
  }
  const q = Number(rep.valeur);
  return Number.isFinite(q) && q > 0 ? q : 1;
}

function getFas(reponses: SpQuestionReponse[], instanceId: string, produitNom: string): number {
  const rep = reponses.find((r) => r.question_id === `fas_${instanceId}`);
  if (!rep) return 0;
  const asMap = parseJsonRecord(rep.valeur);
  if (asMap) {
    const v = Number(asMap[produitNom]);
    return Number.isFinite(v) ? v : 0;
  }
  const v = Number(rep.valeur);
  return Number.isFinite(v) ? v : 0;
}

function getPrixOverride(
  reponses: SpQuestionReponse[],
  instanceId: string,
  produitNom: string,
  produitId?: string,
  prefix = 'prix_',
): number | undefined {
  const rep = reponses.find((r) => r.question_id === `${prefix}${instanceId}`);
  if (!rep) return undefined;
  const asMap = parseJsonRecord(rep.valeur);
  if (asMap) {
    const candidates = [produitId, produitNom].filter((k): k is string => !!k);
    for (const k of candidates) {
      if (k in asMap) {
        const v = Number(asMap[k]);
        if (Number.isFinite(v)) return v;
      }
    }
    return undefined;
  }
  const v = Number(rep.valeur);
  return Number.isFinite(v) ? v : undefined;
}

function getNumeroOverride(
  reponses: SpQuestionReponse[],
  instanceId: string,
  produitNom: string,
  produitId?: string,
): string | undefined {
  const rep = reponses.find((r) => r.question_id === `numero_${instanceId}`);
  if (!rep) return undefined;
  const asMap = parseJsonRecord(rep.valeur);
  if (asMap) {
    const candidates = [produitId, produitNom].filter((k): k is string => !!k);
    for (const k of candidates) {
      if (k in asMap) {
        const v = asMap[k];
        if (typeof v === 'string' && v.trim()) return v.trim();
      }
    }
    return undefined;
  }
  if (typeof rep.valeur === 'string' && rep.valeur.trim()) return rep.valeur.trim();
  return undefined;
}

const CATALOGUE_BUREAUTIQUE_SPEC_KEYS: Array<keyof SpBureautiqueSpecs> = [
  'format',
  'couleur',
  'recto_verso',
  'vitesse_ppm',
  'prix_clic_nb',
  'prix_clic_couleur',
];

const BUREAUTIQUE_SPEC_KEYS: Array<keyof SpBureautiqueSpecs> = [
  ...CATALOGUE_BUREAUTIQUE_SPEC_KEYS,
  'volume_inclus_nb',
  'volume_inclus_couleur',
];

// Les imports enregistrent parfois ces caractéristiques en vrai/faux
const BUREAUTIQUE_BOOLEAN_LABELS: Partial<Record<keyof SpBureautiqueSpecs, [string, string]>> = {
  couleur: ['Couleur', 'Noir & Blanc'],
  recto_verso: ['Recto verso', 'Recto'],
};

function parseBureautiqueSpecsRecord(
  input: unknown,
  keys: Array<keyof SpBureautiqueSpecs>,
): SpBureautiqueSpecs {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {};
  }
  const rec = input as Record<string, unknown>;
  const out: SpBureautiqueSpecs = {};
  for (const key of keys) {
    // Certains produits importés nomment le coût N&B « prix_clic_noir »
    const val = key === 'prix_clic_nb' ? rec[key] || rec.prix_clic_noir : rec[key];
    if (val != null && String(val).trim() !== '') {
      const labels = BUREAUTIQUE_BOOLEAN_LABELS[key];
      const text = String(val).trim();
      out[key] = labels && (text === 'true' || text === 'false') ? labels[text === 'true' ? 0 : 1] : text;
    }
  }
  return out;
}

export function extractCatalogueBureautiqueSpecs(caracteristiques: unknown): SpBureautiqueSpecs {
  return parseBureautiqueSpecsRecord(caracteristiques, CATALOGUE_BUREAUTIQUE_SPEC_KEYS);
}

export function getBureautiqueSpecsOverride(
  reponses: SpQuestionReponse[],
  instanceId: string,
  produitNom: string,
  produitId?: string,
): SpBureautiqueSpecs | undefined {
  const rep = reponses.find((r) => r.question_id === `bureautique_${instanceId}`);
  if (!rep || typeof rep.valeur !== 'string') return undefined;
  try {
    const parsed = JSON.parse(rep.valeur);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    const obj = parsed as Record<string, unknown>;
    const candidates = [produitId, produitNom].filter((k): k is string => !!k);
    for (const k of candidates) {
      if (k in obj && obj[k] && typeof obj[k] === 'object' && !Array.isArray(obj[k])) {
        return parseBureautiqueSpecsRecord(obj[k], BUREAUTIQUE_SPEC_KEYS);
      }
    }
    return parseBureautiqueSpecsRecord(obj, BUREAUTIQUE_SPEC_KEYS);
  } catch {
    return undefined;
  }
}

export function parseBureautiqueNumber(raw?: string): number {
  if (!raw || typeof raw !== 'string') return 0;
  const cleaned = raw
    .replace(/\u202f|\u00a0|\s/g, '')
    .replace(/€/g, '')
    .replace(/,/g, '.')
    .replace(/[^0-9.-]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function calculateBureautiqueCopiesCost(specs?: SpBureautiqueSpecs, quantite = 1): number {
  if (!specs) return 0;
  const volNb = parseBureautiqueNumber(specs.volume_inclus_nb);
  const prixNb = parseBureautiqueNumber(specs.prix_clic_nb);
  const volCoul = parseBureautiqueNumber(specs.volume_inclus_couleur);
  const prixCoul = parseBureautiqueNumber(specs.prix_clic_couleur);
  const unitCost = volNb * prixNb + volCoul * prixCoul;
  if (!(unitCost > 0)) return 0;
  const qty = Number.isFinite(quantite) && quantite > 0 ? quantite : 1;
  return Math.round(unitCost * qty * 100) / 100;
}

export function mergeBureautiqueSpecs(
  base?: SpBureautiqueSpecs,
  override?: SpBureautiqueSpecs,
): SpBureautiqueSpecs | undefined {
  const merged: SpBureautiqueSpecs = { ...(base ?? {}), ...(override ?? {}) };
  for (const key of BUREAUTIQUE_SPEC_KEYS) {
    if (!merged[key] || !merged[key]!.trim()) {
      delete merged[key];
    }
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

export function toWordBureautiqueFields(specs?: SpBureautiqueSpecs): SpBureautiqueWordFields {
  return {
    sp_format: specs?.format ?? '',
    sp_couleur: specs?.couleur ?? '',
    sp_recto_verso: specs?.recto_verso ?? '',
    sp_vitesse_ppm: specs?.vitesse_ppm ?? '',
    sp_volume_inclus_nb: specs?.volume_inclus_nb ?? '',
    sp_volume_inclus_couleur: specs?.volume_inclus_couleur ?? '',
    sp_prix_clic_nb: specs?.prix_clic_nb ?? '',
    sp_prix_clic_couleur: specs?.prix_clic_couleur ?? '',
  };
}

// ── Volumes de copies constatés en SA ────────────────────────────────

export interface SaMachineCopiesEstimate {
  materiel: string;
  noir: number;
  couleur: number;
  total: number;
}

export interface SaMonthlyCopiesEstimate {
  noir: number;
  couleur: number;
  total: number;
  machines?: SaMachineCopiesEstimate[];
}

const DAYS_PER_MONTH = 30.44;
const MS_PER_DAY = 86400000;

/** Dates JJ/MM/AAAA (format imposé par le prompt), tolère - et . ainsi que l'ISO. */
function parseReleveCompteurDate(raw: unknown): number | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const s = raw.trim();
  const fr = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/);
  if (fr) {
    const year = Number(fr[3].length === 2 ? `20${fr[3]}` : fr[3]);
    const t = new Date(year, Number(fr[2]) - 1, Number(fr[1])).getTime();
    return Number.isNaN(t) ? null : t;
  }
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    const t = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])).getTime();
    return Number.isNaN(t) ? null : t;
  }
  return null;
}

/** Compteurs/volumes : entiers, tolère les espaces de milliers (« 12 345 »). */
function parseCompteurValue(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.round(raw);
  if (typeof raw !== 'string') return 0;
  const n = Number(raw.replace(/[^\d]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Volume mensuel de copies constaté en SA (pages/mois, tout le parc).
 * Priorité aux volume_mensuel_* extraits par le modèle ; sinon dérivation à
 * partir des relevés compteurs datés d'une même machine (delta / durée).
 */
export function estimateSaMonthlyCopies(
  donneesExtraites: Record<string, unknown> | null | undefined,
): SaMonthlyCopiesEstimate | null {
  if (!donneesExtraites) return null;
  const sa =
    donneesExtraites.situation_actuelle !== null &&
    typeof donneesExtraites.situation_actuelle === 'object' &&
    !Array.isArray(donneesExtraites.situation_actuelle)
      ? (donneesExtraites.situation_actuelle as Record<string, unknown>)
      : {};
  // Les relevés peuvent exister à la racine et sous situation_actuelle (source
  // dupliquée par buildLegacySaData) : le regroupement par matériel absorbe ce
  // doublon — un seul volume est retenu par machine dans les deux cas.
  const entries = [donneesExtraites.releves_compteurs, sa.releves_compteurs]
    .flatMap((arr) => (Array.isArray(arr) ? arr : []))
    .filter((e): e is Record<string, unknown> => e !== null && typeof e === 'object' && !Array.isArray(e));
  if (entries.length === 0) return null;

  const materielsList = [donneesExtraites.materiels, sa.materiels]
    .flatMap((arr) => (Array.isArray(arr) ? arr : []))
    .filter((m): m is Record<string, unknown> => m !== null && typeof m === 'object' && !Array.isArray(m));

  const stripParenthesizedSerial = (value: string): string =>
    value.replace(/\s*\([^)]*\d[^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();

  const resolveMachineLabel = (rawName: string, index: number): string => {
    const trimmed = rawName.trim();
    const keyLower = trimmed.toLowerCase();
    for (const m of materielsList) {
      const marque = String(m.marque ?? '').trim();
      const modele = String(m.modele ?? '').trim();
      const serie = String(m.numero_serie ?? '').trim();
      const fullModel = [marque, modele].filter(Boolean).join(' ').trim();
      const candidates = [serie, modele, fullModel].map((s) => s.toLowerCase()).filter(Boolean);
      if (keyLower && candidates.some((c) => c === keyLower || c.includes(keyLower) || keyLower.includes(c))) {
        return stripParenthesizedSerial(fullModel || modele || trimmed) || serie || `Machine ${index + 1}`;
      }
    }
    return stripParenthesizedSerial(trimmed) || trimmed || `Machine ${index + 1}`;
  };

  type Releve = { rawLabel: string; noir: number; couleur: number; volNoir: number; volCouleur: number; date: number | null };
  const byMateriel = new Map<string, Releve[]>();
  for (const e of entries) {
    const rawLabel = String(e.materiel ?? e.numero_serie ?? e.modele ?? '').trim();
    const materiel = rawLabel.toLowerCase() || '__inconnu__';
    const list = byMateriel.get(materiel) ?? [];
    list.push({
      rawLabel,
      noir: parseCompteurValue(e.compteur_noir),
      couleur: parseCompteurValue(e.compteur_couleur),
      volNoir: parseCompteurValue(e.volume_mensuel_noir),
      volCouleur: parseCompteurValue(e.volume_mensuel_couleur),
      date: parseReleveCompteurDate(e.date_releve),
    });
    byMateriel.set(materiel, list);
  }

  let noir = 0;
  let couleur = 0;
  let found = false;
  const machines: SaMachineCopiesEstimate[] = [];
  let machineIndex = 0;
  for (const releves of byMateriel.values()) {
    const dated = releves.filter((r) => r.date !== null).sort((a, b) => a.date! - b.date!);
    const ordered = dated.length > 0 ? dated : releves;
    const label = resolveMachineLabel(ordered[ordered.length - 1]?.rawLabel ?? '', machineIndex);
    machineIndex += 1;
    // Un relevé sans date (non imprimée sur la facture) peut être le seul à porter
    // le volume : il passe après les relevés datés, sans être écarté.
    const undated = releves.filter((r) => r.date === null);
    const withVolume = [...undated, ...dated].reverse().find((r) => r.volNoir > 0 || r.volCouleur > 0);
    if (withVolume) {
      const mNoir = Math.round(withVolume.volNoir);
      const mCouleur = Math.round(withVolume.volCouleur);
      noir += mNoir;
      couleur += mCouleur;
      machines.push({ materiel: label, noir: mNoir, couleur: mCouleur, total: mNoir + mCouleur });
      found = true;
      continue;
    }
    if (dated.length >= 2) {
      const first = dated[0];
      const last = dated[dated.length - 1];
      const months = (last.date! - first.date!) / (MS_PER_DAY * DAYS_PER_MONTH);
      if (months >= 0.5 && (last.noir > first.noir || last.couleur > first.couleur)) {
        const mNoir = Math.max(0, last.noir - first.noir) / months;
        const mCouleur = Math.max(0, last.couleur - first.couleur) / months;
        noir += mNoir;
        couleur += mCouleur;
        const rNoir = Math.round(mNoir);
        const rCouleur = Math.round(mCouleur);
        machines.push({ materiel: label, noir: rNoir, couleur: rCouleur, total: rNoir + rCouleur });
        found = true;
      }
    }
  }
  if (!found) return null;
  noir = Math.round(noir);
  couleur = Math.round(couleur);
  return {
    noir,
    couleur,
    total: noir + couleur,
    ...(machines.length > 0 ? { machines } : {}),
  };
}

function defaultPrixUnitaire(p: CatalogueProduit): number {
  if (p.type_frequence === 'mensuel') return p.prix_mensuel ?? 0;
  return p.prix_vente ?? 0;
}

function parseLibreReponse(
  reponses: SpQuestionReponse[],
  instanceId: string,
): SpProduitLibre | null {
  const rep = reponses.find((r) => r.question_id === 'libre_' + instanceId);
  if (!rep || typeof rep.valeur !== 'string') return null;
  try {
    const parsed = JSON.parse(rep.valeur);
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof parsed.label === 'string' &&
      typeof parsed.prix === 'number' &&
      typeof parsed.categorie === 'string'
    ) {
      return parsed as SpProduitLibre;
    }
  } catch {
    /* ignore */
  }
  return null;
}

const FREE_ENTRY_MARKER = '__libre__';

/** Préfixe des réponses correspondant à un produit ajouté manuellement depuis le panier. */
export const MANUAL_PRODUCT_PREFIX = 'manual_';

/** Question ID réservé pour les remises opérateur appliquées depuis le Résumé SP / Mode direct. */
export const DIRECT_REMISE_PRODUITS_QUESTION_ID = 'prix_remise_panier_sp';

/** Question ID réservé pour la durée d'engagement choisie depuis le panier SP / Résumé SP. */
export const DUREE_SP_QUESTION_ID = 'sp_duree_mois';
export { MOIS_OFFERTS_SP_QUESTION_ID };

// ── Numéros de boucle (labels par itération) ─────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getNestedValue(obj: Record<string, unknown>, path: string): unknown {
  const parts = path.split('.');
  let current: unknown = obj;
  for (const part of parts) {
    if (current == null || typeof current !== 'object' || Array.isArray(current)) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

/**
 * Reproduit la logique de SpQuestionnaireUI : pour chaque groupe de boucle,
 * calcule la liste des labels d'itération (ex : numéros de ligne capturés en SA).
 * Retourne une Map<groupe_boucle_id, string[]> avec les labels par itération.
 */
export function buildLoopLabelsByGroup(
  questions: SpQuestion[],
  reponses: SpQuestionReponse[],
  donneesExtraites: Record<string, unknown>,
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const seenGroups = new Set<string>();

  for (const q of questions) {
    if (!q.boucle || !q.groupe_boucle_id) continue;
    if (seenGroups.has(q.groupe_boucle_id)) continue;
    seenGroups.add(q.groupe_boucle_id);

    let iterationCount = q.boucle.nombre_fixe ?? 1;
    const labels: string[] = [];

    let loopItemsFromSa: Record<string, unknown>[] = [];
    if (q.boucle.source_sa_array) {
      const value = getNestedValue(donneesExtraites, q.boucle.source_sa_array);
      if (Array.isArray(value)) {
        loopItemsFromSa = value.filter(
          (item): item is Record<string, unknown> => isRecord(item),
        );
        if (q.boucle.source_sa_filtre_champ && q.boucle.source_sa_filtre_valeur) {
          const expected = q.boucle.source_sa_filtre_valeur.trim().toLowerCase();
          loopItemsFromSa = loopItemsFromSa.filter(
            (item) =>
              String(item[q.boucle!.source_sa_filtre_champ!] ?? '')
                .trim()
                .toLowerCase() === expected,
          );
        }
      }
    }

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

    const finalLabels: string[] = [];
    for (let iter = 0; iter < iterationCount; iter++) {
      const editedRep = reponses.find(
        (r) => r.question_id === `loop_label__${q.groupe_boucle_id}__iter_${iter}`,
      );
      const editedLabel =
        editedRep && typeof editedRep.valeur === 'string' ? editedRep.valeur.trim() : '';
      finalLabels.push(
        editedLabel || labels[iter] || `${q.boucle.label_prefix || 'Item'} ${iter + 1}`,
      );
    }
    out.set(q.groupe_boucle_id, finalLabels);
  }

  return out;
}

/**
 * Pour un CartLine, retourne le label d'itération (numéro de ligne) si la
 * question d'origine est dans une boucle, sinon ''.
 */
export function resolveCartLineNumero(
  line: CartLine,
  questions: SpQuestion[],
  loopLabels: Map<string, string[]>,
): string {
  const instanceId = line.instanceId;
  const iterMatch = instanceId.match(/__iter_(\d+)$/);
  if (!iterMatch) return '';
  const iterIndex = Number(iterMatch[1]);
  const baseQId = instanceId.replace(/__iter_\d+$/, '');
  const question = questions.find((q) => q.id === baseQId);
  if (!question || !question.groupe_boucle_id) return '';
  const labels = loopLabels.get(question.groupe_boucle_id);
  if (!labels) return '';
  return labels[iterIndex] || '';
}

// ── Core ─────────────────────────────────────────────────────────────

export function isBureautiqueCartContext(
  catalogue?: CatalogueProduit[],
  donneesExtraites?: Record<string, unknown>,
  lines?: Array<{ categorie?: string }>,
): boolean {
  if (
    donneesExtraites &&
    typeof donneesExtraites._sa_edit_context === 'object' &&
    donneesExtraites._sa_edit_context !== null &&
    (donneesExtraites._sa_edit_context as Record<string, unknown>).secteur === 'bureautique'
  ) {
    return true;
  }
  if (Array.isArray(donneesExtraites?.materiels) || Array.isArray(donneesExtraites?.facturation_clics)) {
    return true;
  }
  if (
    Array.isArray(catalogue) &&
    catalogue.length > 0 &&
    catalogue.some(
      (p) =>
        p.secteur_catalogue === 'bureautique' ||
        p.categorie === 'copieur' ||
        p.categorie === 'maintenance' ||
        p.categorie === 'logiciel',
    )
  ) {
    return true;
  }
  if (
    lines?.some(
      (l) => l.categorie === 'copieur' || l.categorie === 'maintenance' || l.categorie === 'logiciel',
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Build the real-time SP cart summary from current responses.
 * - Aggregates monthly subscriptions (fixe / mobile / internet)
 * - Aggregates one-shot costs (matériel / installations / FAS)
 * - Computes loyer using configured barème (or default)
 */
export function calculateCartSummary(
  reponses: SpQuestionReponse[],
  questions: SpQuestion[],
  catalogue: CatalogueProduit[],
  donneesExtraites: Record<string, unknown> = {},
  spConfigLoyer?: SpConfigLoyer,
  _spConfigMoisOfferts?: SpConfigMoisOfferts,
  spPreferencesProduits?: SpPreferencesProduits,
  modeDirect = false,
): SpCartSummary {
  const lines: CartLine[] = [];

  // Index questions by id for quick lookup
  const questionById = new Map<string, SpQuestion>();
  for (const q of questions) questionById.set(q.id, q);

  // 1. Collect catalogue selections (non-remise questions)
  for (const rep of reponses) {
    if (rep.question_id.startsWith('fas_')) continue;
    if (rep.question_id.startsWith('prix_')) continue;
    if (rep.question_id.startsWith('quantite_')) continue;
    if (rep.question_id.startsWith('bureautique_')) continue;
    if (rep.question_id.startsWith('__skip__')) continue;

    const baseQId = rep.question_id.replace(/__iter_\d+$/, '');
    const question = questionById.get(baseQId);
    if (!question) continue;
    if (question.source !== 'catalogue') continue;
    if (question.affichage === 'remise_produits') continue;

    const selectedNames: string[] = Array.isArray(rep.valeur)
      ? rep.valeur.map((v) => String(v))
      : typeof rep.valeur === 'string'
        ? [rep.valeur]
        : [];

    for (const nom of selectedNames) {
      if (nom === FREE_ENTRY_MARKER) {
        const libre = parseLibreReponse(reponses, rep.question_id);
        if (libre) {
          const quantite = getQuantite(reponses, rep.question_id, libre.label);
          const prixOverride = getPrixOverride(reponses, rep.question_id, libre.label, undefined);
          const prixTotal = prixOverride != null
            ? prixOverride
            : libre.prix * quantite;
          const fasOverride = getFas(reponses, rep.question_id, libre.label);
          lines.push({
            produitNom: libre.label,
            categorie: libre.categorie,
            type_frequence: libre.type_frequence ?? 'unique',
            quantite,
            prixTotal,
            fasTotal: fasOverride || 0,
            instanceId: rep.question_id,
          });
        }
        continue;
      }

      const produit = findProduct(catalogue, nom);
      if (!produit) continue;

      const quantite = getQuantite(reponses, rep.question_id, produit.nom, produit.id);
      const prixOverride = getPrixOverride(reponses, rep.question_id, nom, produit.id);
      // Stored price overrides are TOTAL (already × qty). If no override, compute from default.
      const prixTotal = prixOverride != null
        ? prixOverride
        : defaultPrixUnitaire(produit) * quantite;
      const fasTotal = getFas(reponses, rep.question_id, nom);

      lines.push({
        produitNom: produit.nom,
        produitId: produit.id,
        categorie: produit.categorie,
        type_frequence: produit.type_frequence,
        quantite,
        prixTotal,
        fasTotal,
        instanceId: rep.question_id,
      });
    }
  }

  // 1b. Collect option products selected alongside a catalogue product
  for (const rep of reponses) {
    if (!rep.question_id.startsWith('options_')) continue;

    const optionKeys: string[] = Array.isArray(rep.valeur)
      ? rep.valeur.map((v) => String(v))
      : typeof rep.valeur === 'string'
        ? (() => {
            try {
              const parsed = JSON.parse(rep.valeur);
              return Array.isArray(parsed) ? parsed.map((v) => String(v)) : [rep.valeur];
            } catch {
              return [rep.valeur];
            }
          })()
        : [];

    for (const key of optionKeys) {
      const produit = findProduct(catalogue, key);
      if (!produit) continue;
      const quantite = getQuantite(reponses, rep.question_id, produit.nom, produit.id);
      const prixOverride = getPrixOverride(reponses, rep.question_id, produit.nom, produit.id);
      const resolved = resolvePrixPourQuantite(produit, quantite);
      const prixTotal = prixOverride != null
        ? prixOverride
        : ((produit.type_frequence === 'mensuel' ? resolved.prix_mensuel : resolved.prix_vente) ?? 0) * quantite;
      const fasOverride = getFas(reponses, rep.question_id, produit.nom);
      const fasUnitaire = resolved.prix_installation ?? 0;
      lines.push({
        produitNom: produit.nom,
        produitId: produit.id,
        categorie: produit.categorie,
        type_frequence: produit.type_frequence,
        quantite,
        prixTotal,
        fasTotal: fasOverride || fasUnitaire * (produit.mode_fas === 'multiplie_par_quantite' ? quantite : 1),
        instanceId: rep.question_id,
      });
    }
  }

  // 1c. Produits ajoutés manuellement depuis le panier (question_id = manual_<uid>)
  for (const rep of reponses) {
    if (!rep.question_id.startsWith(MANUAL_PRODUCT_PREFIX)) continue;
    const key = Array.isArray(rep.valeur)
      ? String(rep.valeur[0] ?? '')
      : typeof rep.valeur === 'string'
        ? rep.valeur
        : '';
    const produit = findProduct(catalogue, key);
    if (!produit) continue;

    const quantite = getQuantite(reponses, rep.question_id, produit.nom, produit.id);
    const prixOverride = getPrixOverride(reponses, rep.question_id, produit.nom, produit.id);
    const prixTotal = prixOverride != null
      ? prixOverride
      : defaultPrixUnitaire(produit) * quantite;
    const fasTotal = getFas(reponses, rep.question_id, produit.nom);

    lines.push({
      produitNom: produit.nom,
      produitId: produit.id,
      categorie: produit.categorie,
      type_frequence: produit.type_frequence,
      quantite,
      prixTotal,
      fasTotal,
      instanceId: rep.question_id,
    });
  }

  // 2. Inject auto-products from preferences (so remise_produits overrides can apply)
  if (spPreferencesProduits) {
    const alreadyAutoIds = new Set<string>();

    // Lignes auto supprimées manuellement depuis le panier (réponse auto_exclu)
    const excludedAuto = new Set<string>();
    const exclRep = reponses.find((r) => r.question_id === 'auto_exclu');
    if (exclRep && typeof exclRep.valeur === 'string') {
      try {
        const parsed = JSON.parse(exclRep.valeur);
        if (Array.isArray(parsed)) for (const id of parsed) excludedAuto.add(String(id));
      } catch {
        /* ignore */
      }
    }

    for (const produitId of spPreferencesProduits.produits_fixes_ids ?? []) {
      if (alreadyAutoIds.has(produitId)) continue;
      const p = catalogue.find((c) => c.id === produitId);
      if (!p || !p.actif) continue;
      alreadyAutoIds.add(produitId);
      const instanceId = `auto_fixed_${p.id}`;
      if (excludedAuto.has(instanceId)) continue;
      const quantite = getQuantite(reponses, instanceId, p.nom, p.id);
      const prixOverride = getPrixOverride(reponses, instanceId, p.nom, p.id);
      const prixTotal = prixOverride != null
        ? prixOverride
        : defaultPrixUnitaire(p) * quantite;
      const fasOverride = getFas(reponses, instanceId, p.nom);
      lines.push({
        produitNom: p.nom,
        produitId: p.id,
        categorie: p.categorie,
        type_frequence: p.type_frequence,
        quantite,
        prixTotal,
        fasTotal: fasOverride || p.prix_installation || 0,
        instanceId,
      });
    }

    // Les règles d’ajout partent du même panier pour éviter les dépendances circulaires.
    const panierAvantAjoutsConditionnels = [...lines];
    for (const regle of spPreferencesProduits.regles_auto ?? []) {
      if (!regle.actif) continue;
      const condMet = evaluateGroupes(
        regle.groupes_conditions,
        regle.logique_declencheur,
        reponses,
        donneesExtraites,
        null,
        catalogue,
        { modeDirect, panier: panierAvantAjoutsConditionnels },
      );
      if (!condMet) continue;
      for (const produitId of regle.produits_ids) {
        if (alreadyAutoIds.has(`cond_${regle.id}_${produitId}`)) continue;
        const p = catalogue.find((c) => c.id === produitId);
        if (!p || !p.actif) continue;
        alreadyAutoIds.add(`cond_${regle.id}_${produitId}`);
        const instanceId = `auto_cond_${regle.id}_${p.id}`;
        if (excludedAuto.has(instanceId)) continue;
        const quantite = getQuantite(reponses, instanceId, p.nom, p.id);
        const prixOverride = getPrixOverride(reponses, instanceId, p.nom, p.id);
        const prixTotal = prixOverride != null
          ? prixOverride
          : defaultPrixUnitaire(p) * quantite;
        const fasOverride = getFas(reponses, instanceId, p.nom);
        lines.push({
          produitNom: p.nom,
          produitId: p.id,
          categorie: p.categorie,
          type_frequence: p.type_frequence,
          quantite,
          prixTotal,
          fasTotal: fasOverride || p.prix_installation || 0,
          instanceId,
        });
      }
    }
  }

  for (const line of lines) {
    if (line.type_frequence === 'mensuel') line.prixAvantRemiseTotal = line.prixTotal;
  }

  // 2b. Apply remise_produits overrides (per-unit monthly price stored by nom or id)
  for (const rep of reponses) {
    if (rep.question_id.startsWith('fas_')) continue;
    if (rep.question_id.startsWith('quantite_')) continue;
    if (!rep.question_id.startsWith('prix_')) continue;

    // Match a remise_produits parent question OR the direct SP resume discount map
    const isDirectRemise = rep.question_id === DIRECT_REMISE_PRODUITS_QUESTION_ID;
    if (!isDirectRemise) {
      const parentId = rep.question_id.replace(/^prix_/, '');
      const parentBaseId = parentId.replace(/__iter_\d+$/, '');
      const parentQ = questionById.get(parentBaseId);
      if (!parentQ || parentQ.affichage !== 'remise_produits') continue;
    }

    const priceMap = parseJsonRecord(rep.valeur);
    if (!priceMap) continue;

    for (const [key, value] of Object.entries(priceMap)) {
      const unitPrix = Number(value);
      if (!Number.isFinite(unitPrix)) continue;
      const target = findProduct(catalogue, key);
      if (!target) continue;

      // Override every existing mensual line for this product
      for (const line of lines) {
        if (line.type_frequence !== 'mensuel') continue;
        if (line.produitId === target.id || line.produitNom === target.nom) {
          const newTotal = unitPrix * line.quantite;
          // Mémorise le prix d'origine seulement s'il y a réellement une remise.
          if (newTotal < line.prixTotal - 0.005) line.prixOriginalTotal = line.prixTotal;
          line.prixTotal = newTotal;
        }
      }
    }
  }

  // Cart price edits take precedence over the operator discount, which applies
  // to the base price above. Keep the undiscounted total for the crossed-out price.
  for (const line of lines) {
    const finalPrice = getPrixOverride(reponses, line.instanceId, line.produitNom, line.produitId, 'prix_panier_');
    if (finalPrice == null) continue;
    const original = line.prixOriginalTotal ?? line.prixTotal;
    line.prixTotal = finalPrice;
    if (finalPrice < original - 0.005) line.prixOriginalTotal = original;
    else delete line.prixOriginalTotal;
  }

  // 2c. Résoudre le numéro et les caractéristiques bureautique de chaque ligne : override panier > catalogue / label de boucle.
  const loopLabels = buildLoopLabelsByGroup(questions, reponses, donneesExtraites);
  for (const line of lines) {
    const override = getNumeroOverride(reponses, line.instanceId, line.produitNom, line.produitId);
    line.numero = override ?? resolveCartLineNumero(line, questions, loopLabels) ?? '';
    if (!line.numero) delete line.numero;

    const catProduit = line.produitId ? findProduct(catalogue, line.produitId) : findProduct(catalogue, line.produitNom);
    const effectiveCategorie = catProduit?.categorie ?? line.categorie;
    if (effectiveCategorie === 'copieur') {
      const baseSpecs = catProduit ? extractCatalogueBureautiqueSpecs(catProduit.caracteristiques) : undefined;
      const specOverride = getBureautiqueSpecsOverride(reponses, line.instanceId, line.produitNom, line.produitId);
      const mergedSpecs = mergeBureautiqueSpecs(baseSpecs, specOverride);
      if (mergedSpecs) {
        line.bureautiqueSpecs = mergedSpecs;
        const copiesCost = calculateBureautiqueCopiesCost(mergedSpecs, line.quantite);
        if (copiesCost > 0) line.copiesCost = copiesCost;
        else delete line.copiesCost;
      } else {
        delete line.bureautiqueSpecs;
        delete line.copiesCost;
      }
    } else {
      delete line.bureautiqueSpecs;
      delete line.copiesCost;
    }
  }

  // 3. Aggregate by category
  const isBureautique = isBureautiqueCartContext(catalogue, donneesExtraites, lines);
  const abos = { fixe: 0, mobile: 0, internet: 0, totalMensuel: 0 };
  let materiel = 0;
  let cadeaux = 0;
  let installations = 0;
  let fas = 0;
  let autresMensuels = 0;
  let autresPonctuels = 0;

  for (const line of lines) {
    fas += line.fasTotal;
    if (line.type_frequence === 'mensuel') {
      switch (line.categorie) {
        case 'fixe':
        case 'copieur':
          abos.fixe += line.prixTotal + (line.copiesCost ?? 0);
          break;
        case 'mobile':
        case 'maintenance':
          abos.mobile += line.prixTotal;
          break;
        case 'internet':
        case 'logiciel':
        case 'cloud':
          abos.internet += line.prixTotal;
          break;
        default:
          autresMensuels += line.prixTotal;
      }
    } else if (isBureautique) {
      switch (line.categorie) {
        case 'copieur':
          materiel += line.prixTotal + (line.copiesCost ?? 0);
          break;
        case 'cadeau':
          cadeaux += line.prixTotal;
          break;
        default:
          installations += line.prixTotal;
      }
    } else {
      switch (line.categorie) {
        case 'equipement':
        case 'copieur':
          materiel += line.prixTotal + (line.copiesCost ?? 0);
          break;
        case 'cadeau':
          cadeaux += line.prixTotal;
          break;
        case 'installation':
          installations += line.prixTotal;
          break;
        default:
          autresPonctuels += line.prixTotal;
      }
    }
  }
  // Remise/majoration d'un code promo ciblant directement les abonnements (1:1 €,
  // sans passer par la marge/le loyer). Cf. SpConfigCodesPromo.cible === 'abonnements'.
  const remisePromoAbonnementsRep = reponses.find((r) => r.question_id === 'sp_remise_abonnements_promo');
  const remisePromoAbonnements = remisePromoAbonnementsRep ? Number(remisePromoAbonnementsRep.valeur) || 0 : 0;
  abos.totalMensuel = abos.fixe + abos.mobile + abos.internet + autresMensuels + remisePromoAbonnements;

  const totalPonctuel = materiel + cadeaux + installations + fas + autresPonctuels;

  // 4. Loyer
  const config =
    (isBureautique
      ? sanitizeSpConfigLoyerForSecteur(spConfigLoyer, 'bureautique')
      : spConfigLoyer) ?? DEFAULT_CONFIG_LOYER;
  const baremes = config.baremes ?? [];
  const baremeFinancement = resolveBaremeFinancement(baremes);

  // Résolution de la durée :
  //   1. Si la config lie la durée à une question SP → on lit la réponse correspondante.
  //   2. Sinon (ou si pas de réponse valide) → fallback sur duree_mois_par_defaut (par défaut 63).
  let dureeMois = config.duree_mois_par_defaut ?? 63;
  if (config.duree_depends_question && config.duree_question_id) {
    const targetId = config.duree_question_id;
    const dureeRep = reponses.find(
      (r) => r.question_id === targetId || r.question_id.startsWith(`${targetId}__iter_`),
    );
    if (dureeRep) {
      const raw = Array.isArray(dureeRep.valeur) ? dureeRep.valeur[0] : dureeRep.valeur;
      // Extrait le 1er nombre de la valeur (ex : "48 mois" → 48, 48 → 48)
      const match = String(raw ?? '').match(/-?\d+(?:[.,]\d+)?/);
      const v = match ? Number(match[0].replace(',', '.')) : NaN;
      if (Number.isFinite(v) && v > 0) dureeMois = v;
    }
  }
  // Override explicite saisi dans le panier SP / Résumé SP (prioritaire sur la
  // question liée et la durée par défaut, même logique que sp_marge_calculee).
  const dureeSpRep = reponses.find((r) => r.question_id === DUREE_SP_QUESTION_ID);
  if (dureeSpRep) {
    const v = Number(dureeSpRep.valeur);
    if (Number.isFinite(v) && v > 0) dureeMois = v;
  }
  // 5. Composantes additionnelles : remise mois offert, indemnités, marge
  const questionMargeIds = questions.filter((q) => q.affichage === 'marge').map((q) => q.id);
  const moisOfferts = isBureautique
    ? 0
    : resolveMoisOfferts(baremes, dureeMois,
        config.widget_marge?.mode === 'automatique'
          ? reponses.filter((r) => r.question_id !== 'sp_marge_calculee' &&
              !questionMargeIds.some((id) => r.question_id === id || r.question_id.startsWith(`${id}__iter_`)))
          : reponses,
        donneesExtraites, catalogue, { modeDirect, panier: lines },
      );
  const remiseMoisOffertCalculee = isBureautique ? 0 : abos.totalMensuel * moisOfferts;
  const remiseMoisOffertManuelle = isBureautique ? null : lireRemiseMoisOffertsManuelle(reponses, config);
  const remiseMoisOffert = isBureautique ? 0 : (remiseMoisOffertManuelle ?? remiseMoisOffertCalculee);

  const indemnites = resolveIndemnites(reponses, questions, donneesExtraites);

  const margeRep = reponses.find((r) => r.question_id === 'sp_marge_calculee');
  let marge = config.widget_marge?.mode === 'automatique' ? 0 : margeRep ? Number(margeRep.valeur) || 0 : 0;

  const composantes = {
    materiel,
    cadeaux,
    installations,
    fas,
    autres_ponctuels: autresPonctuels,
    mois_offerts: remiseMoisOffert,
    indemnites,
    marge,
    annee_lissee: calculerMontantAnneeLissee(abos.totalMensuel, config.multiplicateur_annee_lissee),
  };
  // Loyer saisi à la main : uniquement en marge automatique. Il reste fixe quand la base change,
  // la marge absorbe l'écart (montant financé − base loyer).
  const loyerManuel = config.widget_marge?.mode === 'automatique' && config.widget_marge.loyer_modifiable
    ? lireLoyerManuel(reponses)
    : null;
  let baseCalculLoyer = calculerBaseLoyer(composantes, config);
  let loyer = baremeFinancement
    ? appliquerLoyerManuel(calculerLoyer(baremeFinancement, baseCalculLoyer, dureeMois, undefined, config.formule, moisOfferts), loyerManuel)
    : null;
  let margeErreur: string | null = null;
  if (config.widget_marge?.mode === 'automatique') {
    const resultat = calculerMargeAuto({
      totalPonctuel,
      remiseMoisOffert,
      indemnites,
      baseLoyer: baseCalculLoyer,
      loyer,
      abonnements: abos,
    }, config);
    margeErreur = resultat.erreur;
    if (resultat.valeur !== null) {
      marge = resultat.valeur;
      if (config.composantes_base?.marge !== false) {
        baseCalculLoyer = calculerBaseLoyer({ ...composantes, marge }, config);
        loyer = baremeFinancement
          ? appliquerLoyerManuel(calculerLoyer(baremeFinancement, baseCalculLoyer, dureeMois, undefined, config.formule, moisOfferts), loyerManuel)
          : null;
      }
    }
  }
  const baseLoyer = baseCalculLoyer;
  const totalMensuelFinal = resolveTotalMensuelFinal(
    abos.totalMensuel,
    loyer?.loyer_mensuel,
    config.mode_total_mensuel,
  );

  // Détail du code promo appliqué (si renseigné lors du questionnaire)
  const codePromoNomRep = reponses.find((r) => r.question_id === 'sp_code_promo_nom');
  let codePromo: SpCodePromoInfo | null = null;
  if (codePromoNomRep && String(codePromoNomRep.valeur).trim() &&
    (config.widget_marge?.mode !== 'automatique' ||
      reponses.find((r) => r.question_id === 'sp_code_promo_cible')?.valeur === 'abonnements')) {
    const valeurRep = reponses.find((r) => r.question_id === 'sp_code_promo_valeur');
    const modeRep = reponses.find((r) => r.question_id === 'sp_code_promo_mode');
    const cibleRep = reponses.find((r) => r.question_id === 'sp_code_promo_cible');
    const margeAvantRep = reponses.find((r) => r.question_id === 'sp_marge_avant_promo');
    const abonnementsAvantRep = reponses.find((r) => r.question_id === 'sp_abonnements_avant_promo');
    const cibleValeur = String(cibleRep?.valeur ?? '');
    codePromo = {
      nom: String(codePromoNomRep.valeur),
      valeur: valeurRep ? Number(valeurRep.valeur) || 0 : 0,
      mode: String(modeRep?.valeur) === 'soustraction' ? 'soustraction' : 'addition',
      cible: cibleValeur === 'abonnements' || cibleValeur === 'loyer' ? cibleValeur : 'totalite',
      margeAvant: margeAvantRep ? Number(margeAvantRep.valeur) || 0 : 0,
      ...(abonnementsAvantRep ? { abonnementsAvant: Number(abonnementsAvantRep.valeur) || 0 } : {}),
    };
  }

  return {
    abonnements: abos,
    materiel,
    cadeaux,
    installations,
    fas,
    autresMensuels,
    ajustementPromoAbonnements: remisePromoAbonnements,
    autresPonctuels,
    totalPonctuel,
    remiseMoisOffert,
    ...(remiseMoisOffertManuelle != null ? { remiseMoisOffertCalculee } : {}),
    indemnites,
    marge,
    margeErreur,
    baseLoyer,
    dureeMois,
    loyer,
    totalMensuelFinal,
    lines,
    codePromo,
  };
}

// ── Résolution indemnités ─────────────────────────────────────────────

function parseNumeric(raw: unknown): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  const match = String(value ?? '').match(/-?\d+(?:[.,]\d+)?/);
  const v = match ? Number(match[0].replace(',', '.')) : NaN;
  return Number.isFinite(v) ? v : 0;
}

export function resolveIndemnites(
  reponses: SpQuestionReponse[],
  questions: SpQuestion[],
  donneesExtraites: Record<string, unknown>,
): number {
  // 1. Réponse SP directement sur question_id === 'sp_total_indemnites'
  const directRep = reponses.find((r) => r.question_id === 'sp_total_indemnites');
  if (directRep) {
    const v = parseNumeric(directRep.valeur);
    if (v > 0) return v;
  }
  // 2. Question SP avec conséquence `renseigner_variable` ciblant `sp_total_indemnites`
  const variables = collectQuestionVariableValues(questions, reponses);
  if (variables.sp_total_indemnites != null) {
    const v = parseNumeric(variables.sp_total_indemnites);
    if (v > 0) return v;
  }
  // 3. Question SP de type `nombre` avec `suggestion_source = 'indemnite_resiliation'`
  //    (fallback si la conséquence renseigner_variable n'a pas été configurée)
  const indemQuestion = questions.find(
    (q) =>
      q.affichage === 'nombre' &&
      q.nombre_config?.suggestion_source === 'indemnite_resiliation',
  );
  if (indemQuestion) {
    const indemQRep = reponses.find(
      (r) =>
        r.question_id === indemQuestion.id ||
        r.question_id.startsWith(`${indemQuestion.id}__iter_`),
    );
    if (indemQRep) {
      const v = parseNumeric(indemQRep.valeur);
      if (v > 0) return v;
    }
  }
  // 2. donneesExtraites.sp_total_indemnites (string ou number)
  const direct = (donneesExtraites as Record<string, unknown>)?.sp_total_indemnites;
  if (direct != null) {
    const match = String(direct).match(/-?\d+(?:[.,]\d+)?/);
    const v = match ? Number(match[0].replace(',', '.')) : NaN;
    if (Number.isFinite(v) && v > 0) return v;
  }
  // 3. donneesExtraites.situation_actuelle?.indemnites?.total ou montants imbriqués
  const sa = (donneesExtraites as Record<string, unknown>)?.situation_actuelle;
  if (sa && typeof sa === 'object') {
    const indem = (sa as Record<string, unknown>).indemnites;
    if (indem && typeof indem === 'object') {
      const total = (indem as Record<string, unknown>).total
        ?? (indem as Record<string, unknown>).montant
        ?? (indem as Record<string, unknown>).montant_retenu;
      if (total != null) {
        const match = String(total).match(/-?\d+(?:[.,]\d+)?/);
        const v = match ? Number(match[0].replace(',', '.')) : NaN;
        if (Number.isFinite(v) && v > 0) return v;
      }
    }
  }
  return 0;
}
