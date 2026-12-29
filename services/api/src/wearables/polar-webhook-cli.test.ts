import { describe, expect, it, vi } from 'vitest';
import { activateWebhook, createWebhook, setWebhookUrl, showWebhook } from './polar-webhook-cli.js';

const credentials = { clientId: 'c', clientSecret: 's' };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

const scripted = (...answers: Response[]) => {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return answers.shift()!;
  }) as unknown as typeof fetch;
  return { fetcher, calls };
};

describe('setting up Polar’s webhook (ADR-0020 5b)', () => {
  it('creates it for exercises at the API’s address and prints the secret once', async () => {
    const { fetcher, calls } = scripted(
      json(201, { data: { id: 'w1', events: ['EXERCISE'], url: 'x', signature_secret_key: 'abc' } })
    );
    const message = await createWebhook(fetcher, credentials, 'https://api.example/');
    expect(calls[0]!.url).toBe('https://www.polaraccesslink.com/v3/webhooks');
    expect(JSON.parse(String(calls[0]!.init!.body))).toEqual({
      events: ['EXERCISE'],
      url: 'https://api.example/v1/webhooks/polar'
    });
    expect((calls[0]!.init!.headers as Record<string, string>).authorization).toMatch(/^Basic /);
    expect(message).toContain('POLAR_WEBHOOK_SECRET=abc');
  });

  it('says what to do when one already exists or Polar’s PING failed', async () => {
    expect(
      await createWebhook(scripted(json(409, {})).fetcher, credentials, 'https://api.example')
    ).toMatch(/already exists/);
    expect(
      await createWebhook(scripted(json(400, {})).fetcher, credentials, 'https://api.example')
    ).toMatch(/PING must get a 200/);
  });

  it('shows, moves and reactivates the one webhook', async () => {
    const listed = {
      data: [{ id: 'w1', url: 'https://old.example/v1/webhooks/polar', events: ['EXERCISE'] }]
    };
    expect(await showWebhook(scripted(json(200, listed)).fetcher, credentials)).toBe(
      'Webhook w1: https://old.example/v1/webhooks/polar (EXERCISE)'
    );

    const moved = scripted(json(200, listed), json(200, {}));
    expect(await setWebhookUrl(moved.fetcher, credentials, 'https://api.example')).toMatch(
      /^Moved/
    );
    expect(moved.calls[1]!.url).toBe('https://www.polaraccesslink.com/v3/webhooks/w1');
    expect(moved.calls[1]!.init!.method).toBe('PATCH');
    expect(JSON.parse(String(moved.calls[1]!.init!.body))).toMatchObject({ events: ['EXERCISE'] });

    expect(await activateWebhook(scripted(json(200, {})).fetcher, credentials)).toBe(
      'Active again.'
    );
    expect(
      await activateWebhook(scripted(new Response(null, { status: 204 })).fetcher, credentials)
    ).toMatch(/No webhook yet/);
  });
});
