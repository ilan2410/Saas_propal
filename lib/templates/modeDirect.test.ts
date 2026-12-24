import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { avecModeDirectParDefaut, conserverModeDirect } from './modeDirect';
import { POST as creerClient } from '@/app/api/templates/create/route';
import { POST as creerAdmin } from '@/app/api/admin/templates/create/route';
import { POST as dupliquer } from '@/app/api/templates/[id]/duplicate/route';

const state = vi.hoisted(() => ({
  source: {} as Record<string, unknown>,
  questions: [] as Array<Record<string, unknown>>,
  inserted: null as { file_config?: Record<string, unknown> } | null,
}));

const base = vi.hoisted(() => () => ({
  from: (table: string) => {
    let insertion = false;
    const lecture = () => {
      if (table === 'organizations') return { secteur: 'telephonie', sp_questions: state.questions, preferences: {} };
      if (table === 'proposition_templates') return insertion ? { id: 'nouveau', ...state.inserted } : state.source;
      return null;
    };
    const query = {
      select: () => query,
      eq: () => query,
      in: () => query,
      update: () => query,
      insert: (data: { file_config?: Record<string, unknown> }) => { insertion = true; state.inserted = data; return query; },
      single: async () => ({ data: lecture(), error: null }),
      maybeSingle: async () => ({ data: lecture(), error: null }),
      then: (resolve: (value: unknown) => void) => resolve({ data: null, error: null }),
    };
    return query;
  },
}));

vi.mock('@/lib/auth/org-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/org-context')>()),
  resolveOrgContext: async () => ({ organizationId: 'org-a', role: 'owner', secteur: null, permissions: { manage_templates: true } }),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u', app_metadata: { role: 'admin' } } } }) } }),
  createServiceClient: () => base(),
}));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => base() }));
vi.mock('@/lib/templates/sub-template-server', () => ({ duplicateSubTemplates: async () => {} }));

const DIRECT = { actif: true, mode_remises_operateur: 'manuel' };

beforeEach(() => {
  state.inserted = null;
  state.questions = [];
  state.source = {};
});

function requete(body: Record<string, unknown>) {
  return new NextRequest('https://app.test/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe.each([
  ['client', creerClient, {}],
  ['admin', creerAdmin, { organization_id: 'org-a' }],
])('création d’un template côté %s', (_cote, creer, extra) => {
  it('active le Mode direct par défaut', async () => {
    const reponse = await creer(requete({ nom: 'Modèle', file_type: 'word', ...extra }));
    expect(reponse.status).toBe(200);
    expect(state.inserted?.file_config?.sp_config_mode_direct).toEqual(DIRECT);
  });

  it('respecte un choix explicite', async () => {
    await creer(requete({ nom: 'Modèle', file_type: 'word', file_config: { sp_config_mode_direct: { actif: false } }, ...extra }));
    expect(state.inserted?.file_config?.sp_config_mode_direct).toEqual({ actif: false });
  });
});

describe('duplication', () => {
  async function copier(fileConfig: Record<string, unknown>, questions: Array<Record<string, unknown>> = []) {
    state.source = { id: 'src', nom: 'Source', secteur: 'telephonie', file_type: 'word', file_config: fileConfig };
    state.questions = questions;
    const reponse = await dupliquer(requete({ options: ['questions'] }), { params: Promise.resolve({ id: 'src' }) });
    expect(reponse.status).toBe(200);
    return state.inserted?.file_config?.sp_config_mode_direct;
  }

  it('garde le questionnaire quand des questions sont copiées', async () => {
    expect(await copier({}, [{ id: 'q1', template_id: 'src' }])).toBeUndefined();
  });

  it('active le Mode direct quand aucune question n’est copiée', async () => {
    expect(await copier({})).toEqual(DIRECT);
  });

  it('reprend le réglage d’une source en Mode direct', async () => {
    const reglage = { actif: true, mode_remises_operateur: 'automatique' };
    expect(await copier({ sp_config_mode_direct: reglage }, [{ id: 'q1', template_id: 'src' }])).toEqual(reglage);
  });
});

describe('réglages de template', () => {
  it('ajoute le Mode direct sans toucher au reste', () => {
    expect(avecModeDirectParDefaut({ feuilleCiblee: 'A' })).toEqual({ feuilleCiblee: 'A', sp_config_mode_direct: DIRECT });
  });

  it('conserve le Mode direct quand une modification vide la configuration', () => {
    expect(conserverModeDirect({}, { sp_config_mode_direct: DIRECT })).toEqual({ sp_config_mode_direct: DIRECT });
  });

  it('laisse désactiver le Mode direct', () => {
    expect(conserverModeDirect({ sp_config_mode_direct: { actif: false } }, { sp_config_mode_direct: DIRECT }))
      .toEqual({ sp_config_mode_direct: { actif: false } });
  });

  it('n’ajoute rien à un ancien template sans réglage', () => {
    expect(conserverModeDirect({ a: 1 }, { b: 2 })).toEqual({ a: 1 });
  });
});
