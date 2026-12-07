import type { SelectEntry } from '../lib/select-options';

/** Model ids are identifiers, so their rows are in the code face. */
const ID_CLASS = 'font-mono';
/** What a model no worker can take a run on now says beside its name. */
const UNAVAILABLE_HINT = 'No worker that offers it is on and online now, so an agent naming it can’t run yet.';

/** A model some worker offers, as the Model field lists it. */
export interface OfferedModelChoice {
  /** As an agent names it: `<provider>/<model>`, or a pool's name. */
  ref: string;
  /** Its id at the provider; the pool's name for a pool. */
  id: string;
  /** The provider, or the pool, it comes from. */
  provider: string;
  /** Whether a worker that offers it can take a run now. */
  available: boolean;
}

/**
 * Lists what an agent's document may name as its model: every model a worker offers, by its ref, under the provider
 * or pool it comes from. A model no worker can take a run on now is still listed, saying so.
 *
 * @param models - The offered models, in the order the router listed them.
 * @returns The Model field's entries.
 */
export function modelOptionsOf(models: readonly OfferedModelChoice[]): SelectEntry[] {
  return models.map((model) => ({
    value: model.ref,
    label: model.id,
    group: model.provider,
    className: ID_CLASS,
    keywords: [model.provider, model.ref],
    hint: model.available ? undefined : UNAVAILABLE_HINT,
  }));
}
