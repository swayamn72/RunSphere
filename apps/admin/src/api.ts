import type {
  CampaignPreviewResponse,
  CampaignSummary,
  CompetitionSummary,
  TerritoryConcentrationReport,
  TerritoryTradeFlagListResponse,
  TerritoryTradeReviewRequest,
  EmailTemplate,
  StaffAppeal,
  StaffReport,
  QuestMascot,
  StaffQuest,
  StaffSanction,
  TerritorySeasonView
} from '@runsphere/contracts';

export interface StaffReviewItem {
  id: string;
  status: 'flagged' | 'received' | 'validating' | 'rejected';
  submittedAt: string;
  rejectionReason?: string;
  validationErrors: string[];
}

interface LoginResponse {
  accessToken: string;
  refreshToken: string;
}

/**
 * The staff session, kept here rather than only in React state (R11).
 *
 * Access tokens live 15 minutes. The console used to keep just the access
 * token and never refresh it, so staff were signed out mid-task. Screens still
 * pass the token they were given; `authed` sends the newest one instead and,
 * on a 401, rotates once and retries. Rotation is shared by concurrent calls,
 * because the server revokes the whole session when a refresh token is reused.
 */
let session: LoginResponse | undefined;
let generation = 0;
const sessionTokens = new Set<string>();
let refreshInFlight: { generation: number; result: Promise<boolean> } | undefined;

/** Long enough for a slow connection, short enough that staff are not left waiting. */
export const REQUEST_TIMEOUT_MS = 20_000;

const READ_TIMEOUT_MESSAGE = 'This is taking too long. Try again in a moment.';
// The change may have been saved with only its answer lost, so it is never
// resent automatically and staff are not told to simply try again.
const WRITE_TIMEOUT_MESSAGE =
  'No answer yet. Your change may have gone through. Reload and check before you try again.';
const RENEWAL_MESSAGE = 'Your sign-in could not be renewed just now. Try again in a moment.';

/**
 * Limits one whole exchange, so `work` must read the body as well as the
 * headers. It races the timer rather than relying on the abort alone, so a
 * stalled read cannot hold a screen or the shared refresh open.
 */
const withDeadline = async <T>(
  timeoutMessage: string,
  work: (signal: AbortSignal) => Promise<T>
): Promise<T> => {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(timeoutMessage));
      controller.abort();
    }, REQUEST_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work(controller.signal), expired]);
  } finally {
    clearTimeout(timer);
  }
};

const rotate = async (): Promise<boolean> => {
  const rotating = session;
  const started = generation;
  if (!rotating) return false;
  // The session is only touched after the deadline has been met, so an answer
  // that arrives too late cannot change it.
  const { status, next } = await withDeadline(RENEWAL_MESSAGE, async (signal) => {
    const response = await fetch(`${apiBaseUrl}/v1/auth/refresh`, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: rotating.refreshToken }),
      signal
    });
    return {
      status: response.status,
      next: response.ok ? ((await response.json()) as LoginResponse) : undefined
    };
  });
  // Signed out, or signed in as someone else, while this was in flight: the
  // answer belongs to a session that is no longer this console's, so it must
  // neither replace nor clear the current one.
  if (generation !== started || session !== rotating) return false;
  // A restart or a rate limit says nothing about the session. Only a refusal
  // ends it, or every deploy would sign staff out mid-task.
  if (status >= 500 || status === 429) throw new HttpError(status, RENEWAL_MESSAGE);
  if (!next) {
    session = undefined;
    return false;
  }
  session = next;
  sessionTokens.add(next.accessToken);
  return true;
};

const refreshSession = (): Promise<boolean> => {
  if (refreshInFlight?.generation === generation) return refreshInFlight.result;
  const result = rotate().finally(() => {
    if (refreshInFlight?.result === result) refreshInFlight = undefined;
  });
  refreshInFlight = { generation, result };
  return result;
};

/** Forget the session, e.g. on sign-out. */
export const clearStaffSession = (): void => {
  generation += 1;
  session = undefined;
  sessionTokens.clear();
};

/** Invalidate local access immediately, then revoke the captured session family. */
export const signOutStaff = async (): Promise<void> => {
  const leaving = session;
  clearStaffSession();
  if (!leaving) return;
  await request('/v1/auth/logout', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ refreshToken: leaving.refreshToken })
  });
};

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:3001').replace(
  /\/$/,
  ''
);

/** An API failure that keeps its status, so a 401 can be told apart. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

/** The session is over for good, so the only way on is to sign in again. */
export class SessionEndedError extends HttpError {
  constructor() {
    super(401, 'Your sign-in has ended. Sign in again.');
  }
}

const request = <T>(
  path: string,
  init: RequestInit = {},
  timeoutMessage = READ_TIMEOUT_MESSAGE
): Promise<T> =>
  withDeadline(timeoutMessage, async (signal) => {
    const response = await fetch(`${apiBaseUrl}${path}`, {
      ...init,
      headers: { accept: 'application/json', ...init.headers },
      signal
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => undefined)) as
        { message?: string } | undefined;
      throw new HttpError(
        response.status,
        body?.message ?? `Request failed with ${response.status}`
      );
    }
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  });

const authed = async <T>(accessToken: string, path: string, init: RequestInit = {}): Promise<T> => {
  const started = generation;
  // Callers retain their initial token across rotations, but a token from a
  // different sign-in must never authorize an action under the current one.
  if ((session && !sessionTokens.has(accessToken)) || (!session && generation > 0))
    throw new HttpError(401, 'Your sign-in changed. Try again.');
  const send = (token: string) =>
    request<T>(
      path,
      { ...init, headers: { authorization: `Bearer ${token}`, ...init.headers } },
      init.method ? WRITE_TIMEOUT_MESSAGE : READ_TIMEOUT_MESSAGE
    );
  const sent = session?.accessToken ?? accessToken;
  try {
    const result = await send(sent);
    if (generation !== started) throw new HttpError(401, 'Your sign-in changed. Try again.');
    return result;
  } catch (error) {
    if (generation !== started || !(error instanceof HttpError) || error.status !== 401 || !session)
      throw error;
    // Another call may already have rotated while this one was in flight.
    const renewed = session.accessToken !== sent || (await refreshSession());
    if (generation !== started) throw error;
    if (!session) throw new SessionEndedError();
    if (!renewed) throw error;
    const result = await send(session.accessToken);
    if (generation !== started) throw new HttpError(401, 'Your sign-in changed. Try again.');
    return result;
  }
};

const json = <T>(accessToken: string, path: string, method: string, body?: unknown): Promise<T> =>
  authed<T>(accessToken, path, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  });

export const signIn = async (email: string, password: string) => {
  clearStaffSession();
  const started = generation;
  const next = await request<LoginResponse>('/v1/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  if (generation !== started) throw new HttpError(401, 'Your sign-in changed. Try again.');
  session = next;
  sessionTokens.add(next.accessToken);
  return session;
};

/**
 * The signed-in account's staff roles. The console gates every area on these
 * using the same predicates the API enforces, so it can never offer an action
 * the server will refuse.
 */
export const getStaffRoles = (accessToken: string) =>
  authed<{ roles: string[] }>(accessToken, '/v1/staff/roles');

export const getStaffReviewQueue = (accessToken: string) =>
  authed<{ data: StaffReviewItem[] }>(accessToken, '/v1/staff/activity-review-queue');

// Moderation (milestone 3.7).
export const getReportQueue = (accessToken: string) =>
  authed<{ data: StaffReport[] }>(accessToken, '/v1/staff/reports');

export const resolveReport = (
  accessToken: string,
  reportId: string,
  body: {
    action: 'dismiss' | 'sanction';
    resolutionNote?: string;
    sanctionKind?: 'warning' | 'social_suspension' | 'account_suspension';
    statement?: string;
    durationHours?: number;
  }
) => json<void>(accessToken, `/v1/staff/reports/${reportId}/resolve`, 'POST', body);

/** Every sanction on one account, so a lift is decided by reading, not guessing. */
export const getAccountSanctions = (accessToken: string, accountId: string) =>
  authed<{ data: StaffSanction[] }>(accessToken, `/v1/staff/accounts/${accountId}/sanctions`);

/** Ends a sanction early. The reason is required and is kept with it. */
export const liftSanction = (accessToken: string, sanctionId: string, reason: string) =>
  json<void>(accessToken, `/v1/staff/sanctions/${sanctionId}/lift`, 'POST', { reason });

export const getAppealQueue = (accessToken: string) =>
  authed<{ data: StaffAppeal[] }>(accessToken, '/v1/staff/appeals');

export const decideAppeal = (
  accessToken: string,
  appealId: string,
  body: { decision: 'upheld' | 'overturned'; decisionNote: string }
) => json<void>(accessToken, `/v1/staff/appeals/${appealId}/decision`, 'POST', body);

// Competitions (milestone 3.6). The member list is the one a staff account
// reads too: there is no separate staff view, so a draft is visible only to
// the account that created it until it is announced.
export const getCompetitions = (accessToken: string) =>
  authed<{ data: CompetitionSummary[] }>(accessToken, '/v1/competitions');

export const createCompetition = (
  accessToken: string,
  body: {
    title: string;
    mode: 'active_minutes' | 'active_days';
    periodStart: string;
    lengthDays: number;
    minPriorActiveWeeks?: number;
    rewards?: string;
    disputePeriodHours?: number;
  }
) => json<CompetitionSummary>(accessToken, '/v1/staff/competitions', 'POST', body);

export const setCompetitionStatus = (
  accessToken: string,
  competitionId: string,
  publish: boolean
) =>
  json<CompetitionSummary>(accessToken, `/v1/staff/competitions/${competitionId}/status`, 'POST', {
    publish
  });

// Campaign email (milestones 3.9 and 3.10).
export const getCampaigns = (accessToken: string) =>
  authed<{ data: CampaignSummary[] }>(accessToken, '/v1/staff/campaigns');

export const createCampaign = (
  accessToken: string,
  body: {
    templateKey: string;
    audience: { consentRequired: boolean; recencyBandDays?: number };
    sendCap: number;
  }
) => json<CampaignSummary>(accessToken, '/v1/staff/campaigns', 'POST', body);

export const previewCampaign = (accessToken: string, campaignId: string) =>
  authed<CampaignPreviewResponse>(accessToken, `/v1/staff/campaigns/${campaignId}/preview`);

export const scheduleCampaign = (accessToken: string, campaignId: string, scheduledFor: string) =>
  json<CampaignSummary>(accessToken, `/v1/staff/campaigns/${campaignId}/schedule`, 'POST', {
    scheduledFor
  });

export const cancelCampaign = (accessToken: string, campaignId: string) =>
  json<CampaignSummary>(accessToken, `/v1/staff/campaigns/${campaignId}/cancel`, 'POST');

export const getEmailTemplates = (accessToken: string) =>
  authed<{ data: EmailTemplate[] }>(accessToken, '/v1/staff/email-templates');

export const publishEmailTemplate = (
  accessToken: string,
  body: { key: string; subject: string; body: string }
) => json<EmailTemplate>(accessToken, '/v1/staff/email-templates', 'POST', body);

/** One open export or erasure request, as the privacy queue shows it. */
/** One division's enrolled size, with advice for the next season start. */
export interface TerritoryDivisionSize {
  division: string;
  enrolledCount: number;
  advice: 'merge' | 'split' | 'healthy';
}

/** One day's concentration observation. Shares only, never the participants. */
export interface TerritoryConcentrationRow {
  division: string;
  observedOn: string;
  participants: number;
  topDecileShare: number;
  topParticipantShare: number;
  applicable: boolean;
  breached: boolean;
  breachRunDays: number;
  pausesAwards: boolean;
}

export interface TerritoryWeekRow {
  weekStartsOn: string;
  currentVersion: number;
  latestVersion: number;
  finalizedAt: string;
  rolledBack: boolean;
}

export interface PrivacyRequest {
  accountId: string;
  kind: 'export' | 'deletion';
  requestedAt: string;
  expiresAt?: string;
  openForHours: number;
}

export interface RuleVersion {
  kind: string;
  version: number;
  definition: unknown;
  effectiveAt: string;
  supersededAt?: string;
  live: boolean;
}

/**
 * Open privacy requests and the count of erasures that converged (milestone
 * 3.12). Read-only: the worker performs deletion, and a console that deleted
 * an account outside that path would be a second way to destroy data.
 */
export const getPrivacyQueue = (accessToken: string) =>
  authed<{ completedDeletions: number; data: PrivacyRequest[] }>(
    accessToken,
    '/v1/staff/privacy/requests'
  );

/** Published rule versions. Read-only: rules are published by migration. */
export const getRuleVersions = (accessToken: string) =>
  authed<{ data: RuleVersion[] }>(accessToken, '/v1/staff/rules');

/**
 * Territory seasons (Phase 4, milestone 4.6). Every one of these returns an
 * empty season today: capture is off, so no week has been finalized and no
 * concentration has been observed. They exist because the console is where a
 * season operator would look, and an area that appears only after the gate
 * opens is an area nobody has reviewed.
 */
export const getTerritorySeasons = (accessToken: string) =>
  authed<{ data: TerritorySeasonView[]; captureNote: string }>(
    accessToken,
    '/v1/staff/territory/seasons'
  );

export const getTerritoryDivisions = (accessToken: string, seasonId: string) =>
  authed<{ data: TerritoryDivisionSize[] }>(
    accessToken,
    `/v1/staff/territory/seasons/${seasonId}/divisions`
  );

export const getTerritoryConcentration = (accessToken: string, seasonId: string) =>
  authed<{ data: TerritoryConcentrationRow[] }>(
    accessToken,
    `/v1/staff/territory/seasons/${seasonId}/concentration`
  );

export const getTerritoryWeeks = (accessToken: string, seasonId: string) =>
  authed<{ data: TerritoryWeekRow[] }>(
    accessToken,
    `/v1/staff/territory/seasons/${seasonId}/weeks`
  );

/**
 * Point a week at an earlier snapshot. Nothing is edited or deleted, and the
 * reason is kept as the record of why the week's numbers changed.
 */
export const rollBackTerritoryWeek = (
  accessToken: string,
  seasonId: string,
  weekStartsOn: string,
  body: { toVersion: number; reason: string }
) =>
  json<{ data: TerritoryWeekRow[] }>(
    accessToken,
    `/v1/staff/territory/seasons/${seasonId}/weeks/${weekStartsOn}/rollback`,
    'POST',
    body
  );

/**
 * Turf claims (the claim-era territory model). Concentration is read-only;
 * a trade flag is a question for a moderator, never an automatic verdict, so
 * the review always carries a note.
 */
export const getStaffQuests = (accessToken: string) =>
  authed<{ data: StaffQuest[] }>(accessToken, '/v1/staff/quests');

export const setQuestTimeLimit = (accessToken: string, questId: string, minutes: number | null) =>
  json<StaffQuest>(
    accessToken,
    `/v1/staff/quests/${encodeURIComponent(questId)}/time-limit`,
    'PUT',
    { timeLimitMinutes: minutes }
  );

/** How a quest looks in the app (ADR-0037). */
export const questPictureUrl = (picturePath: string): string => `${apiBaseUrl}${picturePath}`;

export const setQuestPicture = (accessToken: string, questId: string, picture: Blob) =>
  authed<StaffQuest>(accessToken, `/v1/staff/quests/${encodeURIComponent(questId)}/picture`, {
    method: 'PUT',
    headers: { 'content-type': 'image/jpeg' },
    body: picture
  });

export const removeQuestPicture = (accessToken: string, questId: string) =>
  json<StaffQuest>(
    accessToken,
    `/v1/staff/quests/${encodeURIComponent(questId)}/picture`,
    'DELETE'
  );

export const setQuestMascot = (accessToken: string, questId: string, mascot: QuestMascot | null) =>
  json<StaffQuest>(accessToken, `/v1/staff/quests/${encodeURIComponent(questId)}/mascot`, 'PUT', {
    mascot
  });

export const getTurfConcentration = (accessToken: string) =>
  authed<TerritoryConcentrationReport>(accessToken, '/v1/staff/territory/concentration');

export const getTradeFlags = (accessToken: string) =>
  authed<TerritoryTradeFlagListResponse>(accessToken, '/v1/staff/territory/trade-flags');

export const reviewTradeFlag = (
  accessToken: string,
  flagId: string,
  body: TerritoryTradeReviewRequest
) =>
  json<TerritoryTradeFlagListResponse>(
    accessToken,
    `/v1/staff/territory/trade-flags/${encodeURIComponent(flagId)}/review`,
    'POST',
    body
  );
