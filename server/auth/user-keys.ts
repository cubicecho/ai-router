import { and, desc, eq } from 'drizzle-orm';
import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import type { Context, UserCaller } from '../core/context.ts';
import { OPERATION_LIMIT_DEFAULTS } from '../core/defaults.ts';
import { forbidden, notFound } from '../core/errors.ts';
import { keyInput } from '../core/key-input.ts';
import { parseOrThrow } from '../core/validation.ts';
import { SECONDS_PER_DAY } from '../core/wire.ts';
import type { DB } from '../db/client.ts';
import { type ApiKey, apikeys } from '../db/tables/api-keys.ts';
import { Role } from '../db/tables/users.ts';
import { objectType } from '../graphql/object-type.ts';
import type { Auth } from './better-auth.ts';
import { requireUser } from './caller.ts';

// A person's API keys: better-auth's api-key plugin makes and checks them, and these fields manage them.

const USER_KEYS_SDL = parse(`
  "A person's API key. Its requests are its owner's, with their role."
  type UserKey {
    id: UUID!
    name: String!
    "Its first characters, to tell keys apart."
    start: String!
    "null for a key that never expires."
    expiresAt: DateTime
    "When it was last used, or null for never."
    lastUsedAt: DateTime
    createdAt: DateTime!
  }

  "An API key as it is made. The secret is in this answer and nowhere else, so show it to the person now."
  type CreatedUserKey {
    key: UserKey!
    "The whole key, sent as \`Authorization: Bearer\` or \`x-api-key\`."
    secret: String!
  }

  extend type Query {
    "A person's API keys, newest first: the caller's own, or anyone's for an admin."
    userKeys("Whose keys. The caller's own when left out." userId: UUID): [UserKey!]!
  }

  extend type Mutation {
    "Makes an API key for the caller. Only from a session, never with a key."
    createUserKey(
      "What it is for: laptop, codegen."
      name: String!
      "Days until it stops working. Leave it out for a key that never expires."
      expiresInDays: Int
    ): CreatedUserKey!
    "Revokes one of the caller's API keys, or anyone's for an admin. Only from a session, never with a key."
    revokeUserKey(id: UUID!): Boolean!
  }
`);

/** What `createUserKey` is given. */
interface CreateUserKeyArgs {
  name: string;
  expiresInDays?: number | null;
}

/** What someone reaching for another person's keys without being an admin is told, and for a key that is gone. */
const KEY_NOT_FOUND = 'Key not found.';

/**
 * Shapes a stored key as the API serves it, which leaves its hash out.
 *
 * @param row - The key as stored.
 * @returns The key as served.
 */
function served(row: ApiKey) {
  const { id, expiresAt, createdAt } = row;
  return { id, name: row.name ?? '', start: row.start ?? '', expiresAt, createdAt, lastUsedAt: row.lastRequest };
}

/**
 * Makes an API key for a person.
 *
 * @param auth - The auth instance, whose plugin mints the key and keeps its hash.
 * @param db - The database the key's row is read back from.
 * @param userId - Whose key it is.
 * @param args - Its name, and the days it lasts.
 * @returns The key as stored, and its secret, which exists nowhere else.
 */
async function createKey(auth: Auth, db: DB, userId: string, { name, expiresInDays }: CreateUserKeyArgs) {
  const expiresIn = expiresInDays == null ? undefined : expiresInDays * SECONDS_PER_DAY;
  // No headers: the caller is already known, and the plugin's own per-key rate limit is server-only.
  const { id, key: secret } = await auth.api.createApiKey({
    body: { userId, name, rateLimitEnabled: false, expiresIn },
  });
  const [row] = await db.select().from(apikeys).where(eq(apikeys.id, id));
  if (row === undefined) {
    throw notFound(KEY_NOT_FOUND);
  }
  return { key: served(row), secret };
}

/**
 * Reads whose keys a person may see.
 *
 * @param caller - The person.
 * @param [userId] - Whose keys they asked for. Their own when left out.
 * @returns The owner's id.
 * @throws FORBIDDEN for someone else's keys, unless the caller is an admin.
 */
function ownerOf(caller: UserCaller, userId: string | null | undefined): string {
  const owner = userId ?? caller.userId;
  const isAllowed = owner === caller.userId || caller.role === Role.Admin;
  if (isAllowed === false) {
    throw forbidden("Only an admin can see another person's keys.");
  }
  return owner;
}

/**
 * Adds a person's API keys to the schema.
 *
 * @param schema - The schema so far.
 * @returns The schema with them.
 */
export function applyUserKeysExtension(schema: GraphQLSchema): GraphQLSchema {
  const extended = extendSchema(schema, USER_KEYS_SDL);
  const queries = objectType(extended, 'Query').getFields();
  const mutations = objectType(extended, 'Mutation').getFields();

  queries.userKeys.resolve = async (_parent: unknown, args: { userId?: string | null }, ctx: Context) => {
    const owner = ownerOf(requireUser(ctx.caller), args.userId);
    const rows = await ctx.db
      .select()
      .from(apikeys)
      .where(eq(apikeys.referenceId, owner))
      .orderBy(desc(apikeys.createdAt))
      .limit(OPERATION_LIMIT_DEFAULTS.maxPageSize);
    return rows.map(served);
  };

  mutations.createUserKey.resolve = async (_parent: unknown, args: CreateUserKeyArgs, ctx: Context) => {
    const { userId } = requireUser(ctx.caller);
    return createKey(ctx.auth, ctx.db, userId, parseOrThrow(keyInput, args));
  };

  mutations.revokeUserKey.resolve = async (_parent: unknown, args: { id: string }, ctx: Context) => {
    const { userId, role } = requireUser(ctx.caller);
    const isTheirs = role === Role.Admin ? undefined : eq(apikeys.referenceId, userId);
    const deleted = await ctx.db
      .delete(apikeys)
      .where(and(eq(apikeys.id, args.id), isTheirs))
      .returning({ id: apikeys.id });
    if (deleted.length === 0) {
      throw notFound(KEY_NOT_FOUND);
    }
    return true;
  };

  return extended;
}
