import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PropositionSignatureRow } from '@/lib/docuseal/sync';
import type { DocusignCredentials } from './client';
import { syncDocusignSignature } from './sync';

const { claim, table, getEnvelope } = vi.hoisted(() => {
  const claim = {
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn(),
  };
  return {
    claim,
    table: { update: vi.fn().mockReturnValue(claim) },
    getEnvelope: vi.fn().mockResolvedValue({ status: 'created' }),
  };
});

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: () => ({ from: () => table }) }));
vi.mock('./client', () => ({ getDocusignEnvelope: getEnvelope, getDocusignPdf: vi.fn() }));

const credentials: DocusignCredentials = { environment: 'demo', integrationKey: '', userId: '', accountId: '', privateKey: '' };
const row = {
  id: 'signature', organization_id: 'organization', docusign_envelope_id: 'envelope', docusign_polled_at: null, status: 'sent',
} as PropositionSignatureRow;

beforeEach(() => {
  vi.clearAllMocks();
  claim.maybeSingle.mockResolvedValue({ data: row, error: null });
});

describe('DocuSign status refresh', () => {
  it('claims the first refresh with an explicit null filter and reads the remote envelope', async () => {
    await syncDocusignSignature(credentials, row);
    expect(claim.is).toHaveBeenCalledWith('docusign_polled_at', null);
    expect(getEnvelope).toHaveBeenCalledWith(credentials, row.docusign_envelope_id);
  });

  it('compares the last refresh timestamp and skips the API if a concurrent request claimed it first', async () => {
    const previous = new Date(Date.now() - 21 * 60_000).toISOString();
    claim.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    await syncDocusignSignature(credentials, { ...row, docusign_polled_at: previous });
    expect(claim.eq).toHaveBeenCalledWith('docusign_polled_at', previous);
    expect(getEnvelope).not.toHaveBeenCalled();
  });

  it('skips the API while the envelope is within the refresh interval', async () => {
    await syncDocusignSignature(credentials, { ...row, docusign_polled_at: new Date().toISOString() });
    expect(table.update).not.toHaveBeenCalled();
    expect(getEnvelope).not.toHaveBeenCalled();
  });
});
