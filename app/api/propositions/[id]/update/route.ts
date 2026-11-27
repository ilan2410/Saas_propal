import { loadSpVariant } from '@/lib/propositions/sp-variant-server';
import { variantClientData } from '@/lib/propositions/sp-variants';
import { clientProposition } from '@/lib/security/client-data';
import { validateSourceDocuments } from '@/lib/security/storage-access';
import { NextRequest, NextResponse } from 'next/server';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { canUseTemplate, resolveOrgContext, TEMPLATE_FORBIDDEN_MESSAGE, SECTEUR_FORBIDDEN_MESSAGE } from '@/lib/auth/org-context';
import { scopePropositionsQuery, propositionSecteurBlocked } from '@/lib/propositions/visibility';
import { isStatutCommercial } from '@/lib/propositions/status';
import { syncSourceDocumentsAsAttachments } from '@/lib/propositions/source-documents';
import { isSaConfirmed, isRecord } from '@/lib/sa/direct-confirmation';
import { clientExtractedData } from '@/lib/security/client-data';
import { isDeepStrictEqual } from 'node:util';
import { resolveOrganizationSubscriptionState } from '@/lib/stripe/subscriptions';

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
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

    if (await propositionSecteurBlocked(ctx, id)) {
      return NextResponse.json({ error: SECTEUR_FORBIDDEN_MESSAGE }, { status: 403 });
    }

    const body = await request.json();

    const variantId = request.nextUrl.searchParams.get('variant');
    if (variantId) {
      const { data: parent } = await scopePropositionsQuery(supabase.from('propositions').select('id').eq('id', id), ctx).maybeSingle();
      if (!parent) return NextResponse.json({ error: 'Proposition introuvable' }, { status: 404 });
      const variant = await loadSpVariant(id, ctx.organizationId, variantId);
      if (!variant) return NextResponse.json({ error: 'Variante introuvable' }, { status: 404 });
      if (!Array.isArray(body.sp_reponses) || !body.suggestions_sp_completes || typeof body.suggestions_sp_completes !== 'object' || Array.isArray(body.suggestions_sp_completes)) {
        return NextResponse.json({ error: 'SP invalide' }, { status: 400 });
      }
      const { error } = await createServiceClient().from('proposition_sp_variants').update({
        sp_reponses: body.sp_reponses, suggestions_sp_completes: body.suggestions_sp_completes,
        filled_data: variantClientData(body.filled_data),
      }).eq('id', variantId).eq('proposition_id', id).eq('organization_id', ctx.organizationId);
      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    console.log('Update proposition:', id);
    console.log('Body reçu:', body);

    // Construire l'objet de mise à jour (sans updated_at car la colonne n'existe pas)
    const updateData: Record<string, unknown> = {};

    const { data: currentSaProposal } = await scopePropositionsQuery(
      supabase.from('propositions').select('filled_data, extracted_data, template_id').eq('id', id), ctx,
    ).maybeSingle();
    if (!currentSaProposal) return NextResponse.json({ error: 'Proposition introuvable' }, { status: 404 });
    const confirmed = isSaConfirmed(currentSaProposal.filled_data);
    if (confirmed && (body.extracted_data !== undefined
      || (body.template_id !== undefined && body.template_id !== currentSaProposal.template_id))) {
      return NextResponse.json({ error: 'La SA est confirmée et ne peut plus être modifiée.' }, { status: 409 });
    }

    const alreadySansSa =
      (isRecord(currentSaProposal.extracted_data) && currentSaProposal.extracted_data._sans_sa === true) ||
      (isRecord(currentSaProposal.filled_data) && currentSaProposal.filled_data._sans_sa === true);
    const requestsSansSa =
      (isRecord(body.extracted_data) && body.extracted_data._sans_sa === true) ||
      (isRecord(body.filled_data) && body.filled_data._sans_sa === true);

    if (requestsSansSa && !alreadySansSa) {
      const { data: orgRow } = await createServiceClient()
        .from('organizations')
        .select('preferences')
        .eq('id', ctx.organizationId)
        .maybeSingle();
      if (!resolveOrganizationSubscriptionState(orgRow).canUseSansSa) {
        return NextResponse.json(
          { error: 'Le mode Proposition sans SA nécessite un abonnement mensuel actif.' },
          { status: 403 },
        );
      }
    }

    // Mapper les champs selon le schéma de la BDD
    if (body.filled_data !== undefined) {
      if (!isRecord(body.filled_data)) return NextResponse.json({ error: 'Données invalides' }, { status: 400 });
      if (confirmed) {
        const stored = { ...currentSaProposal.extracted_data, ...currentSaProposal.filled_data };
        const visible = clientExtractedData(stored);
        const supplied = clientExtractedData(body.filled_data);
        // Billing identity belongs to the SP; all supplied SA values must match.
        const changed = Object.keys(supplied).some(key => !key.startsWith('_')
          && key !== 'client' && !key.startsWith('client.')
          && !isDeepStrictEqual(supplied[key], visible[key]));
        if (changed) return NextResponse.json({ error: 'La SA est confirmée et ne peut plus être modifiée.' }, { status: 409 });
        updateData.filled_data = { ...stored, ...variantClientData(body.filled_data) };
      } else {
        const next = { ...body.filled_data };
        delete next._sa_confirmation; // Only confirm-sa may create a confirmation.
        updateData.filled_data = next;
      }
    }
    if (body.extracted_data !== undefined) {
      updateData.extracted_data = body.extracted_data;
    }
    if (body.template_id !== undefined) {
      // Garder le template courant reste toujours permis ; en changer exige l'accès au nouveau.
      if (!canUseTemplate(ctx, body.template_id)) {
        const { data: current } = await scopePropositionsQuery(
          supabase.from('propositions').select('template_id').eq('id', id),
          ctx
        ).maybeSingle();
        if (current?.template_id !== body.template_id) {
          return NextResponse.json({ error: TEMPLATE_FORBIDDEN_MESSAGE }, { status: 403 });
        }
      }
      const { data: target } = await supabase.from('proposition_templates').select('id').eq('id', body.template_id).eq('organization_id', ctx.organizationId).maybeSingle();
      if (!target) return NextResponse.json({ error: 'Template introuvable' }, { status: 404 });
      updateData.template_id = body.template_id;
    }
    if (body.nom_client !== undefined) {
      if (typeof body.nom_client !== 'string' || !body.nom_client.trim() || body.nom_client.trim().length > 255) {
        return NextResponse.json({ error: 'Nom client invalide' }, { status: 400 });
      }
      updateData.nom_client = body.nom_client.trim();
    }
    if (body.teleprospecteur_id !== undefined) {
      if (body.teleprospecteur_id === null) {
        updateData.teleprospecteur_id = null;
      } else if (typeof body.teleprospecteur_id === 'string') {
        const { data: telepro } = await supabase
          .from('teleprospecteurs')
          .select('id')
          .eq('id', body.teleprospecteur_id)
          .eq('organization_id', ctx.organizationId)
          .eq('actif', true)
          .maybeSingle();
        if (!telepro) return NextResponse.json({ error: 'Télépro invalide' }, { status: 400 });
        updateData.teleprospecteur_id = telepro.id;
      } else {
        return NextResponse.json({ error: 'Télépro invalide' }, { status: 400 });
      }
    }
    if (body.source_documents !== undefined) {
      const documents = await validateSourceDocuments(supabase, body.source_documents, ctx.organizationId);
      if (!documents) return NextResponse.json({ error: 'Documents source invalides ou inaccessibles' }, { status: 400 });
      updateData.source_documents = documents;
    }
    if (body.current_step !== undefined) {
      updateData.current_step = body.current_step;
    }
    if (body.statut !== undefined) {
      updateData.statut = body.statut;
    }
    if (body.statut_commercial !== undefined) {
      if (!isStatutCommercial(body.statut_commercial)) {
        return NextResponse.json(
          { error: 'Statut commercial invalide' },
          { status: 400 },
        );
      }
      updateData.statut_commercial = body.statut_commercial;
    }
    if (body.suggestions_sp_completes !== undefined) {
      updateData.suggestions_sp_completes = body.suggestions_sp_completes;
    }
    if (body.sp_reponses !== undefined) {
      updateData.sp_reponses = body.sp_reponses;
    }

    console.log('Données à mettre à jour:', updateData);

    // Vérifier qu'on a quelque chose à mettre à jour
    if (Object.keys(updateData).length === 0) {
      return NextResponse.json({ error: 'Aucune donnée à mettre à jour' }, { status: 400 });
    }

    // Mettre à jour la proposition
    const { data: proposition, error } = await scopePropositionsQuery(
      createServiceClient().from('propositions').update(updateData).eq('id', id),
      ctx
    )
      .select()
      .single();

    if (error) {
      console.error('Erreur Supabase:', error);
      return NextResponse.json({
        error: 'Erreur lors de la mise à jour de la proposition',
      }, { status: 500 });
    }

    if (body.source_documents !== undefined) {
      try {
        await syncSourceDocumentsAsAttachments(createServiceClient(), {
          organizationId: ctx.organizationId,
          propositionId: id,
          urls: body.source_documents,
          uploadedBy: user.id,
        });
      } catch (syncError) {
        console.error('Erreur sync pièces jointes (documents source):', syncError);
      }
    }

    return NextResponse.json({ success: true, proposition: clientProposition(proposition) });
  } catch (error) {
    console.error('Error updating proposition:', error);
    return NextResponse.json(
      {
        error: 'Failed to update proposition',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 }
    );
  }
}
