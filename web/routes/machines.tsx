import { ComingPage } from '@/shell/coming-page';

/** The machines and their workers. A placeholder until workers dial in. */
export function MachinesRoute() {
  return (
    <ComingPage
      title="Machines"
      description="The computers your workers run on."
      coming={[
        'Each machine with its workers.',
        'Each worker: online or not, its spaces, harnesses and limits, and the task it is running.',
      ]}
    />
  );
}
