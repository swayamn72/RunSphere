import { afterEach, describe, expect, it } from 'vitest';
import { LEGAL_PAGES, LEGAL_POLICY_VERSION } from '@runsphere/domain';
import { buildApp } from './app.js';

/** M8 C.2: the privacy notice, terms and guidelines Play, DPDP and the IT Rules need. */

const apps: ReturnType<typeof buildApp>[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

const get = (url: string, config: Parameters<typeof buildApp>[0] = {}) => {
  const app = buildApp({ authSecret: 'legal-pages-test-secret', ...config });
  apps.push(app);
  return app.inject({ method: 'GET', url });
};

describe('legal pages', () => {
  it.each(Object.values(LEGAL_PAGES))(
    '%s is public, self-contained and shows its version',
    async (url) => {
      const response = await get(url);

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toContain('text/html');
      expect(response.headers['content-security-policy']).toContain("default-src 'none'");
      expect(response.body).not.toMatch(/<script[^>]+src=|<link[^>]+href=/);
      expect(response.body).not.toContain('<strong>Draft.</strong>');
      expect(response.body).toContain(`Version ${LEGAL_POLICY_VERSION}.`);
      expect(response.body).toContain('Grievance officer');
    }
  );

  it('has a public support page with a way to reach a person', async () => {
    const response = await get('/support', {
      config: {
        legalContact: {
          grievanceOfficerName: 'A. Officer',
          grievanceOfficerEmail: 'help@example.com'
        }
      }
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-security-policy']).toContain("default-src 'none'");
    expect(response.body).toContain('mailto:help@example.com');
    expect(response.body).toContain('Delete my account');
    expect(response.body).toContain('Report or Block');
  });

  it('states the facts the code enforces', async () => {
    const privacy = (await get('/privacy')).body;

    expect(privacy).toContain(
      'Raw GPS points from a run, and the heart rate readings that come with them: 30 days'
    );
    expect(privacy).toContain('we keep only the fact that the check passed');
    expect(privacy).toContain('at least 500 m across');
    expect(privacy).toContain('your next run on this phone');
    expect(privacy).toContain('maximum of 60 minutes');
    expect(privacy).toContain('until we receive the stop or the share expires');
    expect(privacy).toContain('Data Protection Board of India');
    // The app's own labels, so a runner can follow the steps.
    expect(privacy).toContain('tap Delete run');
    expect(privacy).toContain('Data and account → Export');
    expect(privacy).toContain('friend board');
    expect(privacy).toContain('Ghost Races');
    // Watch imports (ADR-0020): Play's health declaration needs the notice to cover them.
    expect(privacy).toContain('Watch runs and heart rate');
    expect(privacy).toContain('Health Connect');
    expect(privacy).toContain('Apple Health');
    expect(privacy).toContain('Heart rate is shown only to you');
    expect(privacy).not.toContain('health data such as heart rate');
  });

  it('names the processors and the courts from config', async () => {
    const config = {
      config: {
        legalContact: {
          hostingProvider: 'Example Cloud',
          emailProvider: 'Example Mail',
          courts: 'the courts at Mumbai'
        }
      }
    };
    const privacy = (await get('/privacy', config)).body;
    expect(privacy).toContain('Example Cloud');
    expect(privacy).toContain('our email delivery provider Example Mail');
    expect(privacy).toContain('href="/account/delete"');
    expect((await get('/terms', config)).body).toContain('Disputes go to the courts at Mumbai.');
  });

  it('names the grievance officer from config, escaped', async () => {
    const response = await get('/terms', {
      config: {
        legalContact: {
          operatorName: 'RunSphere <Labs>',
          grievanceOfficerName: 'A. Officer',
          grievanceOfficerEmail: 'grievance@example.in'
        }
      }
    });

    expect(response.body).toContain('RunSphere &#60;Labs&#62;');
    expect(response.body).toContain('A. Officer');
    expect(response.body).toContain('href="mailto:grievance@example.in"');
    expect(response.body).not.toContain('<Labs>');
  });

  it('names no email provider and no web deletion page while email is off', async () => {
    const privacy = (
      await get('/privacy', { config: { legalContact: { hostingProvider: 'Railway' } } })
    ).body;
    expect(privacy).not.toContain('email delivery provider');
    expect(privacy).toMatch(/our hosting provider\s+Railway, and Google Firebase Cloud Messaging/);
    expect(privacy).not.toContain('href="/account/delete"');
    expect(privacy).toContain('by emailing the grievance officer below from your sign-up address');
  });

  it('says plainly when nobody has been named yet', async () => {
    expect((await get('/privacy')).body).toContain('[to be named before launch]');
  });
});
