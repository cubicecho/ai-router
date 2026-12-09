import type { TestProviderQuery } from '@/__generated__/graphql';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { formatCount } from '@/lib/format';

/** What a provider's test is given. */
export interface ProviderTestResultProps {
  result: TestProviderQuery['testProvider'];
}

/**
 * What a provider answered when asked for its models: the models, or why it failed.
 *
 * @param props - The test's answer.
 * @returns The models as badges, or the error.
 */
export function ProviderTestResult({ result }: ProviderTestResultProps) {
  if (!result.ok) {
    return <Alert variant="destructive" title="It did not answer" description={result.error ?? 'No reason given.'} />;
  }
  if (result.models.length === 0) {
    return <Alert variant="warning" title="It answered with no models" />;
  }
  return (
    <div className="grid gap-2">
      <p className="text-foreground/70 text-sm">{formatCount(result.models.length, 'model')}</p>
      <ul className="flex flex-wrap gap-1.5" aria-label="Models">
        {result.models.map((model) => (
          <li key={model}>
            <Badge variant="secondary" className="font-mono">
              {model}
            </Badge>
          </li>
        ))}
      </ul>
    </div>
  );
}
