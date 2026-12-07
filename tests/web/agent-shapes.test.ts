import { describe, expect, it } from 'vitest';
import { factsOf, parseDocument, refusalOf } from '../../web/agents/shapes.ts';
import { RequestError } from '../../web/lib/gql.ts';

// The editor reads what is typed as a document, and lists why the server refused a save; the pages read facts out of
// a stored document whose shape is not trusted.

describe('parseDocument', () => {
  it('reads one JSON object as the document', () => {
    const parsed = parseDocument('{"id": "helper", "model": {"model": "local/qwen"}}');

    expect(parsed).toEqual({ document: { id: 'helper', model: { model: 'local/qwen' } } });
  });

  it('says text that is not JSON is not JSON', () => {
    const parsed = parseDocument('{"id": ');

    expect(parsed).toEqual({ error: expect.stringContaining('That is not JSON') });
  });

  it.each([
    { text: '[]', shape: 'an array' },
    { text: '"helper"', shape: 'a string' },
    { text: 'null', shape: 'null' },
  ])('refuses $shape, which is JSON but not one object', ({ text }) => {
    const parsed = parseDocument(text);

    expect(parsed).toEqual({ error: 'An agent document is one JSON object.' });
  });
});

describe('refusalOf', () => {
  it("lists a refused save's errors and warnings", () => {
    const error = new RequestError('Invalid document.', 'BAD_USER_INPUT', {
      errors: ['model.model is required'],
      warnings: ['tools.servers is ignored'],
    });

    const refusal = refusalOf(error);

    expect(refusal).toEqual({ errors: ['model.model is required'], warnings: ['tools.servers is ignored'] });
  });

  it('keeps only the strings the server listed', () => {
    const error = new RequestError('Invalid document.', 'BAD_USER_INPUT', { errors: ['bad id', 3, null] });

    const refusal = refusalOf(error);

    expect(refusal).toEqual({ errors: ['bad id'], warnings: [] });
  });

  it('is null for a refusal that lists no errors', () => {
    const error = new RequestError('Invalid document.', 'BAD_USER_INPUT', { warnings: ['tools.servers is ignored'] });

    expect(refusalOf(error)).toBeNull();
  });

  it('is null for a failure with another code', () => {
    const error = new RequestError('Not signed in.', 'UNAUTHENTICATED', { errors: ['bad id'] });

    expect(refusalOf(error)).toBeNull();
  });

  it('is null for an error that is not the request client', () => {
    expect(refusalOf(new Error('Network down'))).toBeNull();
  });
});

describe('factsOf', () => {
  it('reads the name, description, model, temperature and side tasks', () => {
    const facts = factsOf({
      name: 'Helper',
      description: 'Answers questions.',
      model: { model: 'local/qwen', temperature: 0.3 },
      tasks: { title: { model: 'local/small' }, summary: {}, memory: { model: '' } },
    });

    expect(facts).toEqual({
      name: 'Helper',
      description: 'Answers questions.',
      model: 'local/qwen',
      temperature: 0.3,
      tasks: [
        { name: 'title', model: 'local/small' },
        { name: 'summary', model: null },
        { name: 'memory', model: '' },
      ],
    });
  });

  it('reads each fact on its own, so one of the wrong type is null and the rest still read', () => {
    const facts = factsOf({
      name: 42,
      description: 'Answers questions.',
      model: { model: 'local/qwen', temperature: '0.3' },
    });

    expect(facts).toMatchObject({
      name: null,
      description: 'Answers questions.',
      model: 'local/qwen',
      temperature: null,
    });
  });

  it.each([
    { document: null, shape: 'null' },
    { document: 'helper', shape: 'a string' },
    { document: { model: 'local/qwen', tasks: ['title'] }, shape: 'a model and tasks that are not objects' },
  ])('reads no facts from $shape', ({ document }) => {
    const facts = factsOf(document);

    expect(facts).toEqual({ name: null, description: null, model: null, temperature: null, tasks: [] });
  });
});
