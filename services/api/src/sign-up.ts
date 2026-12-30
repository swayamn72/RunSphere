import type { Database } from '@runsphere/db';
import {
  isAdult,
  isHomeArea,
  kolkataDate,
  LEGAL_POLICY_VERSION,
  normalizeUsername,
  usernameProblem,
  USERNAME_PROBLEM_MESSAGE
} from '@runsphere/domain';

/** What every way of signing up or in shares: the answers and the new account. */

export const genericAuthError = { message: 'Invalid sign-in details' };

export const SUSPENDED_MESSAGE =
  'This account is suspended. Contact support if you believe that is wrong.';

/**
 * The checks every new account passes, whichever way it signs up: the 18+
 * check from a date of birth (ADR-0014; checked, then dropped, migration 052),
 * a valid username if one was chosen, and a home area from the list. Returns
 * the message to send with a 400, or the normalised username.
 */
export const signUpProblem = (details: {
  dateOfBirth: string;
  username?: string | undefined;
  homeArea?: string | undefined;
}): { problem: string } | { username: string | undefined } => {
  if (!isAdult(details.dateOfBirth, kolkataDate(new Date())))
    return { problem: 'You need to be 18 or older to use TURFR.' };
  const username = details.username === undefined ? undefined : normalizeUsername(details.username);
  if (username !== undefined) {
    const problem = usernameProblem(username);
    if (problem) return { problem: USERNAME_PROBLEM_MESSAGE[problem] };
  }
  if (details.homeArea !== undefined && !isHomeArea(details.homeArea))
    return { problem: 'Pick your area from the list.' };
  return { username };
};

/**
 * Creates an account with everything a new runner starts with, inside the
 * caller's transaction. `passwordHash` is null for a Google or
 * Apple sign-up (ADR-0018, ADR-0032); `emailVerified` is true only when the
 * provider vouched for the address.
 */
export const createAccount = async (
  client: Pick<Database, 'query'>,
  account: {
    email: string;
    passwordHash: string | null;
    username: string | undefined;
    homeArea: string | undefined;
    emailVerified: boolean;
  }
): Promise<string> => {
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO accounts (email, password_hash, age_asserted_at, age_policy_version,
       username, age_checked_by_birth_date, home_area,
       email_verified_at, email_verification_status, trust_established_at)
     VALUES ($1, $2, now(), $3,
       COALESCE($4, 'runner_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
       true, $5,
       CASE WHEN $6::boolean THEN now() END,
       CASE WHEN $6::boolean THEN 'verified' ELSE 'private_pilot' END,
       CASE WHEN $6::boolean THEN now() END)
     RETURNING id`,
    [
      account.email,
      account.passwordHash,
      LEGAL_POLICY_VERSION,
      account.username ?? null,
      account.homeArea ?? null,
      account.emailVerified
    ]
  );
  const created = inserted.rows[0]!.id;
  // The server's version, not the client's: the sign-up screen links
  // to the live legal pages, which always show this text, and a
  // client-supplied string could name text that never existed.
  await client.query(
    'INSERT INTO consent_history (account_id, consent_type, granted, policy_version) VALUES ($1, $2, true, $3)',
    [created, 'age_assertion', LEGAL_POLICY_VERSION]
  );
  // New sign-ups get ADR-0014's defaults; the onboarding screen shows
  // and saves the choice.
  await client.query(
    'INSERT INTO privacy_settings (account_id) VALUES ($1) ON CONFLICT (account_id) DO NOTHING',
    [created]
  );
  // A profile from the start, named after the username until the runner
  // picks a display name, so lists that join profiles always include them.
  await client.query(
    `INSERT INTO profiles (account_id, display_name, cosmetic)
     SELECT id, username, '{"avatarKey":"default"}'::jsonb FROM accounts WHERE id = $1
     ON CONFLICT (account_id) DO NOTHING`,
    [created]
  );
  return created;
};
