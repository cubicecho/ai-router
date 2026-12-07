import { describe, expect, it } from 'vitest';
import { httpUrlError } from '../../web/lib/http-url.ts';

describe('httpUrlError', () => {
  it.each(['http://ollama:11434/v1', ' https://api.example.com/v1 '])('accepts %s', (value) => {
    const error = httpUrlError(value);

    expect(error).toBeUndefined();
  });

  it.each(['ftp://files.example.com/v1', 'file:///etc/passwd', 'not a url', ''])('refuses %s', (value) => {
    const error = httpUrlError(value);

    expect(error).toBeDefined();
  });
});
