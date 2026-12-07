import type { CodegenConfig } from '@graphql-codegen/cli';

/** The settings every upstream's types share. */
const OPERATIONS_CONFIG = {
  // ISO strings on the wire. Parsing into Date invites timezone bugs.
  scalars: { DateTime: 'string', Date: 'string', UUID: 'string', JSON: 'unknown' },
  defaultScalarType: 'unknown',
  useTypeImports: true,
  skipTypename: true,
  avoidOptionals: { field: true },
  // Enums as `as const` objects, since Biome forbids TS enums.
  enumType: 'const',
};

/**
 * Typed documents for one upstream's operations, from its committed schema (`npm run schemas:pull` refreshes it).
 * The server forwards only these operations, read from the same files.
 *
 * @param upstream - The upstream's id, as in `server/upstreams.ts`.
 * @returns The output's entry.
 */
function upstreamOutput(upstream: string) {
  return {
    schema: `./schemas/${upstream}.graphql`,
    documents: `./web/graphql/${upstream}/**/*.graphql`,
    plugins: ['typescript-operations', 'typed-document-node'],
    config: OPERATIONS_CONFIG,
  };
}

/** The upstreams, as in `server/upstreams.ts`. */
const UPSTREAMS = ['agent-router', 'llm-router', 'mcp-router'];
/** `CODEGEN_UPSTREAM=llm-router npm run codegen` generates one upstream's types alone. */
const only = process.env.CODEGEN_UPSTREAM;

const config: CodegenConfig = {
  ignoreNoDocuments: true,
  generates: Object.fromEntries(
    UPSTREAMS.filter((upstream) => only === undefined || only === upstream).map((upstream) => [
      `./web/__generated__/${upstream}.ts`,
      upstreamOutput(upstream),
    ]),
  ),
};

export default config;
