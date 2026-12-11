import type { WorkspaceSettingsQuery } from '@/__generated__/graphql';

/** The workspace, as the settings page reads it. */
export type SettingsWorkspace = NonNullable<WorkspaceSettingsQuery['workspace']>;

/** One of the workspace's runners. */
export type SettingsRunner = SettingsWorkspace['runners'][number];

/** Everything the settings page reads besides the workspace: what it can pick from. */
export interface SettingsChoices {
  providers: WorkspaceSettingsQuery['providers'];
  pools: WorkspaceSettingsQuery['pools'];
  servers: WorkspaceSettingsQuery['servers'];
  machines: WorkspaceSettingsQuery['machines'];
}
