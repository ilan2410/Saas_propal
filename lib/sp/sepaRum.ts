import { randomInt } from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { OrganizationPreferences, SepaRumConfig, SepaRumMode, SepaRumRandomCharset } from '@/types';

export const SEPA_RUM_MAX_LENGTH = 35;
export const SEPA_RUM_MAX_PREFIX_LENGTH = 20;
export const SEPA_RUM_DEFAULT_PREFIX = 'RUM-';
export const SEPA_RUM_VARIABLE_KEY = 'sepa_rum';
export const SEPA_RUM_FIGE_QUESTION_ID = 'sepa_rum_fige';

const DIGITS_CHARSET = '0123456789';
const ALPHANUMERIC_CHARSET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const SAMPLE_DIGITS = '4829103847561920';
const SAMPLE_ALPHANUM = '8F4K92A7M3P6R5T9';

export function sanitizeSepaRumPrefix(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '-')
    .toUpperCase()
    .replace(/[^A-Z0-9/?:().+-]/g, '')
    .slice(0, SEPA_RUM_MAX_PREFIX_LENGTH);
}

export function isValidSepaRum(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= SEPA_RUM_MAX_LENGTH &&
    /^[A-Za-z0-9/?:().,'+-]+$/.test(value)
  );
}

export function normalizeSepaRumConfig(raw: unknown): Required<SepaRumConfig> {
  const obj = typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};

  const actif = typeof obj.actif === 'boolean' ? obj.actif : false;

  const mode: SepaRumMode =
    obj.mode === 'prefix_random' || obj.mode === 'prefix_sequential' || obj.mode === 'random'
      ? obj.mode
      : 'random';

  const partie_fixe = sanitizeSepaRumPrefix(obj.partie_fixe);
  const charset_aleatoire: SepaRumRandomCharset =
    obj.charset_aleatoire === 'alphanumeric' ? 'alphanumeric' : 'digits';

  const effectivePrefix = mode === 'random' ? SEPA_RUM_DEFAULT_PREFIX : (partie_fixe || SEPA_RUM_DEFAULT_PREFIX);
  const maxAllowedSuffix = Math.max(1, SEPA_RUM_MAX_LENGTH - effectivePrefix.length);

  const rawLength = typeof obj.longueur_numero === 'number' && Number.isFinite(obj.longueur_numero)
    ? Math.trunc(obj.longueur_numero)
    : mode === 'prefix_sequential'
      ? 5
      : mode === 'prefix_random'
        ? 8
        : 10;

  const minLength = mode === 'prefix_sequential' ? 3 : 6;
  const maxLength = Math.min(mode === 'prefix_sequential' ? 12 : 15, maxAllowedSuffix);
  const longueur_numero = Math.min(Math.max(rawLength, minLength), maxLength);

  const rawNext = typeof obj.prochain_numero === 'number' && Number.isFinite(obj.prochain_numero)
    ? Math.trunc(obj.prochain_numero)
    : 1;
  const prochain_numero = Math.max(1, rawNext);

  return {
    actif,
    mode,
    partie_fixe,
    longueur_numero,
    charset_aleatoire,
    prochain_numero,
  };
}

function buildRandomSuffix(
  length: number,
  charsetType: SepaRumRandomCharset,
  pickRandomIndex: (max: number) => number = (max) => randomInt(0, max),
): string {
  const charset = charsetType === 'alphanumeric' ? ALPHANUMERIC_CHARSET : DIGITS_CHARSET;
  let out = '';
  for (let i = 0; i < length; i++) {
    out += charset[pickRandomIndex(charset.length)];
  }
  return out;
}

export function generateSepaRumCandidate(
  configInput?: SepaRumConfig | null,
  sequenceNumber?: number,
  pickRandomIndex?: (max: number) => number,
): string {
  const cfg = normalizeSepaRumConfig(configInput);
  const prefix = cfg.mode === 'random' ? SEPA_RUM_DEFAULT_PREFIX : (cfg.partie_fixe || SEPA_RUM_DEFAULT_PREFIX);
  const maxSuffixLen = Math.max(1, SEPA_RUM_MAX_LENGTH - prefix.length);
  const targetLen = Math.min(cfg.longueur_numero, maxSuffixLen);

  if (cfg.mode === 'prefix_sequential') {
    const seq = Math.max(1, Math.trunc(sequenceNumber ?? cfg.prochain_numero));
    const padded = String(seq).padStart(targetLen, '0');
    return `${prefix}${padded}`.slice(0, SEPA_RUM_MAX_LENGTH);
  }

  const suffix = buildRandomSuffix(targetLen, cfg.charset_aleatoire, pickRandomIndex);
  return `${prefix}${suffix}`.slice(0, SEPA_RUM_MAX_LENGTH);
}

export function formatSepaRumPreview(configInput?: SepaRumConfig | null): string {
  const cfg = normalizeSepaRumConfig(configInput);
  const prefix = cfg.mode === 'random' ? SEPA_RUM_DEFAULT_PREFIX : (cfg.partie_fixe || SEPA_RUM_DEFAULT_PREFIX);
  const maxSuffixLen = Math.max(1, SEPA_RUM_MAX_LENGTH - prefix.length);
  const targetLen = Math.min(cfg.longueur_numero, maxSuffixLen);

  if (cfg.mode === 'prefix_sequential') {
    const padded = String(cfg.prochain_numero).padStart(targetLen, '0');
    return `${prefix}${padded}`.slice(0, SEPA_RUM_MAX_LENGTH);
  }

  const sample = cfg.charset_aleatoire === 'alphanumeric' ? SAMPLE_ALPHANUM : SAMPLE_DIGITS;
  return `${prefix}${sample.slice(0, targetLen)}`.slice(0, SEPA_RUM_MAX_LENGTH);
}

export function extractExistingPropositionSepaRum(proposition: Record<string, unknown>): string | null {
  if (isValidSepaRum(proposition.sepa_rum)) {
    return proposition.sepa_rum.trim();
  }
  if (Array.isArray(proposition.sp_reponses)) {
    for (const item of proposition.sp_reponses) {
      if (
        typeof item === 'object' &&
        item !== null &&
        (item as Record<string, unknown>).question_id === SEPA_RUM_FIGE_QUESTION_ID &&
        isValidSepaRum((item as Record<string, unknown>).valeur)
      ) {
        return String((item as Record<string, unknown>).valeur).trim();
      }
    }
  }
  return null;
}

async function allocateSequentialNumber(
  serviceClient: SupabaseClient,
  organizationId: string,
  fallbackConfig: Required<SepaRumConfig>,
): Promise<number> {
  const rpcResult = await serviceClient.rpc('next_organization_sepa_rum_seq', {
    p_organization_id: organizationId,
  });

  if (!rpcResult.error && typeof rpcResult.data === 'number' && Number.isFinite(rpcResult.data)) {
    return Math.max(1, Math.trunc(rpcResult.data));
  }

  const { data: org } = await serviceClient
    .from('organizations')
    .select('preferences')
    .eq('id', organizationId)
    .maybeSingle();

  const prefs = (org?.preferences && typeof org.preferences === 'object'
    ? org.preferences
    : {}) as OrganizationPreferences;
  const currentCfg = normalizeSepaRumConfig(prefs.sepa_rum_config ?? fallbackConfig);
  const currentSeq = currentCfg.prochain_numero;

  await serviceClient
    .from('organizations')
    .update({
      preferences: {
        ...prefs,
        sepa_rum_config: {
          ...currentCfg,
          prochain_numero: currentSeq + 1,
        },
      },
      updated_at: new Date().toISOString(),
    })
    .eq('id', organizationId);

  return currentSeq;
}

export async function resolveOrGeneratePropositionSepaRum(
  serviceClient: SupabaseClient,
  organizationId: string,
  proposition: Record<string, unknown>,
  configInput?: SepaRumConfig | null,
  options?: { previewOnly?: boolean },
): Promise<string> {
  const cfg = normalizeSepaRumConfig(configInput);
  if (!cfg.actif) return '';

  const existing = extractExistingPropositionSepaRum(proposition);
  if (existing) return existing;

  if (options?.previewOnly || !proposition.id) {
    return formatSepaRumPreview(cfg);
  }

  const propositionId = String(proposition.id);

  for (let attempt = 0; attempt < 5; attempt++) {
    const seq =
      cfg.mode === 'prefix_sequential'
        ? await allocateSequentialNumber(serviceClient, organizationId, cfg)
        : undefined;
    const candidate = generateSepaRumCandidate(cfg, seq);

    const { error: updateError } = await serviceClient
      .from('propositions')
      .update({ sepa_rum: candidate })
      .eq('id', propositionId)
      .eq('organization_id', organizationId);

    if (!updateError) {
      proposition.sepa_rum = candidate;
      return candidate;
    }

    // Si collision unique (23505) sur (organization_id, sepa_rum), on réessaie.
    if ((updateError as { code?: string }).code === '23505') {
      continue;
    }

    // Si la colonne `sepa_rum` n'est pas encore présente en base (ex: environnement non migré),
    // on fige le RUM dans `sp_reponses` (même pattern que `sp_reference_figee`) et en mémoire.
    const currentReponses = Array.isArray(proposition.sp_reponses) ? proposition.sp_reponses : [];
    const nextReponses = [
      ...currentReponses.filter(
        (r) => typeof r === 'object' && r !== null && (r as Record<string, unknown>).question_id !== SEPA_RUM_FIGE_QUESTION_ID,
      ),
      { question_id: SEPA_RUM_FIGE_QUESTION_ID, valeur: candidate },
    ];
    await serviceClient
      .from('propositions')
      .update({ sp_reponses: nextReponses })
      .eq('id', propositionId)
      .eq('organization_id', organizationId);

    proposition.sepa_rum = candidate;
    proposition.sp_reponses = nextReponses;
    return candidate;
  }

  const fallback = generateSepaRumCandidate({ ...cfg, mode: 'prefix_random' });
  proposition.sepa_rum = fallback;
  return fallback;
}
