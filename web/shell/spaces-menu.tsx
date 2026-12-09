import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ChevronDown, Layers } from '@/components/ui/icons';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { SpacesSection } from '@/shell/spaces-section';
import { useSpaces } from '@/spaces/use-spaces';

/** What the narrow screen's spaces menu is given. */
export interface SpacesMenuProps {
  /** The slug of the space on screen, whose name the button shows. */
  currentSlug: string | undefined;
  /** Opens the New space dialog. */
  onCreate: () => void;
}

/**
 * The app bar's stand-in for the sidebar's spaces: a button naming the current space, opening the same list.
 *
 * @param props - The current space, and the New space action.
 * @returns The button and its popover.
 */
export function SpacesMenu({ currentSlug, onCreate }: SpacesMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const { spaces } = useSpaces();
  const current = spaces.find((space) => space.slug === currentSlug);
  const close = () => setIsOpen(false);
  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          iconSlot={<Layers />}
          trailingSlot={<ChevronDown />}
          content={current?.name ?? 'Spaces'}
          aria-label={current === undefined ? 'Spaces' : `Spaces: ${current.name}`}
          className="min-w-0 max-w-48 [&>span]:truncate"
        />
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-[70svh] w-64 overflow-y-auto p-2">
        <SpacesSection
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
