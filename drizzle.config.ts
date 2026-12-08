import { defineConfig } from 'drizzle-kit';
import { MIGRATIONS } from './server/db/client.ts';

// The migrations, generated from the tables alone, so no database is needed to write one. The server applies them at boot.
export default defineConfig({
  out: './drizzle',
  schema: './server/db/schema.ts',
  dialect: 'postgresql',
  dbCredentials: { url: process.env.DATABASE_URL ?? '' },
  migrations: { table: MIGRATIONS.migrationsTable, schema: 'drizzle' },
});
