import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  stopReason: null as string | null,
  parsed: null as unknown,
  failure: null as Error | null,
}));

// Reproduit le SDK : les événements précèdent la résolution (ou l'échec) de finalMessage.
vi.mock('@anthropic-ai/sdk', () => ({ default: class {
  messages = {
    stream: () => {
      let listener: (event: unknown, snapshot: unknown) => void = () => {};
      return {
        on(_name: string, fn: typeof listener) { listener = fn; },
        async finalMessage() {
          const message = {
            stop_reason: state.stopReason,
            usage: { input_tokens: 100, output_tokens: 40 },
            parsed_output: state.parsed,
          };
          listener({}, message);
          if (state.failure) throw state.failure;
          return message;
        },
      };
    },
  };
} }));

import { structureSaAnalysis } from './claude';
import { usageFromError } from './claude-errors';

const call = () => structureSaAnalysis({
  report: {} as never,
  canonical: {} as never,
  active_fields: [],
  claude_model: 'claude-sonnet-5-6',
});

describe('réponse structurée inexploitable', () => {
  beforeEach(() => {
    state.stopReason = null;
    state.parsed = null;
    state.failure = null;
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('conserve le coût quand le JSON est illisible', async () => {
    state.stopReason = 'schema_enforcement_failed';
    state.failure = new Error('Failed to parse structured output');
    const error = await call().catch((e: unknown) => e);
    expect(usageFromError(error)).toMatchObject({ model: 'claude-sonnet-5-6', inputTokens: 100, outputTokens: 40 });
  });

  it('refuse un résultat marqué hors schéma même lisible', async () => {
    state.stopReason = 'schema_enforcement_failed';
    state.parsed = {};
    const error = await call().catch((e: unknown) => e);
    expect(usageFromError(error)).toMatchObject({ outputTokens: 40 });
  });

  it("laisse passer l'erreur d'origine si la réponse n'est pas terminée", async () => {
    state.failure = new Error('connexion coupée');
    await expect(call()).rejects.toBe(state.failure);
  });
});
