/**
 * The command every Claude Code hook of a `claude` run runs: it posts the hook's input to the worker and exits.
 *
 * @remarks
 * Claude Code writes the hook's input, JSON, to stdin. The worker gives the address to post it to in
 * `AI_ROUTER_HOOK_URL`, an environment variable of the terminal Claude Code runs in, which its hooks inherit. The
 * script always exits 0 with nothing on stdout, so it never blocks or changes what Claude Code does: a hook the worker
 * missed only delays the run until the next one.
 */

/** The environment variable that holds the worker's address for this run's hooks. */
const HOOK_URL_VARIABLE = 'AI_ROUTER_HOOK_URL';
/** How long the post may take before the script gives up on it. */
const POST_TIMEOUT_MS = 5_000;

const url = process.env[HOOK_URL_VARIABLE];
let input = '';
for await (const chunk of process.stdin) {
  input += String(chunk);
}
if (url !== undefined && url !== '') {
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: input,
      signal: AbortSignal.timeout(POST_TIMEOUT_MS),
    });
  } catch (error) {
    process.stderr.write(`ai-router hook: could not reach the worker: ${String(error)}\n`);
  }
}
process.exit(0);

export {};
