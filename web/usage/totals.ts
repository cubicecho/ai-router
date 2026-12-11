/** Calls and tokens, added up. */
export interface UsageCounts {
  requests: number;
  inputTokens: number;
  outputTokens: number;
}

/** One day's counts for a provider, model and workspace, as `usageReport` answers them. */
export interface UsageReportRow extends UsageCounts {
  providerName: string;
  model: string;
  workspaceId?: string | null;
}

/** A provider's model, with its counts over every day and workspace. */
export interface ModelUsage extends UsageCounts {
  providerName: string;
  model: string;
}

/** No calls and no tokens. */
const NONE: UsageCounts = { requests: 0, inputTokens: 0, outputTokens: 0 };

/**
 * Adds two sets of counts.
 *
 * @param left - One.
 * @param right - The other.
 * @returns Their sums.
 */
function added(left: UsageCounts, right: UsageCounts): UsageCounts {
  return {
    requests: left.requests + right.requests,
    inputTokens: left.inputTokens + right.inputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
  };
}

/**
 * Adds a report up per provider and model, over its days and workspaces.
 *
 * @param rows - The report.
 * @returns One entry per provider and model, by provider name, then model.
 */
export function usageByModel(rows: readonly UsageReportRow[]): ModelUsage[] {
  const byModel = new Map<string, ModelUsage>();
  for (const row of rows) {
    const key = `${row.providerName}/${row.model}`;
    const sofar = byModel.get(key) ?? { providerName: row.providerName, model: row.model, ...NONE };
    byModel.set(key, { ...sofar, ...added(sofar, row) });
  }
  return [...byModel.values()].sort(
    (left, right) => left.providerName.localeCompare(right.providerName) || left.model.localeCompare(right.model),
  );
}

/**
 * Adds up one workspace's part of a report.
 *
 * @param rows - The report.
 * @param workspaceId - The workspace.
 * @returns Its counts over every day, provider and model; nothing counted is all zeros.
 */
export function usageOfWorkspace(rows: readonly UsageReportRow[], workspaceId: string): UsageCounts {
  return rows.filter((row) => row.workspaceId === workspaceId).reduce(added, NONE);
}
