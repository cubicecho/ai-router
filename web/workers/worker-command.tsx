import { Code, CodeBlock } from '@/components/ui/code';
import { CopyButton } from '@/components/ui/copy-button';
import { ROUTER_URL_PLACEHOLDER, WORKER_KEY_PLACEHOLDER, workerCommandOf } from './shapes';

/** The package a worker runs. */
const WORKER_PACKAGE = '@cubicecho/agent-router-worker';

/** What the how-to is given. */
export interface WorkerCommandProps {
  /** The worker's key, when it is being shown; the placeholder otherwise. */
  workerKey?: string | undefined;
}

/** How to start a worker on another machine: install its package, then one command. */
export function WorkerCommand({ workerKey }: WorkerCommandProps) {
  const install = `npm install -g ${WORKER_PACKAGE}`;
  const command = workerCommandOf(ROUTER_URL_PLACEHOLDER, workerKey ?? WORKER_KEY_PLACEHOLDER);
  return (
    <div className="grid gap-2">
      <p className="text-foreground/60 text-sm">
        On the other machine, install the worker, then start it with its key. Put agent-router's address in{' '}
        <Code>AGENT_ROUTER_URL</Code>, and the MCP servers its runs may use in <Code>worker.json</Code>.
      </p>
      <CodeBlock language="sh" content={install} wrap actionSlot={<CopyButton value={install} label="Copy it" />} />
      <CodeBlock
        language="sh"
        content={command}
        wrap
        actionSlot={<CopyButton value={command} label="Copy the command" />}
      />
    </div>
  );
}
