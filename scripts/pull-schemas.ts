// Refreshes the committed schemas, `schemas/<upstream>.graphql`, by introspecting each upstream the environment names
// (the same `*_URL` and credential variables the server reads). An upstream left unset keeps the schema it has.
//
//   AGENT_ROUTER_URL=http://localhost:3100 npm run schemas:pull
//
// Introspection must be open to this caller: agent-router opens it outside production or under SECURE_LOCAL_NET.
// Commit the result, then `npm run codegen` and fix whatever no longer type-checks.
import { writeFile } from 'node:fs/promises';
import {
  buildClientSchema,
  getIntrospectionQuery,
  type IntrospectionQuery,
  lexicographicSortSchema,
  printSchema,
} from 'graphql';
import { readUpstreamTargets } from '../server/config.ts';
import { GRAPHQL_FILE_EXTENSION } from '../server/consts.ts';
import { credentialHeaders, UPSTREAM_GRAPHQL_PATH, UPSTREAM_IDS, UPSTREAMS, upstreamUrl } from '../server/upstreams.ts';
import { HttpMethod, MediaType } from '../server/vocabulary.ts';

/** Where the schemas are kept, relative to the repository's root. */
const SCHEMA_DIR = new URL('../schemas/', import.meta.url);

const targets = readUpstreamTargets(process.env);

for (const id of UPSTREAM_IDS) {
  const definition = UPSTREAMS[id];
  const { baseUrl, credential } = targets[id];
  if (baseUrl === null) {
    console.log(`${id}: ${definition.urlEnv} is unset, keeping schemas/${id}${GRAPHQL_FILE_EXTENSION}`);
    continue;
  }
  const response = await fetch(upstreamUrl(baseUrl, UPSTREAM_GRAPHQL_PATH), {
    method: HttpMethod.Post,
    headers: {
      'content-type': MediaType.Json,
      ...credentialHeaders(definition, credential),
    },
    body: JSON.stringify({ query: getIntrospectionQuery({ descriptions: true, inputValueDeprecation: true }) }),
  });
  const body = (await response.json()) as { data?: IntrospectionQuery; errors?: { message: string }[] };
  if (body.data === undefined) {
    throw new Error(`${id}: introspection failed (HTTP ${response.status}): ${body.errors?.[0]?.message ?? 'no data'}`);
  }
  const printed = printSchema(lexicographicSortSchema(buildClientSchema(body.data)));
  await writeFile(new URL(`${id}${GRAPHQL_FILE_EXTENSION}`, SCHEMA_DIR), `${printed}\n`);
  console.log(`${id}: wrote schemas/${id}${GRAPHQL_FILE_EXTENSION} from ${baseUrl}`);
}
