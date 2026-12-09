/** The harnesses a runner can run on. */
export const HARNESSES = ['agent-core', 'claude'] as const;
export type HarnessValue = (typeof HARNESSES)[number];

/** The models the `claude` harness takes, as Claude Code's `--model`. */
export const CLAUDE_MODELS = ['sonnet', 'opus', 'haiku'] as const;

/** Where a runner runs: one worker, one machine's workers, or any of the space's workers. */
export interface RunnerPlacement {
  workerId: string | null;
  machineId: string | null;
}

/** What a placement option's value starts with. */
const WORKER_PREFIX = 'worker:';
const MACHINE_PREFIX = 'machine:';

/**
 * Names a placement as one select value.
 *
 * @param placement - The runner's worker and machine.
 * @returns `worker:<id>`, `machine:<id>`, or null for anywhere.
 */
export function placementValueOf({ workerId, machineId }: RunnerPlacement): string | null {
  if (workerId !== null) {
    return `${WORKER_PREFIX}${workerId}`;
  }
  return machineId === null ? null : `${MACHINE_PREFIX}${machineId}`;
}

/**
 * Reads a placement select's value.
 *
 * @param value - What the select holds.
 * @returns The worker or the machine it names, the other null; both null for anywhere.
 */
export function placementOf(value: string | null): RunnerPlacement {
  if (value?.startsWith(WORKER_PREFIX)) {
    return { workerId: value.slice(WORKER_PREFIX.length), machineId: null };
  }
  if (value?.startsWith(MACHINE_PREFIX)) {
    return { workerId: null, machineId: value.slice(MACHINE_PREFIX.length) };
  }
  return { workerId: null, machineId: null };
}

/**
 * A space model as `/v1` and an `agent-core` runner name it.
 *
 * @param providerName - The provider's name.
 * @param model - The provider's own name for the model.
 * @returns `<provider>/<model>`.
 */
export function spaceModelName(providerName: string, model: string): string {
  return `${providerName}/${model}`;
}

/**
 * Whether a model can run on a harness: `claude` takes only Claude Code's names, and `agent-core` the space's own.
 *
 * @param harness - The harness picked.
 * @param model - The model picked.
 * @param spaceModels - The space's models as `<provider>/<model>`.
 * @returns What is wrong, or undefined.
 */
export function runnerModelError(
  harness: HarnessValue,
  model: string,
  spaceModels: readonly string[],
): string | undefined {
  if (model === '') {
    return 'Pick a model.';
  }
  if (harness === 'claude') {
    return (CLAUDE_MODELS as readonly string[]).includes(model) ? undefined : 'Pick sonnet, opus or haiku.';
  }
  return spaceModels.includes(model) ? undefined : 'Pick one of the space’s models.';
}
