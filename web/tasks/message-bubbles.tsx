import { Markdown } from '@/components/markdown';
import { CodeBlock } from '@/components/ui/code';
import { Clock, UserRound } from '@/components/ui/icons';
import { JSON_INDENT } from '@/consts';
import { type ConversationMessage, messageText } from './conversation';

/** What a person's message is drawn with. */
interface PersonBubbleProps {
  text: string;
  /** The small line above it: who, and how. */
  label: string;
  /** Sent, but the run has not said it took it yet. */
  isPending?: boolean | undefined;
}

/** A person's message, on the reader's side of the conversation. */
function PersonBubble({ text, label, isPending = false }: PersonBubbleProps) {
  return (
    <div className="flex flex-col items-end gap-1">
      <span className="flex items-center gap-1 text-foreground/60 text-xs">
        {isPending ? <Clock className="size-3" /> : <UserRound className="size-3" />}
        {label}
      </span>
      <div
        className={
          isPending
            ? 'max-w-[85%] rounded-lg border border-foreground/20 border-dashed px-3 py-2 text-foreground/70'
            : 'max-w-[85%] rounded-lg bg-secondary px-3 py-2'
        }
      >
        <Markdown content={text} />
      </div>
    </div>
  );
}

/** A message a person sent the task, as the conversation stored it. */
export function UserBubble({ text }: { text: string }) {
  return <PersonBubble text={text} label="You" />;
}

/** A message a run was handed while it ran. */
export function SteerBubble({ text }: { text: string }) {
  return <PersonBubble text={text} label="You, while it ran" />;
}

/** A steer sent and not yet taken by the run. */
export function PendingSteerBubble({ text }: { text: string }) {
  return <PersonBubble text={text} label="Sending to the run…" isPending />;
}

/**
 * A stored message of the conversation, drawn by who said it.
 *
 * @param props - The message.
 * @returns Its bubble, or its text.
 */
export function StoredMessage({ message }: { message: ConversationMessage }) {
  const text = messageText(message.content);
  switch (message.role) {
    case 'user':
      return <UserBubble text={text} />;
    case 'assistant':
      return text === '' ? null : <Markdown content={text} />;
    case 'system':
      return <p className="text-foreground/60 text-sm">{text}</p>;
    default:
      return (
        <CodeBlock
          title={message.role}
          content={text === '' ? JSON.stringify(message.content, null, JSON_INDENT) : text}
          wrap
          maxHeight="sm"
        />
      );
  }
}
