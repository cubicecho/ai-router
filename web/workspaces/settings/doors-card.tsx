import { CardLayout } from '@/components/card-layout';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { workspaceDoorUrls } from '@/workspaces/settings/doors';

/** What the doors card is given. */
export interface DoorsCardProps {
  slug: string;
}

/**
 * The workspace's two URLs for apps, to copy.
 *
 * @param props - The workspace's slug.
 * @returns The card.
 */
export function DoorsCard({ slug }: DoorsCardProps) {
  const urls = workspaceDoorUrls(window.location.origin, slug);
  return (
    <CardLayout
      level={2}
      title="For apps"
      description="Point an OpenAI client or an MCP client here. There is no key: use them only on a network you trust."
      contentSlot={
        <PropertyList
          contentSlot={
            <>
              <PropertyRow
                label="Models"
                value={urls.models}
                hint="OpenAI's base URL: the workspace's models as <provider>/<model>, and its runners."
                code
                copyValue={urls.models}
                copyLabel="Copy the models URL"
              />
              <PropertyRow
                label="Tools"
                value={urls.tools}
                hint="MCP over Streamable HTTP: the workspace's servers' tools, and the task tools."
                code
                copyValue={urls.tools}
                copyLabel="Copy the tools URL"
              />
            </>
          }
        />
      }
    />
  );
}
