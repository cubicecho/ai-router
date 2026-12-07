import { useQueryClient } from '@tanstack/react-query';

/**
 * Builds a function that marks queries stale.
 *
 * @returns The function: it takes the keys to invalidate, each with everything under it, and settles once they
 * have been asked for again.
 */
export function useInvalidate(): (...keys: readonly (readonly string[])[]) => Promise<void> {
  const queryClient = useQueryClient();
  return async (...keys) => {
    await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
  };
}
