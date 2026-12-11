import type { Tool } from '@cubicecho/mcp-host';
import MiniSearch from 'minisearch';

/** A tool a search found, with how well it matched. */
export interface ToolMatch {
  tool: Tool;
  /** Its MiniSearch (BM25+) score against the query; only the order and the ratio between two mean anything. */
  score: number;
}

/** What a tool is indexed as: one document per tool, by its position in the list searched. */
interface ToolDocument {
  id: number;
  name: string;
  description: string;
  parameters: string;
}

/** How much a match in each field counts: the name most, as it says what the tool does in the fewest words. */
const FIELD_BOOST = { name: 3, description: 1, parameters: 0.5 };

/** Shortest query term that also matches longer words it begins (`refund` → `refunds`). */
const MIN_PREFIX_LENGTH = 3;

/** Shortest query term that also matches near-misses (`invocie` → `invoice`). */
const MIN_FUZZY_LENGTH = 5;

/** The edit distance a fuzzy term may be off by, as a fraction of its length. */
const FUZZY_DISTANCE = 0.2;

/** The boundary inside a camelCase word, where `setFlagRollout` is split into `set`, `flag`, `rollout`. */
const CAMEL_BOUNDARY_RE = /(?<=[a-z0-9])(?=[A-Z])/;

/** Words too common in tool text and requests to tell tools apart. */
const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'as',
  'at',
  'be',
  'by',
  'for',
  'from',
  'i',
  'in',
  'is',
  'it',
  'me',
  'my',
  'of',
  'on',
  'or',
  'such',
  'that',
  'the',
  'then',
  'this',
  'to',
  'with',
  'you',
]);

/**
 * Turns a document token into its index terms: the lower-cased word, plus its camelCase parts. MiniSearch's own
 * tokenizer has already split `snake_case` at the underscores.
 *
 * @param token - One token of a tool's field.
 * @returns The terms, or null for a stop word.
 */
function indexTerms(token: string): string[] | null {
  const lower = token.toLowerCase();
  if (STOP_WORDS.has(lower)) {
    return null;
  }
  const parts = token
    .split(CAMEL_BOUNDARY_RE)
    .map((part) => part.toLowerCase())
    .filter((part) => part.length > 1 && part !== lower && STOP_WORDS.has(part) === false);
  return [lower, ...new Set(parts)];
}

/**
 * Turns a query token into its search term.
 *
 * @param token - One token of the query.
 * @returns The lower-cased word, or null for a stop word.
 */
function queryTerm(token: string): string | null {
  const lower = token.toLowerCase();
  return STOP_WORDS.has(lower) ? null : lower;
}

/**
 * Writes a tool's parameters as text: each one's name and description.
 *
 * @param tool - The tool.
 * @returns The text.
 */
function parametersOf(tool: Tool): string {
  return Object.entries(tool.inputSchema.properties ?? {})
    .map(([name, schema]) => {
      const description =
        typeof schema === 'object' && schema !== null && 'description' in schema ? schema.description : '';
      return `${name} ${typeof description === 'string' ? description : ''}`;
    })
    .join(' ');
}

/**
 * Ranks tools against what a task is about, with MiniSearch over each tool's name and title, description, and
 * parameters, as the skills server ranks skills: any query word may match, and a longer one matches the words it
 * begins and near-misses too.
 *
 * @param tools - The tools to rank.
 * @param query - What the task is about, such as the person's prompt.
 * @param limit - The most to answer.
 * @returns The tools that match, best first.
 */
export function searchTools(tools: readonly Tool[], query: string, limit: number): ToolMatch[] {
  const index = new MiniSearch<ToolDocument>({
    fields: ['name', 'description', 'parameters'],
    storeFields: [],
    processTerm: indexTerms,
    searchOptions: {
      processTerm: queryTerm,
      boost: FIELD_BOOST,
      combineWith: 'OR',
      prefix: (term) => term.length >= MIN_PREFIX_LENGTH,
      fuzzy: (term) => (term.length >= MIN_FUZZY_LENGTH ? FUZZY_DISTANCE : false),
    },
  });
  index.addAll(
    tools.map((tool, id) => ({
      id,
      name: `${tool.name} ${tool.title ?? ''}`,
      description: tool.description ?? '',
      parameters: parametersOf(tool),
    })),
  );
  const matches = index.search(query).flatMap(({ id, score }) => {
    const tool = tools[Number(id)];
    return tool === undefined ? [] : [{ tool, score }];
  });
  return matches.slice(0, limit);
}
