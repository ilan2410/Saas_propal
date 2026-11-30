import { NextRequest, NextResponse } from 'next/server';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import Stripe from 'stripe';
import { resolveOrgContext } from '@/lib/auth/org-context';
import {
  extractRawSubscriptionConfig,
  getSubscriptionPack,
  resolveOrganizationSubscriptionState,
} from '@/lib/stripe/subscriptions';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: '2025-10-29.clover',
});

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const ctx = await resolveOrgContext(supabase, user);
    if (!ctx) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (ctx.role !== 'owner' && !ctx.permissions.view_credits_billing) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const body = await request.json().catch(() => null);
    const pack = getSubscriptionPack(body?.pack_id);
    if (!pack) {
      return NextResponse.json(
        { error: 'Pack d\'abonnement invalide (starter, pro ou business attendu)' },
        { status: 400 },
      );
    }

    const baseUrl = process.env.NEXT_PUBLIC_URL || new URL(request.url).origin;
    const serviceSupabase = createServiceClient();

    const { data: organization, error: orgError } = await serviceSupabase
      .from('organizations')
      .select('id, email, nom, stripe_customer_id, preferences')
      .eq('id', ctx.organizationId)
      .single();

    if (orgError || !organization) {
      return NextResponse.json(
        { error: 'Organization not found', details: orgError?.message || 'Organisation introuvable' },
        { status: 404 },
      );
    }

    let stripeCustomerId = organization.stripe_customer_id || null;
    if (!stripeCustomerId) {
      const customer = await stripe.customers.create({
        email: organization.email || user.email || undefined,
        name: organization.nom || undefined,
        metadata: {
          organization_id: organization.id,
        },
      });
      stripeCustomerId = customer.id;

      const { error: customerUpdateError } = await serviceSupabase
        .from('organizations')
        .update({
          stripe_customer_id: stripeCustomerId,
          updated_at: new Date().toISOString(),
        })
        .eq('id', organization.id);

      if (customerUpdateError) {
        return NextResponse.json(
          { error: 'Erreur lors de la sauvegarde du client Stripe', details: customerUpdateError.message },
          { status: 500 },
        );
      }
    }

    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      mode: 'subscription',
      customer: stripeCustomerId,
      client_reference_id: organization.id,
      line_items: [
        {
          price_data: {
            currency: 'eur',
            product_data: {
              name: `Abonnement ${pack.label}`,
              description: `${pack.propositions_incluses} propositions avec SA / mois + Propositions sans SA gratuites & illimitées (Prix TTC — TVA non applicable, art. 293 B du CGI)`,
            },
            unit_amount: pack.cents,
            recurring: {
              interval: 'month',
            },
          },
          quantity: 1,
        },
      ],
      subscription_data: {
        description: `Abonnement mensuel ${pack.label} — ${pack.propositions_incluses} propositions avec SA / mois + Sans SA gratuit`,
        metadata: {
          source: 'saas_propal_subscription',
          organization_id: organization.id,
          pack_id: pack.id,
        },
      },
      metadata: {
        source: 'saas_propal_subscription',
        organization_id: organization.id,
        pack_id: pack.id,
        propositions_incluses: String(pack.propositions_incluses),
        prix_mensuel_ttc: String(pack.prix_mensuel_ttc),
      },
      success_url: `${baseUrl}/credits?subscription=success&pack=${pack.id}`,
      cancel_url: `${baseUrl}/credits?subscription=canceled`,
    });

    if (!session.url) {
      return NextResponse.json({ error: 'Stripe session URL manquante' }, { status: 500 });
    }

    return NextResponse.json({ sessionId: session.id, url: session.url });
  } catch (error) {
    console.error('Error creating subscription checkout session:', error);
    return NextResponse.json(
      {
        error: 'Impossible de créer la session d\'abonnement',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 },
    );
  }
}

export async function DELETE() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const ctx = await resolveOrgContext(supabase, user);
    if (!ctx) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (ctx.role !== 'owner' && !ctx.permissions.view_credits_billing) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const serviceSupabase = createServiceClient();
    const { data: organization, error: orgError } = await serviceSupabase
      .from('organizations')
      .select('id, preferences')
      .eq('id', ctx.organizationId)
      .single();

    if (orgError || !organization) {
      return NextResponse.json({ error: 'Organisation introuvable' }, { status: 404 });
    }

    const currentPrefs =
      organization.preferences && typeof organization.preferences === 'object' && !Array.isArray(organization.preferences)
        ? (organization.preferences as Record<string, unknown>)
        : {};
    const rawSub = extractRawSubscriptionConfig(currentPrefs);
    const resolved = resolveOrganizationSubscriptionState(currentPrefs);

    if (!rawSub || !resolved.isActive) {
      return NextResponse.json({ error: 'Aucun abonnement actif à résilier' }, { status: 400 });
    }

    if (rawSub.stripe_subscription_id) {
      try {
        await stripe.subscriptions.update(rawSub.stripe_subscription_id, {
          cancel_at_period_end: true,
        });
      } catch (stripeErr) {
        console.warn('Stripe subscription cancel_at_period_end warning:', stripeErr);
      }
    }

    const nextAbonnement = {
      ...(resolved.rolledConfig ?? rawSub),
      cancel_at_period_end: true,
      updated_at: new Date().toISOString(),
    };

    const { error: updateError } = await serviceSupabase
      .from('organizations')
      .update({
        preferences: {
          ...currentPrefs,
          abonnement: nextAbonnement,
        },
        updated_at: new Date().toISOString(),
      })
      .eq('id', ctx.organizationId);

    if (updateError) {
      return NextResponse.json({ error: 'Erreur lors de la résiliation', details: updateError.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, abonnement: nextAbonnement });
  } catch (error) {
    console.error('Error canceling subscription:', error);
    return NextResponse.json(
      { error: 'Erreur lors de la résiliation de l\'abonnement' },
      { status: 500 },
    );
  }
}
