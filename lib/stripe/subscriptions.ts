export type SubscriptionPlanId = 'starter' | 'pro' | 'business';

export type SubscriptionStatus = 'active' | 'trialing' | 'past_due' | 'canceled' | 'inactive';

export interface SubscriptionPack {
  id: SubscriptionPlanId;
  label: string;
  subtitle: string;
  propositions_incluses: number;
  prix_mensuel_ttc: number;
  cents: number;
  cout_unitaire_ttc: number;
  popular: boolean;
}

export interface OrganizationSubscriptionConfig {
  actif: boolean;
  statut: SubscriptionStatus;
  pack_id: SubscriptionPlanId | null;
  propositions_incluses: number;
  propositions_utilisees: number;
  periode_debut?: string | null;
  periode_fin?: string | null;
  stripe_subscription_id?: string | null;
  cancel_at_period_end?: boolean;
  source?: 'stripe' | 'admin';
  updated_at?: string;
}

export interface ResolvedSubscriptionState {
  isActive: boolean;
  status: SubscriptionStatus;
  pack: SubscriptionPack | null;
  packId: SubscriptionPlanId | null;
  propositionsIncluses: number;
  propositionsUtilisees: number;
  propositionsRestantes: number;
  canUseSansSa: boolean;
  isHorsForfait: boolean;
  nextUpgradePack: SubscriptionPack | null;
  periodeDebut: string | null;
  periodeFin: string | null;
  stripeSubscriptionId: string | null;
  cancelAtPeriodEnd: boolean;
  needsPeriodReset: boolean;
  rolledConfig: OrganizationSubscriptionConfig | null;
}

export const DEFAULT_TARIF_PAR_PROPOSITION = 3.4;

export const SUBSCRIPTION_PACKS: readonly SubscriptionPack[] = [
  {
    id: 'starter',
    label: 'Pack Starter',
    subtitle: 'Pour démarrer sereinement',
    propositions_incluses: 15,
    prix_mensuel_ttc: 45,
    cents: 4500,
    cout_unitaire_ttc: 3.0,
    popular: false,
  },
  {
    id: 'pro',
    label: 'Pack Pro',
    subtitle: 'Le plus populaire',
    propositions_incluses: 35,
    prix_mensuel_ttc: 95,
    cents: 9500,
    cout_unitaire_ttc: 2.71,
    popular: true,
  },
  {
    id: 'business',
    label: 'Pack Business',
    subtitle: 'Pour les équipes commerciales',
    propositions_incluses: 80,
    prix_mensuel_ttc: 192,
    cents: 19200,
    cout_unitaire_ttc: 2.4,
    popular: false,
  },
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isSubscriptionPlanId(value: unknown): value is SubscriptionPlanId {
  return value === 'starter' || value === 'pro' || value === 'business';
}

export function getSubscriptionPack(planId: unknown): SubscriptionPack | null {
  if (!isSubscriptionPlanId(planId)) return null;
  return SUBSCRIPTION_PACKS.find((p) => p.id === planId) ?? null;
}

export function getSubscriptionPackByCents(cents: number): SubscriptionPack | null {
  return SUBSCRIPTION_PACKS.find((p) => p.cents === cents) ?? null;
}

export function getNextSubscriptionPack(planId: unknown): SubscriptionPack | null {
  if (planId === 'starter') return getSubscriptionPack('pro');
  if (planId === 'pro') return getSubscriptionPack('business');
  if (planId === 'business') return null;
  return getSubscriptionPack('starter');
}

export function computeNextMonthlyPeriod(fromDate: Date = new Date()): {
  periode_debut: string;
  periode_fin: string;
} {
  const start = new Date(fromDate.getTime());
  const end = new Date(fromDate.getTime());
  const originalDay = end.getUTCDate();
  end.setUTCMonth(end.getUTCMonth() + 1);
  if (end.getUTCDate() !== originalDay) {
    end.setUTCDate(0);
  }
  return {
    periode_debut: start.toISOString(),
    periode_fin: end.toISOString(),
  };
}

export function extractRawSubscriptionConfig(
  organizationOrPreferences: unknown,
): OrganizationSubscriptionConfig | null {
  if (!isRecord(organizationOrPreferences)) return null;

  const prefs = isRecord(organizationOrPreferences.preferences)
    ? organizationOrPreferences.preferences
    : organizationOrPreferences;

  const raw = isRecord(prefs.abonnement) ? prefs.abonnement : null;
  if (!raw) return null;

  const pack = getSubscriptionPack(raw.pack_id);
  const statutRaw = raw.statut;
  const statut: SubscriptionStatus =
    statutRaw === 'active' ||
    statutRaw === 'trialing' ||
    statutRaw === 'past_due' ||
    statutRaw === 'canceled' ||
    statutRaw === 'inactive'
      ? statutRaw
      : raw.actif === true
        ? 'active'
        : 'inactive';

  const incluses =
    typeof raw.propositions_incluses === 'number' && Number.isFinite(raw.propositions_incluses)
      ? Math.max(0, Math.floor(raw.propositions_incluses))
      : (pack?.propositions_incluses ?? 0);

  const utilisees =
    typeof raw.propositions_utilisees === 'number' && Number.isFinite(raw.propositions_utilisees)
      ? Math.max(0, Math.floor(raw.propositions_utilisees))
      : 0;

  return {
    actif: Boolean(raw.actif) && (statut === 'active' || statut === 'trialing') && pack !== null,
    statut,
    pack_id: pack?.id ?? null,
    propositions_incluses: incluses,
    propositions_utilisees: utilisees,
    periode_debut: typeof raw.periode_debut === 'string' ? raw.periode_debut : null,
    periode_fin: typeof raw.periode_fin === 'string' ? raw.periode_fin : null,
    stripe_subscription_id:
      typeof raw.stripe_subscription_id === 'string' ? raw.stripe_subscription_id : null,
    cancel_at_period_end: Boolean(raw.cancel_at_period_end),
    source: raw.source === 'admin' ? 'admin' : 'stripe',
    updated_at: typeof raw.updated_at === 'string' ? raw.updated_at : undefined,
  };
}

export function resolveOrganizationSubscriptionState(
  organizationOrPreferences: unknown,
  now: Date = new Date(),
): ResolvedSubscriptionState {
  const config = extractRawSubscriptionConfig(organizationOrPreferences);
  if (!config || !config.pack_id) {
    return {
      isActive: false,
      status: 'inactive',
      pack: null,
      packId: null,
      propositionsIncluses: 0,
      propositionsUtilisees: 0,
      propositionsRestantes: 0,
      canUseSansSa: false,
      isHorsForfait: false,
      nextUpgradePack: getSubscriptionPack('starter'),
      periodeDebut: null,
      periodeFin: null,
      stripeSubscriptionId: null,
      cancelAtPeriodEnd: false,
      needsPeriodReset: false,
      rolledConfig: null,
    };
  }

  const pack = getSubscriptionPack(config.pack_id);
  if (!pack) {
    return {
      isActive: false,
      status: 'inactive',
      pack: null,
      packId: null,
      propositionsIncluses: 0,
      propositionsUtilisees: 0,
      propositionsRestantes: 0,
      canUseSansSa: false,
      isHorsForfait: false,
      nextUpgradePack: getSubscriptionPack('starter'),
      periodeDebut: null,
      periodeFin: null,
      stripeSubscriptionId: null,
      cancelAtPeriodEnd: false,
      needsPeriodReset: false,
      rolledConfig: null,
    };
  }

  let effectiveConfig = { ...config };
  let needsPeriodReset = false;

  if (effectiveConfig.actif && effectiveConfig.periode_fin) {
    const endDate = new Date(effectiveConfig.periode_fin);
    if (!Number.isNaN(endDate.getTime()) && now.getTime() >= endDate.getTime()) {
      if (effectiveConfig.cancel_at_period_end) {
        effectiveConfig = {
          ...effectiveConfig,
          actif: false,
          statut: 'canceled',
          updated_at: now.toISOString(),
        };
        needsPeriodReset = true;
      } else {
        let cursorStart = endDate;
        let nextPeriod = computeNextMonthlyPeriod(cursorStart);
        while (new Date(nextPeriod.periode_fin).getTime() <= now.getTime()) {
          cursorStart = new Date(nextPeriod.periode_fin);
          nextPeriod = computeNextMonthlyPeriod(cursorStart);
        }
        effectiveConfig = {
          ...effectiveConfig,
          propositions_incluses: pack.propositions_incluses,
          propositions_utilisees: 0,
          periode_debut: nextPeriod.periode_debut,
          periode_fin: nextPeriod.periode_fin,
          updated_at: now.toISOString(),
        };
        needsPeriodReset = true;
      }
    }
  }

  const isActive =
    effectiveConfig.actif &&
    (effectiveConfig.statut === 'active' || effectiveConfig.statut === 'trialing');

  const propositionsIncluses = isActive ? effectiveConfig.propositions_incluses : 0;
  const propositionsUtilisees = isActive ? effectiveConfig.propositions_utilisees : 0;
  const propositionsRestantes = isActive
    ? Math.max(0, propositionsIncluses - propositionsUtilisees)
    : 0;
  const isHorsForfait = isActive && propositionsRestantes <= 0;

  return {
    isActive,
    status: effectiveConfig.statut,
    pack,
    packId: pack.id,
    propositionsIncluses,
    propositionsUtilisees,
    propositionsRestantes,
    canUseSansSa: isActive,
    isHorsForfait,
    nextUpgradePack: getNextSubscriptionPack(pack.id),
    periodeDebut: effectiveConfig.periode_debut ?? null,
    periodeFin: effectiveConfig.periode_fin ?? null,
    stripeSubscriptionId: effectiveConfig.stripe_subscription_id ?? null,
    cancelAtPeriodEnd: Boolean(effectiveConfig.cancel_at_period_end),
    needsPeriodReset,
    rolledConfig: needsPeriodReset ? effectiveConfig : null,
  };
}

export function buildActiveSubscriptionConfig(params: {
  packId: SubscriptionPlanId;
  source: 'stripe' | 'admin';
  stripeSubscriptionId?: string | null;
  periodeDebut?: string | null;
  periodeFin?: string | null;
  propositionsUtilisees?: number;
  cancelAtPeriodEnd?: boolean;
  now?: Date;
}): OrganizationSubscriptionConfig {
  const pack = getSubscriptionPack(params.packId);
  if (!pack) {
    throw new Error(`Pack d'abonnement inconnu : ${String(params.packId)}`);
  }
  const now = params.now ?? new Date();
  const defaultPeriod = computeNextMonthlyPeriod(now);
  return {
    actif: true,
    statut: 'active',
    pack_id: pack.id,
    propositions_incluses: pack.propositions_incluses,
    propositions_utilisees: Math.max(0, Math.floor(params.propositionsUtilisees ?? 0)),
    periode_debut: params.periodeDebut ?? defaultPeriod.periode_debut,
    periode_fin: params.periodeFin ?? defaultPeriod.periode_fin,
    stripe_subscription_id: params.stripeSubscriptionId ?? null,
    cancel_at_period_end: Boolean(params.cancelAtPeriodEnd),
    source: params.source,
    updated_at: now.toISOString(),
  };
}
