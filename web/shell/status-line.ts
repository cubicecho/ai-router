import type { Features } from '../app/features.ts';

/** What the sidebar's status line counts; a count not yet read is undefined. */
export interface StatusCounts {
  providers: number | undefined;
  servers: number | undefined;
  workersOnline: number | undefined;
}

/**
 * Says a count with its noun.
 *
 * @param count - How many.
 * @param one - The noun for one: "provider".
 * @param many - The noun for any other count: "providers".
 * @returns Such as "3 providers".
 */
function counted(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * The sidebar's status line: what this install has, each count only while its part is on and once it is read.
 *
 * @param features - Which parts are on.
 * @param counts - The counts read so far.
 * @returns Such as "3 providers · 5 servers · 2 workers online", or an empty string when there is nothing to say.
 */
export function statusLine(features: Features, counts: StatusCounts): string {
  const parts: string[] = [];
  if (features.models && counts.providers !== undefined) {
    parts.push(counted(counts.providers, 'provider', 'providers'));
  }
  if (features.tools && counts.servers !== undefined) {
    parts.push(counted(counts.servers, 'server', 'servers'));
  }
  if (features.agents && counts.workersOnline !== undefined) {
    parts.push(`${counted(counts.workersOnline, 'worker', 'workers')} online`);
  }
  return parts.join(' · ');
}
