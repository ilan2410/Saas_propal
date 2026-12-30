import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { countAudience } from '@/lib/marketing/count';
import { POST } from './route';

vi.mock('next/server', async importOriginal => ({
  ...await importOriginal<typeof import('next/server')>(),
  after: (callback: () => void) => callback(),
}));
vi.mock('@/lib/marketing/count', () => ({ countAudience: vi.fn() }));

const { insert, sendEmail } = vi.hoisted(() => ({ insert: vi.fn(), sendEmail: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ from: () => ({ insert }) }),
}));
vi.mock('@/lib/security/rate-limit', () => ({
  getClientIp: () => '127.0.0.1',
  rateLimit: () => ({ allowed: true }),
}));
vi.mock('@/lib/email/auth-emails', () => ({ resolveOrigin: () => 'http://localhost' }));
vi.mock('@/lib/email/resend', () => ({ sendEmail }));

function request(values: Record<string, unknown>) {
  return new NextRequest('http://localhost/api/contact', {
    method: 'POST',
    body: JSON.stringify({
      full_name: 'Camille Martin', company: 'Entreprise test', consent: true,
      contact_preference: 'email', email: 'camille@example.org', ...values,
    }),
  });
}

describe('Demandes de démo', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    insert.mockResolvedValue({ error: null });
    sendEmail.mockResolvedValue(undefined);
  });

  it.each(['telephonie', 'bureautique', 'les_deux'])('accepte le formulaire court pour %s', async sector => {
    const response = await POST(request({ sector }));
    expect(response.status).toBe(200);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      sector, email: 'camille@example.org', phone: null, confirmation_requested: false,
    }));
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(countAudience).toHaveBeenCalledWith('submitted');
  });

  it('accepte un téléphone seul en bureautique', async () => {
    const response = await POST(request({
      sector: 'bureautique', contact_preference: 'phone', email: undefined, phone: '06 00 00 00 00',
    }));
    expect(response.status).toBe(200);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ email: null, phone: '06 00 00 00 00' }));
  });

  it.each([{ sector: 'autre' }, { sector: 'bureautique', consent: false }])('refuse %o', async data => {
    expect((await POST(request(data))).status).toBe(400);
    expect(countAudience).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('ignore les demandes avec le champ anti-robot rempli', async () => {
    expect((await POST(request({ sector: 'les_deux', website: 'example.com' }))).status).toBe(200);
    expect(countAudience).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
