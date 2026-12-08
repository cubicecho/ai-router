import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { lexicographicSortSchema, printSchema } from 'graphql';
import { ROOT } from '../server/config.ts';
import { openDatabase } from '../server/db/client.ts';
import { createSchema } from '../server/graphql/build-schema.ts';

// Prints the schema the server serves to schema.graphql, which the web app's codegen reads. Committed, so a schema
// change shows in review. Building the schema runs no query, so the database below is never reached.

/** Where the printed schema goes. */
const SCHEMA_FILE = path.join(ROOT, 'schema.graphql');
/** A URL postgres-js accepts and never dials: nothing here queries. */
const UNREACHED_DATABASE = 'postgres://schema@localhost/schema';

const { db } = openDatabase(UNREACHED_DATABASE, false);
writeFileSync(SCHEMA_FILE, `${printSchema(lexicographicSortSchema(createSchema(db)))}\n`);
console.log(`[codegen] wrote ${path.relative(process.cwd(), SCHEMA_FILE)}`);
