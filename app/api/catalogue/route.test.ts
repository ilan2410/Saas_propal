import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from './route';

const state = vi.hoisted(() => ({
  secteur: 'mixte',
  admin: false,
  headers: new Headers(),
  queries: [] as Array<{ table: string; filters: Record<string, unknown> }>,
}));

vi.mock('next/headers', () => ({ headers: async () => state.headers }));

vi.mock('@/lib/supabase/server', () => {
  function from(table: string) {
    const filters: Record<string, unknown> = {};
    const data = () => {
      state.queries.push({ table, filters: { ...filters } });
      if (table === 'organizations') {
        const exists = filters.id === 'org-a' || filters.id === 'org-client';
        return { data: exists ? { id: filters.id, secteur: state.secteur } : null, error: null };
      }
      if (table === 'proposition_templates') {
        const matches = (filters.id === 'tpl-b' && filters.organization_id === 'org-a') ||
          (filters.id === 'tpl-client' && filters.organization_id === 'org-client');
        return { data: matches ? { secteur: 'bureautique' } : null, error: null };
      }
      const product = filters.organization_id === 'org-client'
        ? 'copieur-client'
        : filters.secteur_catalogue === 'bureautique' ? 'copieur' : 'telephone';
      return { data: [{ id: product }], error: null };
    };
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { filters[key] = value; return query; },
      order: () => query,
      single: async () => data(),
      maybeSingle: async () => data(),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(data()).then(resolve),
    };
    return query;
  }
  return {
    createClient: async () => ({
      auth: { getUser: async () => ({ data: { user: {
        id: 'org-a',
        app_metadata: { role: state.admin ? 'admin' : 'client' },
      } } }) },
      from,
    }),
    createServiceClient: () => ({ from }),
  };
});

beforeEach(() => {
  state.secteur = 'mixte';
  state.admin = false;
  state.headers = new Headers();
  state.queries.length = 0;
});

function request(query = '', headers?: HeadersInit) {
  state.headers = new Headers(headers);
  return GET(new NextRequest(`https://app.test/api/catalogue${query}`, { headers: state.headers }));
}

describe('catalogue par activité', () => {
  it('garde les produits téléphoniques lors du passage à mixte', async () => {
    expect((await (await request()).json()).produits).toEqual([{ id: 'telephone' }]);
    expect(state.queries.at(-1)?.filters).toMatchObject({ organization_id: 'org-a', secteur_catalogue: 'telephonie' });
  });

  it('utilise le secteur du template pour les questions SP', async () => {
    expect((await (await request('?template_id=tpl-b')).json()).produits).toEqual([{ id: 'copieur' }]);
    expect(state.queries.at(-1)?.filters).toMatchObject({ organization_id: 'org-a', secteur_catalogue: 'bureautique' });
  });

  it('charge le catalogue du client et le secteur de son modèle depuis l’administration', async () => {
    state.admin = true;
    const response = await request('?template_id=tpl-client', { 'x-admin-org-id': 'org-client' });
    expect(response.status).toBe(200);
    expect((await response.json()).produits).toEqual([{ id: 'copieur-client' }]);
    expect(state.queries.at(-1)?.filters).toMatchObject({ organization_id: 'org-client', secteur_catalogue: 'bureautique' });
    expect((await request('?template_id=tpl-b', { 'x-admin-org-id': 'org-client' })).status).toBe(400);
  });

  it('refuse un client introuvable sans renvoyer le catalogue du compte admin', async () => {
    state.admin = true;
    expect((await request('', { 'x-admin-org-id': 'org-inconnue' })).status).toBe(404);
    expect(state.queries.some((query) => query.table === 'catalogues_produits')).toBe(false);
  });

  it('refuse la sélection explicite d’un autre client par un compte non administrateur', async () => {
    expect((await request('?template_id=tpl-client', { 'x-admin-org-id': 'org-client' })).status).toBe(403);
    expect(state.queries).toEqual([]);
  });

  it('rejette un template d’une autre organisation et les secteurs interdits', async () => {
    expect((await request('?template_id=tpl-other')).status).toBe(400);
    state.secteur = 'telephonie';
    expect((await request('?secteur=bureautique')).status).toBe(400);
    expect(state.queries.some((query) => query.table === 'catalogues_produits')).toBe(false);
  });
});
