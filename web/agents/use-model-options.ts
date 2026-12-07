import { useQuery } from '@tanstack/react-query';
import { ModelChoicesDocument } from '@/__generated__/agent-router';
import { MODEL_CHOICES_KEY } from '@/agents/query-keys';
import { describeError } from '@/lib/error-message';
import { request } from '@/lib/gql';
import type { SelectEntry } from '@/lib/select-options';
import { modelOptionsOf } from './model-options';

/** What the Model field says when no worker offers a model at all. */
const NO_MODELS_NOTE = 'No worker offers a model yet. Add a provider, or start a worker that offers its own.';

/**
 * Reads the Model field's choices once its menu has been opened, so an editor nobody opens the menu of asks no
 * provider for its models.
 *
 * @param isOpened - Whether the menu has been opened yet.
 * @returns The entries, with a note while they are read, when reading them failed, or when there are none.
 */
export function useModelOptions(isOpened: boolean): SelectEntry[] {
  const choices = useQuery({
    queryKey: MODEL_CHOICES_KEY,
    queryFn: () => request('agent-router', ModelChoicesDocument),
    enabled: isOpened,
  });

  if (choices.error !== null) {
    return [{ note: describeError(choices.error), className: 'text-negative' }];
  }
  if (choices.data === undefined) {
    return isOpened ? [{ note: 'Reading the models the workers offer…' }] : [];
  }
  const options = modelOptionsOf(choices.data.offeredModels);
  return options.length === 0 ? [{ note: NO_MODELS_NOTE }] : options;
}
