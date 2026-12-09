import type { TestServerMutation } from '@/__generated__/graphql';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { Alert } from '@/components/ui/alert';
import { CodeBlock } from '@/components/ui/code';
import { formatCount } from '@/lib/format';

/** What a server's test is given. */
export interface ServerTestResultProps {
  result: TestServerMutation['testServer'];
}

/**
 * What testing a server found: its tools, or why it failed, with the child's stderr where it wrote any.
 *
 * @param props - The test's answer.
 * @returns The tools as rows, or the error.
 */
export function ServerTestResult({ result }: ServerTestResultProps) {
  if (!result.ok) {
    return (
      <>
        <Alert variant="destructive" title="It did not connect" description="What it said is below." />
        <CodeBlock content={result.error ?? 'No reason given.'} wrap maxHeight="md" title="Error" />
      </>
    );
  }
  if (result.tools.length === 0) {
    return <Alert variant="warning" title="It connected, and offers no tools" />;
  }
  return (
    <>
      <p className="text-foreground/70 text-sm">{formatCount(result.tools.length, 'tool')}</p>
      <List
        label="Tools"
        contentSlot={result.tools.map((tool) => (
          <ListItem key={tool.name} title={tool.name} titleClassName="font-mono" description={tool.description} />
        ))}
      />
    </>
  );
}
