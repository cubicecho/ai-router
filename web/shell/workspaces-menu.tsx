import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ChevronDown, Layers } from '@/components/ui/icons';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { WorkspacesSection } from '@/shell/workspaces-section';
import { useWorkspaces } from '@/workspaces/use-workspaces';

/** What the narrow screen's workspaces menu is given. */
export interface WorkspacesMenuProps {
  /** The slug of the workspace on screen, whose name the button shows. */
  currentSlug: string | undefined;
  /** Opens the New workspace dialog. */
  onCreate: () => void;
}

/**
 * The app bar's stand-in for the sidebar's workspaces: a button naming the current workspace, opening the same list.
 *
 * @param props - The current workspace, and the New workspace action.
 * @returns The button and its popover.
 */
export function WorkspacesMenu({ currentSlug, onCreate }: WorkspacesMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const { workspaces } = useWorkspaces();
  const current = workspaces.find((workspace) => workspace.slug === currentSlug);
  const close = () => setIsOpen(false);
  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          iconSlot={<Layers />}
          trailingSlot={<ChevronDown />}
          content={current?.name ?? 'Workspaces'}
          aria-label={current === undefined ? 'Workspaces' : `Workspaces: ${current.name}`}
          className="min-w-0 max-w-48 [&>span]:truncate"
        />
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-[70svh] w-64 overflow-y-auto p-2">
        <WorkspacesSection
          currentSlug={currentSlug}
          onNavigate={close}
          onCreate={() => {
            close();
            onCreate();
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
