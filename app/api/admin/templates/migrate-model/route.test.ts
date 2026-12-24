import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  rows: [] as { id: string; claude_model: string | null }[],
  updates: [] as { values: unknown; ids: string[] }[],
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { app_metadata: { role: 'admin' } } } }) },
  }),
  createServiceClient: () => ({
    from: () => ({
      select: () => ({ order: () => ({ range: async () => ({ data: state.rows, error: null }) }) }),
      update: (values: unknown) => ({
        in: (_column: string, ids: string[]) => ({
          select: async () => {
            state.updates.push({ values, ids });
            return { data: ids.map((id) => ({ id })), error: null };
          },
        }),
      }),
    }),
  }),
}));

import { GET, POST } from './route';

const url = 'http://localhost/api/admin/templates/migrate-model';
const preview = async (query = '') => (await GET(new NextRequest(`${url}${query}`))).json();
const apply = async (body: object) =>
  (await POST(new NextRequest(url, { method: 'POST', body: JSON.stringify({ confirm: true, ...body }) }))).json();

describe('bascule des templates vers un modèle', () => {
  beforeEach(() => {
    state.updates = [];
    state.rows = [
      { id: 'ancien', claude_model: 'claude-sonnet-5-5' },
      { id: 'vide', claude_model: null },
      { id: 'deepseek', claude_model: 'deepseek-flash' },
      { id: 'a-jour', claude_model: 'claude-sonnet-5-6' },
    ];
  });

  it('conserve les templates DeepSeek par défaut', async () => {
    expect(await preview()).toMatchObject({ total: 2, deepSeekConserves: 1 });
    expect(await apply({})).toMatchObject({ modifies: 2 });
    expect(state.updates).toEqual([{ values: { claude_model: 'claude-sonnet-5-6' }, ids: ['ancien', 'vide'] }]);
  });

  it('les bascule sur demande explicite', async () => {
    expect(await preview('?includeDeepSeek=true')).toMatchObject({ total: 3, deepSeekConserves: 0 });
    expect(await apply({ includeDeepSeek: true })).toMatchObject({ modifies: 3 });
    expect(state.updates[0].ids).toEqual(['ancien', 'vide', 'deepseek']);
  });
});
