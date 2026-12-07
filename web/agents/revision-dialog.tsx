import type { AgentRevisionFieldsFragment } from '@/__generated__/agent-router';
import { DialogLayout } from '@/components/dialog-layout';
import { Button } from '@/components/ui/button';
import { CodeBlock } from '@/components/ui/code';
import { CopyButton } from '@/components/ui/copy-button';
import { formatDateTime } from '@/lib/format';
import { stringsOf } from '@/lib/json';
import { Findings } from './findings';
import { whoOf } from './revisions';
import { documentText } from './shapes';

/** What the revision dialog is given. */
export interface RevisionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  revision: AgentRevisionFieldsFragment;
}

/** One saved revision, read only: its document and the warnings it was saved with. */
export function RevisionDialog({ open, onOpenChange, revision }: RevisionDialogProps) {
  const text = documentText(revision.document);
  const basedOn = revision.basedOn === null ? '' : ` Based on revision ${revision.basedOn.number}.`;
  const saved = `Saved by ${whoOf(revision)}, ${formatDateTime(revision.createdAt)}.${basedOn}`;

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={`Revision ${revision.number}`}
      description={revision.message === '' ? saved : `“${revision.message}” ${saved}`}
      size="lg"
      contentSlot={
        <>
          <Findings findings={{ errors: [], warnings: stringsOf(revision.warnings) }} />
          <CodeBlock
            title="Document"
            language="json"
            content={text}
            maxHeight="lg"
            actionSlot={<CopyButton value={text} label={`Copy revision ${revision.number}`} />}
          />
        </>
      }
      footerActionsSlot={(close) => <Button variant="outline" onClick={close} content="Close" />}
    />
  );
}
