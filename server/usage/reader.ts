// Reads the token counts a provider reports out of its answer as the answer goes by: never a tokenizer.

/** The token counts one answer reported. */
export interface ReportedUsage {
  inputTokens: number;
  outputTokens: number;
}

/** The prefix of a server-sent event's data line. */
const SSE_DATA_PREFIX = 'data:';
/** What a data line holds when it carries token counts; lines without it are not parsed. */
const USAGE_KEY = '"usage"';

/** The names of the input count: chat completions', then the Responses API's. */
const INPUT_NAMES = ['prompt_tokens', 'input_tokens'] as const;
/** The names of the output count: chat completions', then the Responses API's. */
const OUTPUT_NAMES = ['completion_tokens', 'output_tokens'] as const;

/**
 * Tells whether a value is a JSON object.
 *
 * @param value - The value.
 * @returns True for an object that is not null or an array.
 */
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Reads one count out of a usage object, under whichever of its names it has.
 *
 * @param usage - The provider's usage object.
 * @param names - The count's names.
 * @returns The count, or undefined when no name holds a whole number that is not negative.
 */
function tokenCount(usage: Record<string, unknown>, names: readonly string[]): number | undefined {
  const value = names.map((name) => usage[name]).find((candidate) => typeof candidate === 'number');
  const isCount = typeof value === 'number' && Number.isInteger(value) && value >= 0;
  return isCount ? value : undefined;
}

/**
 * Finds the token counts in a provider's JSON: an answer, or one event of a stream.
 *
 * @param json - The parsed JSON.
 * @returns The counts, or undefined when it reports none.
 *
 * @remarks
 * Chat completions, completions and embeddings carry `usage.prompt_tokens` and `usage.completion_tokens`. The Responses
 * API carries `usage.input_tokens` and `usage.output_tokens`, and nests the whole response under `response` in its
 * stream events (`response.completed`). An embedding has no output, so a missing side counts as zero.
 */
export function readUsage(json: unknown): ReportedUsage | undefined {
  if (!isObject(json)) {
    return undefined;
  }
  const holder = isObject(json.response) ? json.response : json;
  const { usage } = holder;
  if (!isObject(usage)) {
    return undefined;
  }
  const inputTokens = tokenCount(usage, INPUT_NAMES);
  const outputTokens = tokenCount(usage, OUTPUT_NAMES);
  const reportsNone = inputTokens === undefined && outputTokens === undefined;
  return reportsNone ? undefined : { inputTokens: inputTokens ?? 0, outputTokens: outputTokens ?? 0 };
}

/**
 * Parses text as JSON and finds the token counts in it.
 *
 * @param text - An answer's body, or the payload of one stream event.
 * @returns The counts, or undefined when the text is not JSON or reports none.
 */
function readUsageText(text: string): ReportedUsage | undefined {
  try {
    return readUsage(JSON.parse(text));
  } catch {
    return undefined;
  }
}

/** Watches an answer's body go by, chunk by chunk, and finds the token counts in it. */
export interface UsageReader {
  /** Takes the next chunk of the body, as it was received. */
  push: (chunk: Uint8Array) => void;
  /** What the body reported, once it has all gone by: a stream's last report wins. Undefined when it reported none. */
  result: () => ReportedUsage | undefined;
}

/**
 * Builds a reader for one answer.
 *
 * @param isEventStream - True for a server-sent event stream, false for one JSON document.
 * @param maxBodyBytes - A JSON document larger than this is not kept or read. A stream is read a line at a time, so it
 *   has no limit.
 * @returns The reader.
 */
export function createUsageReader(isEventStream: boolean, maxBodyBytes: number): UsageReader {
  const decoder = new TextDecoder();
  /** A stream's unfinished last line, or a JSON body so far. */
  let pending = '';
  let byteCount = 0;
  let found: ReportedUsage | undefined;

  const readLine = (line: string): void => {
    const isUsageEvent = line.startsWith(SSE_DATA_PREFIX) && line.includes(USAGE_KEY);
    if (isUsageEvent) {
      found = readUsageText(line.slice(SSE_DATA_PREFIX.length)) ?? found;
    }
  };

  const push = (chunk: Uint8Array): void => {
    byteCount += chunk.byteLength;
    const isTooLarge = !isEventStream && byteCount > maxBodyBytes;
    if (isTooLarge) {
      pending = '';
      return;
    }
    pending += decoder.decode(chunk, { stream: true });
    if (isEventStream) {
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      lines.forEach(readLine);
    }
  };

  const result = (): ReportedUsage | undefined => {
    if (isEventStream) {
      readLine(pending);
      pending = '';
      return found;
    }
    return byteCount > maxBodyBytes ? undefined : readUsageText(pending);
  };

  return { push, result };
}
