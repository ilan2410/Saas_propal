import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PropositionTemplate } from '@/types';
import { tousLesTemplatesSpEnModeDirect } from '@/lib/templates/modeDirect';
import { SpQuestionsManager } from './SpQuestionsManager';
import { SpModeClientManager } from './SpModeClientManager';
import { SpCodesPromoManager } from './SpCodesPromoManager';
import { SpLoyerManager } from './SpLoyerManager';
import { SpReferenceManager } from './SpReferenceManager';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));

function template(direct: boolean, fileConfig: Record<string, unknown> = {}, fileType = 'word') {
  return {
    id: 't1',
    nom: 'Offre test',
    file_type: fileType,
    file_config: { ...fileConfig, sp_config_mode_direct: { actif: direct } },
  } as unknown as PropositionTemplate;
}

function render(Composant: unknown, direct: boolean, fileConfig?: Record<string, unknown>, props: object = {}) {
  return renderToStaticMarkup(
    createElement(Composant as ComponentType<Record<string, unknown>>, {
      templates: [template(direct, fileConfig)],
      ...props,
    }),
  );
}

const NOTICE = 'ce template est en Mode direct';
const codesPromo = { fallbackConfig: { codes: [], mode: 'addition', masquer_saisie: false } };
const dureeParQuestion = { sp_config_loyer: { baremes: [], duree_depends_question: true } };
const reference = { sp_config_resume_ref: { partie_fixe: 'REF-', partie_variable: 'date' } };

describe.each([
  ['Questions', SpQuestionsManager, {}, {}, 'Ajouter'],
  ['Mode Client', SpModeClientManager, {}, {}, 'Activer le mode client par défaut'],
  ['Codes promo', SpCodesPromoManager, {}, codesPromo, 'Cible du code promo'],
])('écran %s', (_nom, Composant, fileConfig, props, contenu) => {
  it('est remplacé par un message en Mode direct', () => {
    const html = render(Composant, true, fileConfig, props);
    expect(html).toContain(NOTICE);
    expect(html).not.toContain(contenu);
  });

  it('reste complet hors Mode direct', () => {
    const html = render(Composant, false, fileConfig, props);
    expect(html).toContain(contenu);
    expect(html).not.toContain(NOTICE);
  });
});

describe('Calcul loyer', () => {
  it('masque la durée liée à une question en Mode direct', () => {
    const html = render(SpLoyerManager, true, dureeParQuestion);
    expect(html).not.toContain('Déterminer la durée depuis une question SP');
    expect(html).not.toContain('Sélectionner une question');
    expect(html).not.toContain('Durée de secours');
    expect(html).toContain('Formule du loyer');
  });

  it('la propose hors Mode direct', () => {
    const html = render(SpLoyerManager, false, dureeParQuestion);
    expect(html).toContain('Déterminer la durée depuis une question SP');
    expect(html).toContain('Durée de secours');
  });
});

describe('Référence', () => {
  it('masque le moment de calcul en Mode direct', () => {
    const html = render(SpReferenceManager, true, reference);
    expect(html).not.toContain('Moment du calcul');
    expect(html).toContain('Partie fixe');
  });

  it('le propose hors Mode direct', () => {
    expect(render(SpReferenceManager, false, reference)).toContain('Moment du calcul');
  });
});

describe('tousLesTemplatesSpEnModeDirect (onglet Apparence)', () => {
  it('est vrai quand tous les templates SP sont en Mode direct', () => {
    expect(tousLesTemplatesSpEnModeDirect([template(true), template(false, {}, 'pdf')])).toBe(true);
  });

  it('est faux dès qu’un template SP utilise le questionnaire', () => {
    expect(tousLesTemplatesSpEnModeDirect([template(true), template(false)])).toBe(false);
  });

  it('est faux sans aucun template SP', () => {
    expect(tousLesTemplatesSpEnModeDirect([])).toBe(false);
  });
});
