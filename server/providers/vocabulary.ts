// The words of a provider, as served.

/** Why a provider's models are left out of `/v1/models`. */
export const ModelListSkip = {
  /** It did not answer within the list's timeout. */
  Timeout: 'timeout',
  /** It answered 401 or 403: its key is wrong, or it needs one. */
  RefusedKey: 'refused_key',
  /** It could not be reached: refused, reset, or no such host. */
  Unreachable: 'unreachable',
  /** It answered, but with another error or no OpenAI model list. */
  BadAnswer: 'bad_answer',
} as const;
export type ModelListSkip = (typeof ModelListSkip)[keyof typeof ModelListSkip];
