import { describe, expect, it } from 'vitest';
import { LOCAL_PERSON } from '../../server/auth.ts';
import { LOCAL_PERSON_ID } from '../../web/lib/session.ts';

describe('the local person', () => {
  it('has the id the server gives it', () => {
    expect(LOCAL_PERSON_ID).toBe(LOCAL_PERSON.id);
  });
});
