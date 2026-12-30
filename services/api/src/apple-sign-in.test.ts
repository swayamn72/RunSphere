import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Database } from '@runsphere/db';
import { buildApp } from './app.js';
import { createTestApple } from './apple-test-double.js';

/** ADR-0032 without a database: what is refused before anything is stored. */

const SECRET = 'apple-sign-in-test-secret';
let apple: Awaited<ReturnType<typeof createTestApple>>;
let app: ReturnType<typeof buildApp>;
const query = vi.fn(async (_sql: string) => ({ rows: [] as unknown[] }));
const db = { query, connect: vi.fn(), end: vi.fn() } as unknown as Database;

beforeAll(async () => {
  apple = await createTestApple();
  app = buildApp({ db, authSecret: SECRET, apple: apple.auth });
});
afterAll(() => app.close());

let nextClient = 0;
const post = (payload: Record<string, unknown>, target = app) =>
  target.inject({
    method: 'POST',
    url: '/v1/auth/apple',
    remoteAddress: `198.51.100.${(nextClient += 1)}`,
    payload
  });
const user = { subject: 'unit-sub', email: 'unit@icloud.com' };

describe('POST /v1/auth/apple', () => {
  it('is off until the Apple settings are filled in', async () => {
    const off = buildApp({ db, authSecret: SECRET, apple: undefined });
    expect((await post(await apple.signIn(user), off)).statusCode).toBe(503);
    await off.close();
  });

  it('refuses a token that is not proven, and reads nothing', async () => {
    query.mockClear();
    const signed = await apple.signIn(user);
    const response = await post({ ...signed, nonce: 'x'.repeat(36) });
    expect(response.statusCode).toBe(401);
    expect(query).not.toHaveBeenCalled();
  });

  it('refuses a new account from an underage runner before spending the code', async () => {
    const before = apple.state.exchanges;
    const response = await post({ ...(await apple.signIn(user)), dateOfBirth: '2015-01-01' });
    expect(response.statusCode).toBe(400);
    expect(apple.state.exchanges).toBe(before);
  });

  it('says so when Apple gave no address for a new account', async () => {
    const response = await post(await apple.signIn({ subject: 'no-email' }));
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      message: 'Apple didn’t share an email address. Sign up with your email instead.'
    });
  });

  it('refuses a sign-up with no code, or a code that is someone else’s', async () => {
    const mine = await apple.signIn(user);
    const withoutCode = { identityToken: mine.identityToken, nonce: mine.nonce };
    expect((await post(withoutCode)).statusCode).toBe(401);
    const theirs = await apple.signIn({ subject: 'somebody-else' });
    expect(
      (await post({ ...withoutCode, authorizationCode: theirs.authorizationCode })).statusCode
    ).toBe(401);
  });

  it('refuses a grant that was sealed for someone else', async () => {
    const theirs = await post(await apple.signIn({ subject: 'other', email: 'o@icloud.com' }));
    expect(theirs.statusCode).toBe(428);
    const { identityToken, nonce } = await apple.signIn(user);
    const response = await post({
      identityToken,
      nonce,
      grant: (theirs.json() as { grant: string }).grant,
      dateOfBirth: '1990-01-01'
    });
    expect(response.statusCode).toBe(401);
  });

  it('asks the runner to try again when Apple is down', async () => {
    const signed = await apple.signIn(user);
    apple.state.down = true;
    const response = await post(signed);
    apple.state.down = false;
    expect(response.statusCode).toBe(503);
  });
});
