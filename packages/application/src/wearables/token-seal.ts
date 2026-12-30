import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Tokens at rest, for watch brands (ADR-0020 decision 7) under
 * `WEARABLE_TOKEN_KEY` and for Sign in with Apple (ADR-0032) under
 * `APPLE_TOKEN_KEY`: AES-256-GCM, each a 32-byte key given as base64. A sealed value is
 * IV (12 bytes) | tag (16 bytes) | ciphertext, and is bound to what it
 * belongs to (`context`, e.g. `polar:<account id>`) as associated data, so a
 * sealed value copied onto another row doesn't open.
 */

const IV_BYTES = 12;
const TAG_BYTES = 16;

export type TokenKey = Buffer & { readonly __tokenKey: true };

/** The key from its base64 form, or undefined when unset. A malformed key throws: half-configured is a mistake, not "off". */
export const tokenKeyFrom = (
  value: string | undefined,
  name = 'WEARABLE_TOKEN_KEY'
): TokenKey | undefined => {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  const key = Buffer.from(trimmed, 'base64');
  if (key.length !== 32) throw new Error(`${name} must be 32 bytes, base64-encoded`);
  return key as TokenKey;
};

export const seal = (key: TokenKey, context: string, value: unknown): Buffer => {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
};

/** Opens a sealed value; throws if it was changed, sealed under another key, or for another context. */
export const unseal = (key: TokenKey, context: string, sealed: Buffer): unknown => {
  if (sealed.length < IV_BYTES + TAG_BYTES) throw new Error('sealed value is too short');
  const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, IV_BYTES));
  decipher.setAAD(Buffer.from(context, 'utf8'));
  decipher.setAuthTag(sealed.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  const plain = Buffer.concat([
    decipher.update(sealed.subarray(IV_BYTES + TAG_BYTES)),
    decipher.final()
  ]);
  return JSON.parse(plain.toString('utf8')) as unknown;
};
