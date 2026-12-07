// The UI's tunable values, one group per concept they tune. Imports nothing.

/** How much of mcp-router's lists the Tools area reads at once. */
export interface ToolsListSettings {
  /** The most servers a page or picker reads: what mcp-router's cost bound allows beside their live state. */
  serverLimit: number;
  /** The most servers found on the network that are listed. */
  lanServerLimit: number;
  /** How many registry entries a page of results holds. */
  registryPageSize: number;
  /** How many of the latest calls the activity section shows. */
  recentCalls: number;
}

/** The Tools area's list defaults. */
export const TOOLS_LIST_DEFAULTS: Readonly<ToolsListSettings> = Object.freeze({
  serverLimit: 200,
  lanServerLimit: 100,
  registryPageSize: 30,
  recentCalls: 100,
});

/** How the runs screens page. */
export interface RunsListSettings {
  /** How many runs a page shows. */
  perPage: number;
}

/** The runs screens' defaults. */
export const RUNS_LIST_DEFAULTS: Readonly<RunsListSettings> = Object.freeze({
  perPage: 25,
});

/** The pickers that choose one thing from a list. */
export interface PickerSettings {
  /** How many choices a picker lists before it offers a search box. */
  maxChoicesWithoutSearch: number;
}

/** The pickers' defaults. */
export const PICKER_DEFAULTS: Readonly<PickerSettings> = Object.freeze({
  maxChoicesWithoutSearch: 8,
});
