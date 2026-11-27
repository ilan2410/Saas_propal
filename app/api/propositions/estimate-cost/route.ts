import { NextRequest, NextResponse } from 'next/server';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { signedOrganizationStorageUrl, validateSourceDocuments } from '@/lib/security/storage-access';
import { canAccessSecteur, canUseTemplate, resolveOrgContext, SECTEUR_FORBIDDEN_MESSAGE, TEMPLATE_FORBIDDEN_MESSAGE } from '@/lib/auth/org-context';
import { scopePropositionsQuery } from '@/lib/propositions/visibility';
import { DocumentLimitError } from '@/lib/ai/document-limits';
import { buildExtractionQuote, getUsdToEurRate, resolveExtractionSetup } from '@/lib/propositions/extraction-quote';
import {
  DEFAULT_TARIF_PAR_PROPOSITION,
  resolveOrganizationSubscriptionState,
} from '@/lib/stripe/subscriptions';

/**
 * Devis d'une extraction, sans rien écrire ni débiter : indique si les
 * documents entraînent un supplément et si le solde de crédits suffit.
 * Même calcul que la route d'extraction (`buildExtractionQuote`), qui reste
 * l'autorité au moment du débit.
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const serviceSupabase = createServiceClient();

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const ctx = await resolveOrgContext(supabase, user);
    if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { template_id, documents_urls, proposition_id } = await request.json();
    if (!template_id) return NextResponse.json({ error: 'template_id manquant' }, { status: 400 });
    if (!Array.isArray(documents_urls) || documents_urls.length === 0) {
      return NextResponse.json({ error: 'Aucun document fourni' }, { status: 400 });
    }
    if (!await validateSourceDocuments(supabase, documents_urls, ctx.organizationId)) {
      return NextResponse.json({ error: 'Documents source invalides ou inaccessibles' }, { status: 400 });
    }

    if (!canUseTemplate(ctx, template_id)) {
      let sameTemplateAsExisting = false;
      if (proposition_id) {
        const { data: existing } = await scopePropositionsQuery(
          supabase.from('propositions').select('template_id').eq('id', proposition_id),
          ctx,
        ).maybeSingle();
        sameTemplateAsExisting = existing?.template_id === template_id;
      }
      if (!sameTemplateAsExisting) return NextResponse.json({ error: TEMPLATE_FORBIDDEN_MESSAGE }, { status: 403 });
    }

    const { data: template } = await serviceSupabase
      .from('proposition_templates')
      .select('*')
      .eq('id', template_id)
      .eq('organization_id', ctx.organizationId)
      .single();
    if (!template) return NextResponse.json({ error: 'Template non trouvé' }, { status: 404 });
    if (!canAccessSecteur(ctx, template.secteur)) {
      return NextResponse.json({ error: SECTEUR_FORBIDDEN_MESSAGE }, { status: 403 });
    }

    const { data: organization } = await serviceSupabase.from('organizations').select('*').eq('id', ctx.organizationId).single();
    if (!organization) return NextResponse.json({ error: 'Organisation non trouvée' }, { status: 404 });

    const subState = resolveOrganizationSubscriptionState(organization);
    if (subState.needsPeriodReset && subState.rolledConfig) {
      const currentPrefs =
        organization.preferences && typeof organization.preferences === 'object' && !Array.isArray(organization.preferences)
          ? (organization.preferences as Record<string, unknown>)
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

    const coveredBySubscription = subState.isActive && subState.propositionsRestantes > 0;
    const defaultTarif = parseFloat(String(organization.tarif_par_proposition || DEFAULT_TARIF_PAR_PROPOSITION));
    const effectiveTarif = coveredBySubscription ? 0 : defaultTarif;
    const currentCredits = parseFloat(String(organization.credits || 0));

    const signedDocuments = await Promise.all(
      documents_urls.map((url: string) => signedOrganizationStorageUrl(supabase, url, 'documents', ctx.organizationId)),
    );
    const quote = await buildExtractionQuote({
      documentUrls: signedDocuments,
      setup: resolveExtractionSetup(template, organization),
      tarif: effectiveTarif,
      credits: currentCredits,
      usdToEurRate: await getUsdToEurRate(serviceSupabase),
    });

    // Le coût IA estimé n'est jamais renvoyé : seuls le supplément et les
    // montants débités sont affichés. Le solde n'est exposé qu'aux profils
    // autorisés à voir la facturation.
    return NextResponse.json({
      tarif: quote.tarif,
      tarif_hors_forfait: defaultTarif,
      surcharge: quote.surcharge,
      total_debit: quote.totalDebit,
      sufficient: quote.sufficient,
      total_pages: quote.totalPages,
      document_count: documents_urls.length,
      covered_by_subscription: coveredBySubscription,
      is_hors_forfait: subState.isHorsForfait,
      propositions_restantes_abonnement: subState.propositionsRestantes,
      abonnement_pack_label: subState.pack?.label ?? null,
      next_upgrade_pack: subState.nextUpgradePack,
      ...(ctx.permissions.view_credits_billing ? { credits: quote.credits } : {}),
    });
  } catch (error) {
    if (error instanceof DocumentLimitError) {
      return NextResponse.json(
        { error: 'Documents trop volumineux pour l\'extraction', details: error.message, limit_errors: error.errors },
        { status: 413 },
      );
    }
    console.error('Erreur estimation coût extraction:', error);
    return NextResponse.json(
      { error: 'Estimation impossible', details: error instanceof Error ? error.message : 'Erreur inconnue' },
      { status: 500 },
    );
  }
}
