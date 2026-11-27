import { NextRequest, NextResponse } from 'next/server';
import { headers } from 'next/headers';
import Stripe from 'stripe';
import { createClient } from '@supabase/supabase-js';
import {
  buildActiveSubscriptionConfig,
  extractRawSubscriptionConfig,
  getSubscriptionPack,
  getSubscriptionPackByCents,
} from '@/lib/stripe/subscriptions';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: '2025-10-29.clover',
});

const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET!;

// Créer un client Supabase avec service role key pour bypasser RLS
const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  }
);

export async function POST(request: NextRequest) {
  try {
    const body = await request.text();
    const headersList = await headers();
    const signature = headersList.get('stripe-signature');

    if (!signature) {
      return NextResponse.json(
        { error: 'No signature' },
        { status: 400 }
      );
    }

    // Vérifier la signature du webhook
    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(body, signature, webhookSecret);
    } catch (err) {
      console.error('Webhook signature verification failed:', err);
      return NextResponse.json(
        { error: 'Invalid signature' },
        { status: 400 }
      );
    }

    // Gérer l'événement
    switch (event.type) {
      case 'checkout.session.async_payment_succeeded':
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        
        console.log('Checkout session completed:', session.id);

        const metadata = session.metadata;
        if (!metadata) {
          console.error('No metadata in session');
          break;
        }

        // Ce compte Stripe est partagé avec d'autres projets : on ignore tout
        // paiement qui ne vient pas explicitement de Saas Propal.
        if (metadata.source === 'saas_propal_subscription') {
          if (session.payment_status !== 'paid') break;
          const organizationId = metadata.organization_id;
          const pack =
            getSubscriptionPack(metadata.pack_id) ??
            (typeof session.amount_total === 'number' ? getSubscriptionPackByCents(session.amount_total) : null);
          if (
            !organizationId ||
            session.client_reference_id !== organizationId ||
            session.currency !== 'eur' ||
            !pack ||
            session.amount_total !== pack.cents
          ) {
            throw new Error('Invalid paid subscription checkout session');
          }

          const stripeCustomerId = typeof session.customer === 'string' ? session.customer : null;
          const stripeSubscriptionId = typeof session.subscription === 'string' ? session.subscription : null;

          const { data: orgRow, error: orgFetchError } = await supabaseAdmin
            .from('organizations')
            .select('id, preferences, stripe_customer_id')
            .eq('id', organizationId)
            .single();

          if (orgFetchError || !orgRow) {
            throw new Error('Organization not found for subscription');
          }

          const currentPrefs =
            orgRow.preferences && typeof orgRow.preferences === 'object' && !Array.isArray(orgRow.preferences)
              ? (orgRow.preferences as Record<string, unknown>)
              : {};
          const previousSub = extractRawSubscriptionConfig(currentPrefs);

          // Si le client change de pack et avait un ancien abonnement Stripe actif différent, on l'annule
          if (
            previousSub?.stripe_subscription_id &&
            stripeSubscriptionId &&
            previousSub.stripe_subscription_id !== stripeSubscriptionId &&
            typeof stripe.subscriptions?.cancel === 'function'
          ) {
            try {
              await stripe.subscriptions.cancel(previousSub.stripe_subscription_id);
            } catch (cancelErr) {
              console.warn('Could not cancel previous subscription:', cancelErr);
            }
          }

          const newAbonnement = buildActiveSubscriptionConfig({
            packId: pack.id,
            source: 'stripe',
            stripeSubscriptionId,
            propositionsUtilisees: 0,
          });

          const { error: subUpdateError } = await supabaseAdmin
            .from('organizations')
            .update({
              ...(stripeCustomerId ? { stripe_customer_id: stripeCustomerId } : {}),
              preferences: {
                ...currentPrefs,
                abonnement: newAbonnement,
              },
              updated_at: new Date().toISOString(),
            })
            .eq('id', organizationId);

          if (subUpdateError) throw subUpdateError;
          break;
        }

        if (metadata.source !== 'saas_propal_credits') {
          console.log(`Ignoring checkout session ${session.id}: source is not saas_propal_credits`);
          break;
        }

        // Signed provider data establishes payment, never a caller-derived credit total.
        if (session.payment_status !== 'paid') break;
        const organizationId = metadata.organization_id;
        if (!organizationId || session.client_reference_id !== organizationId
          || session.currency !== 'eur' || !Number.isSafeInteger(session.amount_total)
          || session.amount_total! < 1000 || session.amount_total! > 1000000) {
          throw new Error('Invalid paid checkout session');
        }
        const stripeCustomerId = typeof session.customer === 'string' ? session.customer : null;
        const paymentIntentId = typeof session.payment_intent === 'string' ? session.payment_intent : null;
        if (!stripeCustomerId || !paymentIntentId) throw new Error('Missing checkout payment identity');
        // Transaction and organization locks make payment recording + credit atomic.
        // Failure returns 500 so Stripe retries; replay cannot credit a second time.
        const { data: settled, error: creditError } = await supabaseAdmin.rpc('settle_credit_checkout', {
          p_session_id: session.id,
          p_organization_id: organizationId,
          p_amount_cents: session.amount_total,
          p_customer_id: stripeCustomerId,
          p_payment_intent_id: paymentIntentId,
        });
        if (creditError) throw creditError;
        if (settled === false) break;

        // Définit la carte utilisée comme moyen de paiement par défaut du client,
        // pour que l'auto-recharge cible toujours la dernière carte utilisée de
        // façon explicite plutôt que de dépendre de l'ordre de la liste Stripe.
        if (stripeCustomerId && session.payment_intent) {
          try {
            const paymentIntent = await stripe.paymentIntents.retrieve(session.payment_intent as string);
            const paymentMethodId =
              typeof paymentIntent.payment_method === 'string' ? paymentIntent.payment_method : null;

            if (paymentMethodId) {
              await stripe.customers.update(stripeCustomerId, {
                invoice_settings: { default_payment_method: paymentMethodId },
              });
            }
          } catch (defaultPaymentMethodError) {
            console.error('Error setting default payment method:', defaultPaymentMethodError);
          }
        }

        break;
      }

      case 'checkout.session.expired': {
        const session = event.data.object as Stripe.Checkout.Session;
        if (session.metadata?.source !== 'saas_propal_credits') break;
        const { error } = await supabaseAdmin.from('stripe_transactions')
          .update({ statut: 'failed' })
          .eq('stripe_session_id', session.id)
          .eq('statut', 'pending');
        if (error) throw error;
        break;
      }

      case 'invoice.paid': {
        const invoice = event.data.object as Stripe.Invoice & {
          subscription?: string | { id?: string } | null;
          subscription_details?: { metadata?: Record<string, string> | null } | null;
        };
        if (invoice.billing_reason !== 'subscription_cycle') break;

        const subMeta = invoice.subscription_details?.metadata ?? {};
        if (subMeta.source && subMeta.source !== 'saas_propal_subscription') break;

        const organizationId = subMeta.organization_id;
        const pack =
          getSubscriptionPack(subMeta.pack_id) ??
          (typeof invoice.amount_paid === 'number' ? getSubscriptionPackByCents(invoice.amount_paid) : null);
        if (!organizationId || !pack) break;

        const { data: orgRow } = await supabaseAdmin
          .from('organizations')
          .select('id, preferences')
          .eq('id', organizationId)
          .maybeSingle();
        if (!orgRow) break;

        const currentPrefs =
          orgRow.preferences && typeof orgRow.preferences === 'object' && !Array.isArray(orgRow.preferences)
            ? (orgRow.preferences as Record<string, unknown>)
            : {};
        const subId =
          typeof invoice.subscription === 'string'
            ? invoice.subscription
            : typeof invoice.subscription?.id === 'string'
              ? invoice.subscription.id
              : extractRawSubscriptionConfig(currentPrefs)?.stripe_subscription_id ?? null;

        // Remise à zéro mensuelle du compteur de propositions (pas de report des non-consommées)
        const renewedAbonnement = buildActiveSubscriptionConfig({
          packId: pack.id,
          source: 'stripe',
          stripeSubscriptionId: subId,
          propositionsUtilisees: 0,
        });

        const { error: renewError } = await supabaseAdmin
          .from('organizations')
          .update({
            preferences: {
              ...currentPrefs,
              abonnement: renewedAbonnement,
            },
            updated_at: new Date().toISOString(),
          })
          .eq('id', organizationId);
        if (renewError) throw renewError;
        break;
      }

      case 'customer.subscription.deleted':
      case 'customer.subscription.updated': {
        const subscription = event.data.object as Stripe.Subscription;
        if (subscription.metadata?.source !== 'saas_propal_subscription') break;
        const organizationId = subscription.metadata?.organization_id;
        if (!organizationId) break;

        const { data: orgRow } = await supabaseAdmin
          .from('organizations')
          .select('id, preferences')
          .eq('id', organizationId)
          .maybeSingle();
        if (!orgRow) break;

        const currentPrefs =
          orgRow.preferences && typeof orgRow.preferences === 'object' && !Array.isArray(orgRow.preferences)
            ? (orgRow.preferences as Record<string, unknown>)
            : {};
        const existingSub = extractRawSubscriptionConfig(currentPrefs);
        if (!existingSub) break;
        if (existingSub.stripe_subscription_id && existingSub.stripe_subscription_id !== subscription.id) {
          break;
        }

        const isDeleted = event.type === 'customer.subscription.deleted' || subscription.status === 'canceled';
        const nextAbonnement = {
          ...existingSub,
          actif: !isDeleted && (subscription.status === 'active' || subscription.status === 'trialing'),
          statut: isDeleted
            ? 'canceled'
            : subscription.status === 'past_due'
              ? 'past_due'
              : subscription.status === 'trialing'
                ? 'trialing'
                : 'active',
          cancel_at_period_end: Boolean(subscription.cancel_at_period_end),
          updated_at: new Date().toISOString(),
        };

        const { error: subSyncError } = await supabaseAdmin
          .from('organizations')
          .update({
            preferences: {
              ...currentPrefs,
              abonnement: nextAbonnement,
            },
            updated_at: new Date().toISOString(),
          })
          .eq('id', organizationId);
        if (subSyncError) throw subSyncError;
        break;
      }

      default:
        console.log(`Unhandled event type: ${event.type}`);
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error('Webhook error:', error);
    return NextResponse.json(
      {
        error: 'Webhook handler failed',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 }
    );
  }
}
