export const productConfig = {
  name: 'RunSphere',
  market: 'Mumbai Metropolitan Region',
  launchPlatforms: ['android'] as const,
  iosRelease: 'v1.1',
  monthlyInfraBudgetInr: 3000
} as const;

const defaultAllowedOrigins = ['http://localhost:4173'];

/**
 * Shared Pino paths for sensitive HTTP metadata. Request bodies are not logged
 * wholesale; these paths protect explicitly logged request or response fields.
 */
export const pinoRedactionPaths = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["set-cookie"]',
  'res.headers["set-cookie"]',
  'authorization',
  'cookie',
  'setCookie',
  'token',
  'accessToken',
  'refreshToken',
  'password',
  'email',
  'req.body.token',
  'req.body.accessToken',
  'req.body.refreshToken',
  'req.body.password',
  'idToken',
  'googleIdToken',
  'req.body.idToken',
  'req.body.googleIdToken',
  // Sign in with Apple (ADR-0035).
  'identityToken',
  'authorizationCode',
  'req.body.identityToken',
  'req.body.authorizationCode',
  'req.body.nonce',
  'req.body.grant',
  'req.body.appleIdentityToken',
  'req.body.appleNonce',
  'req.body.email',
  'req.body.coordinates',
  'req.body.geometry.coordinates',
  'req.body.points.*.latitude',
  'req.body.points.*.longitude',
  // Heart rate from a watch is the runner's own (ADR-0020 rule 6).
  'req.body.points.*.heartRateBpm',
  // A watch brand's sign-in code, passed on by the app to finish connecting.
  'req.body.code',
  'req.body.state',
  'req.body.polyline',
  'req.body.placeId',
  'req.body.placeIds',
  'req.body.*.token',
  'req.body.*.accessToken',
  'req.body.*.refreshToken',
  'req.body.*.password',
  'req.body.*.email',
  'req.body.*.coordinates',
  'req.body.*.geometry.coordinates',
  'req.body.*.points.*.latitude',
  'req.body.*.points.*.longitude',
  'req.body.*.points.*.heartRateBpm',
  'req.body.*.polyline',
  'req.body.*.placeId',
  'req.body.*.placeIds',
  'res.body.token',
  'res.body.accessToken',
  'res.body.refreshToken',
  'res.body.password',
  'res.body.email',
  'res.body.coordinates',
  'res.body.geometry.coordinates',
  'res.body.points.*.latitude',
  'res.body.points.*.longitude',
  'res.body.points.*.heartRateBpm',
  'res.body.polyline',
  'res.body.placeId',
  'res.body.placeIds'
] as const;

/**
 * Fastify logs URLs before handlers coarsen location inputs. Pino field paths
 * cannot redact query values or invite capabilities embedded inside a URL.
 */
export const redactUrlSecrets = (url: string): string =>
  url
    .replace(
      /(^|https?:\/\/[^/?#]+)\/([^/?#]+)\/([^/?#]+)\/([^/?#]+)/i,
      (path, origin: string, version: string, resource: string) => {
        try {
          return decodeURIComponent(version).toLowerCase() === 'v1' &&
            decodeURIComponent(resource).toLowerCase() === 'invites'
            ? `${origin}/${version}/${resource}/[REDACTED]`
            : path;
        } catch {
          return path;
        }
      }
    )
    .replace(/([?&])([^=&#]+)=([^&#]*)/g, (field, separator: string, key: string) => {
      let name: string;
      try {
        name = decodeURIComponent(key.replace(/\+/g, ' ')).toLowerCase();
      } catch {
        // Malformed inputs must not cause request logging to throw.
        return field;
      }
      return /^(token|code|state|latitude|longitude|lat|lon|lng|west|east|south|north|bounds|bbox|cursor)$/.test(
        name
      )
        ? `${separator}${key}=[REDACTED]`
        : field;
    });

/** The parts of a Fastify request that its default `req` log line uses. */
interface LoggedRequest {
  method: string;
  url: string;
  host?: string;
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remotePort?: number | undefined } | null;
}

/** Fastify's default `req` log fields, with secrets taken out of the URL. */
export const requestLogSerializer = (request: LoggedRequest) => {
  const version = request.headers?.['accept-version'];
  const remotePort = request.socket?.remotePort;
  return {
    method: request.method,
    // Home derives its map window from a recent route. Keep the path for
    // diagnostics, but never carry query values into the request log.
    url: redactUrlSecrets(request.url.split(/[?#]/, 1)[0] ?? ''),
    ...(typeof version === 'string' ? { version } : {}),
    ...(request.host === undefined ? {} : { host: request.host }),
    ...(request.ip === undefined ? {} : { remoteAddress: request.ip }),
    ...(remotePort === undefined ? {} : { remotePort })
  };
};

export interface ApiConfig {
  host: string;
  port: number;
  allowedOrigins: readonly string[];
  staffReviewAccountIds: readonly string[];
  metricsCollectorToken?: string;
  /**
   * OAuth client ids whose Google ID tokens the API accepts for Sign in with
   * Google (ADR-0018), from `GOOGLE_OAUTH_CLIENT_IDS`. Empty turns the route
   * off (503). The app's tokens carry the **web** client id as their audience.
   */
  googleOAuthClientIds: readonly string[];
  /**
   * Who runs RunSphere and who handles complaints, shown on the legal pages
   * (IT Rules 2021 grievance officer; DPDP contact). Unset values show as "to be
   * named", so set the operator, officer, host and courts in production. The
   * email provider is named only once email is configured.
   */
  legalContact?: LegalContact;
}

export interface LegalContact {
  operatorName?: string;
  grievanceOfficerName?: string;
  grievanceOfficerEmail?: string;
  /** Named in the privacy notice's "Who processes data for us" (DPDP s.8(2)). */
  hostingProvider?: string;
  emailProvider?: string;
  /** The courts named in the terms' "Law and disputes", e.g. "the courts at Mumbai". */
  courts?: string;
}

const LEGAL_CONTACT_ENV: Readonly<Record<keyof LegalContact, string>> = {
  operatorName: 'LEGAL_OPERATOR_NAME',
  grievanceOfficerName: 'GRIEVANCE_OFFICER_NAME',
  grievanceOfficerEmail: 'GRIEVANCE_OFFICER_EMAIL',
  hostingProvider: 'LEGAL_HOSTING_PROVIDER',
  emailProvider: 'LEGAL_EMAIL_PROVIDER',
  courts: 'LEGAL_COURTS'
};

const legalContactFrom = (environment: NodeJS.ProcessEnv): LegalContact | undefined => {
  const contact: LegalContact = {};
  for (const [field, name] of Object.entries(LEGAL_CONTACT_ENV) as [keyof LegalContact, string][]) {
    const value = environment[name]?.trim();
    if (value) contact[field] = value;
  }
  return Object.keys(contact).length > 0 ? contact : undefined;
};

export const loadApiConfig = (environment: NodeJS.ProcessEnv): ApiConfig => {
  const port = Number(environment.PORT ?? 3001);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }

  const allowedOrigins = (environment.CORS_ALLOWED_ORIGINS ?? defaultAllowedOrigins.join(','))
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (allowedOrigins.length === 0 || allowedOrigins.some((origin) => !URL.canParse(origin))) {
    throw new Error('CORS_ALLOWED_ORIGINS must contain one or more valid origins.');
  }

  const staffReviewAccountIds = (environment.STAFF_REVIEW_ACCOUNT_IDS ?? '')
    .split(',')
    .map((accountId) => accountId.trim())
    .filter(Boolean);
  const metricsCollectorToken = environment.METRICS_COLLECTOR_TOKEN?.trim() || undefined;
  const googleOAuthClientIds = (environment.GOOGLE_OAUTH_CLIENT_IDS ?? '')
    .split(',')
    .map((clientId) => clientId.trim())
    .filter(Boolean);
  const legalContact = legalContactFrom(environment);

  return {
    host: environment.HOST ?? '0.0.0.0',
    port,
    allowedOrigins,
    staffReviewAccountIds,
    googleOAuthClientIds,
    ...(metricsCollectorToken ? { metricsCollectorToken } : {}),
    ...(legalContact ? { legalContact } : {})
  };
};

export const apiConfig = loadApiConfig(process.env);
