/** The cache keys of the usage queries. */
export const USAGE_QUERY_KEYS = {
  all: ['usage'] as const,
  /** The report the usage cards read: the last `USAGE_CARD_DEFAULTS.days` days. */
  report: ['usage', 'report'] as const,
};
