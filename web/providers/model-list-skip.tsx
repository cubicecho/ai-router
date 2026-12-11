import type { ModelListSkipReason, ProviderModelListFieldsFragment } from '@/__generated__/graphql';
import { Badge } from '@/components/ui/badge';
import { formatCount } from '@/lib/format';

/** What a skipped provider's badge says, by why it was skipped. */
const SKIP_LABELS: Record<ModelListSkipReason, string> = {
  timeout: 'Timed out',
  refused_key: 'Key refused',
  unreachable: 'Unreachable',
  bad_answer: 'Bad answer',
};

/**
 * What `/v1/models` shows of a provider, for its row's facts.
 *
 * @param list - Its model list, or undefined while it loads.
 * @returns How many models it lists, or why it is left out; null while it loads.
 */
export function modelListSummary(list: ProviderModelListFieldsFragment | undefined): string | null {
  if (list === undefined) {
    return null;
  }
  if (list.skipped == null) {
    return `${formatCount(list.models.length, 'model')} on /v1`;
  }
  return `Left out of /v1/models: ${list.skipped.message}`;
}

/** What a provider's skip badge is given. */
export interface ModelListSkipBadgeProps {
  list: ProviderModelListFieldsFragment | undefined;
}

/**
 * Why `/v1/models` leaves a provider out, as a badge.
 *
 * @param props - Its model list.
 * @returns The badge; nothing when it is listed or still loading.
 */
export function ModelListSkipBadge({ list }: ModelListSkipBadgeProps) {
  if (list?.skipped == null) {
    return null;
  }
  return <Badge variant="warning-soft">{SKIP_LABELS[list.skipped.reason]}</Badge>;
}
