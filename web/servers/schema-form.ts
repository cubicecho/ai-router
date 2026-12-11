import { isRecord } from '../lib/is-record.ts';

// A tool's JSON Schema, a prompt's arguments or a resource template's variables as the fields of a try-it form, and
// the values typed back as the arguments to send. Plain types (string, number, integer, boolean, enum) get a field of
// their own; anything else is JSON typed into a box.

/** What kind of field an argument is typed into. */
export const ArgumentKind = {
  /** A text box. */
  Text: 'text',
  /** A number box; `integer` refuses a fraction. */
  Number: 'number',
  Integer: 'integer',
  /** A switch. */
  Flag: 'flag',
  /** A pick of the schema's `enum`. */
  Choice: 'choice',
  /** JSON typed into a box: an object, an array, or a type with no field of its own. */
  Json: 'json',
} as const;
export type ArgumentKind = (typeof ArgumentKind)[keyof typeof ArgumentKind];

/** One argument as a form field. */
export interface ArgumentField {
  /** The field's key in the form's values: `a0`, `a1`, ... so an argument's name never has to be a form path. */
  key: string;
  /** The argument's name, or null for the arguments as a whole, typed as one JSON object. */
  name: string | null;
  kind: ArgumentKind;
  required: boolean;
  description: string | null;
  /** The values a `choice` picks from, as strings; the schema's own values are in `choiceValues`. */
  options: string[];
  /** The schema's `enum`, in the order of `options`. */
  choiceValues: unknown[];
  /** The schema's `default`, when it gave one. */
  defaultValue: unknown;
}

/** What a try-it form holds: a record per kind of control, each keyed by {@link ArgumentField.key}. */
export interface ArgumentValues {
  texts: Record<string, string>;
  numbers: Record<string, number | null>;
  flags: Record<string, boolean>;
  choices: Record<string, string | null>;
}

/** The arguments a form's values make, or why they can't be sent. */
export type ArgumentsOutcome = { ok: true; arguments: Record<string, unknown> } | { ok: false; error: string };

/** What a field's key starts with. */
const KEY_PREFIX = 'a';
/** What JSON is indented by in a box. */
const JSON_INDENT = 2;
/** The JSON Schema type that stands for no value, dropped from a type list. */
const NULL_TYPE = 'null';

/**
 * Reads the one type a schema names, leaving `null` out of a list.
 *
 * @param schema - A property's schema.
 * @returns The type, or undefined when it names none or several.
 */
function typeOf(schema: Record<string, unknown>): string | undefined {
  const { type } = schema;
  if (typeof type === 'string') {
    return type;
  }
  if (Array.isArray(type)) {
    const named = type.filter((entry): entry is string => typeof entry === 'string' && entry !== NULL_TYPE);
    return named.length === 1 ? named[0] : undefined;
  }
  return undefined;
}

/**
 * Picks the field a property is typed into.
 *
 * @param schema - The property's schema.
 * @returns Its kind.
 */
function kindOf(schema: Record<string, unknown>): ArgumentKind {
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return ArgumentKind.Choice;
  }
  switch (typeOf(schema)) {
    case 'string':
      return ArgumentKind.Text;
    case 'number':
      return ArgumentKind.Number;
    case 'integer':
      return ArgumentKind.Integer;
    case 'boolean':
      return ArgumentKind.Flag;
    default:
      return ArgumentKind.Json;
  }
}

/**
 * Builds a field.
 *
 * @param index - Its place in the form.
 * @param name - The argument's name, or null for the arguments as a whole.
 * @param schema - Its schema.
 * @param required - Whether it must be given.
 * @returns The field.
 */
function fieldOf(
  index: number,
  name: string | null,
  schema: Record<string, unknown>,
  required: boolean,
): ArgumentField {
  const choiceValues = Array.isArray(schema.enum) ? schema.enum : [];
  return {
    key: `${KEY_PREFIX}${index}`,
    name,
    kind: name === null ? ArgumentKind.Json : kindOf(schema),
    required,
    description: typeof schema.description === 'string' ? schema.description : null,
    options: choiceValues.map((value) => (typeof value === 'string' ? value : JSON.stringify(value))),
    choiceValues,
    defaultValue: schema.default,
  };
}

/**
 * Turns a tool's input schema into its form's fields.
 *
 * @param schema - The tool's JSON Schema.
 * @returns A field per property; one JSON field for the whole arguments when the schema has no `properties` to read
 *   but asks for more than an empty object.
 */
export function fieldsOfSchema(schema: unknown): ArgumentField[] {
  if (!isRecord(schema)) {
    return [];
  }
  const { properties } = schema;
  if (!isRecord(properties)) {
    const isOpen = ['anyOf', 'oneOf', 'allOf', 'additionalProperties', '$ref'].some((word) => word in schema);
    return isOpen ? [fieldOf(0, null, {}, false)] : [];
  }
  const required = new Set(
    Array.isArray(schema.required) ? schema.required.filter((name) => typeof name === 'string') : [],
  );
  return Object.entries(properties).map(([name, property], index) =>
    fieldOf(index, name, isRecord(property) ? property : {}, required.has(name)),
  );
}

/**
 * Turns a prompt's arguments into its form's fields: each is a string.
 *
 * @param args - The prompt's arguments.
 * @returns A text field each.
 */
export function fieldsOfPrompt(
  args: ReadonlyArray<{ name: string; description?: string | null; required: boolean }>,
): ArgumentField[] {
  return args.map(({ name, description, required }, index) =>
    fieldOf(index, name, { type: 'string', description }, required),
  );
}

/**
 * Lists the variables of a resource template: each `{name}`, or `{+name}` and the like with its operator.
 *
 * @param uriTemplate - The template.
 * @returns Its variables' names, each once, in order.
 */
export function templateVariables(uriTemplate: string): string[] {
  const names = [...uriTemplate.matchAll(/\{[+#./;?&]?([^}]+)\}/g)].flatMap(([, list = '']) =>
    list.split(',').map((name) => name.replace(/\*$|:\d+$/, '').trim()),
  );
  return [...new Set(names)];
}

/** How each RFC 6570 operator writes its variables: what comes first, between them, and whether named or encoded. */
const OPERATORS: Readonly<Record<string, { first: string; separator: string; named: boolean; encoded: boolean }>> =
  Object.freeze({
    '': { first: '', separator: ',', named: false, encoded: true },
    '+': { first: '', separator: ',', named: false, encoded: false },
    '#': { first: '#', separator: ',', named: false, encoded: false },
    '.': { first: '.', separator: '.', named: false, encoded: true },
    '/': { first: '/', separator: '/', named: false, encoded: true },
    ';': { first: ';', separator: ';', named: true, encoded: true },
    '?': { first: '?', separator: '&', named: true, encoded: true },
    '&': { first: '&', separator: '&', named: true, encoded: true },
  });

/**
 * Fills a resource template's variables, as a form for its variables typed them: RFC 6570's simple values, without
 * lists, maps or prefixes.
 *
 * @param uriTemplate - The template.
 * @param values - Each variable's value; an empty one is left out.
 * @returns The URI.
 */
export function expandTemplate(uriTemplate: string, values: Readonly<Record<string, string>>): string {
  return uriTemplate.replace(/\{([+#./;?&]?)([^}]+)\}/g, (_whole, operator: string, list: string) => {
    const { first, separator, named, encoded } = OPERATORS[operator] ?? OPERATORS[''];
    const parts = list.split(',').flatMap((variable) => {
      const name = variable.replace(/\*$|:\d+$/, '').trim();
      const value = values[name] ?? '';
      if (value === '') {
        return [];
      }
      const written = encoded ? encodeURIComponent(value) : encodeURI(value);
      return [named ? `${name}=${written}` : written];
    });
    return parts.length === 0 ? '' : `${first}${parts.join(separator)}`;
  });
}

/**
 * Turns a template's variables into its form's fields: each is a required string.
 *
 * @param uriTemplate - The template.
 * @returns A text field per variable.
 */
export function fieldsOfTemplate(uriTemplate: string): ArgumentField[] {
  return templateVariables(uriTemplate).map((name, index) => fieldOf(index, name, { type: 'string' }, true));
}

/**
 * The values a form starts with: each schema's default where it gave one, otherwise empty.
 *
 * @param fields - The form's fields.
 * @returns The starting values.
 */
export function initialValues(fields: readonly ArgumentField[]): ArgumentValues {
  const values: ArgumentValues = { texts: {}, numbers: {}, flags: {}, choices: {} };
  for (const field of fields) {
    const given = field.defaultValue;
    if (field.kind === ArgumentKind.Flag) {
      values.flags[field.key] = given === true;
    } else if (field.kind === ArgumentKind.Number || field.kind === ArgumentKind.Integer) {
      values.numbers[field.key] = typeof given === 'number' ? given : null;
    } else if (field.kind === ArgumentKind.Choice) {
      const index = field.choiceValues.indexOf(given);
      values.choices[field.key] = index === -1 ? null : (field.options[index] ?? null);
    } else if (field.kind === ArgumentKind.Json) {
      values.texts[field.key] = given === undefined ? '' : JSON.stringify(given, null, JSON_INDENT);
    } else {
      values.texts[field.key] = typeof given === 'string' ? given : '';
    }
  }
  return values;
}

/**
 * Says what is wrong with one field's value.
 *
 * @param field - The field.
 * @param values - The form's values.
 * @returns The problem, or undefined when the value can be sent.
 */
export function fieldError(field: ArgumentField, values: ArgumentValues): string | undefined {
  const { key, kind, required } = field;
  if (kind === ArgumentKind.Number || kind === ArgumentKind.Integer) {
    const value = values.numbers[key] ?? null;
    if (value === null) {
      return required ? 'Give a number.' : undefined;
    }
    return kind === ArgumentKind.Integer && !Number.isInteger(value) ? 'Give a whole number.' : undefined;
  }
  if (kind === ArgumentKind.Choice) {
    return required && (values.choices[key] ?? null) === null ? 'Pick one.' : undefined;
  }
  if (kind === ArgumentKind.Text) {
    return required && (values.texts[key] ?? '') === '' ? 'Required.' : undefined;
  }
  if (kind === ArgumentKind.Json) {
    const text = (values.texts[key] ?? '').trim();
    if (text === '') {
      return required ? 'Required.' : undefined;
    }
    try {
      const parsed: unknown = JSON.parse(text);
      return field.name === null && !isRecord(parsed) ? 'The arguments are a JSON object.' : undefined;
    } catch {
      return 'Not valid JSON.';
    }
  }
  return undefined;
}

/**
 * Reads one field's value as the argument to send.
 *
 * @param field - The field, already checked by {@link fieldError}.
 * @param values - The form's values.
 * @returns The value, or undefined to leave the argument out.
 */
function argumentOf(field: ArgumentField, values: ArgumentValues): unknown {
  const { key, kind, required } = field;
  switch (kind) {
    case ArgumentKind.Flag: {
      const value = values.flags[key] ?? false;
      // An optional switch left at its default says nothing the server doesn't assume.
      const isDefault = value === (field.defaultValue === true);
      return required || !isDefault ? value : undefined;
    }
    case ArgumentKind.Number:
    case ArgumentKind.Integer:
      return values.numbers[key] ?? undefined;
    case ArgumentKind.Choice: {
      const index = field.options.indexOf(values.choices[key] ?? '');
      return index === -1 ? undefined : field.choiceValues[index];
    }
    case ArgumentKind.Json: {
      const text = (values.texts[key] ?? '').trim();
      return text === '' ? undefined : JSON.parse(text);
    }
    default: {
      const text = values.texts[key] ?? '';
      return text === '' && !required ? undefined : text;
    }
  }
}

/**
 * Turns a form's values into the arguments to send.
 *
 * @param fields - The form's fields.
 * @param values - What was typed.
 * @returns The arguments, an empty value left out; or the first field's problem, named.
 */
export function argumentsFrom(fields: readonly ArgumentField[], values: ArgumentValues): ArgumentsOutcome {
  const args: Record<string, unknown> = {};
  for (const field of fields) {
    const error = fieldError(field, values);
    if (error !== undefined) {
      return { ok: false, error: `${field.name ?? 'Arguments'}: ${error}` };
    }
    const value = argumentOf(field, values);
    if (field.name === null) {
      return { ok: true, arguments: isRecord(value) ? value : {} };
    }
    if (value !== undefined) {
      args[field.name] = value;
    }
  }
  return { ok: true, arguments: args };
}

/**
 * Turns a prompt's or template's form values into strings by name.
 *
 * @param fields - The form's fields, every one text.
 * @param values - What was typed.
 * @returns Each argument typed, by name; an empty optional one left out.
 */
export function stringsFrom(fields: readonly ArgumentField[], values: ArgumentValues): Record<string, string> {
  const strings: Record<string, string> = {};
  for (const field of fields) {
    const text = values.texts[field.key] ?? '';
    if (field.name !== null && (text !== '' || field.required)) {
      strings[field.name] = text;
    }
  }
  return strings;
}

/**
 * Writes a result as indented JSON.
 *
 * @param value - The result.
 * @returns The JSON.
 */
export function formatJson(value: unknown): string {
  return JSON.stringify(value, null, JSON_INDENT) ?? 'null';
}
