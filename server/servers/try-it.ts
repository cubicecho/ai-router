import { notFound, parseOrThrow } from '@cubicecho/server-kit/graphql';
import { eq } from 'drizzle-orm';
import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import { z } from 'zod';
import { servers } from '../db/tables/servers.ts';
import type { GraphQLContext } from '../graphql/context.ts';
import { objectType } from '../graphql/object-type.ts';
import type { TrialServer } from '../tools/server-trials.ts';
import { refuseBuiltin } from './builtin.ts';
import { refuseTurnedOff } from './turned-off.ts';

// A server's page: what it offers, and one tool called, one resource read or one prompt got by hand, on the tools
// door's pool (`server-trials.ts`).

const TRY_IT_SDL = parse(`
  extend type Query {
    "What a server offers, listed from its instance in the app's pool, which this starts when it is stopped. Refused while it is turned off."
    serverCapabilities(id: UUID!): ServerCapabilities!
  }

  extend type Mutation {
    "Calls one of a server's tools by hand. A server isolated by handle runs it on an instance of its own."
    callServerTool(id: UUID!, name: String!, arguments: JSON): ServerTrial!
    "Reads one of a server's resources by hand."
    readServerResource(id: UUID!, uri: String!): ServerTrial!
    "Gets one of a server's prompts by hand, each argument a string."
    getServerPrompt(id: UUID!, name: String!, arguments: JSON): ServerTrial!
  }

  "What a server offers: its tools, resources, resource templates and prompts."
  type ServerCapabilities {
    tools: [ServerToolSpec!]!
    resources: [ServerResource!]!
    resourceTemplates: [ServerResourceTemplate!]!
    prompts: [ServerPrompt!]!
    "Why it could not be listed, whole or in part. Null when every list was read."
    error: String
  }

  "One tool a server offers, with the JSON Schema of its arguments."
  type ServerToolSpec {
    name: String!
    title: String
    description: String!
    inputSchema: JSON!
  }

  "One resource a server offers."
  type ServerResource {
    uri: String!
    name: String!
    title: String
    description: String
    mimeType: String
  }

  "One resource template a server offers: a URI with {variables} to fill in."
  type ServerResourceTemplate {
    uriTemplate: String!
    name: String!
    title: String
    description: String
    mimeType: String
  }

  "One prompt a server offers."
  type ServerPrompt {
    name: String!
    title: String
    description: String
    arguments: [ServerPromptArgument!]!
  }

  "One argument of a prompt."
  type ServerPromptArgument {
    name: String!
    description: String
    required: Boolean!
  }

  "What trying a server answered. A server's refusal is an error here, never a GraphQL error."
  type ServerTrial {
    "The MCP result as the server sent it. Null when the try failed."
    result: JSON
    "How long the try took, in milliseconds, an instance's start included."
    durationMs: Int!
    "Why it failed. Null when the server answered."
    error: String
  }
`);

/** A tool's arguments: an object, or none. */
const TOOL_ARGUMENTS = z
  .record(z.string(), z.unknown())
  .nullish()
  .transform((value) => value ?? {});
/** A prompt's arguments: strings by name, or none. */
const PROMPT_ARGUMENTS = z
  .record(z.string(), z.string())
  .nullish()
  .transform((value) => value ?? {});

/**
 * Reads the server a try is for.
 *
 * @param context - The request's context.
 * @param id - The server.
 * @returns Its id and isolation.
 * @throws NOT_FOUND when there is no such server; BAD_USER_INPUT for the built-in server, which is tried from a
 * workspace's `/mcp` instead; CONFLICT when it is turned off.
 */
async function trialServer({ db }: GraphQLContext, id: string): Promise<TrialServer> {
  const [row] = await db
    .select({
      id: servers.id,
      isolation: servers.isolation,
      name: servers.name,
      enabled: servers.enabled,
      kind: servers.kind,
    })
    .from(servers)
    .where(eq(servers.id, id));
  if (row === undefined) {
    throw notFound('Server not found.');
  }
  refuseBuiltin(row.kind, 'tried here');
  refuseTurnedOff(row);
  return { id: row.id, isolation: row.isolation };
}

/**
 * Adds a server's capabilities and its try mutations.
 *
 * @param schema - The schema so far.
 * @returns The schema with them.
 */
export function extendTryIt(schema: GraphQLSchema): GraphQLSchema {
  const extended = extendSchema(schema, TRY_IT_SDL);
  const queries = objectType(extended, 'Query').getFields();
  queries.serverCapabilities.resolve = async (_parent: unknown, args: { id: string }, context: GraphQLContext) =>
    context.serverTrials.offerOf(await trialServer(context, args.id));
  const mutations = objectType(extended, 'Mutation').getFields();
  mutations.callServerTool.resolve = async (
    _parent: unknown,
    args: { id: string; name: string; arguments?: unknown },
    context: GraphQLContext,
  ) => {
    const input = parseOrThrow(TOOL_ARGUMENTS, args.arguments, "The tool's arguments");
    return context.serverTrials.callTool(await trialServer(context, args.id), args.name, input);
  };
  mutations.readServerResource.resolve = async (
    _parent: unknown,
    args: { id: string; uri: string },
    context: GraphQLContext,
  ) => context.serverTrials.readResource(await trialServer(context, args.id), args.uri);
  mutations.getServerPrompt.resolve = async (
    _parent: unknown,
    args: { id: string; name: string; arguments?: unknown },
    context: GraphQLContext,
  ) => {
    const input = parseOrThrow(PROMPT_ARGUMENTS, args.arguments, "The prompt's arguments");
    return context.serverTrials.getPrompt(await trialServer(context, args.id), args.name, input);
  };
  return extended;
}
