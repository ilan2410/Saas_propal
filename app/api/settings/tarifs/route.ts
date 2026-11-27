import { NextResponse } from 'next/server';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { resolveOrgContext } from '@/lib/auth/org-context';
import {
  DEFAULT_TARIF_PAR_PROPOSITION,
  resolveOrganizationSubscriptionState,
} from '@/lib/stripe/subscriptions';

export async function GET() {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const ctx = await resolveOrgContext(supabase, user);
    if (!ctx) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (!ctx.permissions.view_credits_billing) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const serviceSupabase = createServiceClient();
    const { data: org } = await serviceSupabase.from('organizations')
      .select('tarif_par_proposition, credits, preferences')
      .eq('id', ctx.organizationId)
      .single();

    const subState = resolveOrganizationSubscriptionState(org);
    if (subState.needsPeriodReset && subState.rolledConfig && org) {
      const currentPrefs =
        org.preferences && typeof org.preferences === 'object' && !Array.isArray(org.preferences)
          ? (org.preferences as Record<string, unknown>)
          : {};
      await serviceSupabase
        .from('organizations')
        .update({
          preferences: {
            ...currentPrefs,
            abonnement: subState.rolledConfig,
          },
          updated_at: new Date().toISOString(),
        })
        .eq('id', ctx.organizationId);
    }

    return NextResponse.json({
      tarif_par_proposition: org?.tarif_par_proposition ?? DEFAULT_TARIF_PAR_PROPOSITION,
      credits: org?.credits ?? 0,
      abonnement: {
        actif: subState.isActive,
        statut: subState.status,
        pack_id: subState.packId,
        pack_label: subState.pack?.label ?? null,
        propositions_incluses: subState.propositionsIncluses,
        propositions_utilisees: subState.propositionsUtilisees,
        propositions_restantes: subState.propositionsRestantes,
        can_use_sans_sa: subState.canUseSansSa,
        is_hors_forfait: subState.isHorsForfait,
        next_upgrade_pack: subState.nextUpgradePack,
        periode_fin: subState.periodeFin,
        cancel_at_period_end: subState.cancelAtPeriodEnd,
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: 'Erreur serveur', details: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}
