import { ComingPage } from '@/shell/coming-page';

/** The MCP servers. A placeholder until step 2. */
export function ServersRoute() {
  return (
    <ComingPage
      title="Servers"
      description="MCP servers: a URL, or a command the app runs, with its secrets."
      coming={['Add, edit and test a server.', 'See the tools it offers.']}
    />
  );
}
