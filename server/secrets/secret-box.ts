import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

// Seals secrets at rest: AES-256-GCM, with a key derived from the sealing key. Someone who reads the database without
// that key reads no secret.

/** What a sealed value starts with, so a later scheme can tell its own from this one. */
const VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';
/** GCM's recommended nonce length. */
const IV_BYTES = 12;
const KEY_BYTES = 32;
/** Fixed: the secret is the sealing key, and one salt keeps every sealed value readable after a restart. */
const SALT = 'ai-router/sealed-secrets';

/** A sealed value can't be opened: the sealing key changed, or the value is not one this box sealed. */
export class SealedValueError extends Error {
  /**
   * @param message - What is wrong.
   */
  constructor(message: string) {
    super(message);
    this.name = 'SealedValueError';
  }
}

/** Names and their sealed values: a server's environment, or a server's or a provider's HTTP headers. */
export type SealedEntries = Record<string, string>;

/** Seals and opens short secrets with one key. */
export interface SecretBox {
  seal: (plain: string) => string;
  /** @throws {@link SealedValueError} when the value can't be opened with this box's key. */
  open: (sealed: string) => string;
}

/**
 * Builds a box over a sealing key, derived once, at boot.
 *
 * @param secret - `AI_ROUTER_SECRET_KEY`, or the key the first start made.
 * @returns The box.
 */
export function createSecretBox(secret: string): SecretBox {
  const key = scryptSync(secret, SALT, KEY_BYTES);
  return {
    seal: (plain) => {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv(ALGORITHM, key, iv);
      const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
      return [VERSION, iv, cipher.getAuthTag(), data]
        .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
        .join(':');
    },
    open: (sealed) => {
      const [version, iv, tag, data] = sealed.split(':');
      const isMalformed = version !== VERSION || iv === undefined || tag === undefined || data === undefined;
      if (isMalformed) {
        throw new SealedValueError('The value is not sealed by this app.');
      }
      try {
        const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(iv, 'base64url'));
        decipher.setAuthTag(Buffer.from(tag, 'base64url'));
        return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
      } catch {
        throw new SealedValueError('The value was sealed with another key: was AI_ROUTER_SECRET_KEY changed?');
      }
    },
  };
}

/**
 * Seals every value of a name-to-value record, keeping the names readable.
 *
 * @param box - The box to seal with.
 * @param entries - Names and their plain values.
 * @returns The same names, each with its value sealed.
 */
export function sealEntries(box: SecretBox, entries: Readonly<Record<string, string>>): SealedEntries {
  return Object.fromEntries(Object.entries(entries).map(([name, value]) => [name, box.seal(value)]));
}

/**
 * Opens every value of a sealed record.
 *
 * @param box - The box that sealed them.
 * @param sealed - Names and their sealed values.
 * @returns The same names with their plain values.
 * @throws {@link SealedValueError} when a value can't be opened with this box's key.
 */
export function openEntries(box: SecretBox, sealed: Readonly<SealedEntries>): Record<string, string> {
  return Object.fromEntries(Object.entries(sealed).map(([name, value]) => [name, box.open(value)]));
}
