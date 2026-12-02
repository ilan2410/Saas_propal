import 'server-only';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { DOCUSIGN_AUTH_HOSTS, UUID_PATTERN, type DocusignEnvironment } from '@/lib/signature-providers';

export interface DocusignCredentials {
  environment: DocusignEnvironment;
  integrationKey: string;
  userId: string;
  accountId: string;
  privateKey: string;
}

export class DocusignError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
    this.name = 'DocusignError';
  }
}

interface DocusignConnection {
  accessToken: string;
  baseUrl: string;
  expiresAt: number;
}

const connections = new Map<string, Promise<DocusignConnection>>();

function jwtAssertion(credentials: DocusignCredentials) {
  try {
    // The passphrase prevents OpenSSL from prompting if an encrypted PEM is pasted.
    const key = createPrivateKey({ key: credentials.privateKey, format: 'pem', passphrase: '' });
    if (key.asymmetricKeyType !== 'rsa') throw new Error('RSA key required');
    const now = Math.floor(Date.now() / 1000);
    const payload = {
      iss: credentials.integrationKey,
      sub: credentials.userId,
      aud: DOCUSIGN_AUTH_HOSTS[credentials.environment],
      iat: now,
      exp: now + 300,
      scope: 'signature impersonation',
    };
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const unsigned = `${header}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
    return `${unsigned}.${sign('RSA-SHA256', Buffer.from(unsigned), key).toString('base64url')}`;
  } catch {
    throw new DocusignError('Collez la clé privée RSA DocuSign complète, au format PEM et sans mot de passe.', 400, 'invalid_key');
  }
}

async function request(url: string, init: RequestInit = {}): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(35_000) });
  } catch {
    throw new DocusignError('DocuSign est injoignable. Réessayez dans un instant.', 502, 'network');
  }
  if (response.ok) return response;
  const data = await response.json().catch(() => null);
  const code = data?.error ?? data?.errorCode;
  const label = typeof code === 'string' && /^[a-z0-9_]{1,80}$/i.test(code) ? code : undefined;
  const message = label === 'consent_required'
    ? 'Autorisez PropoBoost dans DocuSign avec l’utilisateur configuré, puis testez à nouveau la connexion.'
    : label === 'invalid_grant' || label === 'invalid_client' || response.status === 401
      ? 'Connexion DocuSign refusée. Vérifiez les identifiants, la clé RSA et l’environnement.'
      : response.status === 403 ? 'Le compte DocuSign n’autorise pas cette opération.'
        : `DocuSign a refusé la demande${label ? ` (${label})` : ''}.`;
  throw new DocusignError(message, response.status, label);
}

async function connect(credentials: DocusignCredentials): Promise<DocusignConnection> {
  const origin = `https://${DOCUSIGN_AUTH_HOSTS[credentials.environment]}`;
  const token = await (await request(`${origin}/oauth/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwtAssertion(credentials),
    }),
  })).json() as { access_token?: string; expires_in?: number };
  if (!token.access_token) throw new DocusignError('DocuSign n’a pas renvoyé de jeton d’accès.', 502);

  const info = await (await request(`${origin}/oauth/userinfo`, {
    headers: { Authorization: `Bearer ${token.access_token}` },
  })).json() as { accounts?: { account_id: string; base_uri: string }[] };
  const account = info.accounts?.find((entry) => entry.account_id.toLowerCase() === credentials.accountId.toLowerCase());
  if (!account) throw new DocusignError('L’utilisateur DocuSign n’a pas accès à cet identifiant de compte API.', 400, 'account_mismatch');
  const base = new URL(account.base_uri);
  const validHost = credentials.environment === 'demo'
    ? base.hostname === 'demo.docusign.net'
    : base.hostname !== 'demo.docusign.net' && /^[a-z0-9-]+\.docusign\.net$/.test(base.hostname);
  if (!validHost || base.protocol !== 'https:' || base.port || base.username || base.password) {
    throw new DocusignError('DocuSign a renvoyé une adresse API inattendue pour cet environnement.', 502);
  }
  return {
    accessToken: token.access_token,
    baseUrl: `${base.origin}/restapi/v2.1/accounts/${credentials.accountId}`,
    expiresAt: Date.now() + (Number(token.expires_in) || 3600) * 1000,
  };
}

async function connection(credentials: DocusignCredentials): Promise<DocusignConnection> {
  const key = createHash('sha256').update(JSON.stringify(credentials)).digest('hex');
  let pending = connections.get(key);
  if (pending) {
    const cached = await pending;
    if (cached.expiresAt > Date.now() + 60_000) return cached;
    // A concurrent request may already be refreshing the same connection.
    if (connections.get(key) !== pending) return connection(credentials);
  }
  if (connections.size >= 128 && !connections.has(key)) {
    const oldest = connections.keys().next().value;
    if (oldest) connections.delete(oldest);
  }
  pending = connect(credentials);
  connections.set(key, pending);
  try {
    return await pending;
  } catch (error) {
    if (connections.get(key) === pending) connections.delete(key);
    throw error;
  }
}

export async function verifyDocusignConnection(credentials: DocusignCredentials) {
  const current = await connect(credentials);
  await request(current.baseUrl, { headers: { Authorization: `Bearer ${current.accessToken}` } });
}

async function api(credentials: DocusignCredentials, path: string, method = 'GET', body?: object, accept = 'application/json') {
  const { baseUrl, accessToken } = await connection(credentials);
  return request(`${baseUrl}${path}`, {
    method,
    headers: { Authorization: `Bearer ${accessToken}`, Accept: accept, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}

export interface DocusignDocument {
  name: string;
  buffer: Uint8Array;
}

export interface DocusignEnvelope {
  status: string;
  deliveredDateTime?: string;
  completedDateTime?: string;
  declinedDateTime?: string;
  expireDateTime?: string;
  voidedReason?: string;
}

export async function createDocusignDraft(credentials: DocusignCredentials, documents: DocusignDocument[], options: object = {}) {
  const response = await api(credentials, '/envelopes', 'POST', {
    ...options,
    status: 'created',
    documents: documents.map(({ name, buffer }, index) => ({
      name,
      fileExtension: 'docx',
      documentId: String(index + 1),
      documentBase64: Buffer.from(buffer).toString('base64'),
    })),
  });
  const result = await response.json() as { envelopeId?: string };
  if (!result.envelopeId || !UUID_PATTERN.test(result.envelopeId)) throw new DocusignError('DocuSign n’a pas renvoyé d’identifiant d’enveloppe.', 502);
  return result.envelopeId;
}

export async function sendDocusignDraft(credentials: DocusignCredentials, envelopeId: string) {
  await api(credentials, `/envelopes/${envelopeId}`, 'PUT', { status: 'sent' });
}

export async function recycleDocusignDraft(credentials: DocusignCredentials, envelopeId: string) {
  await api(credentials, '/folders/recyclebin', 'PUT', { envelopeIds: [envelopeId] });
}

export async function getDocusignEnvelope(credentials: DocusignCredentials, envelopeId: string): Promise<DocusignEnvelope> {
  return (await api(credentials, `/envelopes/${envelopeId}`)).json();
}

export async function voidDocusignEnvelope(credentials: DocusignCredentials, envelopeId: string) {
  await api(credentials, `/envelopes/${envelopeId}`, 'PUT', { status: 'voided', voidedReason: 'Demande annulée depuis PropoBoost.' });
}

export async function getDocusignPdf(credentials: DocusignCredentials, envelopeId: string, document: '1' | 'combined' | 'certificate') {
  const suffix = document === 'combined' ? '?certificate=false' : '';
  const response = await api(credentials, `/envelopes/${envelopeId}/documents/${document}${suffix}`, 'GET', undefined, 'application/pdf');
  const pdf = Buffer.from(await response.arrayBuffer());
  if (pdf.subarray(0, 5).toString() !== '%PDF-') throw new DocusignError('DocuSign n’a pas renvoyé de document PDF.', 502);
  return pdf;
}

export async function renderDocusignPreview(credentials: DocusignCredentials, document: DocusignDocument) {
  const id = await createDocusignDraft(credentials, [document], { emailSubject: 'Aperçu PropoBoost' });
  try {
    return await getDocusignPdf(credentials, id, '1');
  } finally {
    await recycleDocusignDraft(credentials, id).catch((error) => console.error('Nettoyage du brouillon d’aperçu DocuSign', error));
  }
}
