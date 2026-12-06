import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { archiveDocusealSubmission, DocusealError } from '@/lib/docuseal/client';
import { credentialsFromSettings, loadDocusealSettings } from '@/lib/docuseal/settings';
import { resolveSignatureAccess } from '@/lib/docuseal/proposition-access';
import { isActiveSignature, publicSignature, SIGNATURE_COLUMNS, type PropositionSignatureRow } from '@/lib/docuseal/sync';
import { DocusignError, getDocusignEnvelope, recycleDocusignDraft, voidDocusignEnvelope } from '@/lib/docusign/client';
import { docusignCredentials, loadDocusignSettings } from '@/lib/docusign/settings';
import { applyDocusignEnvelope, docusignStatus, matchesDocusignAccount } from '@/lib/docusign/sync';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// DELETE — annule un envoi en cours auprès du prestataire d'origine.
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string; sigId: string }> }) {
  const { id, sigId } = await params;
  if (!UUID_RE.test(sigId)) return NextResponse.json({ error: 'Signature introuvable' }, { status: 404 });
  const access = await resolveSignatureAccess(id, 'id');
  if (access instanceof NextResponse) return access;
  const { ctx, canSend } = access;
  if (!canSend) return NextResponse.json({ error: "Vous n'avez pas la permission de gérer les signatures." }, { status: 403 });

  const service = createServiceClient();
  const { data, error } = await service
    .from('proposition_signatures')
    .select(SIGNATURE_COLUMNS)
    .eq('id', sigId)
    .eq('proposition_id', id)
    .eq('organization_id', ctx.organizationId)
    .maybeSingle();
  if (error) return NextResponse.json({ error: 'Erreur serveur' }, { status: 500 });
  const row = data as PropositionSignatureRow | null;
  if (!row) return NextResponse.json({ error: 'Signature introuvable' }, { status: 404 });
  if (!isActiveSignature(row.status) && row.status !== 'error') {
    return NextResponse.json({ error: 'Cet envoi ne peut plus être annulé.' }, { status: 409 });
  }

  if (row.provider === 'docusign') {
    if (row.status === 'sending' && !row.error && Date.now() - Date.parse(row.sent_at) < 300_000) {
      return NextResponse.json({ error: 'L’envoi DocuSign est en cours. Actualisez le suivi avant d’annuler.' }, { status: 409 });
    }
    if (row.docusign_envelope_id) {
      const settings = await loadDocusignSettings(ctx.organizationId).catch(() => null);
      if (!matchesDocusignAccount(settings, row)) {
        return NextResponse.json({ error: 'Reconnectez le compte DocuSign utilisé pour cet envoi avant de l’annuler.' }, { status: 409 });
      }
      try {
        const credentials = docusignCredentials(settings);
        if (row.status === 'sending') {
          const envelope = await getDocusignEnvelope(credentials, row.docusign_envelope_id);
          const status = docusignStatus(envelope, row.status);
          if (status === 'completed' || status === 'declined' || status === 'expired' || status === 'cancelled') {
            const updated = await applyDocusignEnvelope(credentials, row, envelope);
            if (status === 'cancelled') return NextResponse.json({ signature: publicSignature(updated) });
            return NextResponse.json({ error: 'Cet envoi ne peut plus être annulé.' }, { status: 409 });
          }
          if (envelope.status === 'created') await recycleDocusignDraft(credentials, row.docusign_envelope_id);
          else await voidDocusignEnvelope(credentials, row.docusign_envelope_id);
        } else {
          await voidDocusignEnvelope(credentials, row.docusign_envelope_id);
        }
      } catch (error) {
        return NextResponse.json({ error: error instanceof DocusignError ? error.message : 'Annulation DocuSign impossible.' }, { status: 502 });
      }
    }
  }

  if (row.submission_id) {
    const settings = await loadDocusealSettings(ctx.organizationId).catch(() => null);
    if (!settings) return NextResponse.json({ error: 'Intégration DocuSeal non configurée : annulez la demande directement dans DocuSeal.' }, { status: 409 });
    try {
      await archiveDocusealSubmission(credentialsFromSettings(settings), row.submission_id);
    } catch (err) {
      // Déjà archivée côté DocuSeal : on peut annuler localement.
      if (!(err instanceof DocusealError && err.code === 'not_found')) {
        return NextResponse.json({ error: err instanceof DocusealError ? err.message : 'Annulation impossible' }, { status: 502 });
      }
    }
  }

  const { data: updated, error: updateError } = await service
    .from('proposition_signatures')
    .update({ status: 'cancelled', last_event_at: new Date().toISOString(), ...(row.provider === 'docusign' ? { error: null } : {}) })
    .eq('id', row.id)
    .eq('organization_id', ctx.organizationId)
    .in('status', ['sending', 'sent', 'opened', 'error', 'cancelled'])
    .select(SIGNATURE_COLUMNS)
    .maybeSingle();
  if (updateError) return NextResponse.json({ error: 'Erreur serveur' }, { status: 500 });
  if (!updated) return NextResponse.json({ error: 'Cet envoi ne peut plus être annulé.' }, { status: 409 });

  return NextResponse.json({ signature: publicSignature(updated as PropositionSignatureRow) });
}
