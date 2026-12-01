import { z } from 'zod';
import { concurrentRunsSchema } from '../core/concurrent-runs.ts';
import { WORKSPACE_DEFAULTS } from '../core/defaults.ts';
import { nameSchema } from '../core/names.ts';

const { maxNameLength, maxDescriptionLength, maxToolNameLength } = WORKSPACE_DEFAULTS;

/** A workspace's columns as a write states them. Partial, since an update's `set` carries only what changed. */
export const workspaceInput = z
  .object({
    slug: nameSchema('Slug'),
    name: z.string().trim().min(1, 'Name cannot be empty.').max(maxNameLength, 'Name is too long.'),
    description: z.string().max(maxDescriptionLength, 'Description is too long.'),
    /** null for no limit. */
    maxConcurrentRuns: concurrentRunsSchema.nullable(),
  })
  .partial();

/** A tool's name on its server, as turning it off for an agent names it. */
export const toolNameInput = z.object({
  tool: z.string().min(1, 'Name a tool.').max(maxToolNameLength, 'Tool name is too long.'),
});
