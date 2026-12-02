import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { rateLimit } from '@/lib/security/rate-limit';
import { SIGNATURE_COLUMNS, type PropositionSignatureRow } from '@/lib/docuseal/sync';
import { docusignCredentials, loadDocusignWebhookSettings } from '@/lib/docusign/settings';
import { applyDocusignEnvelope, matchesDocusignAccount } from '@/lib/docusign/sync';
import { DOCUSIGN_WEBHOOK_EVENTS } from '@/lib/docusign/send';
import { UUID_PATTERN } from '@/lib/signature-providers';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

function isoDate(value: unknown) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return undefined;
  return new Date(value).toISOString();
}

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const limit = rateLimit(`docusign-webhook:${token.slice(0, 16)}`, 120, 60_000);
  if (!limit.allowed) return NextResponse.json({ error: 'Too many requests' }, { status: 429 });

  try {
    const settings = await loadDocusignWebhookSettings(token);
    if (!settings) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const maxBytes = 128 * 1024;
    if (Number(request.headers.get('content-length')) > maxBytes) return NextResponse.json({ error: 'Payload too large' }, { status: 413 });
    const raw = await request.text();
    if (Buffer.byteLength(raw) > maxBytes) return NextResponse.json({ error: 'Payload too large' }, { status: 413 });
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
    }

    const envelopeId = payload?.data?.envelopeId;
    if (!DOCUSIGN_WEBHOOK_EVENTS.includes(payload?.event) || typeof envelopeId !== 'string' || !UUID_PATTERN.test(envelopeId)) {
      return NextResponse.json({ received: true });
    }
    const accountId = payload.data.accountId;
    if (typeof accountId !== 'string' || accountId.toLowerCase() !== settings.account_id) return NextResponse.json({ received: true });

    const { data, error } = await createServiceClient().from('proposition_signatures').select(SIGNATURE_COLUMNS)
      .eq('organization_id', settings.organization_id).eq('provider', 'docusign').eq('docusign_envelope_id', envelopeId).maybeSingle();
    if (error) throw error;
    const row = data as PropositionSignatureRow | null;
    if (row && matchesDocusignAccount(settings, row)) {
      // The secret URL authenticates Connect. Scope the envelope to its account and retrieve signed files via the API.
      const status = payload.event.slice('envelope-'.length);
      const summary = payload.data.envelopeSummary;
      const eventDate = isoDate(summary?.statusChangedDateTime) ?? isoDate(payload.generatedDateTime);
      const updated = await applyDocusignEnvelope(docusignCredentials(settings), row, {
        status,
        deliveredDateTime: isoDate(summary?.deliveredDateTime) ?? (status === 'delivered' ? eventDate : undefined),
        completedDateTime: isoDate(summary?.completedDateTime) ?? (status === 'completed' ? eventDate : undefined),
        declinedDateTime: isoDate(summary?.declinedDateTime) ?? (status === 'declined' ? eventDate : undefined),
        expireDateTime: isoDate(summary?.expireDateTime),
        voidedReason: typeof summary?.voidedReason === 'string' ? summary.voidedReason : undefined,
      });
      if (status === 'completed' && (!updated.signed_document_path || !updated.audit_log_path)) {
        return NextResponse.json({ error: 'Archiving pending' }, { status: 503 });
      }
    }
    return NextResponse.json({ received: true });
  } catch (error) {
    console.error('Webhook DocuSign', error);
    return NextResponse.json({ error: 'Sync failed' }, { status: 500 });
  }
}
