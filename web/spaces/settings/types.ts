import type { SpaceSettingsQuery } from '@/__generated__/graphql';

/** The space, as the settings page reads it. */
export type SettingsSpace = NonNullable<SpaceSettingsQuery['space']>;

/** One of the space's runners. */
export type SettingsRunner = SettingsSpace['runners'][number];

/** Everything the settings page reads besides the space: what it can pick from. */
export interface SettingsChoices {
  providers: SpaceSettingsQuery['providers'];
  servers: SpaceSettingsQuery['servers'];
  machines: SpaceSettingsQuery['machines'];
}
