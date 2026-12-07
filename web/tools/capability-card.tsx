import { CardLayout } from '@/components/card-layout';
import { EmptyState } from '@/components/empty-state';
import { LoadState, type LoadStateProps } from '@/components/load-state';
import { Button } from '@/components/ui/button';
import { RefreshCw } from '@/components/ui/icons';
import type { SlotNode } from '@/lib/utils';
import { type CapabilityScope, SCOPE_SERVER } from './capability-scope';

/** How many placeholder rows stand in for a listing while it loads. */
const PLACEHOLDER_ROWS = 3;

/** What a capability section (tools, resources, prompts) is given. */
export interface CapabilitySectionProps {
  /** Whose: a server's or a workspace's. */
  scope: CapabilityScope;
  /** Whether to ask at all. A server that is off isn't asked, since asking would start it. */
  enabled: boolean;
}

/** What the card around one capability's listing is given. */
export interface CapabilityCardProps extends CapabilitySectionProps {
  /** What it lists, in the plural: "tools". The empty, failed and off lines say it. */
  noun: string;
  /** The card's line, for each kind of scope. */
  descriptions: Readonly<Record<CapabilityScope['kind'], string>>;
  /** The listing's query; Refresh asks it again. */
  query: LoadStateProps['query'] & { isFetching: boolean };
  /** How many rows the listing holds. */
  count: number;
  /** The rows, and the dialog a row opens to try it. Drawn only while `enabled`. */
  contentSlot: SlotNode;
}

/**
 * Says why a section has nothing to list.
 *
 * @param scope - The server or workspace.
 * @param noun - What it would list: "tools".
 * @returns The empty state's title.
 */
function offTitle(scope: CapabilityScope, noun: string): string {
  return scope.kind === SCOPE_SERVER ? `It is off, so its ${noun} aren't listed.` : `It is off.`;
}

/**
 * The card a server's or workspace's tools, resources or prompts are listed in: a Refresh, the listing's loading,
 * failed and empty states, and a line saying it is off instead while it isn't asked. Untitled: its tab names it.
 */
export function CapabilityCard({ scope, enabled, noun, descriptions, query, count, contentSlot }: CapabilityCardProps) {
  return (
    <CardLayout
      level={2}
      description={descriptions[scope.kind]}
      actionSlot={
        enabled ? (
          <Button
            variant="outline"
            size="sm"
            iconSlot={<RefreshCw />}
            loading={query.isFetching}
            onClick={() => void query.refetch()}
            content="Refresh"
          />
        ) : undefined
      }
      contentSlot={
        enabled ? (
          <>
            <LoadState
              compact
              query={query}
              what={`its ${noun}`}
              count={count}
              rows={PLACEHOLDER_ROWS}
              emptySlot={<EmptyState compact title={`It offers no ${noun}.`} />}
            />
            {contentSlot}
          </>
        ) : (
          <EmptyState compact title={offTitle(scope, noun)} />
        )
      }
    />
  );
}
