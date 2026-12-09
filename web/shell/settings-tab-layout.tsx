import { hasSlot, type SlotNode } from '@/lib/utils';

/** What one settings tab's body is given. */
export interface SettingsTabLayoutProps {
  /** What the tab is for, in a sentence. The tab's own name is the title, so none is drawn here. */
  description: string;
  /** The tab's one action, at the far end of the description: New provider, New workspace. */
  actionSlot?: SlotNode | undefined;
  /** The tab's rows. */
  contentSlot: SlotNode;
}

/**
 * The body of a settings tab: a line on what it holds with its action beside it, then its content.
 *
 * @param props - The description, the action and the content.
 * @returns The tab's body.
 */
export function SettingsTabLayout({ description, actionSlot, contentSlot }: SettingsTabLayoutProps) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-prose text-foreground/70 text-sm">{description}</p>
        {hasSlot(actionSlot) ? actionSlot : null}
      </div>
      {contentSlot}
    </div>
  );
}
