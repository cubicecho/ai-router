import { DialogLayout } from '@/components/dialog-layout';
import { Button } from '@/components/ui/button';
import { KeyRound } from '@/components/ui/icons';
import { SecretReveal } from '@/components/ui/secret-reveal';
import { WorkerCommand } from './worker-command';

/** What the dialog is given. */
export interface WorkerKeyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The worker the key is for, for the title. */
  workerName: string;
  /** The whole key, from the answer that made it. */
  secret: string;
}

/** Shows a worker's new key, once, with the command that starts the worker with it. */
export function WorkerKeyDialog({ open, onOpenChange, workerName, secret }: WorkerKeyDialogProps) {
  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      iconSlot={<KeyRound />}
      title={`${workerName}'s key`}
      contentSlot={
        <>
          <SecretReveal
            value={secret}
            copyLabel="Copy key"
            title="Copy it now"
            description="You won't see this key again. agent-router keeps only a hash of it."
          />
          <WorkerCommand workerKey={secret} />
        </>
      }
      footerActionsSlot={(dismiss) => <Button variant="default" onClick={dismiss} content="Done" />}
    />
  );
}
