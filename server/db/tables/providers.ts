import { id, timestamps } from '@cubicecho/server-kit/columns';
import { sql } from 'drizzle-orm';
import { boolean, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';

/** An OpenAI-compatible model server: a URL and a key. */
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
    ...timestamps(),
  },
  (table) => [uniqueIndex('uq_providers_name').on(table.name)],
);

/** A provider row as read. */
export type Provider = typeof providers.$inferSelect;
