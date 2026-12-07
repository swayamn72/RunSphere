import { randomUUID } from 'node:crypto';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled,
  requirePostgisInCi,
  withTransaction
} from '@runsphere/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CAMPAIGN_TOPIC, queueCampaign } from './campaigns.js';
import { createDelivery } from './delivery.js';
import { CAMPAIGN_PAGE_SIZE, type EmailMessage, type EmailSendResult } from './email-delivery.js';
import { processNextDelivery } from './worker.js';

/**
 * A campaign bigger than one page, sent through the real outbox.
 *
 * A campaign used to be one event that sent a page and was marked processed,
 * so everybody after the first page was never mailed and the campaign never
 * finished. The fake-database tests check each page's decisions; only the real
 * outbox shows the pages chaining until everybody has been reached, once.
 *
 * Enable with `RUN_POSTGIS_INTEGRATION=1` and a `DATABASE_URL`.
 */
const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));

const credentials = {
  apiUrl: 'https://provider.test/send',
  apiKey: 'key',
  from: 'RunSphere <no-reply@runsphere.test>',
  appBaseUrl: 'https://runsphere.test/'
};
const logger = { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn(), child: vi.fn() };
const templateKey = `campaign-test-${randomUUID()}`;
const accounts: string[] = [];
const campaigns: string[] = [];

beforeAll(async () => {
  if (!enabled) return;
  await migrate(db);
  await db.query(
    `INSERT INTO email_templates (key, version, subject, body) VALUES ($1, 1, 'News', 'Words')`,
    [templateKey]
  );
  // One more than two full pages, so the last page is a partial one.
  for (let index = 0; index < CAMPAIGN_PAGE_SIZE * 2 + 1; index += 1) {
    const created = await db.query<{ id: string }>(
      `INSERT INTO accounts (email, password_hash, age_asserted_at, age_policy_version,
         email_verified_at, email_verification_status)
       VALUES ($1, 'x', now(), '2026-01', now(), 'verified') RETURNING id`,
      [`campaign-${randomUUID()}@example.test`]
    );
    const id = created.rows[0]!.id;
    accounts.push(id);
    await db.query(
      `INSERT INTO notification_preferences (account_id, categories, channels, marketing_consent)
       VALUES ($1, '{"marketing": true}'::jsonb, '{"email": true}'::jsonb, true)`,
      [id]
    );
  }
}, 120_000);

afterAll(async () => {
  if (!enabled) return;
  for (const id of campaigns) {
    await db.query('DELETE FROM outbox_events WHERE aggregate_id = $1', [id]);
    await db.query('DELETE FROM email_campaigns WHERE id = $1', [id]);
  }
  if (accounts.length > 0) {
    await db.query('DELETE FROM email_unsubscribe_tokens WHERE account_id = ANY($1)', [accounts]);
    await db.query('DELETE FROM email_unsubscribe_links WHERE account_id = ANY($1)', [accounts]);
    await db.query('DELETE FROM accounts WHERE id = ANY($1)', [accounts]);
  }
  await db.query('DELETE FROM email_templates WHERE key = $1', [templateKey]);
  await db.end();
});

/** A campaign already resolved to `recipients` and handed to the outbox, as `queueCampaign` leaves it. */
const queuedCampaign = async (recipients: readonly string[]): Promise<string> => {
  const created = await db.query<{ id: string }>(
    `INSERT INTO email_campaigns (template_key, template_version, audience, status, send_cap, started_at)
     VALUES ($1, 1, '{}'::jsonb, 'sending', 1000, now()) RETURNING id`,
    [templateKey]
  );
  const id = created.rows[0]!.id;
  campaigns.push(id);
  for (const account of recipients)
    await db.query(
      'INSERT INTO email_campaign_recipients (campaign_id, account_id) VALUES ($1, $2)',
      [id, account]
    );
  await db.query(
    `INSERT INTO outbox_events (topic, aggregate_id, payload)
     VALUES ($1, $2::uuid, jsonb_build_object('campaignId', $2::uuid::text))`,
    [CAMPAIGN_TOPIC, id]
  );
  return id;
};

const statuses = async (campaignId: string) => {
  const rows = await db.query<{ status: string; count: string }>(
    `SELECT status, count(*)::text AS count FROM email_campaign_recipients
     WHERE campaign_id = $1 GROUP BY status`,
    [campaignId]
  );
  return Object.fromEntries(rows.rows.map((row) => [row.status, Number(row.count)]));
};

describePostgis('campaign delivery on real PostGIS', () => {
  it('queues a scheduled campaign and hands it to the outbox', async () => {
    // This insert once used `$2` as both a uuid and text, which PostgreSQL
    // refuses, so no scheduled campaign could ever start.
    const created = await db.query<{ id: string }>(
      `INSERT INTO email_campaigns (template_key, template_version, audience, status, send_cap, scheduled_for)
       VALUES ($1, 1, '{}'::jsonb, 'scheduled', 1, now()) RETURNING id`,
      [templateKey]
    );
    const id = created.rows[0]!.id;
    campaigns.push(id);

    expect(await queueCampaign(db, { id, audience: {}, send_cap: 1 })).toBe(1);
    const event = await db.query<{ campaign_id: string }>(
      `SELECT payload ->> 'campaignId' AS campaign_id FROM outbox_events
       WHERE topic = $1 AND aggregate_id = $2`,
      [CAMPAIGN_TOPIC, id]
    );
    expect(event.rows).toEqual([{ campaign_id: id }]);
  });

  it('chains pages through the outbox until every recipient is reached once', async () => {
    const campaignId = await queuedCampaign(accounts);
    const sent: string[] = [];
    const deliver = createDelivery({
      db,
      logger,
      emailCredentials: credentials,
      emailSender: async (message: EmailMessage): Promise<EmailSendResult> => {
        sent.push(message.to);
        return 'sent';
      }
    });

    let rounds = 0;
    while (await processNextDelivery(db, deliver, campaignId)) rounds += 1;

    expect(rounds).toBe(3);
    expect(sent).toHaveLength(accounts.length);
    expect(new Set(sent).size).toBe(accounts.length);
    expect(await statuses(campaignId)).toEqual({ sent: accounts.length });
    const campaign = await db.query<{ status: string }>(
      'SELECT status FROM email_campaigns WHERE id = $1',
      [campaignId]
    );
    expect(campaign.rows[0]!.status).toBe('sent');
  });

  it('keeps recipients queued and the campaign sending while the provider is down', async () => {
    const campaignId = await queuedCampaign(accounts.slice(0, 3));
    const deliver = createDelivery({
      db,
      logger,
      emailCredentials: credentials,
      emailSender: async (): Promise<EmailSendResult> => 'failed'
    });

    expect(await processNextDelivery(db, deliver, campaignId)).toBe(true);

    expect(await statuses(campaignId)).toEqual({ queued: 3 });
    const event = await db.query<{ processed: boolean; retry_later: boolean }>(
      `SELECT processed_at IS NOT NULL AS processed, next_attempt_at > now() AS retry_later
       FROM outbox_events WHERE aggregate_id = $1`,
      [campaignId]
    );
    // The same event comes back after a rest; no next page was queued.
    expect(event.rows).toEqual([{ processed: false, retry_later: true }]);
    const campaign = await db.query<{ status: string }>(
      'SELECT status FROM email_campaigns WHERE id = $1',
      [campaignId]
    );
    expect(campaign.rows[0]!.status).toBe('sending');
  });

  it('stops sending an already loaded page after cancellation commits', async () => {
    const campaignId = await queuedCampaign(accounts.slice(0, 3));
    const send = vi.fn(async (): Promise<EmailSendResult> => {
      await withTransaction(db, async (client) => {
        await client.query(
          `UPDATE email_campaigns SET status = 'cancelled', cancelled_at = now() WHERE id = $1`,
          [campaignId]
        );
        await client.query(
          `UPDATE email_campaign_recipients SET status = 'skipped', skip_reason = 'campaign_cancelled'
           WHERE campaign_id = $1 AND status = 'queued'`,
          [campaignId]
        );
      });
      return 'sent';
    });
    const deliver = createDelivery({
      db,
      logger,
      emailCredentials: credentials,
      emailSender: send
    });

    expect(await processNextDelivery(db, deliver, campaignId)).toBe(true);
    expect(await processNextDelivery(db, deliver, campaignId)).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await statuses(campaignId)).toEqual({ sent: 1, skipped: 2 });
    const campaign = await db.query<{ status: string }>(
      'SELECT status FROM email_campaigns WHERE id = $1',
      [campaignId]
    );
    expect(campaign.rows[0]!.status).toBe('cancelled');
  });
});

describe('the PostGIS gate', () => {
  it('is open in CI', () => {
    expect(() => requirePostgisInCi()).not.toThrow();
  });
});
