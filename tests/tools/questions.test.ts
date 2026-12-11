import type { Server } from 'node:http';
import path from 'node:path';
import {
  type CallToolResult,
  type ElicitRequest,
  type ElicitResult,
  MODERN_PROTOCOL_VERSION,
  ProtocolEra,
} from '@cubicecho/mcp-host';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import express from 'express';
import { z } from 'zod';
import { servers } from '../../server/db/tables/servers.ts';
import { workspaceServers } from '../../server/db/tables/workspace-servers.ts';
import { workspaces } from '../../server/db/tables/workspaces.ts';
import { ServerIsolation } from '../../server/servers/vocabulary.ts';
import { createToolsDoor, TOOLS_PATH, type ToolsDoor } from '../../server/tools/door.ts';
import { SESSION_HANDLE_ARG } from '../../server/tools/session-handles.ts';
import { ASK_MESSAGE } from '../fixtures/fixture-tools.ts';
import { closeTestDb, createTestBox, createTestDb, portOf, type TestDb } from '../helpers.ts';
import { type HttpFixture, startHttpFixture } from './fixture-http.ts';

const STDIO_FIXTURE = path.join(import.meta.dirname, '../fixtures/stdio-server.ts');
/** Short enough to wait out in a test. */
const QUESTION_WAIT_MS = 300;
/** Longer than {@link QUESTION_WAIT_MS}. */
const PAST_THE_WAIT_MS = 800;

/** What the door answers a call whose server asked a question, as far as a retry needs it. */
const askedSchema = z.object({ requestState: z.string(), inputRequests: z.record(z.string(), z.unknown()) });

/** How a test client answers a server's question. */
type Answer = (params: ElicitRequest['params']) => ElicitResult;

/** A client that answers questions, and the questions it was asked. */
interface AskedClient {
  client: Client;
  asked: string[];
}

/**
 * Reads a result's first text block.
 *
 * @param result - A tool call's result.
 * @returns Its text.
 */
function textOf(result: Awaited<ReturnType<Client['callTool']>> | CallToolResult): string {
  const [first] = 'content' in result ? result.content : [];
  return first?.type === 'text' ? first.text : '';
}

/**
 * Picks a colour.
 *
 * @param colour - The colour.
 * @returns An answer that accepts the form with it.
 */
const accept =
  (colour: string): Answer =>
  () => ({ action: 'accept', content: { colour } });

/**
 * Connects a client pinned to one era, declaring form elicitation when it is given an answer.
 *
 * @param url - The door.
 * @param era - The era.
 * @param answer - How it answers; absent, it declares no elicitation.
 * @returns The client and the questions it was asked.
 */
async function connectAsked(url: string, era: ProtocolEra, answer?: Answer): Promise<AskedClient> {
  const asked: string[] = [];
  const client = new Client(
    { name: 'questions-test', version: '0.0.0' },
    {
      versionNegotiation: { mode: era === ProtocolEra.Modern ? { pin: MODERN_PROTOCOL_VERSION } : 'legacy' },
      capabilities: answer === undefined ? {} : { elicitation: { form: {} } },
    },
  );
  if (answer !== undefined) {
    client.setRequestHandler('elicitation/create', async (request) => {
      asked.push(request.params.message);
      return answer(request.params);
    });
  }
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  return { client, asked };
}

describe('a server’s question on /mcp/w/<workspace>', () => {
  const box = createTestBox();
  let db: TestDb;
  let fixture: HttpFixture;
  let door: ToolsDoor;
  let listening: Server;
  let base: string;

  beforeAll(async () => {
    db = await createTestDb();
    fixture = await startHttpFixture();
    const [alpha] = await db.insert(workspaces).values({ slug: 'alpha', name: 'Alpha' }).returning();
    const [beta] = await db.insert(workspaces).values({ slug: 'beta', name: 'Beta' }).returning();
    const rows = await db
      .insert(servers)
      .values([
        { name: 'local', kind: 'command', command: process.execPath, args: [STDIO_FIXTURE] },
        { name: 'remote', kind: 'url', url: fixture.url },
        {
          name: 'own',
          kind: 'command',
          command: process.execPath,
          args: [STDIO_FIXTURE],
          isolation: ServerIsolation.Handle,
        },
      ])
      .returning();
    if (alpha === undefined || beta === undefined) {
      throw new Error('The fixtures were not inserted.');
    }
    await db
      .insert(workspaceServers)
      .values([
        ...rows.map(({ id }) => ({ workspaceId: alpha.id, serverId: id })),
        ...rows.map(({ id }) => ({ workspaceId: beta.id, serverId: id })),
      ]);
    door = createToolsDoor({ db, box }, { questionWaitMs: QUESTION_WAIT_MS });
    const app = express();
    app.use(TOOLS_PATH, door);
    listening = await new Promise((resolve) => {
      const server = app.listen(0, '127.0.0.1', () => resolve(server));
    });
    base = `http://127.0.0.1:${portOf(listening)}`;
  });

  afterAll(async () => {
    await door.close();
    listening.closeAllConnections();
    await new Promise((resolve) => listening.close(resolve));
    await fixture.close();
    await closeTestDb(db);
  });

  describe.each([ProtocolEra.Modern, ProtocolEra.Legacy])('%s era', (era) => {
    const clients: Client[] = [];

    /**
     * Connects to a workspace's door, closed after the test.
     *
     * @param slug - The workspace.
     * @param answer - How the client answers; absent, it declares no elicitation.
     * @returns The client and what it was asked.
     */
    const connectTo = async (slug: string, answer?: Answer): Promise<AskedClient> => {
      const connected = await connectAsked(`${base}/mcp/w/${slug}`, era, answer);
      clients.push(connected.client);
      return connected;
    };

    afterEach(async () => {
      await Promise.all(clients.splice(0).map((client) => client.close()));
    });

    it('is served on the era it was pinned to', async () => {
      const { client } = await connectTo('alpha');
      expect(client.getProtocolEra()).toBe(era);
    });

    it.each([
      ['local', 'stdio'],
      ['remote', 'http'],
    ])('asks the calling client %s’s question and gives the server its answer', async (server, who) => {
      const { client, asked } = await connectTo('alpha', accept('teal'));
      const result = await client.callTool({ name: `${server}__ask`, arguments: {} });
      expect(asked).toEqual([ASK_MESSAGE]);
      expect(textOf(result)).toBe(`${who} heard teal`);
    });

    it('gives the server a declined answer as it was given', async () => {
      const { client } = await connectTo('alpha', () => ({ action: 'decline' }));
      const result = await client.callTool({ name: 'local__ask', arguments: {} });
      expect(textOf(result)).toBe('stdio heard decline');
    });

    it('declines the question for a client that declared no elicitation, without asking it', async () => {
      const { client } = await connectTo('alpha');
      const result = await client.callTool({ name: 'remote__ask', arguments: {} });
      expect(textOf(result)).toBe('http heard decline');
    });

    it('asks only the client whose call caused the question', async () => {
      const first = await connectTo('alpha', accept('red'));
      const second = await connectTo('beta', accept('blue'));
      const [red, blue] = await Promise.all([
        first.client.callTool({ name: 'local__ask', arguments: {} }),
        second.client.callTool({ name: 'remote__ask', arguments: {} }),
      ]);
      expect(textOf(red)).toBe('stdio heard red');
      expect(textOf(blue)).toBe('http heard blue');
      expect(first.asked).toEqual([ASK_MESSAGE]);
      expect(second.asked).toEqual([ASK_MESSAGE]);
    });

    it('asks through a session handle’s instance too', async () => {
      const { client, asked } = await connectTo('alpha', accept('green'));
      const opened = await client.callTool({ name: 'own__open_session', arguments: {} });
      const handle = new Map(Object.entries(opened.structuredContent ?? {})).get(SESSION_HANDLE_ARG);
      const result = await client.callTool({ name: 'own__ask', arguments: { [SESSION_HANDLE_ARG]: handle } });
      await client.callTool({ name: 'own__close_session', arguments: { [SESSION_HANDLE_ARG]: handle } });
      expect(asked).toEqual([ASK_MESSAGE]);
      expect(textOf(result)).toBe('stdio heard green');
    });
  });

  describe('a 2026-07-28 client’s retry', () => {
    let client: Client;
    let other: Client;

    beforeEach(async () => {
      ({ client } = await connectAsked(`${base}/mcp/w/alpha`, ProtocolEra.Modern, accept('unused')));
      ({ client: other } = await connectAsked(`${base}/mcp/w/beta`, ProtocolEra.Modern, accept('unused')));
    });
    afterEach(async () => {
      await client.close();
      await other.close();
    });

    /**
     * Calls `local__ask` and keeps the `input_required` the door answers, instead of answering it.
     *
     * @returns The question's `requestState` and the key it was asked under.
     */
    const askedState = async (): Promise<{ requestState: string; key: string }> => {
      const result = await client.callTool({ name: 'local__ask', arguments: {} }, { allowInputRequired: true });
      const { requestState, inputRequests } = askedSchema.parse(result);
      const [key = ''] = Object.keys(inputRequests);
      return { requestState, key };
    };

    /**
     * Retries `local__ask` with an answer.
     *
     * @param through - The client to retry through.
     * @param state - What the door asked.
     * @returns The result.
     */
    const retry = (through: Client, { requestState, key }: { requestState: string; key: string }) => {
      // The retry's own fields beside the call's, as the SDK sends them when it answers for itself.
      const params = {
        name: 'local__ask',
        arguments: {},
        requestState,
        inputResponses: { [key]: { action: 'accept', content: { colour: 'teal' } } },
      };
      return through.callTool(params);
    };

    it('carries the answer to the call that is waiting', async () => {
      const result = await retry(client, await askedState());
      expect(textOf(result)).toBe('stdio heard teal');
    });

    it('is refused through another workspace, and the question stays for its own client', async () => {
      const state = await askedState();
      const through = await retry(other, state);
      expect(through.isError).toBe(true);
      expect(textOf(through)).toMatch(/no longer waiting/);
      expect(textOf(await retry(client, state))).toBe('stdio heard teal');
    });

    it('is refused once the call has waited too long and was stopped', async () => {
      const state = await askedState();
      await new Promise((resolve) => setTimeout(resolve, PAST_THE_WAIT_MS));
      const late = await retry(client, state);
      expect(late.isError).toBe(true);
    });
  });
});
