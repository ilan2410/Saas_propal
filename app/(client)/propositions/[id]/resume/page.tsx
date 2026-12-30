import { CLIENT_TEMPLATE_COLUMNS, clientExtractedData, clientTemplate } from '@/lib/security/client-data';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { redirect, notFound } from 'next/navigation';
import { requiresSaConfirmation } from '@/lib/sa/direct-confirmation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { PropositionWizard } from '@/components/propositions/PropositionWizard';
import { allowedSecteurs, resolveOrgContext } from '@/lib/auth/org-context';
import { scopePropositionsQuery } from '@/lib/propositions/visibility';
import { resolveOrganizationSubscriptionState } from '@/lib/stripe/subscriptions';

export default async function ResumePropositionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { id } = await params;
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const ctx = await resolveOrgContext(supabase, user);
  if (!ctx) {
    redirect('/login');
  }

  const { data: organization } = await createServiceClient().from('organizations')
    .select('secteur, preferences')
    .eq('id', ctx.organizationId)
    .single();

  const secteur = ctx.secteur ?? organization?.secteur ?? 'telephonie';
  const canUseSansSa = resolveOrganizationSubscriptionState(organization).canUseSansSa;

  const { data: templates } = await supabase
    .from('proposition_templates')
    .select(CLIENT_TEMPLATE_COLUMNS)
    .eq('organization_id', ctx.organizationId)
    .eq('statut', 'actif')
    .in('secteur', allowedSecteurs(ctx))
    .order('created_at', { ascending: false });

  if (!templates || templates.length === 0) {
    redirect('/propositions/new');
  }

  const { data: proposition, error } = await scopePropositionsQuery(
    supabase.from('propositions').select('*').eq('id', id),
    ctx
  ).single();

  if (error || !proposition) {
    notFound();
  }
  // Proposition d'un autre secteur que celui du commercial
  if (ctx.secteur && proposition.template_id && !templates.some((t) => t.id === proposition.template_id)) {
    const { data: propTemplate } = await supabase.from('proposition_templates').select('secteur').eq('id', proposition.template_id).maybeSingle();
    if (propTemplate && propTemplate.secteur !== ctx.secteur) notFound();
  }

  const sourceDocuments = proposition.source_documents;
  const documents_urls = Array.isArray(sourceDocuments)
    ? sourceDocuments.filter((url): url is string => typeof url === 'string')
    : [];

  const dataRaw = { ...(proposition.extracted_data ?? {}), ...(proposition.filled_data ?? {}) };
  const dataToEdit: Record<string, unknown> =
    dataRaw && typeof dataRaw === 'object' && !Array.isArray(dataRaw)
      ? clientExtractedData(dataRaw as Record<string, unknown>)
      : {};

  // Déduire l'étape à partir des données réellement disponibles en base
  // (plus fiable que current_step seul, qui peut ne pas refléter l'état exact)
  const hasExtractedData =
    proposition.extracted_data &&
    typeof proposition.extracted_data === 'object' &&
    !Array.isArray(proposition.extracted_data) &&
    Object.keys(proposition.extracted_data as Record<string, unknown>).length > 0;
  const hasFilledData =
    proposition.filled_data &&
    typeof proposition.filled_data === 'object' &&
    !Array.isArray(proposition.filled_data) &&
    Object.keys(proposition.filled_data as Record<string, unknown>).length > 0;
  const hasSuggestions = !!proposition.suggestions_generees || !!proposition.suggestions_editees;
  const hasSpCompletes = !!proposition.suggestions_sp_completes;
  const hasSpReponses = Array.isArray(proposition.sp_reponses) && proposition.sp_reponses.length > 0;
  const hasDocuments = documents_urls.length > 0;
  const extractionControl = dataToEdit._extraction_control;
  const requiresExtractionReview =
    extractionControl &&
    typeof extractionControl === 'object' &&
    !Array.isArray(extractionControl) &&
    (extractionControl as Record<string, unknown>).status === 'review_required';

  const selectedTemplate = templates.find((t) => t.id === proposition.template_id);
  const selectedFileCfg =
    selectedTemplate &&
    typeof selectedTemplate.file_config === 'object' &&
    selectedTemplate.file_config !== null
      ? (selectedTemplate.file_config as Record<string, unknown>)
      : {};
  const isModeDirect = Boolean(
    (selectedFileCfg.sp_config_mode_direct as { actif?: boolean } | undefined)?.actif,
  );

  // En Mode direct, si l'extraction est déjà disponible et qu'il n'y a pas de revue SA bloquante,
  // toute l'édition se passe directement dans le Résumé SP de la fiche détail.
  const pendingSaConfirmation = requiresSaConfirmation(dataToEdit);
  if (isModeDirect && !pendingSaConfirmation && !requiresExtractionReview && (hasExtractedData || hasFilledData)) {
    redirect(`/propositions/${id}`);
  }

  let inferredStep = 1;
  if (requiresExtractionReview) {
    inferredStep = 3;
  } else if (hasSpCompletes) {
    inferredStep = 5;
  } else if (hasSuggestions || hasExtractedData || hasFilledData || hasSpReponses) {
    inferredStep = 4;
  } else if (hasDocuments) {
    inferredStep = 3;
  } else if (proposition.template_id) {
    inferredStep = 2;
  }

  const persistedStep = Number(proposition.current_step || 0);
  // On prend le max entre l'étape persistée et l'étape déduite afin de ne jamais
  // renvoyer l'utilisateur en arrière alors que les données sont déjà présentes.
  const baseStep = Math.max(inferredStep, persistedStep || 1);

  const stepParam = resolvedSearchParams?.step;
  const stepRaw = Array.isArray(stepParam) ? stepParam[0] : stepParam;
  const stepFromQuery = stepRaw ? Number(stepRaw) : NaN;
  // La revue SA (total HT mensuel douteux) n'est plus bloquante : `inferredStep`
  // ramène sur l'étape 3 tant que l'utilisateur n'a pas avancé, mais `baseStep`
  // (max avec current_step persisté) le laisse repartir plus loin s'il a choisi
  // de continuer sans corriger.
  const initialStep = pendingSaConfirmation ? 3 : Math.max(
    1,
    Math.min(5, Number.isFinite(stepFromQuery) ? stepFromQuery : baseStep)
  );

  return (
    <div className="space-y-6">
      <Link
        href="/propositions"
        className="inline-flex items-center gap-2 text-gray-600 hover:text-gray-900"
      >
        <ArrowLeft className="w-4 h-4" />
        Retour aux propositions
      </Link>

      <div>
        <h1 className="text-3xl font-bold text-gray-900">Reprendre une proposition</h1>
        <p className="text-gray-600 mt-2">Vous pouvez reprendre là où vous vous êtes arrêté.</p>
      </div>

      <PropositionWizard
        templates={templates.map((t) => clientTemplate(t))}
        secteur={secteur}
        initialStep={initialStep}
        canUseSansSa={canUseSansSa || Boolean(dataToEdit._sans_sa)}
        canDownloadProposition={ctx.role === 'owner' || ctx.permissions.download_proposition}
        canDownloadComparatifSaSp={ctx.role === 'owner' || ctx.permissions.download_comparatif_sa_sp}
        initialData={{
          proposition_id: proposition.id,
          template_id: proposition.template_id || '',
          nom_client: proposition.nom_client || undefined,
          documents_urls,
          donnees_extraites: dataToEdit,
          suggestions_generees: proposition.suggestions_generees || null,
          suggestions_editees: proposition.suggestions_editees || null,
          suggestions_sp_completes: proposition.suggestions_sp_completes || null,
          sp_reponses: proposition.sp_reponses || [],
        }}
      />
    </div>
  );
}
