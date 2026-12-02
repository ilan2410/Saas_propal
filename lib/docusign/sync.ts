import 'server-only';
import { createServiceClient } from '@/lib/supabase/server';
import { ensureSignedAttachments, isActiveSignature, SIGNATURE_COLUMNS, SIGNED_DOCUMENTS_BUCKET, type PropositionSignatureRow, type SignatureStatus } from '@/lib/docuseal/sync';
import { getDocusignEnvelope, getDocusignPdf, type DocusignCredentials, type DocusignEnvelope } from './client';
import type { DocusignSettings } from './settings';

export function matchesDocusignAccount(settings: DocusignSettings | null, row: PropositionSignatureRow): settings is DocusignSettings {
  return !!settings && settings.organization_id === row.organization_id && settings.account_id === row.docusign_account_id && settings.environment === row.docusign_environment;
}

export function docusignStatus(envelope: DocusignEnvelope, fallback: SignatureStatus): SignatureStatus {
  switch (envelope.status) {
    case 'created': return 'sending';
    case 'sent': return 'sent';
    case 'delivered': return 'opened';
    case 'completed': return 'completed';
    case 'declined': return 'declined';
    case 'expired': return 'expired';
    case 'voided': return /expir/i.test(envelope.voidedReason ?? '') ? 'expired' : 'cancelled';
    default: return fallback;
  }
}

export async function syncDocusignSignature(credentials: DocusignCredentials, row: PropositionSignatureRow) {
  if (row.status === 'completed') return applyDocusignEnvelope(credentials, row, { status: 'completed' });
  if (!row.docusign_envelope_id || !isActiveSignature(row.status)) return row;

  // Connect is the primary source of updates. Keep fallback status GETs within DocuSign's per-envelope limit.
  const now = Date.now();
  const cutoff = now - 20 * 60_000;
  if (row.docusign_polled_at && Date.parse(row.docusign_polled_at) >= cutoff) return row;
  let claim = createServiceClient().from('proposition_signatures')
    .update({ docusign_polled_at: new Date(now).toISOString() })
    .eq('id', row.id).eq('organization_id', row.organization_id);
  // Compare against the value read so that only one request can claim the refresh.
  claim = row.docusign_polled_at ? claim.eq('docusign_polled_at', row.docusign_polled_at) : claim.is('docusign_polled_at', null);
  const { data, error } = await claim.select(SIGNATURE_COLUMNS).maybeSingle();
  if (error) throw error;
  if (!data) return row;
  const claimed = data as PropositionSignatureRow;
  if (!isActiveSignature(claimed.status)) return claimed;
  return applyDocusignEnvelope(credentials, claimed, await getDocusignEnvelope(credentials, row.docusign_envelope_id));
}

export async function applyDocusignEnvelope(credentials: DocusignCredentials, row: PropositionSignatureRow, envelope: DocusignEnvelope) {
  const envelopeId = row.docusign_envelope_id;
  if (!envelopeId || (!isActiveSignature(row.status) && row.status !== 'completed')) return row;
  if (row.status === 'completed' && row.signed_document_path && row.audit_log_path) {
    await ensureSignedAttachments(row);
    return row;
  }

  const status = row.status === 'completed' ? 'completed' : docusignStatus(envelope, row.status);
  if (status === 'sending' || (status === 'sent' && row.status === 'opened')) return row;

  const service = createServiceClient();
  const update: Partial<PropositionSignatureRow> = {
    status,
    opened_at: envelope.deliveredDateTime || row.opened_at,
    completed_at: envelope.completedDateTime || row.completed_at,
    declined_at: envelope.declinedDateTime || row.declined_at,
    expire_at: envelope.expireDateTime || row.expire_at,
    error: null,
    last_event_at: new Date().toISOString(),
  };

  if (status === 'completed') {
    const base = `${row.organization_id}/signatures/${row.proposition_id}/docusign-${envelopeId}`;
    const pdfs = [
      { column: 'signed_document_path', doc: 'combined', path: `${base}.pdf` },
      { column: 'audit_log_path', doc: 'certificate', path: `${base}-audit.pdf` },
    ] as const;
    const results = await Promise.allSettled(pdfs.map(async ({ column, doc, path }) => {
      if (row[column]) return;
      const pdf = await getDocusignPdf(credentials, envelopeId, doc);
      const { error } = await service.storage.from(SIGNED_DOCUMENTS_BUCKET).upload(path, pdf, { contentType: 'application/pdf', upsert: true });
      if (error) throw error;
      update[column] = path;
    }));
    if (results.some((result) => result.status === 'rejected')) {
      console.error('Archivage DocuSign', results.filter((result) => result.status === 'rejected'));
      update.error = 'Archivage DocuSign incomplet. Cliquez sur Actualiser pour réessayer.';
    }
  }

  let query = service.from('proposition_signatures').update(update)
    .eq('id', row.id).eq('organization_id', row.organization_id).eq('status', row.status);
  query = row.last_event_at ? query.eq('last_event_at', row.last_event_at) : query.is('last_event_at', null);
  const { data, error } = await query.select(SIGNATURE_COLUMNS).maybeSingle();
  if (error) throw error;
  if (!data) {
    const latest = await service.from('proposition_signatures').select(SIGNATURE_COLUMNS).eq('id', row.id).eq('organization_id', row.organization_id).single();
    if (latest.error) throw latest.error;
    return latest.data as PropositionSignatureRow;
  }

  if (status === 'completed' || (row.status === 'sending' && (status === 'sent' || status === 'opened'))) {
    let proposition = service.from('propositions').update({ statut_commercial: status === 'completed' ? 'signee' : 'en_attente_client' })
      .eq('id', row.proposition_id).eq('organization_id', row.organization_id);
    if (status !== 'completed') proposition = proposition.or('statut_commercial.is.null,statut_commercial.neq.signee');
    const { error: propositionError } = await proposition;
    if (propositionError) console.error('Mise à jour du statut commercial DocuSign', propositionError.message);
  }
  if (status === 'completed') await ensureSignedAttachments(data as PropositionSignatureRow);
  return data as PropositionSignatureRow;
}
