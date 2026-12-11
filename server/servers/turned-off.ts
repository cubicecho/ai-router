import { conflict } from '@cubicecho/server-kit/graphql';
import type { Server } from '../db/tables/servers.ts';

// What a server that is turned off refuses: anything that would start an instance of it.

/**
 * Refuses a server that is turned off.
 *
 * @param server - The server's name, and whether it is on.
 * @throws CONFLICT when it is off.
 */
export function refuseTurnedOff({ name, enabled }: Pick<Server, 'name' | 'enabled'>): void {
  if (!enabled) {
    throw conflict(`${name} is turned off. Turn it on first.`);
  }
}
