import { appGraphQL } from '../app/graphql.ts';
import { poolsGraphQL } from '../pools/graphql.ts';
import { providersGraphQL } from '../providers/graphql.ts';
import { runsGraphQL } from '../runs/graphql.ts';
import { serversGraphQL } from '../servers/graphql.ts';
import { tasksGraphQL } from '../tasks/graphql.ts';
import { usageGraphQL } from '../usage/graphql.ts';
import { workersGraphQL } from '../workers/graphql.ts';
import { workspacesGraphQL } from '../workspaces/graphql.ts';
import type { SchemaExtension } from './schema-extension.ts';

/** Every concept's part of the schema, applied in this order. A new concept folder adds its one line here. */
export const SCHEMA_EXTENSIONS: readonly SchemaExtension[] = [
  providersGraphQL,
  poolsGraphQL,
  serversGraphQL,
  workspacesGraphQL,
  tasksGraphQL,
  runsGraphQL,
  workersGraphQL,
  usageGraphQL,
  appGraphQL,
];
