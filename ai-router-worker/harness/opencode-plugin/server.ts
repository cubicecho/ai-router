/**
 * The opencode server plugin of the `opencode` harness: a run's model call has the run's system prompt as its whole
 * system prompt, and none at all when the run has none.
 *
 * @remarks
 * opencode runs it in its own process (Bun), from this folder: the server's config names the folder under `plugins`,
 * with the run agent's id as `options.agent`. A task's `opencode.jsonc` defines that agent with the run's system prompt
 * as its `system`. An agent's `system` replaces opencode's coding-agent prompt, but opencode still adds its built-in
 * blocks (the model's identity, the date, the environment, MCP and skill instructions), and an empty `system` brings
 * the coding-agent prompt back. So on every `context` hook of a session on the run agent, this sets the system prompt
 * to the agent's `system` alone. Compaction keeps opencode's own prompt. It imports nothing: opencode loads it as is.
 */

/** A part of the system prompt opencode is about to send. */
interface SystemPart {
  type: 'text';
  text: string;
}

/** What a `context` hook is handed: the model call about to go, which it may change. */
interface ContextInput {
  agent: string;
  system: SystemPart[];
}

/** The part of opencode's plugin API this uses. */
interface PluginApi {
  options?: { agent?: unknown };
  agent: { get(input: { agentID: string }): Promise<{ data?: { system?: unknown } }> };
  session: { hook(name: 'context', hook: (input: ContextInput) => Promise<void>): Promise<unknown> };
}

export default {
  id: 'cubic-router.system',
  setup: async (api: PluginApi): Promise<void> => {
    const runAgent = api.options?.agent;
    if (typeof runAgent !== 'string') {
      throw new Error('the cubic-router.system plugin needs options.agent');
    }
    await api.session.hook('context', async (input) => {
      if (input.agent !== runAgent) {
        return;
      }
      const agent = await api.agent.get({ agentID: runAgent });
      const system = agent.data?.system;
      const parts: SystemPart[] = typeof system === 'string' && system !== '' ? [{ type: 'text', text: system }] : [];
      input.system.splice(0, input.system.length, ...parts);
    });
  },
};
