import { createLink } from '@tanstack/react-router';
import { LoadState } from '@/components/load-state';
import { SidebarItem, SidebarSection } from '@/components/sidebar';
import { Button } from '@/components/ui/button';
import { Plus } from '@/components/ui/icons';
import { useSpaces } from '@/spaces/use-spaces';

// The row names no router; the router supplies the `href` and the click.
const SidebarLink = createLink(SidebarItem);

/** What the list of spaces is given. */
export interface SpacesSectionProps {
  /** The slug of the space on screen, whose row is current. */
  currentSlug: string | undefined;
  /** Opens the New space dialog, which the shell keeps so it outlives a closed menu. */
  onCreate: () => void;
  /** Called when a space is picked, for a menu to close. */
  onNavigate?: (() => void) | undefined;
}

/**
 * Every space, each a link to its tasks, with a New space button over them.
 *
 * @param props - The current space, and what a pick and the button do.
 * @returns The section.
 */
export function SpacesSection({ currentSlug, onCreate, onNavigate }: SpacesSectionProps) {
  const { query, spaces } = useSpaces();
  return (
    <SidebarSection
      as="nav"
      title="Spaces"
      actionSlot={
        <Button variant="outline" size="icon-xs" iconSlot={<Plus />} aria-label="New space" onClick={onCreate} />
      }
      status={<LoadState compact query={query} what="the spaces" count={spaces.length} />}
      contentSlot={spaces.map((space) => (
        <SidebarLink
          key={space.id}
          to="/spaces/$slug"
          params={{ slug: space.slug }}
          label={space.name}
          active={space.slug === currentSlug}
          onClick={onNavigate}
        />
      ))}
    />
  );
}
