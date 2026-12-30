import { createDatabase, type Database } from '@runsphere/db';
import { retryFailedChallengeFinish } from './challenge-scoring.js';

/**
 * Explicit operator retry for one failed scoring event:
 * `node dist/retry-challenge.js <outbox event ID>`. `DATABASE_URL` must be set,
 * with no `POSTGRES_*` fallback, so it can't reach a database nobody named.
 */
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const retry = async (args: readonly string[], databaseUrl: string | undefined): Promise<number> => {
  const eventId = args[0];
  if (args.length !== 1 || !eventId || !uuid.test(eventId)) {
    console.error('Usage: node dist/retry-challenge.js <outbox event ID>');
    return 1;
  }
  if (!databaseUrl) {
    console.error('Set DATABASE_URL first.');
    return 1;
  }
  let db: Database | undefined;
  try {
    db = createDatabase(databaseUrl);
    if (await retryFailedChallengeFinish(db, eventId)) {
      console.log('Challenge scoring queued again.');
      return 0;
    }
    console.error('Nothing queued: this is not a failed event for an active, due challenge.');
    return 1;
  } catch {
    // No driver message: it can carry connection details.
    console.error('Retry failed. Check the database connection, then try again.');
    return 1;
  } finally {
    await db?.end();
  }
};

process.exitCode = await retry(process.argv.slice(2), process.env.DATABASE_URL);
