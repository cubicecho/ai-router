import { ComingPage } from '@/shell/coming-page';

/** The model providers. A placeholder until step 2. */
export function ProvidersRoute() {
  return (
    <ComingPage
      title="Providers"
      description="OpenAI-compatible model servers: a URL and a key."
      coming={['Add, edit and test a provider.', 'See the models it offers.']}
    />
  );
}
