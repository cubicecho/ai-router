import type { Tool } from '@cubicecho/mcp-host';
import { searchTools } from '../../server/tools/tool-search.ts';

/**
 * A tool with the given name and description, and parameters by name.
 *
 * @param name - Its name.
 * @param description - Its description.
 * @param parameters - Its parameters' names.
 * @returns The tool.
 */
function tool(name: string, description: string, ...parameters: string[]): Tool {
  return {
    name,
    description,
    inputSchema: { type: 'object', properties: Object.fromEntries(parameters.map((p) => [p, { type: 'string' }])) },
  };
}

const TOOLS = [
  tool('ops__set_flag_rollout', 'Set the share of users who get a feature flag in one environment.', 'flag', 'percent'),
  tool('growth__set_experiment_split', 'Set how an A/B experiment’s traffic is split.', 'experiment'),
  tool('billing__refund_invoice', 'Refund part or all of a paid invoice.', 'invoice_id', 'amount_cents'),
  tool('billing__void_invoice', 'Void an unpaid invoice.', 'invoice_id'),
];

describe('searchTools', () => {
  it('matches the words a tool name is made of, and words a query word begins', () => {
    const [byPart] = searchTools([tool('ops__setFlagRollout', 'Changes a share.')], 'rollout', 5);
    const [byPrefix] = searchTools(TOOLS, 'refunds', 5);
    expect(byPart?.tool.name).toBe('ops__setFlagRollout');
    expect(byPrefix?.tool.name).toBe('billing__refund_invoice');
  });

  it('forgives a typo in a longer word', () => {
    const [best] = searchTools(TOOLS, 'experimnet', 5);
    expect(best?.tool.name).toBe('growth__set_experiment_split');
  });

  it('ranks the tool a request is about first', () => {
    const [best] = searchTools(TOOLS, 'Turn the new-checkout feature flag on for a quarter of users', 5);
    expect(best?.tool.name).toBe('ops__set_flag_rollout');
  });

  it('puts the closer of two near tools first, and answers only tools that share a word', () => {
    const matches = searchTools(TOOLS, 'refund $12.50 on an invoice', 5);
    expect(matches.map(({ tool: { name } }) => name)).toEqual(['billing__refund_invoice', 'billing__void_invoice']);
    expect(matches[0]?.score).toBeGreaterThan(matches[1]?.score ?? 0);
  });

  it('answers nothing for a query with no words, and keeps to the limit', () => {
    expect(searchTools(TOOLS, '?!', 5)).toEqual([]);
    expect(searchTools(TOOLS, 'set invoice', 1)).toHaveLength(1);
  });
});
