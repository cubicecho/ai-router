import {
  ArgumentKind,
  argumentsFrom,
  expandTemplate,
  fieldError,
  fieldsOfPrompt,
  fieldsOfSchema,
  fieldsOfTemplate,
  initialValues,
  stringsFrom,
  templateVariables,
} from '../../web/servers/schema-form.ts';

const SCHEMA = {
  type: 'object',
  properties: {
    text: { type: 'string', description: 'What to say.' },
    count: { type: 'integer', default: 2 },
    ratio: { type: ['number', 'null'] },
    loud: { type: 'boolean' },
    mood: { enum: ['calm', 'cross'], default: 'calm' },
    tags: { type: 'array', items: { type: 'string' } },
  },
  required: ['text', 'loud'],
};

describe('fieldsOfSchema', () => {
  it('gives each simple type a field of its own, and anything else a JSON box', () => {
    const fields = fieldsOfSchema(SCHEMA);
    expect(fields.map(({ key, name, kind, required }) => ({ key, name, kind, required }))).toEqual([
      { key: 'a0', name: 'text', kind: ArgumentKind.Text, required: true },
      { key: 'a1', name: 'count', kind: ArgumentKind.Integer, required: false },
      { key: 'a2', name: 'ratio', kind: ArgumentKind.Number, required: false },
      { key: 'a3', name: 'loud', kind: ArgumentKind.Flag, required: true },
      { key: 'a4', name: 'mood', kind: ArgumentKind.Choice, required: false },
      { key: 'a5', name: 'tags', kind: ArgumentKind.Json, required: false },
    ]);
    expect(fields[0]?.description).toBe('What to say.');
    expect(fields[4]?.options).toEqual(['calm', 'cross']);
  });

  it('asks for the whole arguments as JSON when it has no properties to read', () => {
    expect(fieldsOfSchema({ type: 'object' })).toEqual([]);
    expect(fieldsOfSchema(null)).toEqual([]);
    const [whole] = fieldsOfSchema({ anyOf: [{ type: 'object' }] });
    expect(whole).toMatchObject({ name: null, kind: ArgumentKind.Json });
  });
});

describe('initialValues and argumentsFrom', () => {
  it("starts from each schema's default, and sends what was typed", () => {
    const fields = fieldsOfSchema(SCHEMA);
    const values = initialValues(fields);
    expect(values).toEqual({
      texts: { a0: '', a5: '' },
      numbers: { a1: 2, a2: null },
      flags: { a3: false },
      choices: { a4: 'calm' },
    });
    expect(argumentsFrom(fields, values)).toEqual({ ok: false, error: 'text: Required.' });
    values.texts.a0 = 'hi';
    values.texts.a5 = '["a", "b"]';
    expect(argumentsFrom(fields, values)).toEqual({
      ok: true,
      arguments: { text: 'hi', count: 2, loud: false, mood: 'calm', tags: ['a', 'b'] },
    });
  });

  it('refuses a fraction for an integer and JSON that does not parse', () => {
    const fields = fieldsOfSchema(SCHEMA);
    const values = initialValues(fields);
    values.numbers.a1 = 1.5;
    expect(fields[1] && fieldError(fields[1], values)).toBe('Give a whole number.');
    values.texts.a5 = '[';
    expect(fields[5] && fieldError(fields[5], values)).toBe('Not valid JSON.');
  });

  it('sends an optional switch only when it is moved off its default', () => {
    const fields = fieldsOfSchema({ type: 'object', properties: { quiet: { type: 'boolean', default: true } } });
    const values = initialValues(fields);
    expect(argumentsFrom(fields, values)).toEqual({ ok: true, arguments: {} });
    values.flags.a0 = false;
    expect(argumentsFrom(fields, values)).toEqual({ ok: true, arguments: { quiet: false } });
  });

  it('sends the whole JSON object as the arguments', () => {
    const fields = fieldsOfSchema({ oneOf: [] });
    const values = initialValues(fields);
    values.texts.a0 = '{"a": 1}';
    expect(argumentsFrom(fields, values)).toEqual({ ok: true, arguments: { a: 1 } });
    values.texts.a0 = '[1]';
    expect(argumentsFrom(fields, values)).toEqual({ ok: false, error: 'Arguments: The arguments are a JSON object.' });
  });
});

describe('prompts and resource templates', () => {
  it('makes a text field of each prompt argument, and sends the ones typed or required', () => {
    const fields = fieldsOfPrompt([
      { name: 'name', description: 'Who.', required: true },
      { name: 'tone', required: false },
    ]);
    expect(fields.map(({ name, kind }) => ({ name, kind }))).toEqual([
      { name: 'name', kind: ArgumentKind.Text },
      { name: 'tone', kind: ArgumentKind.Text },
    ]);
    const values = initialValues(fields);
    values.texts.a0 = 'Ada';
    expect(stringsFrom(fields, values)).toEqual({ name: 'Ada' });
  });

  it("reads a template's variables and fills them, encoding a plain one", () => {
    expect(templateVariables('fixture://notes/{id}')).toEqual(['id']);
    expect(templateVariables('file:///{+path}{?q,limit}')).toEqual(['path', 'q', 'limit']);
    expect(expandTemplate('fixture://notes/{id}', { id: 'a b' })).toBe('fixture://notes/a%20b');
    expect(expandTemplate('file:///{+path}{?q,limit}', { path: 'docs/a.md', q: 'x y' })).toBe(
      'file:///docs/a.md?q=x%20y',
    );
    expect(fieldsOfTemplate('fixture://notes/{id}')).toMatchObject([{ name: 'id', required: true }]);
  });
});
