import { describe, expect, it } from 'vitest';
import { modelOptionsOf } from '../../web/agents/model-options.ts';

describe("the agent editor's Model field", () => {
  it('offers each model by the ref an agent names it with, under its provider or pool', () => {
    const options = modelOptionsOf([
      { ref: 'fast', id: 'fast', provider: 'fast', available: true },
      { ref: 'ollama/qwen3:8b', id: 'qwen3:8b', provider: 'ollama', available: true },
      { ref: 'openai/gpt-5', id: 'gpt-5', provider: 'openai', available: true },
    ]);
    expect(options.map((option) => ('value' in option ? [option.value, option.label, option.group] : option))).toEqual([
      ['fast', 'fast', 'fast'],
      ['ollama/qwen3:8b', 'qwen3:8b', 'ollama'],
      ['openai/gpt-5', 'gpt-5', 'openai'],
    ]);
  });

  it('keeps a model no worker can take a run on now, saying why', () => {
    const [option] = modelOptionsOf([{ ref: 'box/llama', id: 'llama', provider: 'box', available: false }]);
    expect(option).toMatchObject({ value: 'box/llama', hint: expect.stringContaining('No worker') });
  });

  it('says nothing about a model a worker can take a run on now', () => {
    const [option] = modelOptionsOf([{ ref: 'box/llama', id: 'llama', provider: 'box', available: true }]);
    expect(option).toMatchObject({ hint: undefined });
  });
});
