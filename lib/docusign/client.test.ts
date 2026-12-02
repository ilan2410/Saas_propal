import { generateKeyPairSync, verify } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderDocusignPreview, verifyDocusignConnection, type DocusignCredentials } from './client';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { format: 'pem', type: 'pkcs1' }, publicKeyEncoding: { format: 'pem', type: 'spki' } });
const credentials: DocusignCredentials = {
  environment: 'demo',
  privateKey,
  integrationKey: '10000000-0000-0000-0000-000000000000',
  userId: '20000000-0000-0000-0000-000000000000',
  accountId: '30000000-0000-0000-0000-000000000000',
};
const envelopeId = '40000000-0000-0000-0000-000000000000';

function mockApi(responses: Response[]) {
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  responses.forEach((response) => fetch.mockResolvedValueOnce(response));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const token = () => Response.json({ access_token: 'test-token', expires_in: 3600 });
const account = (base_uri = 'https://demo.docusign.net') => Response.json({ accounts: [{ account_id: credentials.accountId, base_uri }] });

afterEach(() => vi.unstubAllGlobals());

describe('DocuSign OAuth et aperçu', () => {
  it('signe le JWT et vérifie le compte sélectionné sur le serveur retourné par DocuSign', async () => {
    const fetch = mockApi([token(), account(), Response.json({})]);
    await verifyDocusignConnection(credentials);
    const body = fetch.mock.calls[0][1]?.body as URLSearchParams;
    const [header, payload, signature] = body.get('assertion')!.split('.');
    expect(verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, 'base64url'))).toBe(true);
    expect(JSON.parse(Buffer.from(payload, 'base64url').toString())).toMatchObject({
      iss: credentials.integrationKey, sub: credentials.userId, aud: 'account-d.docusign.com', scope: 'signature impersonation',
    });
    expect(fetch.mock.calls[2][0]).toBe(`https://demo.docusign.net/restapi/v2.1/accounts/${credentials.accountId}`);
  });

  it('refuse une adresse API inattendue sans lui transmettre le jeton', async () => {
    const fetch = mockApi([token(), account('https://example.test')]);
    await expect(verifyDocusignConnection(credentials)).rejects.toThrow('adresse API inattendue');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('génère l’aperçu avec un brouillon sans destinataire et le met à la corbeille', async () => {
    const fetch = mockApi([token(), account(), Response.json({ envelopeId }), new Response('%PDF-1.7'), Response.json({})]);
    const document = { name: 'Proposition.docx', buffer: Buffer.from('word') };
    expect((await renderDocusignPreview(credentials, document)).toString()).toBe('%PDF-1.7');
    const envelope = JSON.parse(fetch.mock.calls[2][1]?.body as string);
    expect(envelope).toMatchObject({ status: 'created', documents: [{ name: document.name, fileExtension: 'docx', documentId: '1' }] });
    expect(envelope).not.toHaveProperty('recipients');
    expect(fetch.mock.calls[3][0]).toContain(`/envelopes/${envelopeId}/documents/1`);
    expect(fetch.mock.calls[4][0]).toMatch(/\/folders\/recyclebin$/);
    expect(JSON.parse(fetch.mock.calls[4][1]?.body as string)).toEqual({ envelopeIds: [envelopeId] });
  });
});
