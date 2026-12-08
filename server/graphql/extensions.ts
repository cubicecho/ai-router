import { providersGraphQL } from '../providers/graphql.ts';
import { runsGraphQL } from '../runs/graphql.ts';
import { serversGraphQL } from '../servers/graphql.ts';
import { spacesGraphQL } from '../spaces/graphql.ts';
import { tasksGraphQL } from '../tasks/graphql.ts';
import { workersGraphQL } from '../workers/graphql.ts';
import type { SchemaExtension } from './schema-extension.ts';

/** Every concept's part of the schema, applied in this order. A new concept folder adds its one line here. */
export const SCHEMA_EXTENSIONS: readonly SchemaExtension[] = [
  providersGraphQL,
  serversGraphQL,
  spacesGraphQL,
  tasksGraphQL,
  runsGraphQL,
  workersGraphQL,
];
