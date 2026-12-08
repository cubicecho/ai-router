import type { CodegenConfig } from '@graphql-codegen/cli';

// Typed documents for the web app's operations, from the schema the server prints (`scripts/write-schema.ts`).

const config: CodegenConfig = {
  schema: './schema.graphql',
  documents: './web/**/*.graphql',
  ignoreNoDocuments: true,
  generates: {
    './web/__generated__/graphql.ts': {
      plugins: ['typescript-operations', 'typed-document-node'],
      config: {
        // ISO strings on the wire. Parsing into Date invites timezone bugs.
        scalars: { DateTime: 'string', Date: 'string', UUID: 'string', JSON: 'unknown' },
        defaultScalarType: 'unknown',
        useTypeImports: true,
        skipTypename: true,
        avoidOptionals: { field: true },
        // Enums as `as const` objects, since Biome forbids TS enums.
        enumType: 'const',
      },
    },
  },
};

export default config;
