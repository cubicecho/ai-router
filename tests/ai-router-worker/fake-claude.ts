/**
 * A stand-in for Claude Code's terminal UI, enough to drive the `claude` harness without the real thing.
 *
 * @remarks
 * It records its arguments to `claude-args.jsonl` in its working folder, asks whether to trust a folder it hasn't seen,
 * runs the hooks `--settings` installs, takes bracketed pastes followed by Enter as prompts, and writes a transcript
 * shaped like Claude Code's. A prompt decides what it does:
 *
 * - one with "hold" in it does nothing more, until the next prompt;
 * - one with "permission" in it sends a permission_prompt Notification and waits;
 * - any other calls the workspace's `search` tool, answers `Done: <prompt>`, and stops.
 *
 * Keys outside a paste are printed as `KEYS:<json>`, and a resize as `SIZE:<cols>x<rows>`.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PASTE_START = '\x1b[200~';
const PASTE_END = '\x1b[201~';
const ENTER = '\r';

const args = process.argv.slice(2);
const cwd = process.cwd();
appendFileSync(join(cwd, 'claude-args.jsonl'), `${JSON.stringify(args)}\n`);

/**
 * Reads a flag's value.
 *
 * @param flag - The flag.
 * @returns The word after it, or undefined.
 */
function flag(flag: string): string | undefined {
  const at = args.indexOf(flag);
  return at === -1 ? undefined : args[at + 1];
}

const settings = JSON.parse(flag('--settings') ?? '{}') as {
  hooks?: Record<string, { hooks: { command: string }[] }[]>;
};
const sessionId = flag('--session-id') ?? flag('--resume') ?? 'no-session';
const transcriptPath = join(cwd, `${sessionId}.jsonl`);
let turn = 0;

/**
 * Runs the hooks of one event, as Claude Code does: each command in a shell, with the input on stdin.
 *
 * @param event - The event.
 * @param fields - The event's own fields.
 * @returns Resolves once every command has exited.
 */
async function hook(event: string, fields: object = {}): Promise<void> {
  const input = JSON.stringify({
    hook_event_name: event,
    session_id: sessionId,
    transcript_path: transcriptPath,
    cwd,
    ...fields,
  });
  for (const group of settings.hooks?.[event] ?? []) {
    for (const { command } of group.hooks) {
      await new Promise<void>((resolve) => {
        const child = spawn('sh', ['-c', command], { stdio: ['pipe', 'ignore', 'inherit'] });
        child.on('exit', () => resolve());
        child.stdin.end(input);
      });
    }
  }
}

/**
 * Adds a line to the transcript.
 *
 * @param line - The line.
 */
function record(line: object): void {
  appendFileSync(transcriptPath, `${JSON.stringify({ sessionId, ...line })}\n`);
}

/**
 * Answers one prompt.
 *
 * @param prompt - What was pasted.
 */
async function answer(prompt: string): Promise<void> {
  process.stdout.write(`PROMPT:${prompt}\r\n`);
  record({ type: 'user', message: { role: 'user', content: prompt } });
  await hook('UserPromptSubmit', { prompt });
  if (prompt.includes('hold')) {
    return;
  }
  if (prompt.includes('permission')) {
    await hook('Notification', {
      notification_type: 'permission_prompt',
      message: 'Claude needs your permission to use Bash',
    });
    return;
  }
  turn += 1;
  const callId = `toolu_${turn}`;
  record({
    type: 'assistant',
    message: {
      id: `msg_${turn}a`,
      role: 'assistant',
      content: [{ type: 'text', text: 'Working on it.' }],
      usage: { input_tokens: 10, output_tokens: 5 },
    },
  });
  record({
    type: 'assistant',
    message: {
      id: `msg_${turn}a`,
      role: 'assistant',
      content: [{ type: 'tool_use', id: callId, name: 'mcp__ai-router__search', input: { q: prompt } }],
      usage: { input_tokens: 10, output_tokens: 5 },
    },
  });
  await hook('PreToolUse', { tool_name: 'mcp__ai-router__search', tool_input: { q: prompt }, tool_use_id: callId });
  record({
    type: 'user',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: callId, content: 'found it' }] },
  });
  await hook('PostToolUse', { tool_name: 'mcp__ai-router__search', tool_use_id: callId, tool_response: 'found it' });
  const done = `Done: ${prompt}`;
  record({
    type: 'assistant',
    message: {
      id: `msg_${turn}b`,
      role: 'assistant',
      content: [{ type: 'text', text: done }],
      usage: { input_tokens: 20, output_tokens: 7, cache_read_input_tokens: 100 },
    },
  });
  await hook('Stop', { stop_hook_active: false, last_assistant_message: done });
}

/** Takes input: pastes, Enter, and loose keys. */
function listen(): void {
  let buffered = '';
  let pasted: string | undefined;
  let answering = Promise.resolve();
  process.stdin.setRawMode(true);
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk: string) => {
    buffered += chunk;
    for (;;) {
      if (buffered.startsWith(PASTE_START)) {
        const end = buffered.indexOf(PASTE_END);
        if (end === -1) {
          return;
        }
        pasted = buffered.slice(PASTE_START.length, end);
        buffered = buffered.slice(end + PASTE_END.length);
      } else if (buffered.startsWith(ENTER) && pasted !== undefined) {
        const prompt = pasted;
        pasted = undefined;
        buffered = buffered.slice(ENTER.length);
        answering = answering.then(() => answer(prompt));
      } else if (buffered !== '') {
        const next = buffered.indexOf(PASTE_START, 1);
        const keys = next === -1 ? buffered : buffered.slice(0, next);
        buffered = buffered.slice(keys.length);
        process.stdout.write(`KEYS:${JSON.stringify(keys)}\r\n`);
      } else {
        return;
      }
    }
  });
}

process.stdout.on('resize', () => process.stdout.write(`SIZE:${process.stdout.columns}x${process.stdout.rows}\r\n`));
process.stdout.write('\x1b[1mFake Claude Code\x1b[0m\r\n');

const trustFile = join(cwd, '.trusted');
if (existsSync(trustFile)) {
  await hook('SessionStart', { source: flag('--resume') === undefined ? 'startup' : 'resume' });
  listen();
} else {
  process.stdin.setRawMode(true);
  process.stdout.write('Do you trust the files in this folder?\r\n');
  process.stdin.once('data', async (key) => {
    if (String(key) !== ENTER) {
      process.exit(1);
    }
    writeFileSync(trustFile, '');
    await hook('SessionStart', { source: 'startup' });
    listen();
  });
}
