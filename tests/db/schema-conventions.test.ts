import { checkSchemaConventions } from '@cubicecho/server-kit/testing';
import * as schema from '../../server/db/schema.ts';

checkSchemaConventions(schema);
