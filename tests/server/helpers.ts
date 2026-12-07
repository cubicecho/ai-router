import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Express } from 'express';
import { type Config, readConfig } from '../../server/config.ts';
import { UPSTREAM_IDS } from '../../server/upstreams.ts';
import { MediaType } from '../../server/vocabulary.ts';

/** A running app, and how to reach it. */
export interface Served {
  /** The app's origin, such as `http://127.0.0.1:41234`. */
  url: string;
  close: () => Promise<void>;
}

/**
 * Listens on a free port.
 *
 * @param app - The app.
 * @returns Its address and a way to stop it.
 */
export async function serve(app: Express): Promise<Served> {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

/** A session secret long enough for the config to take. */
export const TEST_SECRET = 'a'.repeat(64);

/**
 * A configuration for a test, over env values.
 *
 * @param env - Variables beside the defaults: a trusted network and all three upstreams set.
 * @returns The configuration.
 */
export function testConfig(env: NodeJS.ProcessEnv = {}): Config {
  return readConfig({
    SECURE_LOCAL_NET: '1',
    AGENT_ROUTER_URL: 'http://agents.test',
    AGENT_ROUTER_ADMIN_TOKEN: 'agent-token',
    LLM_ROUTER_URL: 'http://models.test',
    MCP_ROUTER_URL: 'http://tools.test',
    MCP_ROUTER_API_KEY: 'mcp-key',
    ...env,
  });
}

/** The directories {@link operationDir} has made, for {@link removeOperationDirs}. */
const operationDirs: string[] = [];

/**
 * Writes operation files into a fresh directory laid out like `web/graphql`, with a folder for every upstream.
 *
 * @param files - Each file's path under it, such as `agent-router/agents.graphql`, and its text.
 * @returns The directory.
 */
export async function operationDir(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'ai-router-ops-'));
  for (const id of UPSTREAM_IDS) {
    await mkdir(join(root, id));
  }
  for (const [file, text] of Object.entries(files)) {
    await mkdir(join(root, file, '..'), { recursive: true });
    await writeFile(join(root, file), text);
  }
  operationDirs.push(root);
  return root;
}

/** Removes every directory {@link operationDir} has made: run after each test that makes one. */
export async function removeOperationDirs(): Promise<void> {
  const dirs = operationDirs.splice(0);
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
}

/**
 * A JSON answer, as an upstream or a provider sends one.
 *
 * @param body - What it holds.
 * @param [init] - Its status, where the test sets one.
 * @returns The answer.
 */
export function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), { ...init, headers: { 'content-type': MediaType.Json } });
}

/** One request a fake upstream received. */
export interface SentRequest {
  url: string;
  headers: Record<string, string>;
  body: unknown;
  /** The signal the request was sent with, which a fake answer may honour. */
  signal: AbortSignal | null;
}

/** A fake upstream fetch, and what reached it. */
export interface FakeUpstreams {
  fetch: typeof globalThis.fetch;
  /** Every request, in the order they came. */
  sent: SentRequest[];
}

/**
 * A `fetch` standing in for the upstreams, recording what reaches them.
 *
 * @param answer - What each request is answered with.
 * @returns The fetch and what it was sent.
 */
export function fakeUpstreams(answer: (request: SentRequest) => Response | Promise<Response>): FakeUpstreams {
  const sent: SentRequest[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    const request = { url: String(input), headers, body, signal: init?.signal ?? null };
    sent.push(request);
    return answer(request);
  };
  return { fetch, sent };
}

/** An answer's body, as the tests read it: a refusal's first error, or whatever else it holds. */
export interface AnswerBody {
  errors: { message: string; extensions: { code: string } }[];
  person: unknown;
  [key: string]: unknown;
}

/**
 * Reads a JSON answer for assertions.
 *
 * @param response - The answer.
 * @returns Its body.
 */
export function bodyOf(response: Response): Promise<AnswerBody> {
  return response.json() as Promise<AnswerBody>;
}
