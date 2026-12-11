import { useEffect, useRef, useState } from 'react';
import { DialogLayout } from '@/components/dialog-layout';
import { terminalNameOf } from './attach-client';
import { AttachedTerminal } from './attached-terminal';

/** What the Attach dialog is given. */
export interface TerminalDialogProps {
  /** The run whose terminal is attached to. */
  runId: string;
  /** Its harness, which names the terminal. */
  harness: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Attach: the task's terminal (Claude Code, or opencode's TUI) in a dialog, live, to watch and type into. When a later run of the task
 * takes the kept-open terminal over, the dialog follows it there and says so.
 */
export function TerminalDialog({ runId, harness, open, onOpenChange }: TerminalDialogProps) {
  const terminalName = terminalNameOf(harness);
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
      title={terminalName}
      description="The run's own terminal. Keys you type here reach it as if you sat at the worker."
      contentSlot={
        open ? <AttachedTerminal runId={runId} terminalName={terminalName} tookOverFrom={tookOverFrom} /> : null
      }
    />
  );
}
