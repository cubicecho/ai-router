import { createSecretBox, SealedValueError } from '../../server/secrets/secret-box.ts';
import { TEST_SECRET_KEY } from '../helpers.ts';

describe('createSecretBox', () => {
  it('opens what it sealed', () => {
    const box = createSecretBox(TEST_SECRET_KEY);
    expect(box.open(box.seal('sk-provider-key'))).toBe('sk-provider-key');
  });

  it('never leaves the plain value in what it sealed', () => {
    const box = createSecretBox(TEST_SECRET_KEY);
    expect(box.seal('sk-provider-key')).not.toContain('sk-provider-key');
  });

  it('refuses a value sealed with another key', () => {
    const sealed = createSecretBox(TEST_SECRET_KEY).seal('sk-provider-key');
    const other = createSecretBox(`${TEST_SECRET_KEY}-other`);
    expect(() => other.open(sealed)).toThrow(SealedValueError);
  });

  it('refuses a value it did not seal', () => {
    expect(() => createSecretBox(TEST_SECRET_KEY).open('sk-plain')).toThrow(SealedValueError);
  });
});
