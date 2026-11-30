import { describe, expect, it } from 'vitest';
import {
  buildActiveSubscriptionConfig,
  DEFAULT_TARIF_PAR_PROPOSITION,
  getNextSubscriptionPack,
  getSubscriptionPack,
  resolveOrganizationSubscriptionState,
  SUBSCRIPTION_PACKS,
} from './subscriptions';

describe('subscriptions logic', () => {
  it('defines the 3 TTC packs (Starter 45€, Pro 95€, Business 192€) and 3.40€ default credit price', () => {
    expect(DEFAULT_TARIF_PAR_PROPOSITION).toBe(3.4);
    expect(SUBSCRIPTION_PACKS).toHaveLength(3);

    const starter = getSubscriptionPack('starter');
    expect(starter?.propositions_incluses).toBe(15);
    expect(starter?.prix_mensuel_ttc).toBe(45);
    expect(starter?.cout_unitaire_ttc).toBe(3.0);

    const pro = getSubscriptionPack('pro');
    expect(pro?.propositions_incluses).toBe(35);
    expect(pro?.prix_mensuel_ttc).toBe(95);
    expect(pro?.cout_unitaire_ttc).toBe(2.71);

    const business = getSubscriptionPack('business');
    expect(business?.propositions_incluses).toBe(80);
    expect(business?.prix_mensuel_ttc).toBe(192);
    expect(business?.cout_unitaire_ttc).toBe(2.4);
  });

  it('activates Sans SA mode and computes remaining quota when subscription is active', () => {
    const now = new Date('2026-11-26T10:00:00.000Z');
    const abonnement = buildActiveSubscriptionConfig({
      packId: 'starter',
      source: 'stripe',
      propositionsUtilisees: 4,
      now,
    });

    const state = resolveOrganizationSubscriptionState({ preferences: { abonnement } }, now);
    expect(state.isActive).toBe(true);
    expect(state.canUseSansSa).toBe(true);
    expect(state.propositionsIncluses).toBe(15);
    expect(state.propositionsUtilisees).toBe(4);
    expect(state.propositionsRestantes).toBe(11);
    expect(state.isHorsForfait).toBe(false);
    expect(state.nextUpgradePack?.id).toBe('pro');
  });

  it('flags hors-forfait and suggests next pack when quota is exhausted', () => {
    const now = new Date('2026-11-26T10:00:00.000Z');
    const abonnement = buildActiveSubscriptionConfig({
      packId: 'pro',
      source: 'stripe',
      propositionsUtilisees: 35,
      now,
    });

    const state = resolveOrganizationSubscriptionState({ preferences: { abonnement } }, now);
    expect(state.isActive).toBe(true);
    expect(state.canUseSansSa).toBe(true);
    expect(state.propositionsRestantes).toBe(0);
    expect(state.isHorsForfait).toBe(true);
    expect(state.nextUpgradePack?.id).toBe('business');
  });

  it('resets unused propositions (no rollover) when monthly period ends', () => {
    const start = new Date('2026-10-15T10:00:00.000Z');
    const abonnement = buildActiveSubscriptionConfig({
      packId: 'starter',
      source: 'admin',
      propositionsUtilisees: 9,
      now: start,
    });

    const afterPeriod = new Date('2026-11-20T10:00:00.000Z');
    const state = resolveOrganizationSubscriptionState({ preferences: { abonnement } }, afterPeriod);
    expect(state.needsPeriodReset).toBe(true);
    expect(state.propositionsUtilisees).toBe(0);
    expect(state.propositionsRestantes).toBe(15);
  });

  it('disables Sans SA mode when no subscription is active', () => {
    const state = resolveOrganizationSubscriptionState({ preferences: {} });
    expect(state.isActive).toBe(false);
    expect(state.canUseSansSa).toBe(false);
    expect(state.propositionsRestantes).toBe(0);
    expect(getNextSubscriptionPack(null)?.id).toBe('starter');
  });
});
