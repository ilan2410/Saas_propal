import { describe, expect, it, vi } from 'vitest';
import {
  SEPA_RUM_MAX_LENGTH,
  extractExistingPropositionSepaRum,
  formatSepaRumPreview,
  generateSepaRumCandidate,
  isValidSepaRum,
  normalizeSepaRumConfig,
  resolveOrGeneratePropositionSepaRum,
  sanitizeSepaRumPrefix,
} from './sepaRum';

describe('sepaRum — normalisation et génération', () => {
  it('nettoie la partie fixe aux caractères SEPA autorisés et supprime les accents', () => {
    expect(sanitizeSepaRumPrefix('éà Télécom & Co 2026 / ')).toBe('EA-TELECOM--CO-2026-');
    expect(sanitizeSepaRumPrefix('A'.repeat(30)).length).toBe(20);
  });

  it('génère par défaut un RUM aléatoire valide préfixé par RUM-', () => {
    const rum = generateSepaRumCandidate();
    expect(rum).toMatch(/^RUM-\d{10}$/);
    expect(isValidSepaRum(rum)).toBe(true);
  });

  it('génère un RUM avec partie fixe + caractères alphanumériques aléatoires', () => {
    const rum = generateSepaRumCandidate({
      mode: 'prefix_random',
      partie_fixe: 'SEPA-ACME-',
      longueur_numero: 8,
      charset_aleatoire: 'alphanumeric',
    });
    expect(rum).toMatch(/^SEPA-ACME-[2-9A-HJ-NP-Z]{8}$/);
    expect(rum.length).toBeLessThanOrEqual(SEPA_RUM_MAX_LENGTH);
  });

  it('génère un RUM séquentiel avec zéros initiaux en mode prefix_sequential', () => {
    const rum = generateSepaRumCandidate(
      {
        mode: 'prefix_sequential',
        partie_fixe: 'MANDAT-',
        longueur_numero: 5,
        prochain_numero: 42,
      },
      42,
    );
    expect(rum).toBe('MANDAT-00042');
  });

  it('ne dépasse jamais la limite SEPA de 35 caractères', () => {
    const cfg = normalizeSepaRumConfig({
      mode: 'prefix_random',
      partie_fixe: 'ENTREPRISE-TRES-LONGUE-2026-',
      longueur_numero: 25,
    });
    const rum = generateSepaRumCandidate(cfg);
    expect(rum.length).toBeLessThanOrEqual(SEPA_RUM_MAX_LENGTH);
    expect(isValidSepaRum(rum)).toBe(true);
  });

  it('fournit un aperçu déterministe pour chaque mode', () => {
    expect(formatSepaRumPreview({ mode: 'random', longueur_numero: 8 })).toBe('RUM-48291038');
    expect(
      formatSepaRumPreview({
        mode: 'prefix_random',
        partie_fixe: 'SEPA-',
        longueur_numero: 6,
        charset_aleatoire: 'alphanumeric',
      }),
    ).toBe('SEPA-8F4K92');
    expect(
      formatSepaRumPreview({
        mode: 'prefix_sequential',
        partie_fixe: 'MANDAT/',
        longueur_numero: 4,
        prochain_numero: 7,
      }),
    ).toBe('MANDAT/0007');
  });

  it('réutilise le RUM déjà figé sur la proposition sans régénérer', async () => {
    const fakeClient = {
      rpc: vi.fn(),
      from: vi.fn(),
    } as unknown as Parameters<typeof resolveOrGeneratePropositionSepaRum>[0];

    const proposition: Record<string, unknown> = {
      id: 'prop-1',
      sepa_rum: 'MANDAT-00012',
    };

    const result = await resolveOrGeneratePropositionSepaRum(fakeClient, 'org-1', proposition, {
      actif: true,
      mode: 'prefix_sequential',
      partie_fixe: 'MANDAT-',
    });

    expect(result).toBe('MANDAT-00012');
    expect(fakeClient.rpc).not.toHaveBeenCalled();
    expect(fakeClient.from).not.toHaveBeenCalled();
  });

  it('retourne une chaîne vide si l’option RUM SEPA est désactivée', async () => {
    const fakeClient = {
      rpc: vi.fn(),
      from: vi.fn(),
    } as unknown as Parameters<typeof resolveOrGeneratePropositionSepaRum>[0];

    const proposition: Record<string, unknown> = { id: 'prop-1' };
    const result = await resolveOrGeneratePropositionSepaRum(fakeClient, 'org-1', proposition, {
      actif: false,
      mode: 'random',
    });

    expect(result).toBe('');
    expect(fakeClient.rpc).not.toHaveBeenCalled();
    expect(fakeClient.from).not.toHaveBeenCalled();
  });

  it('n’écrit rien en base en mode previewOnly', async () => {
    const fakeClient = {
      rpc: vi.fn(),
      from: vi.fn(),
    } as unknown as Parameters<typeof resolveOrGeneratePropositionSepaRum>[0];

    const proposition: Record<string, unknown> = { id: 'prop-1' };
    const result = await resolveOrGeneratePropositionSepaRum(
      fakeClient,
      'org-1',
      proposition,
      { actif: true, mode: 'prefix_sequential', partie_fixe: 'SEPA-', longueur_numero: 5, prochain_numero: 3 },
      { previewOnly: true },
    );

    expect(result).toBe('SEPA-00003');
    expect(fakeClient.rpc).not.toHaveBeenCalled();
    expect(fakeClient.from).not.toHaveBeenCalled();
  });

  it('génère et fige le RUM sur la proposition lors de la première génération réelle', async () => {
    const eqOrg = vi.fn().mockResolvedValue({ error: null });
    const eqId = vi.fn().mockReturnValue({ eq: eqOrg });
    const update = vi.fn().mockReturnValue({ eq: eqId });
    const fakeClient = {
      rpc: vi.fn().mockResolvedValue({ data: 15, error: null }),
      from: vi.fn().mockReturnValue({ update }),
    } as unknown as Parameters<typeof resolveOrGeneratePropositionSepaRum>[0];

    const proposition: Record<string, unknown> = { id: 'prop-1' };
    const rum = await resolveOrGeneratePropositionSepaRum(fakeClient, 'org-1', proposition, {
      actif: true,
      mode: 'prefix_sequential',
      partie_fixe: 'MANDAT-',
      longueur_numero: 5,
    });

    expect(rum).toBe('MANDAT-00015');
    expect(proposition.sepa_rum).toBe('MANDAT-00015');
    expect(extractExistingPropositionSepaRum(proposition)).toBe('MANDAT-00015');
    expect(update).toHaveBeenCalledWith({ sepa_rum: 'MANDAT-00015' });
  });
});
