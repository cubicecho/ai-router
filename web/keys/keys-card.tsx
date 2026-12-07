import { useState } from 'react';
import { CardLayout } from '@/components/card-layout';
import { ConfirmButton } from '@/components/confirm-button';
import { EmptyState } from '@/components/empty-state';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { RowMeta } from '@/components/row-meta';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Plus } from '@/components/ui/icons';
import { formatDate } from '@/lib/format';
import { useNow } from '@/runs/use-runs';
import { KeyDialog, type KeyDialogProps } from './key-dialog';

/** A key as a row shows it. */
export interface KeyRow {
  id: string;
  name: string;
  /** Its first characters. */
  start: string;
  /** When it stops working, or null for never. */
  expiresAt: string | null;
  /** The line under its name. */
  description: string;
}

/** What the card is given. */
export interface KeysCardProps {
  description: string;
  /** What it says with no keys. */
  emptyTitle: string;
  /** What revoking one does. */
  revokeDescription: string;
  /** Newest first. */
  keys: readonly KeyRow[];
  onRevoke: (id: string) => void;
  /** What the dialog that makes one says and does. */
  dialog: Omit<KeyDialogProps, 'open' | 'onOpenChange'>;
}

/** A list of keys, each revoked on its own, and the dialog that makes one. */
export function KeysCard({ description, emptyTitle, revokeDescription, keys, onRevoke, dialog }: KeysCardProps) {
  const [isMakingKey, setIsMakingKey] = useState(false);
  const now = useNow(false);
  const hasExpired = (key: KeyRow) => key.expiresAt !== null && Date.parse(key.expiresAt) <= now;
  const makeKey = (
    <Button variant="info" size="sm" iconSlot={<Plus />} onClick={() => setIsMakingKey(true)} content="New key" />
  );

  return (
    <CardLayout
      level={2}
      description={description}
      actionSlot={keys.length > 0 ? makeKey : undefined}
      contentSlot={
        <>
          {keys.length === 0 ? (
            <EmptyState compact title={emptyTitle} actionSlot={makeKey} />
          ) : (
            <List
              label="Keys"
              contentSlot={keys.map((key) => (
                <ListItem
                  key={key.id}
                  title={key.name}
                  description={key.description}
                  meta={
                    <RowMeta
                      facts={[
                        <span key="start" className="font-mono">
                          {key.start}…
                        </span>,
                        key.expiresAt === null || hasExpired(key) ? null : `Expires ${formatDate(key.expiresAt)}`,
                      ]}
                      badgesSlot={hasExpired(key) ? <Badge variant="destructive-soft">Expired</Badge> : null}
                    />
                  }
                  actionSlot={
                    <ConfirmButton
                      size="sm"
                      title={`Revoke ${key.name}?`}
                      description={revokeDescription}
                      confirmLabel="Revoke"
                      onConfirm={() => onRevoke(key.id)}
                      content="Revoke"
                    />
                  }
                />
              ))}
            />
          )}
          <KeyDialog open={isMakingKey} onOpenChange={setIsMakingKey} {...dialog} />
        </>
      }
    />
  );
}
