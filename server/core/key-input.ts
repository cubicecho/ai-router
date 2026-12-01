import { z } from 'zod';
import { KEY_DEFAULTS } from './defaults.ts';

const { maxNameLength, maxExpiryDays } = KEY_DEFAULTS;

/** What making a key takes, a workspace's or a person's. */
export const keyInput = z.object({
  name: z.string().trim().min(1, 'A key needs a name.').max(maxNameLength, 'Key name is too long.'),
  /** null or absent for a key that never expires. */
  expiresInDays: z
    .number()
    .int('Expiry is a whole number of days.')
    .min(1, 'A key that expires lasts at least a day.')
    .max(maxExpiryDays, `A key may last at most ${maxExpiryDays} days.`)
    .nullish(),
});
