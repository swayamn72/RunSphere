import { withTransaction, type Database } from '@runsphere/db';
import { audit } from './audit.js';
import { issueSession } from './auth.js';
import { loadRestrictions } from './sanction-guard.js';
import { createAccount, genericAuthError, signUpProblem, SUSPENDED_MESSAGE } from './sign-up.js';

/**
 * Signing in with an account somewhere else, the part Google (ADR-0018) and
 * Apple (ADR-0035) share. The caller has already proved who is asking; this
 * decides whether that signs in, links or creates a TURFR account.
 */

export interface ProvenIdentity {
  /** The provider's stable account id. */
  readonly subject: string;
  /** A verified address; undefined when the provider gave none. */
  readonly email?: string | undefined;
  /** Whether the provider runs this mailbox today, so its word is enough to link by address. */
  readonly authoritative: boolean;
}

export type GrantResult =
  | { readonly ok: true; readonly sealed: Buffer }
  /** `refused`: the runner has to start over. `unavailable`: worth trying again. */
  | { readonly ok: false; readonly reason: 'refused' | 'unavailable'; readonly error?: string };

export interface ProviderSignInRequest {
  readonly database: Database;
  readonly authSecret: string;
  readonly provider: 'google' | 'apple';
  readonly identity: ProvenIdentity;
  readonly details: {
    readonly dateOfBirth?: string | undefined;
    readonly username?: string | undefined;
    readonly homeArea?: string | undefined;
  };
  /** Apple only: the sealed token to keep with the link, for revoking later. */
  readonly grant?: () => Promise<GrantResult>;
}

type Session = Awaited<ReturnType<typeof issueSession>>;

export interface ProviderSignInAnswer {
  readonly code: 200 | 201 | 400 | 401 | 403 | 409 | 428 | 503;
  readonly body:
    Session | { message: string } | { status: 'needs_details'; message: string; grant?: string };
  /** What went wrong getting the grant, for the log. */
  readonly grantError?: string | undefined;
}

const PROVIDER_NAME = { google: 'Google', apple: 'Apple' } as const;

const grantRefusal = (failed: Extract<GrantResult, { ok: false }>): ProviderSignInAnswer => ({
  ...(failed.reason === 'refused'
    ? { code: 401, body: genericAuthError }
    : { code: 503, body: { message: 'Service unavailable' } }),
  grantError: failed.error
});

export const signInWithProvider = async ({
  database,
  authSecret,
  provider,
  identity,
  details,
  grant
}: ProviderSignInRequest): Promise<ProviderSignInAnswer> => {
  const suspended = async (accountId: string): Promise<ProviderSignInAnswer | undefined> => {
    const restrictions = await loadRestrictions(database, accountId);
    return restrictions.signInBlocked
      ? { code: 403, body: { message: restrictions.statement ?? SUSPENDED_MESSAGE } }
      : undefined;
  };
  const session = async (accountId: string, code: 200 | 201): Promise<ProviderSignInAnswer> => ({
    code,
    body: await issueSession(database, accountId, authSecret)
  });

  const linked = await database.query<{ id: string; withdrawn: boolean }>(
    `SELECT account.id,
       (account.deleted_at IS NOT NULL OR account.deletion_requested_at IS NOT NULL) AS withdrawn
     FROM account_identities identity JOIN accounts account ON account.id = identity.account_id
     WHERE identity.provider = $1 AND identity.provider_subject = $2`,
    [provider, identity.subject]
  );
  if (linked.rows[0]) {
    const { id, withdrawn } = linked.rows[0];
    if (withdrawn) return { code: 401, body: genericAuthError };
    const blocked = await suspended(id);
    if (blocked) return blocked;
    // A runner who removed TURFR in their Apple settings and came back has a
    // new token, and the one on file is dead. Best effort: they are already
    // proven, so Apple being slow must not keep them out.
    const renewed = await grant?.();
    await database.query(
      `UPDATE account_identities SET last_used_at = now(),
         sealed_refresh_token = COALESCE($3, sealed_refresh_token)
       WHERE provider = $1 AND provider_subject = $2`,
      [provider, identity.subject, renewed?.ok ? renewed.sealed : null]
    );
    return {
      ...(await session(id, 200)),
      ...(renewed && !renewed.ok ? { grantError: renewed.error ?? renewed.reason } : {})
    };
  }

  // Only an account that already exists can do without an address.
  const email = identity.email;
  if (!email)
    return {
      code: 400,
      body: {
        message: `${PROVIDER_NAME[provider]} didn’t share an email address. Sign up with your email instead.`
      }
    };

  const sameEmail = await database.query<{
    id: string;
    email_verified: boolean;
    withdrawn: boolean;
  }>(
    `SELECT id, email_verified_at IS NOT NULL AS email_verified,
       (deleted_at IS NOT NULL OR deletion_requested_at IS NOT NULL) AS withdrawn
     FROM accounts WHERE lower(email) = lower($1)`,
    [email]
  );
  const existing = sameEmail.rows[0];
  if (existing) {
    if (existing.withdrawn) return { code: 401, body: genericAuthError };
    if (!existing.email_verified || !identity.authoritative)
      return {
        code: 409,
        body: {
          message: 'You already have an account with this email. Sign in with your password.'
        }
      };
    const blocked = await suspended(existing.id);
    if (blocked) return blocked;
    const granted = await grant?.();
    if (granted && !granted.ok) return grantRefusal(granted);
    const added = await database.query<{ id: string }>(
      `INSERT INTO account_identities
         (account_id, provider, provider_subject, sealed_refresh_token)
       VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id`,
      [existing.id, provider, identity.subject, granted?.sealed ?? null]
    );
    if (added.rows[0]) {
      await audit(database, existing.id, `${provider}_sign_in.linked`, 'account', existing.id);
    } else {
      // Nothing inserted: this account already has a different account of this
      // provider linked, or a parallel request linked this one first.
      const holder = await database.query<{ account_id: string }>(
        `SELECT account_id FROM account_identities
         WHERE provider = $1 AND provider_subject = $2`,
        [provider, identity.subject]
      );
      if (holder.rows[0]?.account_id !== existing.id)
        return {
          code: 409,
          body: {
            message: `This account uses a different ${PROVIDER_NAME[provider]} account. Sign in with that one.`
          }
        };
    }
    return session(existing.id, 200);
  }

  // Refuse bad details before spending a one-use code on them.
  const { dateOfBirth } = details;
  const checked =
    dateOfBirth === undefined ? undefined : signUpProblem({ ...details, dateOfBirth });
  if (checked && 'problem' in checked) return { code: 400, body: { message: checked.problem } };
  const granted = await grant?.();
  if (granted && !granted.ok) return grantRefusal(granted);
  if (!checked)
    return {
      code: 428,
      body: {
        status: 'needs_details',
        message: 'Add your date of birth to finish signing up.',
        ...(granted ? { grant: granted.sealed.toString('base64') } : {})
      }
    };
  try {
    const id = await withTransaction(database, async (client) => {
      const created = await createAccount(client, {
        email,
        passwordHash: null,
        username: checked.username,
        homeArea: details.homeArea,
        emailVerified: true
      });
      await client.query(
        `INSERT INTO account_identities
           (account_id, provider, provider_subject, sealed_refresh_token)
         VALUES ($1, $2, $3, $4)`,
        [created, provider, identity.subject, granted?.sealed ?? null]
      );
      await audit(client, created, `${provider}_sign_in.linked`, 'account', created);
      return created;
    });
    return await session(id, 201);
  } catch (error) {
    const failure = error as { code?: string; constraint?: string };
    if (failure.code === '23505' && failure.constraint === 'accounts_username_unique')
      return { code: 409, body: { message: 'That username is taken. Try another.' } };
    if (failure.code === '23505')
      return { code: 409, body: { message: 'Account could not be created' } };
    throw error;
  }
};
