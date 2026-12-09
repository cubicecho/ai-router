import { useEffect, useRef, useState } from 'react';
import { DialogLayout } from '@/components/dialog-layout';
import { AttachedTerminal } from './attached-terminal';

/** What the Attach dialog is given. */
export interface TerminalDialogProps {
  /** The task's latest `claude` run, whose terminal is attached to. */
  runId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Attach: the task's Claude Code terminal in a dialog, live, to watch and type into. When a later run of the task
 * takes the kept-open terminal over, the dialog follows it there and says so.
 */
export function TerminalDialog({ runId, open, onOpenChange }: TerminalDialogProps) {
  const [tookOverFrom, setTookOverFrom] = useState<string | null>(null);
  const shown = useRef(runId);
  useEffect(() => {
    if (shown.current !== runId) {
      setTookOverFrom(shown.current);
      shown.current = runId;
    }
  }, [runId]);
  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      size="full"
      title="Claude Code"
      description="The run's own terminal. Keys you type here reach it as if you sat at the worker."
      contentSlot={open ? <AttachedTerminal runId={runId} tookOverFrom={tookOverFrom} /> : null}
    />
  );
}
