import { createLink } from '@tanstack/react-router';
import { LoadState } from '@/components/load-state';
import { SidebarItem, SidebarSection } from '@/components/sidebar';
import { Button } from '@/components/ui/button';
import { Plus } from '@/components/ui/icons';
import { useWorkspaces } from '@/workspaces/use-workspaces';

// The row names no router; the router supplies the `href` and the click.
const SidebarLink = createLink(SidebarItem);

/** What the list of workspaces is given. */
export interface WorkspacesSectionProps {
  /** The slug of the workspace on screen, whose row is current. */
  currentSlug: string | undefined;
  /** Opens the New workspace dialog, which the shell keeps so it outlives a closed menu. */
  onCreate: () => void;
  /** Called when a workspace is picked, for a menu to close. */
  onNavigate?: (() => void) | undefined;
}

/**
 * Every workspace, each a link to its tasks, with a New workspace button over them.
 *
 * @param props - The current workspace, and what a pick and the button do.
 * @returns The section.
 */
export function WorkspacesSection({ currentSlug, onCreate, onNavigate }: WorkspacesSectionProps) {
  const { query, workspaces } = useWorkspaces();
  return (
    <SidebarSection
      as="nav"
      title="Workspaces"
      actionSlot={
        <Button variant="outline" size="icon-xs" iconSlot={<Plus />} aria-label="New workspace" onClick={onCreate} />
      }
      status={<LoadState compact query={query} what="the workspaces" count={workspaces.length} />}
      contentSlot={workspaces.map((workspace) => (
        <SidebarLink
          key={workspace.id}
          to="/workspaces/$slug"
          params={{ slug: workspace.slug }}
          label={workspace.name}
          active={workspace.slug === currentSlug}
          onClick={onNavigate}
        />
      ))}
    />
  );
}
