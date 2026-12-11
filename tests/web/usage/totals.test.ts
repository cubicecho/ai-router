import { usageByModel, usageOfWorkspace } from '../../../web/usage/totals.ts';

const counts = { requests: 1, inputTokens: 10, outputTokens: 2 };
const REPORT = [
  { ...counts, providerName: 'ollama', model: 'qwen3', workspaceId: 'w1' },
  { ...counts, providerName: 'ollama', model: 'qwen3', workspaceId: null },
  { ...counts, providerName: 'lab', model: 'llama3', workspaceId: 'w1' },
  { ...counts, providerName: 'ollama', model: 'qwen3', workspaceId: 'w2' },
];

describe('the usage cards’ totals', () => {
  it('adds a report up per provider and model, by provider name then model', () => {
    expect(usageByModel(REPORT)).toEqual([
      { providerName: 'lab', model: 'llama3', requests: 1, inputTokens: 10, outputTokens: 2 },
      { providerName: 'ollama', model: 'qwen3', requests: 3, inputTokens: 30, outputTokens: 6 },
    ]);
  });

  it("adds up one workspace's part", () => {
    expect(usageOfWorkspace(REPORT, 'w1')).toEqual({ requests: 2, inputTokens: 20, outputTokens: 4 });
  });

  it('is all zeros for a workspace with nothing counted', () => {
    expect(usageOfWorkspace(REPORT, 'w9')).toEqual({ requests: 0, inputTokens: 0, outputTokens: 0 });
  });
});
