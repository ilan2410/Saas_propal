import 'server-only';
import { createServiceClient } from '@/lib/supabase/server';
import { decryptSecret, sha256Hex } from '@/lib/security/secret-crypto';
import { INTEGRATION_KEY_ENV, publicAppOrigin } from '@/lib/docuseal/settings';
import type { DocusignEnvironment } from '@/lib/signature-providers';
import type { DocusignCredentials } from './client';

export interface DocusignSettings {
  organization_id: string;
  environment: DocusignEnvironment;
  integration_key: string;
  user_id: string;
  account_id: string;
  private_key_encrypted: string;
  webhook_token_encrypted: string;
  webhook_token_hash: string;
  enabled: boolean;
  verified_at: string;
}

export async function loadDocusignSettings(organizationId: string) {
  return findSettings('organization_id', organizationId);
}

export async function loadDocusignWebhookSettings(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return findSettings('webhook_token_hash', sha256Hex(token));
}

async function findSettings(column: 'organization_id' | 'webhook_token_hash', value: string) {
  const { data, error } = await createServiceClient().from('organization_docusign_settings').select('*').eq(column, value).maybeSingle();
  if (error) throw error;
  return data as DocusignSettings | null;
}

export function docusignCredentials(settings: DocusignSettings): DocusignCredentials {
  return {
    environment: settings.environment,
    integrationKey: settings.integration_key,
    userId: settings.user_id,
    accountId: settings.account_id,
    privateKey: decryptSecret(settings.private_key_encrypted, INTEGRATION_KEY_ENV),
  };
}

export function docusignWebhookUrl(settings: DocusignSettings, requestUrl: string) {
  const origin = publicAppOrigin(requestUrl);
  if (!origin.startsWith('https://')) return undefined;
  const token = decryptSecret(settings.webhook_token_encrypted, INTEGRATION_KEY_ENV);
  return `${origin}/api/docusign/webhook/${token}`;
}
