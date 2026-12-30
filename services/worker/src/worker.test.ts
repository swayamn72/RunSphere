import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Database } from '@runsphere/db';
import type { Logger } from '@runsphere/observability';
import {
  convergeAccountDeletion,
  deliveryRoundsPerCycle,
  expireSanctions,
  globalBoardIntervalMs,
  maintenanceJobs,
  processMaintenance,
  processNextActivity,
  processNextChallengeFinish,
  processNextDelivery,
  failExpiredFinalAttempts,
  pruneProcessedOutbox,
  pruneExpiredWearableConnectCompletions,
  purgeExpiredRawTraces,
  retryDelays,
  longRetryTopics,
  longRetryAttempts,
  runWorkerCycle,
  runWorkerLoops,
  startWorker,
  type MaintenanceJob,
  type WorkerCycleDeps
} from './worker.js';
import { createWakeSignal } from './activity-wake.js';

type MockQuery = (sql: string, values?: readonly unknown[]) => Promise<{ rows: { id: string }[] }>;

const transactionDatabase = () => {
  const query = vi.fn<MockQuery>(async () => ({ rows: [] }));
  const clientQuery = vi.fn<MockQuery>(async () => ({ rows: [] }));
  const client = { query: clientQuery, release: vi.fn() };
  return {
    query,
    clientQuery,
    connect: vi.fn(async () => client),
    end: vi.fn(async () => undefined)
  };
};

describe('privacy maintenance', () => {
  it('prunes only processed events past their retention, keeping a live challenge marker', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ id: 'event-id' }] });
    await expect(pruneProcessedOutbox({ query } as never)).resolves.toBe(1);
    const [sql, values] = query.mock.calls[0]!;
    expect(sql).toContain('event.processed_at IS NOT NULL');
    expect(sql).toContain("challenge.status = 'active'");
    expect(sql).toContain('LIMIT 5000');
    expect(values).toEqual(['30 days', 'challenge.finished']);
  });

  it('purges every expired raw trace, including empty traces', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ id: 'activity-id' }] });
    await expect(purgeExpiredRawTraces({ query } as never)).resolves.toBe(1);
    expect(query.mock.calls[0]![0]).toContain('raw_trace_retention_until <= now()');
    expect(query.mock.calls[0]![0]).toContain('UPDATE raw_trace_objects SET purged_at = now()');
    expect(query.mock.calls[0]![0]).toContain('UPDATE activity_submissions');
  });

  it('uses the wearable transactional helper to queue revokes before expired completions disappear', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ handle_hash: 'expired-handle' }] });
    await expect(pruneExpiredWearableConnectCompletions({ query } as never)).resolves.toBe(1);

    expect(query.mock.calls[0]![0]).toContain('INSERT INTO outbox_events');
    expect(query.mock.calls[0]![0]).toContain('DELETE FROM wearable_connect_completions');
    expect(query.mock.calls[0]![0]).toContain('FOR UPDATE SKIP LOCKED');
    expect(query.mock.calls[0]![0]).toContain('LIMIT 500');
  });

  it('converges each account deletion in one transaction', async () => {
    const database = transactionDatabase();
    database.query.mockResolvedValueOnce({ rows: [{ id: 'account-id' }] });
    database.clientQuery.mockImplementation(async (sql: string) =>
      sql.includes('SELECT id FROM accounts') ? { rows: [{ id: 'account-id' }] } : { rows: [] }
    );

    await expect(convergeAccountDeletion(database as unknown as Database)).resolves.toBe(1);

    expect(database.clientQuery.mock.calls[1]![0]).toContain('FOR UPDATE');
    expect(database.clientQuery.mock.calls.map(([sql]) => sql).join('\n')).toContain(
      'account_deletion_tombstones'
    );
    expect(database.clientQuery.mock.calls.map(([sql]) => sql).join('\n')).toContain(
      'DELETE FROM accounts'
    );
    expect(database.clientQuery.mock.calls[0]![0]).toBe('BEGIN');
    expect(database.clientQuery.mock.calls.at(-1)![0]).toBe('COMMIT');
  });

  it('erases address-keyed deletion requests before the account row goes', async () => {
    const database = transactionDatabase();
    database.query.mockResolvedValueOnce({ rows: [{ id: 'account-id' }] });
    database.clientQuery.mockImplementation(async (sql: string) =>
      sql.includes('SELECT id FROM accounts') ? { rows: [{ id: 'account-id' }] } : { rows: [] }
    );

    await convergeAccountDeletion(database as unknown as Database);

    const statements = database.clientQuery.mock.calls.map(([sql]) => sql);
    const scrub = statements.findIndex((sql) =>
      sql.includes('DELETE FROM public_deletion_requests')
    );
    expect(scrub).toBeGreaterThan(-1);
    // The address is looked up from the account row, so this must run first.
    expect(scrub).toBeLessThan(statements.findIndex((sql) => sql.includes('DELETE FROM accounts')));
  });

  it('archives a club the erased account owned, so it is not left ownerless', async () => {
    const database = transactionDatabase();
    database.query.mockResolvedValueOnce({ rows: [{ id: 'account-id' }] });
    database.clientQuery.mockImplementation(async (sql: string) =>
      sql.includes('SELECT id FROM accounts') ? { rows: [{ id: 'account-id' }] } : { rows: [] }
    );

    await convergeAccountDeletion(database as unknown as Database);

    const archive = database.clientQuery.mock.calls.find(([sql]) =>
      sql.includes('UPDATE clubs SET archived_at')
    );
    expect(archive?.[0]).toContain("role = 'owner'");
    expect(archive?.[1]).toEqual(['account-id']);
    // Ordering matters: the club must be archived while the membership row
    // that proves ownership still exists.
    const statements = database.clientQuery.mock.calls.map(([sql]) => sql);
    expect(
      statements.findIndex((sql) => sql.includes('UPDATE clubs SET archived_at'))
    ).toBeLessThan(statements.findIndex((sql) => sql.includes('DELETE FROM accounts')));
  });

  it('rolls back an account deletion when one cleanup operation fails', async () => {
    const database = transactionDatabase();
    database.query.mockResolvedValueOnce({ rows: [{ id: 'account-id' }] });
    database.clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT id FROM accounts')) return { rows: [{ id: 'account-id' }] };
      if (sql.includes('account_deletion_tombstones')) throw new Error('storage unavailable');
      return { rows: [] };
    });

    const logger: Logger = { info: vi.fn(), error: vi.fn() };
    await expect(convergeAccountDeletion(database as unknown as Database, logger)).resolves.toBe(0);
    expect(database.clientQuery.mock.calls.at(-1)![0]).toBe('ROLLBACK');
    // The failure is recorded on the account so it waits before its next try.
    const recorded = database.query.mock.calls.at(-1)!;
    expect(recorded[0]).toContain('erasure_next_attempt_at = now()');
    expect(recorded[1]).toEqual(['account-id', retryDelays]);
  });

  it('keeps erasing the queue when one account fails (B29)', async () => {
    const database = transactionDatabase();
    database.query.mockResolvedValueOnce({
      rows: [{ id: 'stuck-account' }, { id: 'next-account' }]
    });
    let current = '';
    database.clientQuery.mockImplementation(async (sql: string, values?: readonly unknown[]) => {
      if (sql.includes('SELECT id FROM accounts')) {
        current = String(values?.[0]);
        return { rows: [{ id: current }] };
      }
      if (sql.includes('account_deletion_tombstones') && current === 'stuck-account') {
        // A database error can quote the values being erased; it must not be logged.
        throw Object.assign(new Error('Key (email)=(runner@example.test) violates'), {
          code: '23503',
          constraint: 'some_fkey'
        });
      }
      return { rows: [] };
    });
    const logger: Logger = { info: vi.fn(), error: vi.fn() };

    await expect(convergeAccountDeletion(database as unknown as Database, logger)).resolves.toBe(1);
    const erasedNext = database.clientQuery.mock.calls.some(
      ([sql, values]) =>
        sql === 'DELETE FROM accounts WHERE id = $1' && values?.[0] === 'next-account'
    );
    expect(erasedNext).toBe(true);
    expect(logger.error).toHaveBeenCalledWith('worker.account_erasure_failed', {
      accountId: 'stuck-account',
      code: '23503',
      constraint: 'some_fkey'
    });
    expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain('runner@example');
  });

  it('runs competing maintenance jobs sequentially', async () => {
    // Mid-month: in a season's last days the season-ending warning also runs,
    // so the expected order would depend on the day the tests are run.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-16T06:00:00Z') });
    onTestFinished(() => void vi.useRealTimers());
    const calls: string[] = [];
    const database = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('LEFT JOIN activity_metrics')) {
          calls.push('metrics-backfill');
          return { rows: [] };
        }
        if (sql.includes('raw_trace_retention_until')) {
          calls.push('purge:start');
          await Promise.resolve();
          calls.push('purge:end');
          return { rows: [{ id: 'activity-id' }] };
        }
        // Abandoned uploads are picked under a lock first (6dfe8e9); with none
        // due, the job stops there.
        if (sql.includes("status = 'received' AND deleted_at IS NULL AND created_at < now()")) {
          calls.push('abandoned-uploads');
          return { rows: [] };
        }
        if (sql.includes('deletion_requested_at')) {
          calls.push('delete');
          return { rows: [] };
        }
        if (sql.includes('invite_expires_at')) {
          calls.push('lapsed-invites');
          return { rows: [] };
        }
        if (sql.includes('DELETE FROM outbox_events WHERE id IN')) {
          calls.push('outbox-prune');
          return { rows: [] };
        }
        if (sql.includes('Worker claim expired on the final attempt')) {
          calls.push('activity-follow-up-expiry');
          return { rows: [] };
        }
        if (sql.includes('wearable_connect_completions')) {
          calls.push('wearable-connect-completions');
          return { rows: [] };
        }
        if (sql.includes('outbox_events')) {
          calls.push('due-challenges');
          return { rows: [] };
        }
        if (sql.includes("kind = 'club'")) {
          calls.push('relay-rule');
          return { rows: [] };
        }
        if (sql.includes('FROM club_challenges challenge')) {
          calls.push('club-challenges');
          return { rows: [] };
        }
        if (sql.includes("kind = 'global_board'")) {
          calls.push('global-board-rule');
          return { rows: [] };
        }
        if (sql.includes('FROM competitions')) {
          calls.push('competitions');
          return { rows: [] };
        }
        if (sql.includes("kind = 'progression'")) {
          calls.push('progression-rule');
          return { rows: [] };
        }
        if (sql.includes('UPDATE sanctions SET')) {
          calls.push('sanctions');
          return { rows: [] };
        }
        if (sql.includes('DELETE FROM refresh_token_families')) {
          calls.push('sessions');
          return { rows: [] };
        }
        if (sql.includes('FROM email_campaigns')) {
          calls.push('campaigns');
          return { rows: [] };
        }
        // Turf's season loop. Named rather than left to the catch-all so this
        // stays an assertion about the order of the sweep: the geo backfill
        // runs before the ranks, and the ranks before the reset, because each
        // one reads what the previous one settled.
        if (sql.includes('city_tag IS NULL')) {
          calls.push('territory-geo');
          return { rows: [] };
        }
        if (sql.includes('territory_claim_season_snapshots')) {
          calls.push('territory-week');
          return { rows: [] };
        }
        if (sql.includes('SELECT 1 AS one FROM territory_claims')) {
          calls.push('territory-held');
          return { rows: [] };
        }
        if (sql.includes('territory_claim_seasons')) {
          calls.push('territory-season');
          return { rows: [] };
        }
        if (sql.includes('ml_run_features')) {
          calls.push('ml-features');
          return { rows: [] };
        }
        calls.push('expire');
        return { rows: [] };
      })
    };
    // A job that takes a transaction reads through the same fake; the
    // transaction's own statements aren't jobs, so they aren't counted.
    const transactional = {
      ...database,
      connect: vi.fn(async () => ({
        query: (sql: string) =>
          /^(BEGIN|COMMIT|ROLLBACK)$/.test(sql)
            ? Promise.resolve({ rows: [] })
            : database.query(sql),
        release: vi.fn()
      }))
    };
    await expect(processMaintenance(transactional as never)).resolves.toBe(1);
    // Account erasure must settle before a closed challenge window is queued,
    // so an erased participant is never scored. Relay totals are a recompute
    // and run last, so they already reflect this sweep's departures; club
    // challenges are finished after all of it for the same reason, and the
    // global board — a full recompute over the widest set of accounts — is
    // last of all.
    expect(calls).toEqual([
      // Metrics while the raw points still exist (M9 9.10).
      'metrics-backfill',
      'purge:start',
      'purge:end',
      'abandoned-uploads',
      'activity-follow-up-expiry',
      'delete',
      'wearable-connect-completions',
      'expire',
      'lapsed-invites',
      'due-challenges',
      'relay-rule',
      'club-challenges',
      'global-board-rule',
      'competitions',
      'sanctions',
      // Sessions that ended over a week ago, once nothing in this sweep signs anyone out.
      'sessions',
      // Closed-week XP, after erasure so a deleted account is never granted.
      'progression-rule',
      'territory-geo',
      'territory-week',
      'territory-held',
      // `openCurrentSeason` then the open-season read.
      'territory-season',
      'territory-season',
      // Anti-cheat features, before campaigns for the same reason relays run
      // late: it is a bounded batch nothing else is waiting on. The two model
      // proposal jobs make no query at all without a training service, which
      // is the state this deployment is in.
      'ml-features',
      'campaigns',
      // Last, once every job above is done with this sweep's events.
      'outbox-prune'
    ]);
  });
});

describe('outbox retry boundaries', () => {
  it('keeps a stale wearable job eligible through its longer retry budget', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    await failExpiredFinalAttempts({ query } as never);

    const [sql, values] = query.mock.calls[0]!;
    expect(sql).toContain('CASE WHEN topic = ANY($3::text[]) THEN $4::int ELSE $1::int END');
    expect(values).toEqual([5, '300 seconds', longRetryTopics, longRetryAttempts]);
  });

  it('reclaims an already-derived activity event after an acknowledgement crash', async () => {
    const process = vi
      .spyOn(await import('@runsphere/application/activity'), 'processActivity')
      .mockResolvedValue(undefined);
    onTestFinished(() => process.mockRestore());
    const query = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [{ id: 'event-id', aggregate_id: 'activity-id', attempts: 1 }]
      })
      .mockResolvedValue({ rows: [] });

    await expect(processNextActivity({ query } as never)).resolves.toBe(true);

    const claim = query.mock.calls[0]![0];
    expect(claim).toContain("event.topic = 'activity.finalized'");
    expect(claim).not.toContain("submission.status = 'validating'");
    expect(process).toHaveBeenCalledWith(expect.anything(), 'activity-id');
    expect(query.mock.calls.at(-1)![0]).toContain('SET processed_at = now()');
  });
});

describe('processNextDelivery', () => {
  it.each(['quest.completion_requested', 'achievement.sync_requested'])(
    'keeps a failed %s job pending and completes it on a later worker attempt',
    async (topic) => {
      const complete =
        topic === 'quest.completion_requested'
          ? vi
              .spyOn(await import('@runsphere/application/quests'), 'completeQuestsForActivity')
              .mockResolvedValue(['quest-id'])
          : vi
              .spyOn(
                await import('@runsphere/application/achievements'),
                'syncAchievementsForActivity'
              )
              .mockResolvedValue({ status: 'synced', newlyAwarded: 1 });
      complete.mockRejectedValueOnce(new Error('database temporarily unavailable'));
      onTestFinished(() => {
        complete.mockRestore();
      });
      const job = {
        id: 'event-id',
        topic,
        aggregate_id: 'activity-id',
        payload: {},
        attempts: 1
      };
      const retry = { ...job, attempts: 2 };
      const query = vi
        .fn<MockQuery>()
        .mockResolvedValueOnce({ rows: [job] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [retry] })
        .mockResolvedValueOnce({ rows: [] });
      const db = { query } as unknown as Database;
      const deliver = vi.fn();

      await expect(processNextDelivery(db, deliver)).resolves.toBe(true);
      expect(query.mock.calls[0]?.[1]?.[0]).toContain(job.topic);
      // The next try waits (B27) rather than holding the lease.
      expect(query.mock.calls[1]?.[0]).toContain('next_attempt_at = CASE');
      expect(query.mock.calls[1]?.[1]).toEqual([
        job.id,
        'database temporarily unavailable',
        5,
        retryDelays,
        1,
        longRetryTopics,
        longRetryAttempts
      ]);
      await expect(processNextDelivery(db, deliver)).resolves.toBe(false);
      await expect(processNextDelivery(db, deliver)).resolves.toBe(true);
      expect(complete).toHaveBeenCalledTimes(2);
      expect(complete).toHaveBeenLastCalledWith(db, job.aggregate_id);
      expect(query.mock.calls[4]?.[0]).toContain('SET processed_at = now()');
      expect(query.mock.calls[4]?.[1]).toEqual([job.id, 2]);
      expect(deliver).not.toHaveBeenCalled();
    }
  );

  it('claims and completes a fan-out event through the injected delivery handler', async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [
        {
          id: 'event-id',
          topic: 'notification.created',
          aggregate_id: 'notification-id',
          payload: { kind: 'friend_request' }
        }
      ]
    });
    const delivered: Array<{ topic: string; aggregateId: string; payload: unknown }> = [];
    const db = { query } as never;

    const handled = await processNextDelivery(db, async (topic, aggregateId, payload) => {
      delivered.push({ topic, aggregateId, payload });
    });

    expect(handled).toBe(true);
    expect(delivered).toEqual([
      {
        topic: 'notification.created',
        aggregateId: 'notification-id',
        payload: { kind: 'friend_request' }
      }
    ]);
    expect(query.mock.calls[0]![0]).toContain('topic = ANY($1::text[])');
    expect(query.mock.calls[1]![0]).toContain('SET processed_at = now()');
  });

  it('requeues an explicit continuation without spending an outbox failure attempt', async () => {
    const query = vi.fn().mockResolvedValueOnce({
      rows: [
        {
          id: 'event-id',
          topic: 'notification.created',
          aggregate_id: 'notification-id',
          payload: {},
          attempts: 1
        }
      ]
    });

    await expect(processNextDelivery({ query } as never, async () => 'deferred')).resolves.toBe(
      true
    );

    expect(query.mock.calls[1]![0]).toContain('attempts = attempts - 1');
    expect(query.mock.calls[1]![0]).toContain("last_error = 'delivery deferred: next device page'");
    expect(query.mock.calls[1]![0]).not.toContain('processed_at = now()');
    expect(query.mock.calls[1]![1]).toEqual(['event-id', 1]);
  });

  it('returns false when no fan-out event is pending', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    await expect(processNextDelivery({ query } as never)).resolves.toBe(false);
  });

  it('records a failure without marking the event processed', async () => {
    const query = vi.fn().mockResolvedValueOnce({
      rows: [
        {
          id: 'event-id',
          topic: 'email.transactional',
          aggregate_id: 'request-id',
          payload: { kind: 'deletion_verify' }
        }
      ]
    });
    const db = { query } as never;

    await expect(
      processNextDelivery(db, async () => {
        throw new Error('provider unavailable');
      })
    ).resolves.toBe(true);

    expect(query.mock.calls[1]![0]).toContain('last_error = $2');
    expect(query.mock.calls[1]![0]).toContain('failed_at = CASE');
  });
});

describe('processNextChallengeFinish', () => {
  it('claims a closed challenge window, scores it, and marks the event processed', async () => {
    const query = vi.fn(async (sql: string, _values?: readonly unknown[]) => {
      if (sql.includes('UPDATE outbox_events SET claimed_at'))
        return { rows: [{ id: 'event-id', aggregate_id: 'challenge-id' }] };
      // No such active challenge, so scoring is a no-op the loop still completes.
      return { rows: [] };
    });

    await expect(processNextChallengeFinish({ query } as never)).resolves.toBe(true);

    expect(query.mock.calls[0]![0]).toContain('topic = $1');
    expect(query.mock.calls[0]![1]).toContain('challenge.finished');
    expect(query.mock.calls[0]![0]).toContain('SKIP LOCKED');
    expect(query.mock.calls.at(-1)![0]).toContain('SET processed_at = now()');
  });

  it('returns false when no challenge window is waiting to be scored', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    await expect(processNextChallengeFinish({ query } as never)).resolves.toBe(false);
  });

  it('records a scoring failure without marking the event processed', async () => {
    const query = vi.fn(async (sql: string, _values?: readonly unknown[]) => {
      if (sql.includes('UPDATE outbox_events SET claimed_at'))
        return { rows: [{ id: 'event-id', aggregate_id: 'challenge-id' }] };
      if (sql.includes('FROM challenges WHERE id'))
        return {
          rows: [
            {
              id: 'challenge-id',
              mode: 'active_minutes',
              length_days: 3,
              rule_version: '1',
              period_start: '2026-08-31',
              challenger_account_id: 'a',
              opponent_account_id: 'b'
            }
          ]
        };
      // The agreed rule version is unreadable, so scoring must not invent a tie.
      return { rows: [] };
    });

    await expect(processNextChallengeFinish({ query } as never)).resolves.toBe(true);

    const last = query.mock.calls.at(-1)!;
    expect(last[0]).toContain('last_error = $2');
    expect(last[0]).toContain('failed_at = CASE');
    expect(last[0]).not.toContain('SET processed_at = now()');
  });
});

describe('worker startup', () => {
  it('reports a ready worker with an empty m0 job queue', () => {
    const logger: Logger = { info: vi.fn(), error: vi.fn() };
    expect(startWorker(logger)).toEqual({ service: 'worker', status: 'ready', queuedJobs: 0 });
    expect(logger.info).toHaveBeenCalledWith('worker.started', {
      service: 'worker',
      status: 'ready',
      queuedJobs: 0
    });
  });
});

describe('expiring sanctions', () => {
  it('closes out only sanctions the clock has ended, and records why', async () => {
    const query = vi.fn(async (_sql: string) => ({
      rows: [{ id: 'sanction-1' }, { id: 'sanction-2' }]
    }));

    await expect(expireSanctions({ query } as unknown as Database)).resolves.toBe(2);
    const sql = query.mock.calls[0]![0];
    expect(sql).toContain("revoked_reason = 'expired'");
    // A live sanction, an indefinite one, and one already revoked are all left
    // alone; a warning has no expiry, so it is never touched here.
    expect(sql).toContain('revoked_at IS NULL');
    expect(sql).toContain('expires_at IS NOT NULL');
    expect(sql).toContain('expires_at <= now()');
  });

  it('ends a sanction at its stated time rather than at sweep time', async () => {
    const query = vi.fn(async (_sql: string) => ({ rows: [] }));
    await expireSanctions({ query } as unknown as Database);

    // The account was free from the moment the sanction expired, not from
    // whenever the worker happened to notice.
    expect(query.mock.calls[0]![0]).toContain('revoked_at = expires_at');
  });
});

/**
 * B3. One failing job used to abort the whole sweep, and the sweep ran before
 * every activity, so a broken geocode or campaign stopped all run processing.
 */
describe('worker loop isolation (B3)', () => {
  const quietLogger = () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    return logger as unknown as Logger & typeof logger;
  };

  it('keeps running later maintenance jobs when one throws, and logs which failed', async () => {
    const ran: string[] = [];
    const jobs: MaintenanceJob[] = [
      { name: 'first', run: async () => (ran.push('first'), 1) },
      {
        name: 'broken',
        run: async () => {
          throw new Error('geocoder password=hunter2 unavailable');
        }
      },
      { name: 'last', run: async () => (ran.push('last'), 2) }
    ];
    const logger = quietLogger();

    await expect(processMaintenance({} as Database, new Date(), logger, jobs)).resolves.toBe(3);

    expect(ran).toEqual(['first', 'last']);
    expect(logger.error).toHaveBeenCalledWith('worker.maintenance_job_failed', {
      job: 'broken',
      error: 'geocoder password=[REDACTED] unavailable'
    });
  });

  it('runs a job with its own interval only once that interval has passed', async () => {
    const ran: string[] = [];
    const jobs: MaintenanceJob[] = [
      { name: 'every-sweep', run: async () => (ran.push('every-sweep'), 0) },
      { name: 'costly', run: async () => (ran.push('costly'), 0), everyMs: 300_000 }
    ];
    const lastRunAt = new Map<string, number>();
    const at = (ms: number) => new Date(Date.UTC(2026, 11, 3) + ms);
    const sweep = (ms: number) =>
      processMaintenance({} as Database, at(ms), quietLogger(), jobs, lastRunAt);

    await sweep(0);
    await sweep(30_000);
    await sweep(299_999);
    await sweep(300_000);

    expect(ran).toEqual([
      'every-sweep',
      'costly',
      'every-sweep',
      'every-sweep',
      'every-sweep',
      'costly'
    ]);
  });

  it('tries a failed interval job again on the next sweep', async () => {
    let tries = 0;
    const jobs: MaintenanceJob[] = [
      {
        name: 'costly',
        run: async () => {
          tries += 1;
          if (tries === 1) throw new Error('database restarting');
          return 0;
        },
        everyMs: 300_000
      }
    ];
    const lastRunAt = new Map<string, number>();
    for (const ms of [0, 30_000, 60_000])
      await processMaintenance({} as Database, new Date(ms), quietLogger(), jobs, lastRunAt);

    expect(tries).toBe(2);
  });

  it('never spaces out erasure, raw GPS removal or share expiry', () => {
    for (const name of ['account_deletion', 'raw_trace_purge', 'safety_share_expiry'])
      expect(maintenanceJobs.find((job) => job.name === name)?.everyMs).toBeUndefined();
  });

  it('rebuilds the global board every five minutes, not every sweep', () => {
    const job = maintenanceJobs.find((candidate) => candidate.name === 'global_boards');
    expect(job?.everyMs).toBe(globalBoardIntervalMs);
    expect(globalBoardIntervalMs).toBe(5 * 60_000);
  });

  it('registers transactional cleanup for expired sealed wearable completions', () => {
    expect(maintenanceJobs.map((job) => job.name)).toContain('wearable_connect_completion_prune');
  });

  it('drains a backlog of activities with a single maintenance sweep', async () => {
    let backlog = 100;
    const maintenance = vi.fn(async () => 0);
    const state = { lastMaintenanceAt: 0 };

    const result = await runWorkerCycle(
      {
        db: {} as Database,
        deliver: async () => undefined,
        logger: quietLogger(),
        maintenance,
        nextActivity: async () => (backlog > 0 ? ((backlog -= 1), true) : false),
        nextChallenge: async () => false,
        nextDelivery: async () => false
      },
      state,
      60_000
    );

    expect(backlog).toBe(0);
    expect(result.processed).toBe(100);
    expect(maintenance).toHaveBeenCalledTimes(1);
  });

  it('caps slow delivery work and runs due maintenance with a fresh clock', async () => {
    let instant = 60_000;
    let deliveries = 0;
    const maintenance = vi.fn(async (_db: Database, _at: Date, _logger: Logger) => 0);
    const result = await runWorkerCycle(
      {
        db: {} as Database,
        deliver: async () => undefined,
        logger: quietLogger(),
        maintenance,
        clock: () => instant,
        nextActivity: async () => false,
        nextChallenge: async () => false,
        nextDelivery: async () => {
          deliveries += 1;
          instant += 10_000;
          return true;
        }
      },
      { lastMaintenanceAt: 0 },
      undefined,
      30_000
    );

    expect(deliveries).toBe(deliveryRoundsPerCycle);
    expect(result.processed).toBe(deliveryRoundsPerCycle);
    // One sweep at cycle entry, then another before a fourth ten-second send.
    expect(maintenance).toHaveBeenCalledTimes(2);
    expect(maintenance.mock.calls[1]![1]).toEqual(new Date(90_000));
  });

  it('runs maintenance only once its interval has passed', async () => {
    const maintenance = vi.fn(async () => 0);
    const deps = {
      db: {} as Database,
      deliver: async () => undefined,
      logger: quietLogger(),
      maintenance,
      nextActivity: async () => false,
      nextChallenge: async () => false,
      nextDelivery: async () => false
    };
    const state = { lastMaintenanceAt: 0 };

    await runWorkerCycle(deps, state, 100_000, 30_000);
    await runWorkerCycle(deps, state, 110_000, 30_000);
    await runWorkerCycle(deps, state, 131_000, 30_000);

    expect(maintenance).toHaveBeenCalledTimes(2);
  });

  it('still runs maintenance when the queue claim itself fails', async () => {
    const maintenance = vi.fn(async () => 0);
    const logger = quietLogger();

    await runWorkerCycle(
      {
        db: {} as Database,
        deliver: async () => undefined,
        logger,
        maintenance,
        nextActivity: async () => {
          throw new Error('connection reset');
        }
      },
      { lastMaintenanceAt: 0 },
      60_000
    );

    expect(logger.error).toHaveBeenCalledWith('worker.queue_drain_failed', {
      error: 'connection reset'
    });
    expect(maintenance).toHaveBeenCalledTimes(1);
  });
});

describe('independent delivery loop', () => {
  const deferred = <T>() => {
    let resolve!: (value: T) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<T>((onResolve, onReject) => {
      resolve = onResolve;
      reject = onReject;
    });
    return { promise, resolve, reject };
  };

  const start = (overrides: Partial<WorkerCycleDeps>) => {
    vi.useFakeTimers({ now: new Date('2026-12-30T06:00:00Z') });
    onTestFinished(() => void vi.useRealTimers());
    const logger = { info: vi.fn(), error: vi.fn() };
    const stop = new AbortController();
    let finished = false;
    const done = runWorkerLoops(
      {
        db: {} as Database,
        deliver: async () => undefined,
        logger,
        maintenance: async () => 0,
        nextActivity: async () => false,
        nextChallenge: async () => false,
        nextDelivery: async () => false,
        ...overrides
      },
      { lastMaintenanceAt: 0 },
      createWakeSignal(),
      stop.signal,
      30_000
    ).then(() => {
      finished = true;
    });
    return { logger, stop, done, isFinished: () => finished };
  };

  it('keeps runs, challenges and maintenance moving while one delivery hangs', async () => {
    const slow = deferred<boolean>();
    const nextDelivery = vi.fn(() => slow.promise);
    const maintenance = vi.fn(async () => 0);
    const order: string[] = [];
    let waiting = 0;
    const worker = start({
      maintenance,
      nextDelivery,
      nextActivity: async () => (waiting > 0 ? (order.push('activity'), true) : false),
      nextChallenge: async () =>
        waiting > 0 ? ((waiting -= 1), order.push('challenge'), true) : false
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(nextDelivery).toHaveBeenCalledTimes(1);

    // Work that arrives after the provider call has already started to hang.
    waiting = 2;
    await vi.advanceTimersByTimeAsync(30_000);

    expect(order).toEqual(['activity', 'challenge', 'activity', 'challenge']);
    expect(maintenance).toHaveBeenCalledTimes(2);
    expect(nextDelivery).toHaveBeenCalledTimes(1);

    // Shutdown waits for the delivery in hand, and takes no other.
    worker.stop.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(worker.isFinished()).toBe(false);
    slow.resolve(true);
    await worker.done;
    expect(nextDelivery).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('schedules the usual retry when a slow provider fails after a run was processed', async () => {
    const provider = deferred<void>();
    const job = {
      id: 'event-id',
      topic: 'notification.created',
      aggregate_id: 'notification-id',
      payload: {},
      attempts: 1
    };
    const query = vi
      .fn<MockQuery>()
      .mockResolvedValueOnce({ rows: [job] })
      .mockResolvedValue({ rows: [] });
    let runs = 1;
    const worker = start({
      db: { query } as unknown as Database,
      deliver: () => provider.promise,
      nextActivity: async () => (runs > 0 ? ((runs -= 1), true) : false),
      nextDelivery: processNextDelivery
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(runs).toBe(0);
    expect(query).toHaveBeenCalledTimes(1);

    provider.reject(new Error('provider unavailable'));
    await vi.advanceTimersByTimeAsync(0);
    expect(query.mock.calls[1]![0]).toContain('next_attempt_at = CASE');
    expect(query.mock.calls[1]![1]).toEqual([
      'event-id',
      'provider unavailable',
      5,
      retryDelays,
      1,
      longRetryTopics,
      longRetryAttempts
    ]);

    worker.stop.abort();
    await worker.done;
  });

  it('waits for the poll after a failed claim, then delivers again', async () => {
    let healthy = false;
    let backlog = 1;
    const nextDelivery = vi.fn(async () => {
      if (!healthy) throw new Error('connection reset');
      return backlog > 0 ? ((backlog -= 1), true) : false;
    });
    const worker = start({ nextDelivery });
    await vi.advanceTimersByTimeAsync(0);
    // The first sweep may wake the loop once more; it must not spin.
    const tries = nextDelivery.mock.calls.length;
    expect(tries).toBeLessThanOrEqual(2);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(nextDelivery).toHaveBeenCalledTimes(tries);
    expect(worker.logger.error).toHaveBeenCalledWith('worker.delivery_drain_failed', {
      error: 'connection reset'
    });

    healthy = true;
    await vi.advanceTimersByTimeAsync(1);
    expect(backlog).toBe(0);

    worker.stop.abort();
    await worker.done;
  });

  it('never overlaps sweeps or runs queue work beside one, while deliveries continue', async () => {
    const sweep = deferred<number>();
    const maintenance = vi.fn(() => sweep.promise);
    const nextActivity = vi.fn(async () => false);
    const nextDelivery = vi.fn(async () => false);
    const worker = start({ maintenance, nextActivity, nextDelivery });
    await vi.advanceTimersByTimeAsync(60_000);

    expect(maintenance).toHaveBeenCalledTimes(1);
    expect(nextActivity).not.toHaveBeenCalled();
    expect(nextDelivery.mock.calls.length).toBeGreaterThan(1);

    worker.stop.abort();
    sweep.resolve(0);
    await worker.done;
  });
});
