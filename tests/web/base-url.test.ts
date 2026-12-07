import { describe, expect, it } from 'vitest';
import { baseUrlError } from '../../web/models/base-url.ts';

describe('baseUrlError', () => {
  it.each(['http://ollama:11434/v1', ' https://api.example.com/v1 '])('accepts %s', (value) => {
    const error = baseUrlError(value);

    expect(error).toBeUndefined();
  });

  it.each(['ftp://files.example.com/v1', 'file:///etc/passwd', 'not a url', ''])('refuses %s', (value) => {
    const error = baseUrlError(value);

    expect(error).toBeDefined();
  });
});
