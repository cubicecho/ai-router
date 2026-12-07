import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { buildSchema, parse, validate } from 'graphql';
import { afterEach, describe, expect, it } from 'vitest';
import { OperationFileError, readOperationCatalogue, readOperations } from '../../server/operations.ts';
import { UPSTREAM_IDS } from '../../server/upstreams.ts';
import { operationDir, removeOperationDirs } from './helpers.ts';

const ROOT = path.join(import.meta.dirname, '../..');

afterEach(async () => {
  await removeOperationDirs();
});

describe('readOperations', () => {
  it('holds each operation with the fragments it reaches, and no others', async () => {
    const dir = await operationDir({
      'a/fragments.graphql':
        'fragment Inner on T { id }\nfragment Outer on T { ...Inner name }\nfragment Unused on T { id }',
      'a/queries.graphql': 'query Things { things { ...Outer } }\nmutation Rename($id: ID!) { rename(id: $id) { id } }',
    });
    const operations = await readOperations(path.join(dir, 'a'));
    expect([...operations.keys()].sort()).toEqual(['Rename', 'Things']);
    const things = operations.get('Things');
    expect(things?.type).toBe('query');
    expect(things?.document).toContain('fragment Outer');
    expect(things?.document).toContain('fragment Inner');
    expect(things?.document).not.toContain('Unused');
  });

  it.each<{ name: string; files: Record<string, string>; problem: RegExp }>([
    { name: 'an operation with no name', files: { 'a/q.graphql': '{ things { id } }' }, problem: /no name/ },
    {
      name: 'an operation name used twice',
      files: { 'a/q.graphql': 'query A { a }', 'a/r.graphql': 'query A { b }' },
      problem: /two operations A/,
    },
    { name: 'a missing fragment', files: { 'a/q.graphql': 'query A { a { ...Gone } }' }, problem: /Gone/ },
  ])('refuses $name', async ({ files, problem }) => {
    const dir = await operationDir(files);

    const reading = readOperations(path.join(dir, 'a'));

    await expect(reading).rejects.toThrow(OperationFileError);
    await expect(reading).rejects.toThrow(problem);
  });

  it('refuses a fragment name used twice', async () => {
    const dir = await operationDir({
      'a/q.graphql': 'query A { a { ...F } }\nfragment F on T { id }',
      'a/r.graphql': 'fragment F on T { name }',
    });

    const reading = readOperations(path.join(dir, 'a'));

    await expect(reading).rejects.toThrow(/two fragments F/);
  });

  it('refuses an upstream with no folder', async () => {
    const dir = await operationDir({});

    const reading = readOperations(path.join(dir, 'nothing'));

    await expect(reading).rejects.toThrow(OperationFileError);
  });

  it('reads an upstream with an empty folder as none', async () => {
    const dir = await operationDir({});

    const operations = await readOperations(path.join(dir, 'agent-router'));

    expect(operations.size).toBe(0);
  });
});

describe("the UI's operations", () => {
  it.each(UPSTREAM_IDS)('for %s each validate against its committed schema', async (upstream) => {
    const catalogue = await readOperationCatalogue(path.join(ROOT, 'web', 'graphql'));
    const schema = buildSchema(await readFile(path.join(ROOT, 'schemas', `${upstream}.graphql`), 'utf-8'));
    const problems = [...catalogue[upstream].values()].flatMap((operation) =>
      validate(schema, parse(operation.document)).map((error) => `${operation.name}: ${error.message}`),
    );
    expect(problems).toEqual([]);
  });
});
