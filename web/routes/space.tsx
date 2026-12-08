import { useParams } from '@tanstack/react-router';
import { ComingPage } from '@/shell/coming-page';

/** One space: its task list. A placeholder until tasks are built. */
export function SpaceRoute() {
  const { slug } = useParams({ from: '/app/spaces/$slug' });
  return (
    <ComingPage
      title={slug}
      description={`The space's tasks, and its doors at /s/${slug}/v1 and /s/${slug}/mcp.`}
      coming={[
        'Its tasks: running and queued first, with status, runner, worker and last activity.',
        'A New task box with a runner picker.',
        'Settings: its models, servers, runners, workers and system prompt.',
      ]}
    />
  );
}
