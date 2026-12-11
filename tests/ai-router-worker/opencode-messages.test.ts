import { RunEventKind } from '@cubicecho/agent-core';
import {
  addTokens,
  chatMessagesOf,
  formQuestion,
  runEventsOf,
  taskConfig,
} from '../../ai-router-worker/harness/opencode-messages.ts';

// What the opencode harness makes of opencode's messages and events, without the binary. The shapes are the ones
// opencode 2.4.6 served in the spike.

describe("opencode's messages as chat", () => {
  it('keeps steering, answers and finished tool calls, and leaves out the run prompt, idles and running calls', () => {
    const messages = [
      { id: 'msg_1', type: 'user', text: 'Echo hi.' },
      {
        id: 'msg_2',
        type: 'assistant',
        content: [
          {
            type: 'tool',
            id: 'call_1',
            name: 'workspace_fixture__echo',
            state: { status: 'completed', input: { text: 'hi' }, content: [{ type: 'text', text: 'stdio: hi' }] },
          },
        ],
      },
      { id: 'msg_3', type: 'user', text: 'Also this.' },
      { id: 'msg_4', type: 'assistant', content: [{ type: 'text', text: 'Done.' }] },
      {
        id: 'msg_5',
        type: 'assistant',
        content: [{ type: 'tool', id: 'call_2', name: 'question', state: { status: 'running', input: {} } }],
      },
      { id: 'msg_6', type: 'idle', outcome: 'succeeded' },
    ];
    expect(chatMessagesOf(messages, new Set(['msg_1']))).toEqual([
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'call_1', type: 'function', function: { name: 'fixture__echo', arguments: '{"text":"hi"}' } },
        ],
      },
      { role: 'tool', tool_call_id: 'call_1', content: 'stdio: hi' },
      { role: 'user', content: 'Also this.' },
      { role: 'assistant', content: 'Done.' },
    ]);
  });
});

describe("opencode's events as run events", () => {
  it('names a call when its input starts, and reports the call and its result under that name', () => {
    const names = new Map<string, string>();
    const started = { type: 'session.tool.input.started', data: { id: 'call_1', name: 'workspace_fixture__echo' } };
    expect(runEventsOf(started, names)).toEqual([]);
    const called = { type: 'session.tool.called', data: { id: 'call_1', input: { text: 'hi' } } };
    expect(runEventsOf(called, names)).toEqual([
      { kind: RunEventKind.ToolCall, id: 'call_1', name: 'fixture__echo', text: '{"text":"hi"}' },
    ]);
    const failed = { type: 'session.tool.failed', data: { id: 'call_1', error: { type: 'x', message: 'no' } } };
    expect(runEventsOf(failed, names)).toEqual([
      { kind: RunEventKind.ToolResult, id: 'call_1', name: 'fixture__echo', ok: false, text: 'no' },
    ]);
  });

  it('adds up the steps, with the cache in the prompt', () => {
    const step = { input: 10, output: 2, reasoning: 1, cache: { read: 4, write: 0 } };
    expect(addTokens(addTokens(undefined, step), step)).toEqual({
      promptTokens: 28,
      completionTokens: 6,
      totalTokens: 34,
      cachedTokens: 8,
      cacheReported: true,
    });
  });

  it("says a form's questions", () => {
    const form = { title: 'Questions', fields: [{ key: 'q0', title: 'Colour', description: 'Which colour?' }] };
    expect(formQuestion(form)).toBe('Which colour?');
    expect(formQuestion({ title: 'Sign in', fields: [] })).toBe('Sign in');
  });
});

describe("a task's opencode.jsonc", () => {
  const door = { model: 'lan/qwen3', modelsUrl: 'http://app/v1', mcpUrl: 'http://app/mcp/w/work' };

  it('names the router as the cubic-router provider, the workspace door, and the run agent with its prompt', () => {
    expect(taskConfig({ ...door, systemPrompt: 'Be brief.' }, [])).toEqual({
      default_agent: 'cubic-router',
      agents: { 'cubic-router': { mode: 'primary', system: 'Be brief.' } },
      providers: {
        'cubic-router': {
          name: 'ai-router',
          package: '@ai-sdk/openai-compatible',
          settings: { baseURL: 'http://app/v1' },
          models: { 'lan/qwen3': { name: 'lan/qwen3' } },
        },
      },
      mcp: { servers: { workspace: { type: 'remote', url: 'http://app/mcp/w/work', codemode: false } } },
    });
  });

  it('gives the run agent no system when the run has no system prompt', () => {
    expect(taskConfig({ ...door, systemPrompt: null }, [])).toMatchObject({
      agents: { 'cubic-router': { mode: 'primary' } },
    });
    expect(taskConfig({ ...door, systemPrompt: '' }, [])).not.toHaveProperty(['agents', 'cubic-router', 'system']);
    expect(taskConfig({ ...door, systemPrompt: null }, [])).not.toHaveProperty(['agents', 'cubic-router', 'system']);
  });
});
