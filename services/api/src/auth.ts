import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import argon2 from 'argon2';
import { withTransaction, type Database } from '@runsphere/db';

const accessLifetimeSeconds = 15 * 60;
const refreshLifetimeDays = 30;
const selectorBytes = 18;
/** How long after first use a refresh token may be replayed without revoking its family (M1.2). */
export const refreshReuseGraceSeconds = 30;

interface AccessClaims {
  sub: string;
  exp: number;
  /**
   * The session (refresh-token family) this token belongs to (R3). Signing
   * out or a revoked session ends the token at once, not when it expires.
   * Absent on tokens minted outside a session (tests, scripts).
   */
  sid?: string;
}
interface RefreshTokenRecord {
  id: string;
  family_id: string;
  account_id: string;
  token_hash: string;
  superseded: boolean;
}

const encode = (value: string) => Buffer.from(value).toString('base64url');
/**
 * Refresh tokens are 48 random bytes behind a selector, so a fast hash is as
 * strong as a slow one: nobody can guess their way through 2^384. argon2 is
 * for passwords people choose, and using it here cost a memory-hard hash and
 * verify on every refresh. Tokens stored before this change are still argon2
 * and are checked as such until they rotate out.
 */
const refreshTokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
const refreshTokenMatches = async (stored: string, token: string): Promise<boolean> => {
  if (stored.startsWith('$argon2')) return argon2.verify(stored, token);
  const expected = Buffer.from(refreshTokenHash(token));
  const actual = Buffer.from(stored);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
};
const selectorHash = (selector: string) => createHash('sha256').update(selector).digest('hex');
const sign = (value: string, secret: string) =>
  createHmac('sha256', secret).update(value).digest('base64url');
const parseRefreshToken = (token: string) => {
  const [selector, verifier] = token.split('.');
  return selector && verifier && token.split('.').length === 2 ? { selector, verifier } : undefined;
};
const newRefreshToken = () => {
  const selector = randomBytes(selectorBytes).toString('base64url');
  const verifier = randomBytes(48).toString('base64url');
  return { token: `${selector}.${verifier}`, selector };
};

export const createAccessToken = (
  accountId: string,
  secret: string,
  sessionId?: string
): string => {
  const claims: AccessClaims = {
    sub: accountId,
    exp: Math.floor(Date.now() / 1000) + accessLifetimeSeconds,
    ...(sessionId ? { sid: sessionId } : {})
  };
  const payload = encode(JSON.stringify(claims));
  return `${payload}.${sign(payload, secret)}`;
};

export const verifyAccessToken = (token: string, secret: string): string | undefined =>
  verifyAccessClaims(token, secret)?.sub;

/** The verified claims, for the session check; undefined when invalid or expired. */
export const verifyAccessClaims = (
  token: string,
  secret: string
): { sub: string; sid?: string } | undefined => {
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return undefined;
  // Compared as bytes: a non-ASCII signature can match the expected length in
  // characters but not in bytes, and `timingSafeEqual` throws on that rather
  // than answering no (review, 2026-12-07).
  const given = Buffer.from(signature);
  const wanted = Buffer.from(sign(payload, secret));
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return undefined;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as AccessClaims;
    if (typeof claims.sub !== 'string' || !(claims.exp > Math.floor(Date.now() / 1000)))
      return undefined;
    return typeof claims.sid === 'string'
      ? { sub: claims.sub, sid: claims.sid }
      : { sub: claims.sub };
  } catch {
    return undefined;
  }
};

const insertRefreshToken = async (db: Pick<Database, 'query'>, familyId: string) => {
  const refresh = newRefreshToken();
  await db.query(
    'INSERT INTO refresh_tokens (family_id, selector_hash, token_hash, expires_at) VALUES ($1, $2, $3, now() + $4::interval)',
    [
      familyId,
      selectorHash(refresh.selector),
      refreshTokenHash(refresh.token),
      `${refreshLifetimeDays} days`
    ]
  );
  return refresh.token;
};

export const issueSession = async (db: Database, accountId: string, secret: string) => {
  // Expired sessions are pruned by the worker (`session_prune`), not here on
  // every sign-in.
  const family = await db.query<{ id: string }>(
    'INSERT INTO refresh_token_families (account_id, token_hash, expires_at) VALUES ($1, $2, now() + $3::interval) RETURNING id',
    [accountId, `legacy-${randomBytes(24).toString('hex')}`, `${refreshLifetimeDays} days`]
  );
  const refreshToken = await insertRefreshToken(db, family.rows[0]!.id);
  return {
    accessToken: createAccessToken(accountId, secret, family.rows[0]!.id),
    refreshToken,
    expiresInSeconds: accessLifetimeSeconds
  };
};

const revokeFamily = (db: Database, familyId: string) =>
  db.query(
    'UPDATE refresh_token_families SET revoked_at = coalesce(revoked_at, now()) WHERE id = $1',
    [familyId]
  );

export const rotateSession = async (db: Database, refreshToken: string, secret: string) => {
  const parsed = parseRefreshToken(refreshToken);
  if (!parsed) return undefined;
  const token = await db.query<RefreshTokenRecord>(
    `SELECT token.id, token.family_id, family.account_id, token.token_hash,
       token.superseded_at IS NOT NULL AS superseded
     FROM refresh_tokens token JOIN refresh_token_families family ON family.id = token.family_id
     WHERE token.selector_hash = $1 AND token.expires_at > now() AND family.expires_at > now() AND family.revoked_at IS NULL`,
    [selectorHash(parsed.selector)]
  );
  const current = token.rows[0];
  if (!current) return undefined;
  // A token replaced by a retry (below) coming back means two copies of the
  // session are in use, which is what theft looks like: end it.
  if (
    (current.id && !(await refreshTokenMatches(current.token_hash, refreshToken))) ||
    current.superseded
  ) {
    await revokeFamily(db, current.family_id);
    return undefined;
  }
  // Everything from here runs in one transaction under the session's lock.
  // Marking the token used and issuing its successor used to be two separate
  // writes outside it, so a copy replayed between them found the token spent
  // but no successor yet to replace, issued one of its own, and the session
  // ended up with two live successors: the fork B48 closed, reopened by
  // timing. Now a replay waits for the first use to finish and then sees
  // exactly what it left behind.
  const outcome = await withTransaction(
    db,
    async (client): Promise<{ next: string } | 'revoke' | 'refuse'> => {
      const family = await client.query<{ id: string }>(
        `SELECT id FROM refresh_token_families
         WHERE id = $1 AND revoked_at IS NULL AND expires_at > now() FOR UPDATE`,
        [current.family_id]
      );
      // Ended while this request waited for the lock (sign-out, reuse, erasure).
      if (!family.rows[0]) return 'refuse';
      const state = await client.query<{
        unused: boolean;
        superseded: boolean;
        recent: boolean;
        moved_on: boolean;
      }>(
        `SELECT token.used_at IS NULL AS unused,
           token.superseded_at IS NOT NULL AS superseded,
           coalesce(token.used_at > now() - $2::interval, false) AS recent,
           EXISTS (SELECT 1 FROM refresh_tokens successor
             WHERE successor.family_id = token.family_id AND successor.id <> token.id
               AND successor.created_at >= token.used_at AND successor.used_at IS NOT NULL)
             AS moved_on
         FROM refresh_tokens token WHERE token.id = $1`,
        [current.id, `${refreshReuseGraceSeconds} seconds`]
      );
      const row = state.rows[0];
      // Replaced by a retry while this request waited: two copies are in use.
      if (!row || row.superseded) return 'revoke';
      if (row.unused) {
        await client.query('UPDATE refresh_tokens SET used_at = now() WHERE id = $1', [current.id]);
      } else {
        // Reuse of a spent refresh token normally means theft, so the whole
        // family is revoked. The exception (M1.2) is a repeat within a few
        // seconds of the first use: that is a client whose refresh response was
        // lost on a flaky connection retrying, and revoking would sign a runner
        // out for having bad signal. Outside the window the theft rule applies
        // unchanged.
        //
        // A retry must not fork the session, though (B48). It replaces the
        // successor it was owed: that successor is marked superseded and a new
        // one issued. If the successor was already used, the chain has moved on
        // and this is no lost response; and if a superseded token is ever
        // presented (above), two parties hold the session, so it ends.
        if (!row.recent || row.moved_on) return 'revoke';
        await client.query(
          `UPDATE refresh_tokens successor SET superseded_at = now()
           FROM refresh_tokens token
           WHERE token.id = $2 AND successor.family_id = $1 AND successor.id <> token.id
             AND successor.created_at >= token.used_at AND successor.used_at IS NULL
             AND successor.superseded_at IS NULL`,
          [current.family_id, current.id]
        );
      }
      const next = await insertRefreshToken(client, current.family_id);
      // The session lasts 30 days from its last use, not from sign-in: someone
      // who opens the app every day stays signed in, and only a session left
      // idle for 30 days ends. The family used to keep its first expiry, so every
      // runner was signed out 30 days after signing in however much they ran.
      await client.query(
        `UPDATE refresh_token_families
         SET rotated_at = now(), expires_at = greatest(expires_at, now() + $2::interval)
         WHERE id = $1`,
        [current.family_id, `${refreshLifetimeDays} days`]
      );
      return { next };
    }
  );
  if (outcome === 'refuse') return undefined;
  if (outcome === 'revoke') {
    await revokeFamily(db, current.family_id);
    return undefined;
  }
  const next = outcome.next;
  return {
    accessToken: createAccessToken(current.account_id, secret, current.family_id),
    refreshToken: next,
    expiresInSeconds: accessLifetimeSeconds
  };
};

export const revokeSession = async (db: Database, refreshToken: string): Promise<void> => {
  const parsed = parseRefreshToken(refreshToken);
  if (!parsed) return;
  const token = await db.query<{ family_id: string }>(
    'SELECT family_id FROM refresh_tokens WHERE selector_hash = $1',
    [selectorHash(parsed.selector)]
  );
  if (token.rows[0]) await revokeFamily(db, token.rows[0].family_id);
};

export const hashPassword = (password: string) => argon2.hash(password, { type: argon2.argon2id });
export const verifyPassword = (hash: string, password: string) => argon2.verify(hash, password);
