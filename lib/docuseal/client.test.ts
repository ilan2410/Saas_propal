import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDocxSubmission, DocusealError, isPublicHttpsUrl, regionFromBaseUrl, renderDocxPreviewPdf, verifyDocusealKeyWithRegionFallback } from './client';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubHosts(validHost: string | null) {
  const fetchMock = vi.fn(async (url: string) => {
    const ok = validHost !== null && url.startsWith(validHost);
    return { ok, status: ok ? 200 : 401, json: async () => (ok ? [] : { error: 'Not authenticated' }) } as unknown as Response;
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('verifyDocusealKeyWithRegionFallback', () => {
  it('garde la région choisie quand la clé y est valide', async () => {
    const fetchMock = stubHosts('https://api.docuseal.eu');
    await expect(verifyDocusealKeyWithRegionFallback('eu', 'k')).resolves.toBe('eu');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('détecte un compte docuseal.com saisi avec la région Europe', async () => {
    stubHosts('https://api.docuseal.com');
    await expect(verifyDocusealKeyWithRegionFallback('eu', 'k')).resolves.toBe('us');
  });

  it('détecte un compte docuseal.eu saisi avec la région US', async () => {
    stubHosts('https://api.docuseal.eu');
    await expect(verifyDocusealKeyWithRegionFallback('us', 'k')).resolves.toBe('eu');
  });

  it('refuse une clé invalide partout', async () => {
    stubHosts(null);
    await expect(verifyDocusealKeyWithRegionFallback('eu', 'k')).rejects.toBeInstanceOf(DocusealError);
  });
});

describe('regionFromBaseUrl', () => {
  it('reconnaît les deux hôtes cloud', () => {
    expect(regionFromBaseUrl('https://api.docuseal.eu')).toBe('eu');
    expect(regionFromBaseUrl('https://api.docuseal.com')).toBe('us');
  });
});

describe('isPublicHttpsUrl', () => {
  it('accepte les liens de fichiers DocuSeal', () => {
    expect(isPublicHttpsUrl('https://docuseal.eu/file/abc/doc.pdf')).toBe(true);
  });

  it('refuse http, localhost, IP privées et identifiants', () => {
    for (const url of ['http://docuseal.eu/f', 'https://localhost/f', 'https://10.0.0.5/f', 'https://169.254.169.254/x', 'https://[::1]/f', 'https://u:p@docuseal.eu/f']) {
      expect(isPublicHttpsUrl(url), url).toBe(false);
    }
  });
});

describe('createDocxSubmission', () => {
  function captureBody() {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ id: 1, submitters: [] }) }) as unknown as Response);
    vi.stubGlobal('fetch', fetchMock);
    return () => JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
  }
  const base = { name: 'Prop', signer: { name: 'Jean', email: 'j@x.fr', externalId: 'id' } };
  const credentials = { apiBaseUrl: 'https://api.docuseal.eu', apiKey: 'k' };

  it('envoie les fichiers Word dans l’ordre et demande un PDF signé unique', async () => {
    const body = captureBody();
    await createDocxSubmission(credentials, { ...base, documents: [{ name: 'Prop.docx', docxBase64: 'A' }, { name: 'Annexe.docx', docxBase64: 'B' }] });
    const sent = body();
    expect(sent.documents).toEqual([{ name: 'Prop.docx', file: 'A', position: 0 }, { name: 'Annexe.docx', file: 'B', position: 1 }]);
    expect(sent.merge_documents).toBe(true);
    expect(sent.send_email).toBe(true);
  });

  it('ne fusionne pas quand il n’y a qu’un seul fichier', async () => {
    const body = captureBody();
    await createDocxSubmission(credentials, { ...base, documents: [{ name: 'Prop.docx', docxBase64: 'A' }] });
    expect(body().merge_documents).toBeUndefined();
  });
});

describe('renderDocxPreviewPdf', () => {
  const credentials = { apiBaseUrl: 'https://api.docuseal.eu', apiKey: 'k' };
  const pdf = new TextEncoder().encode('%PDF-1.7 test');

  function stubDocuseal(options: { templateDocuments?: { url?: string }[]; fileStatus?: number } = {}) {
    const calls: { url: string; method: string; body?: unknown }[] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: init?.body ? JSON.parse(init.body as string) : undefined });
      if (url === 'https://api.docuseal.eu/templates/docx' && method === 'POST') {
        const documents = options.templateDocuments ?? [{ url: 'https://docuseal.eu/file/abc/test.pdf' }];
        return { ok: true, status: 200, json: async () => ({ id: 42, documents }) } as unknown as Response;
      }
      if (url === 'https://api.docuseal.eu/templates/42' && method === 'DELETE') {
        return { ok: true, status: 200, json: async () => ({ id: 42 }) } as unknown as Response;
      }
      if (url.startsWith('https://docuseal.eu/file/')) {
        const status = options.fileStatus ?? 200;
        return { ok: status === 200, status, url, headers: new Headers(), arrayBuffer: async () => pdf.buffer } as unknown as Response;
      }
      throw new Error(`appel inattendu ${method} ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    return calls;
  }

  it('crée un modèle, récupère le PDF converti puis archive le modèle', async () => {
    const calls = stubDocuseal();
    const result = await renderDocxPreviewPdf(credentials, { name: 'Propal.docx', docxBase64: 'QUJD' });
    expect(Buffer.from(result).toString()).toBe('%PDF-1.7 test');
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'POST https://api.docuseal.eu/templates/docx',
      'GET https://docuseal.eu/file/abc/test.pdf',
      'DELETE https://api.docuseal.eu/templates/42',
    ]);
    expect(calls[0].body).toMatchObject({ documents: [{ name: 'Propal.docx', file: 'QUJD' }] });
  });

  it('archive le modèle même si le téléchargement du PDF échoue', async () => {
    const calls = stubDocuseal({ fileStatus: 500 });
    await expect(renderDocxPreviewPdf(credentials, { name: 'Propal.docx', docxBase64: 'QUJD' })).rejects.toBeInstanceOf(DocusealError);
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', url: 'https://api.docuseal.eu/templates/42' });
  });

  it('échoue proprement quand DocuSeal ne renvoie pas de PDF, en archivant le modèle', async () => {
    const calls = stubDocuseal({ templateDocuments: [] });
    await expect(renderDocxPreviewPdf(credentials, { name: 'Propal.docx', docxBase64: 'QUJD' })).rejects.toBeInstanceOf(DocusealError);
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE' });
  });

  it('ne masque pas le PDF si l’archivage échoue', async () => {
    stubDocuseal();
    const inner = vi.mocked(fetch);
    const original = inner.getMockImplementation()!;
    inner.mockImplementation(async (url, init) => {
      if ((init?.method ?? 'GET') === 'DELETE') throw new Error('réseau');
      return original(url, init);
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await renderDocxPreviewPdf(credentials, { name: 'Propal.docx', docxBase64: 'QUJD' });
    expect(result.byteLength).toBeGreaterThan(0);
    expect(inner.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'DELETE')).toBe(true);
    expect(console.error).toHaveBeenCalled();
  });
});
