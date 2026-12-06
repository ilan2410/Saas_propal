import { NextRequest, NextResponse } from 'next/server';
import { createClient, createServiceClient } from '@/lib/supabase/server';
import { resolveOrgContext } from '@/lib/auth/org-context';
import { rateLimit } from '@/lib/security/rate-limit';
import { encryptIntegrationSecret, newWebhookToken, publicAppOrigin } from '@/lib/docuseal/settings';
import { DocusignError, verifyDocusignConnection } from '@/lib/docusign/client';
import { docusignCredentials, loadDocusignSettings, type DocusignSettings } from '@/lib/docusign/settings';
import { UUID_PATTERN } from '@/lib/signature-providers';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

async function ownerOrganization() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Authentification requise' }, { status: 401 });
  const ctx = await resolveOrgContext(supabase, user);
  if (!ctx || ctx.role !== 'owner') return NextResponse.json({ error: 'Réservé au propriétaire du compte' }, { status: 403 });
  return ctx.organizationId;
}

function publicSettings(request: NextRequest, settings: DocusignSettings | null) {
  return NextResponse.json({
    configured: !!settings,
    enabled: settings?.enabled ?? false,
    environment: settings?.environment ?? 'demo',
    integration_key: settings?.integration_key ?? '',
    account_id: settings?.account_id ?? '',
    user_id: settings?.user_id ?? '',
    verified_at: settings?.verified_at ?? null,
    consent_redirect_uri: `${publicAppOrigin(request.url)}/api/settings/docusign/consent`,
  }, { headers: { 'Cache-Control': 'no-store' } });
}

function failure(error: unknown) {
  if (error instanceof DocusignError) {
    return NextResponse.json({ error: error.message }, { status: error.status >= 500 || error.status === 429 ? 502 : 400 });
  }
  console.error('Paramètres DocuSign', error);
  return NextResponse.json({ error: 'Impossible de modifier ou de charger les paramètres DocuSign.' }, { status: 500 });
}

function normalizeId(value: unknown) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export async function GET(request: NextRequest) {
  const organization = await ownerOrganization();
  if (organization instanceof NextResponse) return organization;
  try {
    return publicSettings(request, await loadDocusignSettings(organization));
  } catch (error) {
    return failure(error);
  }
}

export async function PUT(request: NextRequest) {
  const organization = await ownerOrganization();
  if (organization instanceof NextResponse) return organization;
  const limit = rateLimit(`docusign-settings:${organization}`, 10, 10 * 60_000);
  if (!limit.allowed) return NextResponse.json({ error: 'Trop de tentatives, réessayez plus tard.' }, { status: 429, headers: { 'Retry-After': String(limit.retryAfter) } });

  const body = await request.json().catch(() => null);
  const environment = body?.environment;
  if (environment !== 'demo' && environment !== 'production') return NextResponse.json({ error: 'Environnement DocuSign invalide.' }, { status: 400 });
  const integrationKey = normalizeId(body?.integration_key);
  const userId = normalizeId(body?.user_id);
  const accountId = normalizeId(body?.account_id);
  if (![integrationKey, userId, accountId].every((id) => UUID_PATTERN.test(id))) {
    return NextResponse.json({ error: 'Vérifiez la clé d’intégration et les identifiants utilisateur et compte API.' }, { status: 400 });
  }

  try {
    const existing = await loadDocusignSettings(organization);
    const provided = typeof body?.private_key === 'string' ? body.private_key.trim() : '';
    if (provided.length > 16_384) return NextResponse.json({ error: 'Clé privée RSA invalide.' }, { status: 400 });
    const privateKey = provided || (existing ? docusignCredentials(existing).privateKey : '');
    await verifyDocusignConnection({ environment, integrationKey, userId, accountId, privateKey });

    const webhook = existing ? null : newWebhookToken();
    const now = new Date().toISOString();
    const values = {
      environment,
      integration_key: integrationKey,
      user_id: userId,
      account_id: accountId,
      private_key_encrypted: encryptIntegrationSecret(privateKey),
      verified_at: now,
      updated_at: now,
    };
    const table = createServiceClient().from('organization_docusign_settings');
    const result = webhook
      ? await table.insert({ ...values, organization_id: organization, webhook_token_encrypted: webhook.encrypted, webhook_token_hash: webhook.hash }).select('*').single()
      : await table.update(values).eq('organization_id', organization).select('*').single();
    if (result.error) throw result.error;
    return publicSettings(request, result.data as DocusignSettings);
  } catch (error) {
    return failure(error);
  }
}

export async function PATCH(request: NextRequest) {
  const organization = await ownerOrganization();
  if (organization instanceof NextResponse) return organization;
  const body = await request.json().catch(() => null);
  if (typeof body?.enabled !== 'boolean') return NextResponse.json({ error: 'État invalide.' }, { status: 400 });
  try {
    const { data, error } = await createServiceClient().from('organization_docusign_settings')
      .update({ enabled: body.enabled, updated_at: new Date().toISOString() })
      .eq('organization_id', organization).select('*').maybeSingle();
    if (error) throw error;
    if (!data) return NextResponse.json({ error: 'Configurez d’abord votre compte DocuSign.' }, { status: 400 });
    return publicSettings(request, data as DocusignSettings);
  } catch (error) {
    return failure(error);
  }
}

export async function DELETE(request: NextRequest) {
  const organization = await ownerOrganization();
  if (organization instanceof NextResponse) return organization;
  try {
    const { error } = await createServiceClient().from('organization_docusign_settings').delete().eq('organization_id', organization);
    if (error) throw error;
    return publicSettings(request, null);
  } catch (error) {
    return failure(error);
  }
}
