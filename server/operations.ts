// The operations the UI may send, read at boot from `web/graphql/<upstream>/`: the same files codegen types the UI
// from. The browser names an operation and sends its variables; the server sends the document it holds. So no
// browser, signed in or not, can send an upstream anything but these, each checked against the committed schema.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type DocumentNode,
  type FragmentDefinitionNode,
  Kind,
  type OperationDefinitionNode,
  type OperationTypeNode,
  parse,
  print,
  visit,
} from 'graphql';
import { GRAPHQL_FILE_EXTENSION } from './consts.ts';
import { byUpstreamAsync, type UpstreamId } from './upstreams.ts';

/** One operation the UI may send. */
export interface KnownOperation {
  /** Its name, which the browser sends. */
  name: string;
  /** `query`, `mutation` or `subscription`. */
  type: OperationTypeNode;
  /** The document sent upstream: the operation and every fragment it reaches. */
  document: string;
}

/** Each upstream's operations, by name. */
export type OperationCatalogue = Readonly<Record<UpstreamId, ReadonlyMap<string, KnownOperation>>>;

/** A problem with the operation files, found at boot. */
export class OperationFileError extends Error {
  override name = 'OperationFileError';
}

/** The code Node gives an error for a path that doesn't exist. */
const MISSING_PATH = 'ENOENT';

/**
 * Lists the `.graphql` files under a directory, at any depth.
 *
 * @param dir - The directory.
 * @returns Their paths, sorted.
 * @throws {@link OperationFileError} When the directory is missing.
 */
async function graphqlFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch((error: unknown) => {
    const isMissing = error instanceof Error && 'code' in error && error.code === MISSING_PATH;
    if (isMissing) {
      throw new OperationFileError(
        `${dir} doesn't exist: each upstream's operations are read from a folder of its own.`,
      );
    }
    throw error;
  });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(GRAPHQL_FILE_EXTENSION))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

/**
 * The names of the fragments a node spreads, directly.
 *
 * @param node - An operation or a fragment.
 * @returns The names.
 */
function spreadNames(node: OperationDefinitionNode | FragmentDefinitionNode): Set<string> {
  const names = new Set<string>();
  visit(node, {
    FragmentSpread(spread) {
      names.add(spread.name.value);
    },
  });
  return names;
}

/** An operation, with the name every operation here has. */
interface NamedOperation {
  name: string;
  definition: OperationDefinitionNode;
}

/**
 * Builds one operation's document from it and the fragments it reaches.
 *
 * @param operation - The operation.
 * @param fragments - The upstream's fragments, by name.
 * @returns The document's text.
 * @throws {@link OperationFileError} When it spreads a fragment no file defines.
 */
function documentOf(operation: NamedOperation, fragments: ReadonlyMap<string, FragmentDefinitionNode>): string {
  const reached = new Map<string, FragmentDefinitionNode>();
  const pending = [...spreadNames(operation.definition)];
  let name = pending.pop();
  while (name !== undefined) {
    const isNew = !reached.has(name);
    if (isNew) {
      const fragment = fragments.get(name);
      if (fragment === undefined) {
        throw new OperationFileError(`${operation.name} spreads ...${name}, which no file defines.`);
      }
      reached.set(name, fragment);
      pending.push(...spreadNames(fragment));
    }
    name = pending.pop();
  }
  const document: DocumentNode = { kind: Kind.DOCUMENT, definitions: [operation.definition, ...reached.values()] };
  return print(document);
}

/**
 * Reads one upstream's operations.
 *
 * @param dir - Its directory, `web/graphql/<upstream>`.
 * @returns Its operations, by name.
 * @throws {@link OperationFileError} For a missing directory, an anonymous operation, an operation or fragment name used twice, or a missing fragment.
 */
export async function readOperations(dir: string): Promise<Map<string, KnownOperation>> {
  const operations: NamedOperation[] = [];
  const fragments = new Map<string, FragmentDefinitionNode>();
  for (const file of await graphqlFiles(dir)) {
    for (const definition of parse(await readFile(file, 'utf8')).definitions) {
      if (definition.kind === Kind.FRAGMENT_DEFINITION) {
        if (fragments.has(definition.name.value)) {
          throw new OperationFileError(`${dir} names two fragments ${definition.name.value}.`);
        }
        fragments.set(definition.name.value, definition);
      } else if (definition.kind === Kind.OPERATION_DEFINITION) {
        if (definition.name === undefined) {
          throw new OperationFileError(`${file} holds an operation with no name.`);
        }
        operations.push({ name: definition.name.value, definition });
      }
    }
  }
  const known = new Map<string, KnownOperation>();
  for (const operation of operations) {
    const { name, definition } = operation;
    if (known.has(name)) {
      throw new OperationFileError(`${dir} names two operations ${name}.`);
    }
    known.set(name, { name, type: definition.operation, document: documentOf(operation, fragments) });
  }
  return known;
}

/**
 * Reads every upstream's operations.
 *
 * @param root - The directory holding one directory per upstream: `web/graphql`.
 * @returns The catalogue.
 * @throws {@link OperationFileError} When an upstream's directory is missing, or its files can't be used.
 */
export async function readOperationCatalogue(root: string): Promise<OperationCatalogue> {
  return byUpstreamAsync((id) => readOperations(join(root, id)));
}
