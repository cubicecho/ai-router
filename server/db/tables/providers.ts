import { id, timestamps } from '@cubicecho/server-kit/columns';
import { sql } from 'drizzle-orm';
import { boolean, jsonb, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import type { SealedEntries } from '../../secrets/secret-box.ts';

/** An OpenAI-compatible model server: a URL, a key and extra headers, and whether it is on. */
export const providers = pgTable(
  'providers',
  {
    id: id(),
    /** How a workspace's models name it, such as `ollama`. */
    name: text('name').notNull(),
    /** Its OpenAI-compatible base URL, such as `http://ollama.lan:11434/v1`. */
    baseUrl: text('base_url').notNull(),
    /** Its key, sealed (`secrets/secret-box.ts`). Never served. Null for none. */
    apiKeySealed: text('api_key_sealed'),
    /** Whether a key is set: what the API serves in place of the key. Kept by Postgres. */
    hasApiKey: boolean('has_api_key').notNull().generatedAlwaysAs(sql`api_key_sealed is not null`),
    /** Headers sent on every call to it, lower-cased: each value sealed. Never served; the names are, as `headerNames`. */
    headersSealed: jsonb('headers_sealed').$type<SealedEntries>().notNull().default(sql`'{}'::jsonb`),
    /** Whether it is on. One turned off is left out of `/v1`, and its models can't be picked as new runners. */
    enabled: boolean('enabled').notNull().default(true),
    ...timestamps(),
  },
  (table) => [uniqueIndex('uq_providers_name').on(table.name)],
);

/** A provider row as read. */
export type Provider = typeof providers.$inferSelect;
