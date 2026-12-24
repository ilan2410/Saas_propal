import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PropositionTemplate } from '@/types';
import SettingsPage from '@/components/client/SettingsPage';
import { AdminClientConfigWorkspace } from '@/components/admin/AdminClientConfigWorkspace';
import { CLIENT_CONFIG_PERMISSION_KEYS } from '@/lib/security/client-data';
import { SpReferenceManager } from './SpReferenceManager';
import { SpProduitPreferencesManager } from './SpProduitPreferencesManager';
import { SpDiscountRulesManager } from './SpDiscountRulesManager';
import { SpLoyerManager } from './SpLoyerManager';
import { SpResiliationManager } from './SpResiliationManager';

const navigation = vi.hoisted(() => ({ tab: 'sp-questions' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
  useSearchParams: () => new URLSearchParams({ tab: navigation.tab }),
}));

function template(id: string, direct: boolean) {
  return {
    id,
    nom: `Offre ${id}`,
    file_type: 'word',
    file_config: { sp_config_mode_direct: { actif: direct } },
  } as unknown as PropositionTemplate;
}

const SANS_QUESTIONS = [template('a', true), template('b', true)];
const AVEC_QUESTIONS = [template('a', true), template('b', false)];

function render(Composant: unknown, props: Record<string, unknown>) {
  return renderToStaticMarkup(createElement(Composant as ComponentType<Record<string, unknown>>, props));
}

const boutons = (html: string) =>
  [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').trim());

const organization = { id: 'o1', nom: 'Test', secteur: 'bureautique', preferences: {} };
const permissions = Object.fromEntries(CLIENT_CONFIG_PERMISSION_KEYS.map((k) => [k, true]));

function pageClient(templates: PropositionTemplate[], tab: string) {
  navigation.tab = tab;
  return render(SettingsPage, {
    organization,
    userEmail: 'a@b.fr',
    transactions: [],
    propositions: [],
    templates,
    propositionsCount: 0,
    storageUsage: null,
    oldestProposition: null,
    billingStats: { totalSpent: 0, transactionCount: 0 },
    role: 'owner',
    clientConfigPermissions: permissions,
  });
}

const pageAdmin = (templates: PropositionTemplate[]) =>
  render(AdminClientConfigWorkspace, { organization, templates });

const ONGLETS_QUESTIONS = ['Questions', 'Objectifs', 'Mode Client', 'Apparence'];

describe.each([
  ['client', (t: PropositionTemplate[]) => pageClient(t, 'sp-questions')],
  ['admin', pageAdmin],
])('onglets SP côté %s', (_cote, page) => {
  it('masque les onglets 100 % questions quand aucun template ne les utilise', () => {
    const libelles = boutons(page(SANS_QUESTIONS));
    for (const onglet of ONGLETS_QUESTIONS) expect(libelles).not.toContain(onglet);
    expect(libelles).toContain('Mode direct');
    expect(libelles).toContain('Référence');
  });

  it('ouvre alors le Mode direct', () => {
    expect(page(SANS_QUESTIONS)).toContain('Template configuré');
  });

  it('les garde dès qu’un template utilise le questionnaire', () => {
    const libelles = boutons(page(AVEC_QUESTIONS));
    for (const onglet of ONGLETS_QUESTIONS) expect(libelles).toContain(onglet);
  });
});

describe('onglet Remises côté client', () => {
  it('masque Codes promo sans template lié aux questions', () => {
    const html = pageClient(SANS_QUESTIONS, 'sp-remises');
    expect(boutons(html)).not.toContain('Codes promo');
    expect(boutons(html)).toContain('Remises opérateurs');
    expect(html).not.toMatch(/questionnaire/i);
  });

  it('le garde sinon', () => {
    expect(boutons(pageClient(AVEC_QUESTIONS, 'sp-remises'))).toContain('Codes promo');
  });
});

describe.each([
  ['Référence', SpReferenceManager, {}],
  ['Préférences produits', SpProduitPreferencesManager, {}],
  ['Remises opérateurs', SpDiscountRulesManager, { fallbackRules: [] }],
])('textes de l’écran %s', (_nom, Composant, props) => {
  it('ne parlent plus de questions quand aucun template n’y est lié', () => {
    const html = render(Composant, { templates: SANS_QUESTIONS, ...props });
    expect(html).not.toMatch(/question|popup|réponse/i);
  });

  it('restent inchangés sinon', () => {
    const html = render(Composant, { templates: AVEC_QUESTIONS, ...props });
    expect(html).toMatch(/questionnaire/i);
  });
});

describe('onglet Calculs', () => {
  it('ne parle plus de questions quand aucun template n’y est lié', () => {
    const html = pageClient(SANS_QUESTIONS, 'sp-calculs');
    expect(html.replace(/<[^>]+>/g, ' ')).not.toMatch(/question/i);
  });

  it('reste inchangé sinon', () => {
    expect(pageClient(AVEC_QUESTIONS, 'sp-calculs')).toContain('pendant le questionnaire SP');
  });

  it.each([
    ['Calcul loyer', SpLoyerManager],
    ['Indemnité de résiliation', SpResiliationManager],
  ])('écran %s : aucune mention de question sans template lié', (_nom, Composant) => {
    expect(render(Composant, { templates: SANS_QUESTIONS })).not.toMatch(/question/i);
    expect(render(Composant, { templates: AVEC_QUESTIONS })).toMatch(/question/i);
  });
});
