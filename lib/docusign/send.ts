import 'server-only';
import { createServiceClient } from '@/lib/supabase/server';
import { SIGNATURE_COLUMNS, type PropositionSignatureRow } from '@/lib/docuseal/sync';
import { createDocusignDraft, recycleDocusignDraft, sendDocusignDraft } from './client';
import { prepareDocusignDocuments } from './documents';
import { docusignCredentials, docusignWebhookUrl, type DocusignSettings } from './settings';

export const DOCUSIGN_WEBHOOK_EVENTS = ['envelope-sent', 'envelope-delivered', 'envelope-completed', 'envelope-declined', 'envelope-voided'];

export async function sendDocusignSignature(
  settings: DocusignSettings,
  row: PropositionSignatureRow,
  documents: { name: string; buffer: Uint8Array }[],
  { message, expireDays, requestUrl }: { message: string; expireDays: number; requestUrl: string },
) {
  const credentials = docusignCredentials(settings);
  const prepared = prepareDocusignDocuments(documents);
  const url = docusignWebhookUrl(settings, requestUrl);
  const service = createServiceClient();
  const documentName = documents[0].name;
  const envelopeId = await createDocusignDraft(credentials, prepared.documents, {
    transactionId: row.id,
    emailSubject: `Document à signer : ${documentName.replace(/\.docx$/i, '')}`.slice(0, 100),
    ...(message ? { emailBlurb: message } : {}),
    recipients: { signers: [{ recipientId: '1', name: row.signer_name, email: row.signer_email, tabs: prepared.tabs }] },
    notification: {
      useAccountDefaults: 'false',
      expirations: { expireEnabled: 'true', expireAfter: String(expireDays), expireWarn: '0' },
    },
    ...(url ? { eventNotification: {
      url,
      requireAcknowledgment: 'true',
      includeEnvelopeVoidReason: 'true',
      deliveryMode: 'SIM',
      events: DOCUSIGN_WEBHOOK_EVENTS,
      eventData: { version: 'restv2.1', includeData: ['recipients'] },
    } } : {}),
  });

  // Save the remote ID before sending, so refresh can recover a lost response without a second email.
  const { data: recorded, error: recordError } = await service.from('proposition_signatures')
    .update({ docusign_envelope_id: envelopeId, document_name: documentName.slice(0, 200) })
    .eq('id', row.id).eq('organization_id', row.organization_id).eq('status', 'sending')
    .select('id').maybeSingle();
  if (recordError || !recorded) {
    await recycleDocusignDraft(credentials, envelopeId).catch((error) => console.error('Nettoyage du brouillon DocuSign', error));
    throw recordError ?? new Error('Signature DocuSign annulée avant l’envoi.');
  }

  await sendDocusignDraft(credentials, envelopeId);
  const { error } = await service.from('proposition_signatures')
    .update({ status: 'sent', last_event_at: new Date().toISOString(), error: null })
    .eq('id', row.id).eq('organization_id', row.organization_id).eq('status', 'sending');
  if (error) throw error;
  const updated = await service.from('proposition_signatures').select(SIGNATURE_COLUMNS)
    .eq('id', row.id).eq('organization_id', row.organization_id).single();
  if (updated.error) throw updated.error;
  return updated.data as PropositionSignatureRow;
}
