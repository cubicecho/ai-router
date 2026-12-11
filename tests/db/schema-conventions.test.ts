import { checkSchemaConventions } from '@cubicecho/server-kit/testing';
import * as dbSchema from '../../server/db/schema.ts';

checkSchemaConventions(dbSchema, {
  derived: {
    run_events:
      'The app writes it from a worker’s events, nothing references a row, and its key is the run and the seq.',
    usage:
      '/v1 adds to it for every answered call, nothing references a row, and its key is the provider, model, day and workspace.',
  },
});
