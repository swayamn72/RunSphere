import {
  legalPageUrl as buildLegalPageUrl,
  supportPageUrl as buildSupportPageUrl,
  type LegalPage
} from '@runsphere/domain';
import type {
  AccountDeletionResponse,
  AccountExportResponse,
  AchievementListResponse,
  AchievementStatus,
  AchievementSyncResponse,
  ActivityDetailResponse,
  ActivityImportResponse,
  ActivityStatusResponse,
  BlockCreateRequest,
  BlockedAccount,
  BlockListResponse,
  BlockResponse,
  ChallengeCreateRequest,
  ChallengeListResponse,
  ChallengeRespondRequest,
  ChallengeResult,
  ChallengeSummary,
  Club,
  ClubBoardParticipationRequest,
  ClubBoardResponse,
  ClubChallengeCreateRequest,
  ClubChallengeListResponse,
  ClubChallengeMode,
  ClubChallengeParticipationRequest,
  ClubChallengeStandingsResponse,
  ClubChallengeSummary,
  ClubCreateRequest,
  ClubJoinRequest,
  ClubListResponse,
  ClubMember,
  ClubMemberRoleUpdateRequest,
  ClubMembersResponse,
  ClubRelayCreateRequest,
  ClubRelayListResponse,
  ClubRelaySummary,
  ConnectedRunSource,
  PhoneHealthSource,
  SourceRunsDeleteResponse,
  WearableConnectResponse,
  WearableConnectionListResponse,
  WearableDisconnectResponse,
  WearableFinishRequest,
  WearableFinishResponse,
  WearableProviderId,
  CompetitionEnrollmentRequest,
  CompetitionListResponse,
  CompetitionStandingsResponse,
  CompetitionSummary,
  FriendListResponse,
  FriendRequest,
  FriendRequestCreateRequest,
  FriendRequestCreateResponse,
  FriendRequestListResponse,
  FriendRequestRespondRequest,
  FriendStandingsResponse,
  GlobalBoardParticipationRequest,
  GlobalBoardResponse,
  InboxEntry,
  InboxListResponse,
  InboxMarkReadRequest,
  LoginRequest,
  AppleSignInNeedsDetails,
  AppleSignInRequest,
  GoogleSignInRequest,
  PasswordResetRequest,
  NotificationPreferences,
  NotificationPreferencesUpdateRequest,
  FriendInvite,
  FriendInviteAcceptResponse,
  FriendInvitePreview,
  IdentityResponse,
  IdentityUpdate,
  PrivacySettings,
  PrivacySettingsUpdate,
  ProfileSearchResponse,
  MyQuest,
  MyQuestListResponse,
  PublicProfile,
  ProfileRunsResponse,
  LegalConsentStatus,
  RunLogResponse,
  ProfileTrainingResponse,
  QuestAcceptResponse,
  SafetyInvitation,
  SafetyInvitationListResponse,
  SafetyShareReceived,
  SafetyShareReceivedListResponse,
  UsernameAvailability,
  PrivacyZoneListResponse,
  PrivacyZoneRequest,
  PrivacyZoneResponse,
  Profile,
  ProfileUpdateRequest,
  ProgressionSummary,
  ProgressionSyncResponse,
  PushDevice,
  PushDeviceRegisterRequest,
  QuestDetail,
  QuestSummary,
  RegisterRequest,
  ReportAcknowledgement,
  ReportCreateRequest,
  ReportReason,
  ReportSubjectType,
  Sanction,
  SanctionListResponse,
  SafetyContactRequest,
  SafetyContactResponse,
  SafetyShareReadResponse,
  SafetyShareListResponse,
  SafetyShareRequest,
  SafetyShareResponse,
  SafetyShareUpdateRequest,
  SafetyShareUpdateResponse,
  TerritoryEnrollmentRequest,
  TerritoryClaimActivityResponse,
  TerritoryClaimBounds,
  GhostTraceResponse,
  TerritoryClaimHistoryResponse,
  TerritoryClaimMapResponse,
  TerritoryClaimResult,
  TerritoryClaimSummary,
  TerritoryClusterListResponse,
  TerritoryLadderResponse,
  TerritoryEventListResponse,
  TerritoryClaimSeasonListResponse,
  TerritoryClaimSeasonRecapResponse,
  TerritoryHallOfFameResponse,
  TerritoryLeaderboardPeriod,
  TerritoryLeaderboardResponse,
  RouteSuggestionFeedbackRequest,
  RouteSuggestionFeedbackResponse,
  RouteSuggestionResponse,
  RunVerificationPayload,
  TerritoryLeaderboardScope,
  TerritoryMapResponse,
  TerritoryRecommendationResponse,
  TerritorySeasonResponse,
  VisibilityRequest,
  VisibilityResponse,
  WeeklyGoalRequest,
  WeeklyGoalResponse
} from '@runsphere/contracts';
import { accountScopeFor } from './account-scope';
import type { AuthSession, AuthStorage, StoredAuthSession } from './auth-storage-core';
import { getApiBaseUrl } from './api-config';
import { ApiReadCache } from './api-read-cache';
import { canonicalJson, sha256 } from './activity-checksum';
import { runStartFields, type RunStart } from './run-start';
import type { ProviderProof } from './account-proof';
import {
  AuthFailure,
  type AuthOperation,
  classifyAuthResponse,
  classifyTransportFailure,
  reportAuthFailure
} from './auth-failure';

export type { AuthSession } from './auth-storage-core';
export type { SafetyContactResponse } from '@runsphere/contracts';
export type ActivityMovement = 'run';
type ProviderSignedIn = { status: 'signed-in'; session: AuthSession; created: boolean };
export type GoogleSignInResult = ProviderSignedIn | { status: 'needs-details' };
/** `grant` goes back to the server with the details (see `AppleSignInRequest`). */
export type AppleSignInResult = ProviderSignedIn | { status: 'needs-details'; grant: string };

/** Typed non-auth API failure for product state decisions without parsing error strings. */
export class ApiFailure extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'ApiFailure';
  }
}

export interface ActivityPoint {
  latitude: number;
  longitude: number;
  recordedAt: string;
  accuracyMeters?: number;
  altitudeMeters?: number;
  /** From a watch or a Bluetooth strap (ADR-0020); only for the runner, never scored. */
  heartRateBpm?: number;
  /** Android marked this fix as mock location (B100). Sent only when true. */
  mocked?: boolean;
  /** First clear point after a pause: the step into it doesn't count (B38). Sent only when true. */
  afterPause?: boolean;
}
export interface ActivityChunk {
  sequence: number;
  points: ActivityPoint[];
}
export type ActivityStatus = ActivityStatusResponse;
export type ActivityDetail = ActivityDetailResponse;

// Only the sync coordinators' private copies can be reused at finalization.
// A mutable chunk passed directly to the client must always be hashed afresh.
const uploadDigests = new WeakMap<ActivityChunk, string>();
export const chunkChecksum = (chunk: ActivityChunk) =>
  uploadDigests.get(chunk) ?? sha256(canonicalJson(chunk));

/** Prepare one PUT at a time, without retaining the serialized route. */
export const prepareUploadChunk = (chunk: ActivityChunk): ActivityChunk => {
  if (uploadDigests.has(chunk)) return chunk;
  // A sorted replacer list serializes the flat records in canonical key order
  // in one call. Include optional fields found anywhere in this chunk. Fall
  // back to the general encoder for shapes we can't safely freeze or encode.
  const keys = new Set(Object.keys(chunk));
  if (keys.size !== 2 || !keys.has('points') || typeof chunk.sequence !== 'number') return chunk;
  for (const point of chunk.points) {
    if (!point || Object.getPrototypeOf(point) !== Object.prototype) return chunk;
    for (const key of Object.keys(point) as (keyof ActivityPoint)[]) {
      const type = typeof point[key];
      if (type !== 'number' && type !== 'string' && type !== 'boolean') return chunk;
      keys.add(key);
    }
  }
  for (const point of chunk.points) Object.freeze(point);
  Object.freeze(chunk.points);
  Object.freeze(chunk);
  uploadDigests.set(chunk, sha256(JSON.stringify(chunk, [...keys].sort())));
  return chunk;
};

export const aggregateChecksum = (chunks: readonly ActivityChunk[]) =>
  sha256(
    chunks
      .slice()
      .sort((a, b) => a.sequence - b.sequence)
      .map(chunkChecksum)
      .join('')
  );

/** Viewport as query parameters; every territory read is bounded by one. */
const boundsQuery = (bounds: TerritoryClaimBounds): string =>
  new URLSearchParams({
    west: String(bounds.west),
    south: String(bounds.south),
    east: String(bounds.east),
    north: String(bounds.north)
  }).toString();

/** How long any request may take to answer before the app treats it as offline. */
export const REQUEST_TIMEOUT_MS = 25_000;
/** A run file is up to 10 MiB, which on a slow mobile connection takes well past 25 s. */
export const RUN_FILE_UPLOAD_TIMEOUT_MS = 120_000;

/**
 * A fetch that gives up after `timeoutMs`. React Native's fetch has no time
 * limit of its own, so a connection that opened and then lost signal (a lift,
 * a tunnel, a weak cell) kept a screen spinning, or an upload waiting, until
 * the app was closed. The abort rejects like any dropped connection, which the
 * client already reports as `network`, so every screen shows its offline
 * state and a retry. A caller's own signal still cancels it.
 *
 * The limit covers the body too. Expo's fetch answers as soon as the headers
 * are in, so a connection lost between them and the body would otherwise have
 * no limit at all.
 */
export const withRequestTimeout =
  (fetcher: typeof fetch, timeoutMs: number): typeof fetch =>
  async (input, init) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const outer = init?.signal;
    const cancel = () => controller.abort();
    if (outer?.aborted) controller.abort();
    else outer?.addEventListener('abort', cancel, { once: true });
    const finish = () => {
      clearTimeout(timer);
      outer?.removeEventListener('abort', cancel);
    };
    try {
      const response = await fetcher(input, { ...init, signal: controller.signal });
      // `json` is the only way this client reads a body. One it never reads
      // runs into the limit, which then only drops what nobody wanted.
      const read = response.json.bind(response);
      response.json = () => read().finally(finish);
      return response;
    } catch (error) {
      finish();
      throw error;
    }
  };

interface ApiRequest {
  method: string;
  headers?: Record<string, string>;
  /** Sent as JSON. */
  body?: unknown;
  /** Sent as is, as `application/octet-stream`, with the longer upload time limit. */
  file?: ArrayBuffer | Uint8Array;
  empty?: boolean;
  /**
   * Only as this account. A run upload takes several requests, and each reads
   * whichever sign-in is current: without this, signing out and into another
   * account mid-upload sent the first account's run in under the second.
   */
  account?: string;
}

export class MobileApiClient {
  private readonly reads = new ApiReadCache();
  private readonly fetcher: typeof fetch;
  private readonly uploadFetcher: typeof fetch;

  constructor(
    private readonly baseUrl = getApiBaseUrl(),
    fetcher: typeof fetch = fetch,
    private readonly auth?: AuthStorage,
    requestTimeoutMs = REQUEST_TIMEOUT_MS
  ) {
    this.fetcher = withRequestTimeout(fetcher, requestTimeoutMs);
    this.uploadFetcher = withRequestTimeout(
      fetcher,
      Math.max(requestTimeoutMs, RUN_FILE_UPLOAD_TIMEOUT_MS)
    );
  }

  /** Where a legal page lives (M8 C.2), or nothing when the app has no API address. */
  legalPageUrl(page: LegalPage): string | undefined {
    return this.baseUrl ? buildLegalPageUrl(this.baseUrl, page) : undefined;
  }

  /** Where to get help, or nothing when the app has no API address. */
  supportPageUrl(): string | undefined {
    return this.baseUrl ? buildSupportPageUrl(this.baseUrl) : undefined;
  }

  async register(account: RegisterRequest): Promise<AuthSession> {
    return this.saveSession(
      (await this.authRequest('/v1/auth/register', account, 'register')).session
    );
  }
  /**
   * Password reset and email change (M3.5). The server answers a request the
   * same whether or not the address has an account, so a caller must not infer
   * one. The token comes from the emailed link, pasted into the app.
   */
  async requestPasswordReset(identity: PasswordResetRequest): Promise<void> {
    await this.request('/v1/account/password-reset', { method: 'POST', body: identity }, false);
  }
  async completePasswordReset(token: string, newPassword: string): Promise<void> {
    await this.request(
      '/v1/account/password-reset/complete',
      { method: 'POST', body: { token, newPassword }, empty: true },
      false
    );
  }
  /**
   * Moving the account to a new address needs the same proof as deletion: the
   * current password, or a fresh Google or Apple sign-in for an account without one.
   * A wrong one comes back as `ApiFailure` with status 403.
   */
  async requestEmailChange(
    newEmail: string,
    proof: { password: string } | ProviderProof
  ): Promise<void> {
    await this.request('/v1/account/email-change', {
      method: 'POST',
      body: { newEmail, ...proof }
    });
  }
  async completeEmailChange(token: string): Promise<void> {
    await this.request(
      '/v1/account/email-change/complete',
      { method: 'POST', body: { token }, empty: true },
      false
    );
  }
  async login(credentials: LoginRequest): Promise<AuthSession> {
    return this.saveSession(
      (await this.authRequest('/v1/auth/login', credentials, 'login')).session
    );
  }
  /**
   * Sign in with Google (ADR-0018). The server answers 428 when the Google
   * account is new to TURFR and the 18+ check still needs a date of birth;
   * that comes back as `needs-details`, not a failure. `created` says whether
   * this made a new account, which decides the onboarding steps that follow.
   */
  async googleSignIn(request: GoogleSignInRequest): Promise<GoogleSignInResult> {
    const outcome = await this.authRequest('/v1/auth/google', request, 'google');
    if ('needsDetails' in outcome) return { status: 'needs-details' };
    return this.providerSignedIn(outcome);
  }
  /** Sign in with Apple (ADR-0035), answering as Google sign-in does. */
  async appleSignIn(request: AppleSignInRequest): Promise<AppleSignInResult> {
    const outcome = await this.authRequest('/v1/auth/apple', request, 'apple');
    if ('needsDetails' in outcome) {
      const { grant } = (outcome.needsDetails ?? {}) as Partial<AppleSignInNeedsDetails>;
      if (!grant) throw new AuthFailure('unknown', 428);
      return { status: 'needs-details', grant };
    }
    return this.providerSignedIn(outcome);
  }
  private async providerSignedIn(outcome: {
    session: AuthSession;
    created: boolean;
  }): Promise<ProviderSignedIn> {
    return {
      status: 'signed-in',
      session: await this.saveSession(outcome.session),
      created: outcome.created
    };
  }
  /**
   * The rotation currently in flight, shared by every caller.
   *
   * Refresh tokens are single-use and the server treats a second use as theft,
   * revoking the whole session family (`rotateSession`). A screen that fires
   * several requests at once after the 15-minute access token expires would
   * otherwise send the same refresh token several times, and the runner would
   * be signed out by their own app. One rotation, awaited by all, avoids that.
   */
  private refreshInFlight: { generation: number; result: Promise<StoredAuthSession> } | undefined;

  async refresh(): Promise<AuthSession> {
    const session = await this.auth?.readCurrent();
    if (!session) throw new AuthFailure('invalid-credentials');
    const { accessToken, refreshToken, expiresInSeconds } = await this.refreshSession(session);
    return { accessToken, refreshToken, expiresInSeconds };
  }

  private refreshSession(session: StoredAuthSession): Promise<StoredAuthSession> {
    this.requireCurrentSession(session);
    if (this.refreshInFlight?.generation === session.generation) return this.refreshInFlight.result;

    const result = this.rotate(session).finally(() => {
      if (this.refreshInFlight?.result === result) this.refreshInFlight = undefined;
    });
    this.refreshInFlight = { generation: session.generation, result };
    return result;
  }

  private requireCurrentSession(session: StoredAuthSession): void {
    if (!this.auth?.isCurrent(session)) throw new AuthFailure('session-changed');
  }

  private async rotate(session: StoredAuthSession): Promise<StoredAuthSession> {
    let rotated: AuthSession;
    try {
      ({ session: rotated } = await this.authRequest(
        '/v1/auth/refresh',
        { refreshToken: session.refreshToken },
        'refresh'
      ));
    } catch (error) {
      this.requireCurrentSession(session);
      throw error;
    }
    if (!(await this.auth?.rotate(session, rotated))) throw new AuthFailure('session-changed');
    this.requireCurrentSession(session);
    this.clearReadCache();
    return { ...rotated, generation: session.generation };
  }
  async logout(): Promise<void> {
    this.clearReadCache();
    const session = await this.auth?.read();
    if (session && this.baseUrl)
      await this.fetcher(`${this.baseUrl}/v1/auth/logout`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ refreshToken: session.refreshToken })
      });
  }

  /** Where a quest's picture is, for one that has its own (ADR-0037). */
  questPictureUrl(quest: Pick<QuestSummary, 'picturePath'>): string | undefined {
    return this.baseUrl && quest.picturePath?.startsWith('/v1/quests/')
      ? `${this.baseUrl}${quest.picturePath}`
      : undefined;
  }

  listQuests(): Promise<readonly QuestSummary[]> {
    return this.reads.read('/v1/quests', undefined, () => this.fetchQuestList());
  }

  private async fetchQuestList(): Promise<readonly QuestSummary[]> {
    if (!this.baseUrl) throw new AuthFailure('configuration');
    let response: Response;
    try {
      response = await this.fetcher(`${this.baseUrl}/v1/quests`);
    } catch (error) {
      throw classifyTransportFailure(error);
    }
    if (response.status === 401) throw new AuthFailure('invalid-credentials', response.status);
    if (!response.ok)
      throw new ApiFailure(response.status, `Unable to load quests (${response.status}).`);
    return (await jsonBody<{ data: QuestSummary[] }>(response, '/v1/quests')).data;
  }
  /**
   * Quests you've taken on (M6.3). Completion is never sent: the server checks
   * each run you finish against the quest's checkpoints and records it.
   */
  async listMyQuests(): Promise<readonly MyQuest[]> {
    return (await this.request<MyQuestListResponse>('/v1/quests/mine', { method: 'GET' })).data;
  }
  async acceptQuest(id: string): Promise<QuestAcceptResponse> {
    return this.request(`/v1/quests/${encodeURIComponent(id)}/accept`, {
      method: 'POST',
      body: {}
    });
  }
  async dropQuest(id: string): Promise<void> {
    await this.request(`/v1/quests/${encodeURIComponent(id)}/accept`, {
      method: 'DELETE',
      empty: true
    });
  }
  async getQuest(id: string): Promise<QuestDetail> {
    return this.request<QuestDetail>(
      `/v1/quests/${encodeURIComponent(id)}`,
      { method: 'GET' },
      false
    );
  }
  async getWeeklyGoal(): Promise<WeeklyGoalResponse> {
    return this.request('/v1/goals/weekly', { method: 'GET' });
  }
  async saveWeeklyGoal(goal: WeeklyGoalRequest): Promise<WeeklyGoalResponse> {
    return this.request('/v1/goals/weekly', { method: 'PUT', body: goal });
  }
  async createPrivacyZone(zone: PrivacyZoneRequest): Promise<PrivacyZoneResponse> {
    return this.request('/v1/privacy-zones', { method: 'POST', body: zone });
  }
  /** The account's own privacy zones, newest first (M3.6). */
  async listPrivacyZones(): Promise<readonly PrivacyZoneResponse[]> {
    return (await this.request<PrivacyZoneListResponse>('/v1/privacy-zones', { method: 'GET' }))
      .data;
  }
  /** Remove a zone. Runs already processed stay trimmed; later runs are not. */
  async deletePrivacyZone(id: string): Promise<void> {
    await this.request(`/v1/privacy-zones/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      empty: true
    });
  }
  async updateVisibility(visibility: VisibilityRequest): Promise<VisibilityResponse> {
    return this.request('/v1/account/visibility', { method: 'PUT', body: visibility });
  }
  async requestEmailVerification(): Promise<void> {
    await this.request('/v1/account/email-verification', { method: 'POST', body: {} });
  }
  /** Invitations other runners sent you, waiting for your answer. */
  async listSafetyInvitations(): Promise<readonly SafetyInvitation[]> {
    return (
      await this.request<SafetyInvitationListResponse>('/v1/safety-contacts/invitations', {
        method: 'GET'
      })
    ).data;
  }
  async listSafetyContacts(): Promise<readonly SafetyContactResponse[]> {
    return (
      await this.request<{ data: SafetyContactResponse[] }>('/v1/safety-contacts', {
        method: 'GET'
      })
    ).data;
  }
  async inviteSafetyContact(contact: SafetyContactRequest): Promise<SafetyContactResponse> {
    return this.request('/v1/safety-contacts', { method: 'POST', body: contact });
  }
  /** Say no to an invitation sent to you. The sender isn't told. */
  async declineSafetyContact(id: string): Promise<void> {
    await this.request(`/v1/safety-contacts/${encodeURIComponent(id)}/decline`, {
      method: 'POST',
      body: {},
      empty: true
    });
  }
  async acceptSafetyContact(id: string): Promise<void> {
    await this.request(`/v1/safety-contacts/${encodeURIComponent(id)}/accept`, {
      method: 'POST',
      body: {}
    });
  }
  async startSafetyShare(share: SafetyShareRequest, account: string): Promise<SafetyShareResponse> {
    return this.request('/v1/safety-shares', { method: 'POST', body: share, account });
  }
  /** Your own shares still running, so stopping one works after leaving Safety. */
  async listActiveSafetyShares(account: string): Promise<readonly SafetyShareResponse[]> {
    return (
      await this.request<SafetyShareListResponse>('/v1/safety-shares/active', {
        method: 'GET',
        account
      })
    ).data;
  }
  /** One position for a share. The server coarsens it to a tile and holds it back 15 minutes. */
  async sendSafetyShareUpdate(
    id: string,
    update: SafetyShareUpdateRequest,
    account: string
  ): Promise<SafetyShareUpdateResponse> {
    const { body, status } = await this.requestWithStatus<SafetyShareUpdateResponse>(
      `/v1/safety-shares/${encodeURIComponent(id)}/updates`,
      { method: 'POST', account, body: update }
    );
    if (body?.outcome !== 'queued' && body?.outcome !== 'private-zone') {
      throw new ApiFailure(status, 'Could not confirm this safety update.');
    }
    return body;
  }
  async stopSafetyShare(id: string, account: string): Promise<void> {
    try {
      await this.request(`/v1/safety-shares/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        account,
        empty: true
      });
    } catch (error) {
      // Already stopped or expired since the last attempt.
      if (!(error instanceof ApiFailure && error.status === 404)) throw error;
    }
  }
  async stopSafetyRecording(id: string, account: string): Promise<void> {
    await this.request(`/v1/safety-shares/recordings/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      account,
      empty: true
    });
  }
  /** Active shares other runners are sending you, without any location (M3.6). */
  async listReceivedSafetyShares(): Promise<readonly SafetyShareReceived[]> {
    return (
      await this.request<SafetyShareReceivedListResponse>('/v1/safety-shares/received', {
        method: 'GET'
      })
    ).data;
  }
  async readDelayedSafetyShare(id: string): Promise<SafetyShareReadResponse> {
    return this.request(`/v1/safety-shares/${encodeURIComponent(id)}/updates`, { method: 'GET' });
  }
  /**
   * Report an account or a club (milestone 3.7). The answer is the same
   * whether or not the subject exists and whatever has happened to them: a
   * report is not a lookup. Reporting works on an account you have blocked.
   */
  async fileReport(
    subjectType: ReportSubjectType,
    subjectId: string,
    reason: ReportReason,
    note?: string
  ): Promise<ReportAcknowledgement> {
    const body: ReportCreateRequest = {
      subjectType,
      subjectId,
      reason,
      ...(note ? { note } : {})
    };
    return this.request('/v1/reports', { method: 'POST', body });
  }
  /** Every moderation decision about this account, in force or not. */
  async listSanctions(): Promise<readonly Sanction[]> {
    return (await this.request<SanctionListResponse>('/v1/account/sanctions', { method: 'GET' }))
      .data;
  }
  /** One appeal per decision; `409` means it can no longer be appealed. */
  async appealSanction(sanctionId: string, statement: string): Promise<readonly Sanction[]> {
    return (
      await this.request<SanctionListResponse>(
        `/v1/sanctions/${encodeURIComponent(sanctionId)}/appeal`,
        { method: 'POST', body: { statement } }
      )
    ).data;
  }
  async exportAccount(): Promise<AccountExportResponse> {
    return this.request('/v1/account/export', { method: 'GET' });
  }
  /**
   * Permanently erase this account (ADR-0012). The current password is
   * required; a wrong one comes back as `ApiFailure` with status 403.
   */
  async requestAccountDeletion(password: string): Promise<AccountDeletionResponse> {
    return this.request('/v1/account', { method: 'DELETE', body: { password } });
  }
  /** Deletion for an account with no password: a fresh Google or Apple sign-in instead. */
  async requestAccountDeletionWithProvider(proof: ProviderProof): Promise<AccountDeletionResponse> {
    return this.request('/v1/account', { method: 'DELETE', body: proof });
  }

  /**
   * Start the server-side record of a run.
   *
   * `verification` and `startedAt` are optional on the wire and stay that way:
   * a run recorded before the gate shipped has neither, and the server records
   * it honestly as unverified rather than refusing it. They travel together
   * because the server's one checkable claim is that the verification happened
   * near the start of *this* run.
   *
   * `start` is the run's mode (M9). Absent for runs recorded before modes,
   * which the server keeps on its pre-mode rules.
   */
  async createActivity(
    movementType: ActivityMovement,
    idempotencyKey: string,
    verification?: RunVerificationPayload,
    startedAt?: string,
    start?: RunStart,
    account?: string
  ): Promise<ActivityStatus & { created: boolean }> {
    const { body, status } = await this.requestWithStatus<ActivityStatus>('/v1/activities', {
      method: 'POST',
      ...(account ? { account } : {}),
      headers: { 'idempotency-key': idempotencyKey },
      body: {
        movementType,
        ...(verification ? { verification } : {}),
        ...(startedAt ? { startedAt } : {}),
        ...(start ? runStartFields(start) : {})
      }
    });
    // A 200 can be a replay after a lost response, even when still 'received'.
    return { ...body, created: status === 201 };
  }
  /**
   * Start the server-side record of a run synced from Health Connect or Apple Health
   * (ADR-0020 step 4c). No mode, quest, ghost race or phone check: the server
   * refuses those on a synced run. The same source id again gives back
   * the first copy, or `deleted` if the runner deleted it.
   */
  async createSyncedActivity(
    run: {
      source: PhoneHealthSource;
      sourceActivityId: string;
      startedAt: string;
      sourceDevice?: string;
    },
    idempotencyKey: string,
    account?: string
  ): Promise<ActivityStatus> {
    return this.request('/v1/activities', {
      method: 'POST',
      ...(account ? { account } : {}),
      headers: { 'idempotency-key': idempotencyKey },
      body: {
        movementType: 'run',
        source: run.source,
        sourceActivityId: run.sourceActivityId,
        startedAt: run.startedAt,
        ...(run.sourceDevice ? { sourceDevice: run.sourceDevice } : {})
      }
    });
  }
  async uploadActivityChunk(id: string, chunk: ActivityChunk, account?: string): Promise<void> {
    await this.request(`/v1/activities/${id}/chunks`, {
      method: 'PUT',
      ...(account ? { account } : {}),
      headers: { 'x-chunk-checksum': chunkChecksum(chunk), 'content-encoding': 'identity' },
      body: chunk,
      empty: true
    });
  }
  async finalizeActivity(
    id: string,
    chunks: readonly ActivityChunk[],
    account?: string
  ): Promise<ActivityStatus> {
    return this.request(`/v1/activities/${id}/finalize`, {
      method: 'POST',
      ...(account ? { account } : {}),
      body: { expectedChunkCount: chunks.length, checksum: aggregateChecksum(chunks) }
    });
  }
  /** The activity detail GET is the single server-truth read for Results and sync refresh. */
  async activityStatus(id: string): Promise<ActivityDetail> {
    return this.request(`/v1/activities/${id}`, { method: 'GET' });
  }
  async recoverActivitySync(
    id: string,
    expectedChunkCount: number,
    account?: string
  ): Promise<ActivityStatus> {
    return this.request(
      `/v1/activities/${id}/sync?expectedChunkCount=${encodeURIComponent(expectedChunkCount)}`,
      { method: 'GET', ...(account ? { account } : {}) }
    );
  }
  /**
   * Your newest runs, with their claim state. `'current'` asks only for this
   * Turf season's: the only runs that can still claim.
   */
  async listActivities(season?: 'current'): Promise<ActivityStatus[]> {
    const path = season ? `/v1/activities?season=${season}` : '/v1/activities';
    return (await this.request<{ data: ActivityStatus[] }>(path, { method: 'GET' })).data;
  }
  async deleteActivity(id: string, account?: string): Promise<void> {
    await this.request(`/v1/activities/${id}`, {
      method: 'DELETE',
      empty: true,
      ...(account ? { account } : {})
    });
  }
  /**
   * Adds a run from a GPX, TCX or FIT file (ADR-0020). The body is the file
   * itself; the server reads it and checks the run like any other. A refusal
   * is a 422 whose message is written for the runner.
   */
  async importActivityFile(file: ArrayBuffer | Uint8Array): Promise<ActivityImportResponse> {
    return this.request('/v1/activities/import', { method: 'POST', file });
  }
  /**
   * Deletes every run a connected source added, when the runner disconnects
   * it and chooses to (ADR-0020 decision 7). The server never takes `phone`
   * or `file` here, so runs recorded or added one by one can't go this way.
   */
  async deleteRunsFromSource(
    source: ConnectedRunSource,
    account: string
  ): Promise<SourceRunsDeleteResponse> {
    return this.request(`/v1/activity-sources/${source}/runs`, { method: 'DELETE', account });
  }

  /** Watch brands the runner can connect, or has (ADR-0020 step 5). */
  async listWearables(): Promise<WearableConnectionListResponse> {
    return this.request('/v1/wearables', { method: 'GET' });
  }
  /** Starts a brand sign-in: the address to open in the phone's browser. */
  async connectWearable(provider: WearableProviderId): Promise<WearableConnectResponse> {
    return this.request(`/v1/wearables/${provider}/connect`, { method: 'POST' });
  }
  /** Finishes a sign-in with what the brand sent back to the app. */
  async finishWearable(
    provider: WearableProviderId,
    answer: WearableFinishRequest
  ): Promise<WearableFinishResponse> {
    return this.request(`/v1/wearables/${provider}/finish`, { method: 'POST', body: answer });
  }
  async disconnectWearable(
    provider: WearableProviderId,
    runs: 'keep' | 'delete'
  ): Promise<WearableDisconnectResponse> {
    return this.request(`/v1/wearables/${provider}?runs=${runs}`, { method: 'DELETE' });
  }

  /**
   * Own gameplay profile. A `404` `ApiFailure` means no profile row exists yet;
   * a caller must present an explicit create-profile state and never a
   * fabricated identity.
   */
  async getProfile(): Promise<Profile> {
    return this.request('/v1/profile', { method: 'GET' });
  }
  async updateProfile(update: ProfileUpdateRequest): Promise<Profile> {
    return this.request('/v1/profile', { method: 'PUT', body: update });
  }
  /**
   * The server answers identically for an unknown address and a recorded
   * request (ADR-0007), so a caller must not infer that an account exists.
   */
  async sendFriendRequest(
    invitation: FriendRequestCreateRequest
  ): Promise<FriendRequestCreateResponse> {
    return this.request('/v1/friends/requests', { method: 'POST', body: invitation });
  }
  /**
   * Social identity (ADR-0014). Search, profiles and invites: the server
   * applies every runner's privacy settings before answering, so whatever
   * comes back may be shown as is.
   */
  async searchRunners(query: string): Promise<readonly PublicProfile[]> {
    return (
      await this.request<ProfileSearchResponse>(
        `/v1/profiles/search?q=${encodeURIComponent(query)}`,
        { method: 'GET' }
      )
    ).data;
  }
  /** Whether you have agreed to the legal text now in force (M9 9.26). */
  async getLegalConsent(): Promise<LegalConsentStatus> {
    return this.request('/v1/legal/consent', { method: 'GET' });
  }
  async acceptLegalPolicy(policyVersion: string): Promise<LegalConsentStatus> {
    return this.request('/v1/legal/consent', { method: 'POST', body: { policyVersion } });
  }
  async getProfileTraining(): Promise<ProfileTrainingResponse> {
    return this.request('/v1/runs/training', { method: 'GET' });
  }
  /** Your counted runs, newest first, 20 a page unless `limit` asks for fewer (M9 9.13). */
  async getRunLog(cursor?: string, limit?: number): Promise<RunLogResponse> {
    const query = new URLSearchParams();
    if (cursor) query.set('cursor', cursor);
    if (limit !== undefined) query.set('limit', String(limit));
    const search = query.toString();
    return this.request(`/v1/runs${search ? `?${search}` : ''}`, { method: 'GET' });
  }
  /** A runner's runs, as their settings let you see them (M9 9.14). */
  async getRunnerRuns(username: string, cursor?: string): Promise<ProfileRunsResponse> {
    return this.request(
      `/v1/profiles/by-username/${encodeURIComponent(username)}/runs${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
      { method: 'GET' }
    );
  }
  async getRunnerProfile(username: string): Promise<PublicProfile> {
    return this.request(`/v1/profiles/by-username/${encodeURIComponent(username)}`, {
      method: 'GET'
    });
  }
  async checkUsername(username: string): Promise<UsernameAvailability> {
    return this.request(`/v1/usernames/${encodeURIComponent(username)}/availability`, {
      method: 'GET'
    });
  }
  async getIdentity(): Promise<IdentityResponse> {
    return this.request('/v1/account/identity', { method: 'GET' });
  }
  async saveIdentity(update: IdentityUpdate): Promise<IdentityResponse> {
    return this.request('/v1/account/identity', { method: 'PUT', body: update });
  }
  async getPrivacySettings(): Promise<PrivacySettings> {
    return this.request('/v1/privacy-settings', { method: 'GET' });
  }
  async savePrivacySettings(update: PrivacySettingsUpdate): Promise<PrivacySettings> {
    return this.request('/v1/privacy-settings', { method: 'PUT', body: update });
  }
  async createFriendInvite(): Promise<FriendInvite> {
    return this.request('/v1/invites', { method: 'POST', body: {} });
  }
  async previewFriendInvite(token: string): Promise<FriendInvitePreview> {
    return this.request(`/v1/invites/${encodeURIComponent(token)}`, { method: 'GET' });
  }
  async acceptFriendInvite(token: string): Promise<FriendInviteAcceptResponse> {
    return this.request(`/v1/invites/${encodeURIComponent(token)}/accept`, {
      method: 'POST',
      body: {}
    });
  }
  /** Incoming pending requests only; the server never returns counterpart emails. */
  async listFriendRequests(): Promise<readonly FriendRequest[]> {
    return (
      await this.request<FriendRequestListResponse>('/v1/friends/requests', { method: 'GET' })
    ).data;
  }
  async respondFriendRequest(requestId: string, accept: boolean): Promise<void> {
    const body: FriendRequestRespondRequest = { accept };
    await this.request(`/v1/friends/requests/${encodeURIComponent(requestId)}/respond`, {
      method: 'POST',
      body,
      empty: true
    });
  }
  /** Mutual friendships only; membership is the server's authorization boundary. */
  async listFriends(): Promise<readonly Profile[]> {
    return (await this.request<FriendListResponse>('/v1/friends', { method: 'GET' })).data;
  }
  /**
   * Weekly friend board. **Mutual friendship is the only gate** (product
   * decision 2026-09-06; `gameplay.md`), so there is nothing to join and
   * nothing to leave — `entries` is empty only when there are no mutual
   * friends yet. The opt-in ADR-0007 requires is for the global board below,
   * whose audience is everybody.
   */
  async getFriendStandings(): Promise<FriendStandingsResponse> {
    return this.request('/v1/friends/standings', { method: 'GET' });
  }
  /**
   * The opt-in global board (milestone 3.5). It is materialized by the worker,
   * so this is a plain read: `participating: false` comes back with no entries,
   * and an opted-in reader with no counted minutes yet has no `me` and no
   * division until the next recompute ranks them.
   */
  async getGlobalBoard(): Promise<GlobalBoardResponse> {
    return this.request('/v1/boards/global', { method: 'GET' });
  }
  /**
   * Scheduled competitions (milestone 3.6). A draft never appears here — it
   * has not been announced — and every entry carries the reader's own state
   * and whether their history clears the published eligibility band.
   */
  async listCompetitions(): Promise<readonly CompetitionSummary[]> {
    return (await this.request<CompetitionListResponse>('/v1/competitions', { method: 'GET' }))
      .data;
  }
  /**
   * Enter or leave one competition. `403` means the published eligibility band
   * was not met and says which; `409` means the window has already closed.
   */
  async setCompetitionEnrollment(
    competitionId: string,
    enrolled: boolean
  ): Promise<CompetitionSummary> {
    const body: CompetitionEnrollmentRequest = { enrolled };
    return this.request(`/v1/competitions/${encodeURIComponent(competitionId)}/enrollment`, {
      method: 'PUT',
      body
    });
  }
  /**
   * Standings for one competition: empty until the reader has entered, live
   * while the window is open, and the stored result afterwards — flagged
   * `provisional` until the dispute period has elapsed.
   */
  async getCompetitionStandings(competitionId: string): Promise<CompetitionStandingsResponse> {
    return this.request(`/v1/competitions/${encodeURIComponent(competitionId)}/standings`, {
      method: 'GET'
    });
  }
  /**
   * The territory season (milestone 4.1). Territory capture is not switched on:
   * a season records who is taking part and in which division, and the response
   * says so whether or not a season exists.
   */
  async getTerritorySeason(): Promise<TerritorySeasonResponse> {
    return this.request('/v1/territory/season', { method: 'GET' });
  }
  /**
   * Join or leave the season. The division is decided once, when joining, from
   * how many weeks the account has been active; re-joining keeps the division
   * already assigned rather than rerolling it.
   */
  async setTerritoryEnrollment(
    seasonId: string,
    enrolled: boolean
  ): Promise<TerritorySeasonResponse> {
    const body: TerritoryEnrollmentRequest = { enrolled };
    return this.request(`/v1/territory/seasons/${encodeURIComponent(seasonId)}/enrollment`, {
      method: 'PUT',
      body
    });
  }
  /**
   * The reader's division ladder (milestone 4.4). It carries no identities:
   * every entry is a rank and a number of points, and the only one attached to
   * a person is the reader's own.
   */
  async getTerritoryLadder(seasonId: string): Promise<TerritoryLadderResponse> {
    return this.request(`/v1/territory/seasons/${encodeURIComponent(seasonId)}/ladder`, {
      method: 'GET'
    });
  }
  /**
   * Which areas are held this week, as H3 indexes (milestone 4.5). A cell says
   * only that it is held and whether it is the reader's; never by whom, when,
   * or by what route.
   */
  async getTerritoryMap(seasonId: string): Promise<TerritoryMapResponse> {
    return this.request(`/v1/territory/seasons/${encodeURIComponent(seasonId)}/map`, {
      method: 'GET'
    });
  }
  /**
   * Every claim held inside a viewport (milestone 5.1). Unlike the cell map,
   * this one names holders: it carries display name, avatar, and the loop time
   * to beat.
   */
  async getTerritoryClaims(
    bounds: TerritoryClaimBounds,
    includeGrid = true
  ): Promise<TerritoryClaimMapResponse> {
    // `grid=0` asks for polygons only, without cell rings (zoomed-out map). The full
    // query is the read-cache key, so the two shapes never answer for each other.
    const grid = includeGrid ? '' : '&grid=0';
    return this.request(`/v1/territory/claims?${boundsQuery(bounds)}${grid}`, { method: 'GET' });
  }
  /**
   * Claim the ground a run enclosed. A run that was not a loop, or was slower
   * than the holder, comes back as a refusal with words to show rather than as
   * a failure.
   */
  async claimTerritory(activityId: string): Promise<TerritoryClaimResult> {
    return this.request('/v1/territory/claims', { method: 'POST', body: { activityId } });
  }
  /** Ground held and ground lost. No rank: divisions belong to the cell engine. */
  async getTerritoryClaimSummary(): Promise<TerritoryClaimSummary> {
    return this.request('/v1/territory/claims/summary', { method: 'GET' });
  }
  /** Who took what from whom, both directions. */
  async getTerritoryClaimActivity(): Promise<TerritoryClaimActivityResponse> {
    return this.request('/v1/territory/claims/activity', { method: 'GET' });
  }
  /**
   * Activity blobs for a zoomed-out map. Individual territories are not sent at
   * world or region zoom — thousands of polygons is a slow response and an
   * unreadable picture.
   */
  async getTerritoryClusters(bounds: TerritoryClaimBounds): Promise<TerritoryClusterListResponse> {
    return this.request(`/v1/territory/claims/clusters?${boundsQuery(bounds)}`, { method: 'GET' });
  }
  /** Every owner one piece of ground has passed through, oldest first. */
  async getTerritoryClaimHistory(claimId: string): Promise<TerritoryClaimHistoryResponse> {
    return this.request(`/v1/territory/claims/${encodeURIComponent(claimId)}/history`, {
      method: 'GET'
    });
  }
  /**
   * The holder's run, to race a ghost of (`territory-guide.md`).
   *
   * Rate-limited to three an hour by the server, and every refusal comes back
   * with a reason in the body — so a caller reads `ghostErrorState` rather than
   * treating a 429 or a 403 as a failure.
   */
  async getGhostTrace(claimId: string): Promise<GhostTraceResponse> {
    return this.request(`/v1/territory/claims/${encodeURIComponent(claimId)}/ghost-trace`, {
      method: 'GET'
    });
  }
  /**
   * Up to three territories this runner could realistically take, estimated
   * from their own recent runs. An estimate, and the app says so.
   */
  async getTerritoryRecommendations(
    bounds: TerritoryClaimBounds
  ): Promise<TerritoryRecommendationResponse> {
    return this.request(`/v1/territory/claims/recommendations?${boundsQuery(bounds)}`, {
      method: 'GET'
    });
  }
  /**
   * The territory leaderboard. Only ground currently held counts — a board of
   * ground somebody used to hold would reward having once been fast.
   */
  async getTerritoryLeaderboard(
    options: {
      scope?: TerritoryLeaderboardScope;
      metric?: 'area' | 'claims' | 'defended' | 'fastest';
      period?: TerritoryLeaderboardPeriod;
      /** A named place. Omitted on a city or country board means "mine". */
      scopeKey?: string;
      /** A finished season. Omitted means the one being played. */
      seasonMonth?: string;
    } = {}
  ): Promise<TerritoryLeaderboardResponse> {
    const query = new URLSearchParams({
      scope: options.scope ?? 'individual',
      metric: options.metric ?? 'area',
      period: options.period ?? 'season'
    });
    if (options.scopeKey) query.set('scopeKey', options.scopeKey);
    if (options.seasonMonth) query.set('seasonMonth', options.seasonMonth);
    return this.request(`/v1/territory/leaderboard?${query.toString()}`, { method: 'GET' });
  }
  /** The seasons there have been, and when the current one resets. */
  async getTerritorySeasons(): Promise<TerritoryClaimSeasonListResponse> {
    return this.request('/v1/territory/leaderboard/seasons', { method: 'GET' });
  }
  /** All-time records for a place. Omit `scopeKey` to use the reader's own city. */
  async getTerritoryHallOfFame(
    scope: 'city' | 'country' | 'global' = 'city',
    scopeKey?: string
  ): Promise<TerritoryHallOfFameResponse> {
    const query = new URLSearchParams({ scope });
    if (scopeKey) query.set('scopeKey', scopeKey);
    return this.request(`/v1/territory/leaderboard/hall-of-fame?${query.toString()}`, {
      method: 'GET'
    });
  }
  /** The reader's recap of the last finished season, for the reset card. */
  async getTerritorySeasonRecap(): Promise<TerritoryClaimSeasonRecapResponse> {
    return this.request('/v1/territory/leaderboard/recap', { method: 'GET' });
  }
  /**
   * Reviewed loops that could be run from about here (`product.md`).
   *
   * The position is deliberately approximate. Only a coarse fix is needed to
   * ask "what is near me", and the server coarsens it again before use, so
   * sending a precise one buys nothing and discloses more.
   */
  async suggestRoutes(
    position: { latitude: number; longitude: number },
    options: { targetDistanceKm?: number; targetMinutes?: number } = {}
  ): Promise<RouteSuggestionResponse> {
    const query = new URLSearchParams({
      latitude: String(position.latitude),
      longitude: String(position.longitude)
    });
    if (options.targetDistanceKm) query.set('targetDistanceKm', String(options.targetDistanceKm));
    if (options.targetMinutes) query.set('targetMinutes', String(options.targetMinutes));
    return this.request(`/v1/routes/suggest?${query.toString()}`, { method: 'GET' });
  }
  /**
   * What the runner did about a suggestion.
   *
   * `declined` rests that loop for a month, so somebody is not offered the same
   * thing they keep passing on.
   */
  async sendRouteSuggestionFeedback(
    routeId: string,
    action: 'accepted' | 'declined' | 'completed'
  ): Promise<boolean> {
    const body: RouteSuggestionFeedbackRequest = { action };
    return (
      await this.request<RouteSuggestionFeedbackResponse>(
        `/v1/routes/suggestions/${routeId}/feedback`,
        { method: 'POST', body: JSON.stringify(body) }
      )
    ).recorded;
  }
  /** Map events: an area and a window inside which territory counts for something. */
  async getTerritoryEvents(): Promise<TerritoryEventListResponse> {
    return this.request('/v1/territory/events', { method: 'GET' });
  }
  /** Off by default, and separately revocable from every other board scope. */
  async setGlobalBoardParticipation(participating: boolean): Promise<boolean> {
    const body: GlobalBoardParticipationRequest = { participating };
    return (
      await this.request<GlobalBoardParticipationRequest>('/v1/boards/global/participation', {
        method: 'PUT',
        body
      })
    ).participating;
  }
  /**
   * Live blocks. A block removes the friendship and revokes pending requests,
   * so a blocked account is absent from every other list; this is the only
   * surface that can find it again to unblock it.
   */
  async listBlocks(): Promise<readonly BlockedAccount[]> {
    return (await this.request<BlockListResponse>('/v1/blocks', { method: 'GET' })).data;
  }
  async blockAccount(block: BlockCreateRequest): Promise<BlockResponse> {
    return this.request('/v1/blocks', { method: 'POST', body: block });
  }
  async unblockAccount(accountId: string): Promise<BlockResponse> {
    return this.request(`/v1/blocks/${encodeURIComponent(accountId)}`, { method: 'DELETE' });
  }

  /** Durable inbox of record (ADR-0009). Entries carry no location or score detail. */
  async getNotificationInbox(): Promise<readonly InboxEntry[]> {
    return (await this.request<InboxListResponse>('/v1/notifications', { method: 'GET' })).data;
  }
  async markNotificationsRead(ids: readonly string[]): Promise<void> {
    const body: InboxMarkReadRequest = { ids: [...ids] };
    await this.request('/v1/notifications/read', { method: 'POST', body, empty: true });
  }
  async getNotificationPreferences(): Promise<NotificationPreferences> {
    return this.request('/v1/notifications/preferences', { method: 'GET' });
  }
  async updateNotificationPreferences(
    update: NotificationPreferencesUpdateRequest
  ): Promise<NotificationPreferences> {
    return this.request('/v1/notifications/preferences', { method: 'PUT', body: update });
  }

  /**
   * Push registration (ADR-0009). Registering an address is not consent to be
   * pushed: the categories, quiet hours, and daily cap in
   * `updateNotificationPreferences` still decide, server-side, whether any
   * given notification wakes the device. The push itself carries only the
   * inbox id and its deep link, so the entry is always read back from
   * `getNotificationInbox`.
   */
  async registerPushDevice(token: string): Promise<PushDevice> {
    const body: PushDeviceRegisterRequest = { token, platform: 'android' };
    return this.request('/v1/notifications/devices', { method: 'POST', body });
  }
  /** Revoked on sign-out so a shared device stops receiving the account wake-ups. */
  async revokePushDevice(deviceId: string): Promise<void> {
    await this.request(`/v1/notifications/devices/${encodeURIComponent(deviceId)}`, {
      method: 'DELETE',
      empty: true
    });
  }

  /**
   * Cosmetic progression only (ADR-0005). The server owns XP, level, and
   * weekly consistency; the client never derives or projects them locally.
   */
  async getProgressionSummary(): Promise<ProgressionSummary> {
    return this.request('/v1/progression', { method: 'GET' });
  }
  /** Idempotent finalization of closed weeks; the open week stays a projection. */
  async syncProgression(): Promise<ProgressionSyncResponse> {
    return this.request('/v1/progression/sync', { method: 'POST', body: {} });
  }
  async getAchievements(): Promise<readonly AchievementStatus[]> {
    return (await this.request<AchievementListResponse>('/v1/achievements', { method: 'GET' }))
      .data;
  }
  /** Idempotent re-evaluation; the server awards, so a repeat call adds nothing. */
  async syncAchievements(): Promise<AchievementSyncResponse> {
    return this.request('/v1/achievements/sync', { method: 'POST', body: {} });
  }

  // Challenge routes are live as of milestone 2.5 (`018_challenges.sql` plus
  // `/v1/challenges`). Two failures are product states, not bugs: `422` means
  // the published rule does not enable that mode or length, and `409` means a
  // challenge with that friend is already open, an invite is no longer open, or
  // a closed window has not been scored yet. A caller must present each
  // explicitly rather than as a generic error.
  async createChallenge(challenge: ChallengeCreateRequest): Promise<ChallengeSummary> {
    return this.request('/v1/challenges', { method: 'POST', body: challenge });
  }
  async listChallenges(): Promise<readonly ChallengeSummary[]> {
    return (await this.request<ChallengeListResponse>('/v1/challenges', { method: 'GET' })).data;
  }
  async respondChallenge(challengeId: string, accept: boolean): Promise<ChallengeSummary> {
    const body: ChallengeRespondRequest = { accept };
    return this.request(`/v1/challenges/${encodeURIComponent(challengeId)}`, {
      method: 'PATCH',
      body
    });
  }
  /** Privacy-minimized pace-neutral totals; never pace, distance, or route. */
  async getChallengeResult(challengeId: string): Promise<ChallengeResult> {
    return this.request(`/v1/challenges/${encodeURIComponent(challengeId)}/result`, {
      method: 'GET'
    });
  }

  // Clubs (milestone 3.1). A club is private and invite-code-only: there is no
  // public list or search to call. Every read starts from the caller's own
  // membership, and a club the caller is not in answers `404` rather than
  // `403`, so a club id is never confirmed from outside.
  async createClub(name: string): Promise<Club> {
    const body: ClubCreateRequest = { name };
    return this.request('/v1/clubs', { method: 'POST', body });
  }
  async listClubs(): Promise<readonly Club[]> {
    return (await this.request<ClubListResponse>('/v1/clubs', { method: 'GET' })).data;
  }
  /** `404` means no live club has that code; the code is the whole access path. */
  async joinClub(inviteCode: string): Promise<Club> {
    const body: ClubJoinRequest = { inviteCode };
    return this.request('/v1/clubs/join', { method: 'POST', body });
  }
  /** A roster omits accounts blocked in either direction; the count does not. */
  async listClubMembers(clubId: string): Promise<readonly ClubMember[]> {
    return (
      await this.request<ClubMembersResponse>(`/v1/clubs/${encodeURIComponent(clubId)}/members`, {
        method: 'GET'
      })
    ).data;
  }
  /** `409` means the owner must hand the club on or archive it before leaving. */
  async leaveClub(clubId: string): Promise<void> {
    await this.request(`/v1/clubs/${encodeURIComponent(clubId)}/membership`, {
      method: 'DELETE',
      empty: true
    });
  }
  async removeClubMember(clubId: string, accountId: string): Promise<void> {
    await this.request(
      `/v1/clubs/${encodeURIComponent(clubId)}/members/${encodeURIComponent(accountId)}`,
      { method: 'DELETE', empty: true }
    );
  }
  async setClubMemberRole(
    clubId: string,
    accountId: string,
    role: 'admin' | 'member'
  ): Promise<ClubMember> {
    const body: ClubMemberRoleUpdateRequest = { role };
    return this.request(
      `/v1/clubs/${encodeURIComponent(clubId)}/members/${encodeURIComponent(accountId)}`,
      { method: 'PATCH', body }
    );
  }
  /**
   * Relay weeks, newest first. Every figure is an aggregate plus the reader's
   * own units: the API has no per-member breakdown to ask for, because a club
   * receives aggregate completion data only.
   */
  async listClubRelays(clubId: string): Promise<readonly ClubRelaySummary[]> {
    return (
      await this.request<ClubRelayListResponse>(`/v1/clubs/${encodeURIComponent(clubId)}/relays`, {
        method: 'GET'
      })
    ).data;
  }
  /**
   * Sets the target for the open week only; the week is never a parameter, so
   * a closed week cannot be retargeted. `422` means the published rule does not
   * allow that target, or no relay rule is published at all.
   */
  async setClubRelayTarget(clubId: string, targetUnits: number): Promise<ClubRelaySummary> {
    const body: ClubRelayCreateRequest = { targetUnits };
    return this.request(`/v1/clubs/${encodeURIComponent(clubId)}/relays`, {
      method: 'POST',
      body
    });
  }
  /**
   * The club's weekly board (milestone 3.3). Membership answers `404` when it
   * is missing, and `participating: false` comes back with no entries at all:
   * reading other members' scores means publishing your own.
   */
  async getClubBoard(clubId: string): Promise<ClubBoardResponse> {
    return this.request(`/v1/clubs/${encodeURIComponent(clubId)}/board`, { method: 'GET' });
  }
  /**
   * Joining or leaving club boards. One decision in the `club` scope covering
   * every club the account is in, which is why no club id is in this path.
   */
  async setClubBoardParticipation(participating: boolean): Promise<boolean> {
    const body: ClubBoardParticipationRequest = { participating };
    return (
      await this.request<ClubBoardParticipationRequest>('/v1/clubs/board/participation', {
        method: 'PUT',
        body
      })
    ).participating;
  }
  /**
   * The club's challenges, newest first (milestone 3.4). Each carries how many
   * members are in it and whether the reader is one; who else is in it is the
   * standings' business, and only for a participant.
   */
  async listClubChallenges(clubId: string): Promise<readonly ClubChallengeSummary[]> {
    return (
      await this.request<ClubChallengeListResponse>(
        `/v1/clubs/${encodeURIComponent(clubId)}/challenges`,
        { method: 'GET' }
      )
    ).data;
  }
  /**
   * Open a contest for the club. Owner or admin only, and it enrols nobody —
   * joining publishes a personal score, so every member does that themselves.
   * `409` means the club already has one running; `422` means the published
   * rule does not allow that mode or length.
   */
  async openClubChallenge(
    clubId: string,
    mode: ClubChallengeMode,
    lengthDays: number
  ): Promise<ClubChallengeSummary> {
    const body: ClubChallengeCreateRequest = { mode, lengthDays };
    return this.request(`/v1/clubs/${encodeURIComponent(clubId)}/challenges`, {
      method: 'POST',
      body
    });
  }
  /**
   * Join or leave one contest. Joining covers the whole window, including the
   * days already passed, because everyone in it is scored over the same days.
   */
  async setClubChallengeParticipation(
    clubId: string,
    challengeId: string,
    participating: boolean
  ): Promise<ClubChallengeSummary> {
    const body: ClubChallengeParticipationRequest = { participating };
    return this.request(
      `/v1/clubs/${encodeURIComponent(clubId)}/challenges/${encodeURIComponent(
        challengeId
      )}/participation`,
      { method: 'PUT', body }
    );
  }
  /** Ends a running contest for everyone; nothing is scored and no result kept. */
  async cancelClubChallenge(clubId: string, challengeId: string): Promise<ClubChallengeSummary> {
    return this.request(
      `/v1/clubs/${encodeURIComponent(clubId)}/challenges/${encodeURIComponent(
        challengeId
      )}/cancel`,
      { method: 'POST' }
    );
  }
  /**
   * Standings for one contest. Empty while the reader has not joined, live
   * while the window is open, and the stored result once `final` is true.
   */
  async getClubChallengeStandings(
    clubId: string,
    challengeId: string
  ): Promise<ClubChallengeStandingsResponse> {
    return this.request(
      `/v1/clubs/${encodeURIComponent(clubId)}/challenges/${encodeURIComponent(
        challengeId
      )}/standings`,
      { method: 'GET' }
    );
  }
  /** Archiving ends access for every member; the membership record survives. */
  async archiveClub(clubId: string): Promise<Club> {
    return this.request(`/v1/clubs/${encodeURIComponent(clubId)}/archive`, { method: 'POST' });
  }

  private async request<T>(path: string, request: ApiRequest, authenticated = true): Promise<T> {
    return (await this.requestWithStatus<T>(path, request, authenticated)).body;
  }

  private async requestWithStatus<T>(
    path: string,
    request: ApiRequest,
    authenticated = true
  ): Promise<{ body: T; status: number }> {
    if (!this.baseUrl) throw new AuthFailure('configuration');
    const session = authenticated ? await this.auth?.readCurrent() : undefined;
    if (authenticated && !session) throw new AuthFailure('invalid-credentials');
    // Checked against the same session the request is about to send with, so
    // no sign-in can change in between.
    if (request.account && session && accountScopeFor(session) !== request.account)
      throw new AuthFailure('session-changed');
    const send = () => this.sendRequest<T>(path, request, session);
    return request.method === 'GET' ? this.reads.read(path, session?.accessToken, send) : send();
  }

  clearReadCache() {
    this.reads.clear();
  }

  /** The worker finishes a run without a write from this phone, so Home asks for fresh reads. */
  clearDashboardReads() {
    this.reads.clearDashboard();
  }

  private async sendRequest<T>(
    path: string,
    request: ApiRequest,
    session: StoredAuthSession | undefined,
    retried = false
  ): Promise<{ body: T; status: number }> {
    if (session) this.requireCurrentSession(session);
    let response: Response;
    const fetcher = request.file ? this.uploadFetcher : this.fetcher;
    try {
      response = await fetcher(`${this.baseUrl}${path}`, {
        method: request.method,
        headers: {
          ...(session ? { authorization: `Bearer ${session.accessToken}` } : {}),
          // Only with a body: Fastify answers 400 FST_ERR_CTP_EMPTY_JSON_BODY to
          // an empty body labelled JSON, which broke every body-less DELETE.
          ...(request.file
            ? { 'content-type': 'application/octet-stream' }
            : request.body === undefined
              ? {}
              : { 'content-type': 'application/json' }),
          ...request.headers
        },
        ...(request.file
          ? { body: request.file }
          : request.body === undefined
            ? {}
            : { body: JSON.stringify(request.body) })
      });
    } catch (error) {
      throw classifyTransportFailure(error);
    }
    if (session) this.requireCurrentSession(session);
    if (response.status === 401 && session && !retried) {
      // Another request may already have rotated the session while this one
      // was on the wire. Its new access token is then in storage, and rotating
      // again would spend a refresh token for nothing; just retry with it.
      const latest = await this.auth?.readCurrent();
      if (latest?.generation !== session.generation) throw new AuthFailure('session-changed');
      const retrySession =
        latest.refreshToken === session.refreshToken ? await this.refreshSession(latest) : latest;
      return this.sendRequest(path, request, retrySession, true);
    }
    // Only a 401 means the session is over. A 403 is the server knowing who
    // this is and refusing the action (your own ground, a Free run claiming, a
    // sharing pause), so it stays an `ApiFailure` carrying the server's words.
    // Reporting it as a lost session told runners to sign in again, which
    // changed nothing.
    if (response.status === 401) throw new AuthFailure('invalid-credentials', response.status);
    if (!response.ok) throw new ApiFailure(response.status, await responseMessage(response, path));
    if (request.method !== 'GET') this.reads.afterWrite(path);
    const result = request.empty ? (undefined as T) : await jsonBody<T>(response, path);
    if (session) this.requireCurrentSession(session);
    return { body: result, status: response.status };
  }

  private async authRequest(
    path: string,
    body: GoogleSignInRequest | AppleSignInRequest,
    operation: 'google' | 'apple'
  ): Promise<{ session: AuthSession; created: boolean } | { needsDetails: unknown }>;
  private async authRequest(
    path: string,
    body: RegisterRequest | LoginRequest | { refreshToken: string },
    operation: 'register' | 'login' | 'refresh'
  ): Promise<{ session: AuthSession; created: boolean }>;
  private async authRequest(
    path: string,
    body:
      | RegisterRequest
      | LoginRequest
      | GoogleSignInRequest
      | AppleSignInRequest
      | { refreshToken: string },
    operation: AuthOperation
  ): Promise<{ session: AuthSession; created: boolean } | { needsDetails: unknown }> {
    if (!this.baseUrl) throw new AuthFailure('configuration');
    let response: Response;
    try {
      response = await this.fetcher(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
      });
    } catch (error) {
      const failure = classifyTransportFailure(error);
      reportAuthFailure(operation, failure);
      throw failure;
    }
    if ((operation === 'google' || operation === 'apple') && response.status === 428)
      return { needsDetails: await response.json().catch(() => undefined) };
    if (!response.ok) {
      const detail =
        operation !== 'login' &&
        operation !== 'refresh' &&
        [400, 409, 422].includes(response.status)
          ? await responseMessage(response, path)
          : undefined;
      const failure = classifyAuthResponse(response.status, operation, detail);
      reportAuthFailure(operation, failure);
      throw failure;
    }
    try {
      return {
        session: (await response.json()) as AuthSession,
        created: response.status === 201
      };
    } catch {
      // A 2xx whose body is not a session: something other than the API
      // answered. Reported as unknown rather than as bad credentials, which
      // would send the runner off to reset a password that is fine.
      const failure = new AuthFailure('unknown', response.status);
      reportAuthFailure(operation, failure);
      throw failure;
    }
  }
  private async saveSession(session: AuthSession): Promise<AuthSession> {
    this.clearReadCache();
    await this.auth?.save(session);
    return session;
  }
}

/**
 * Read a JSON body, turning a body that is not JSON into the same typed
 * failure every other API problem uses.
 *
 * `Response.json()` throws a bare `SyntaxError` ("JSON Parse error: Unexpected
 * character: <"), which reaches the screens as an unhandled crash rather than a
 * non-state. A successful status with an unparseable body is not a server
 * error: it is something between the app and the API answering instead of it —
 * a base URL pointing at the Metro dev server, a captive portal, an expired
 * preview tunnel. The runner is told the answer was unreadable, not that their
 * account or their run is broken.
 */
const jsonBody = async <T>(response: Response, path: string): Promise<T> => {
  try {
    return (await response.json()) as T;
  } catch (error) {
    // The answer stopped partway: the connection went, not the server.
    if (!(error instanceof SyntaxError)) throw classifyTransportFailure(error);
    throw new ApiFailure(response.status, `Request to ${path} returned an unreadable answer.`);
  }
};

const responseMessage = async (response: Response, path: string): Promise<string> => {
  try {
    const payload = (await response.json()) as { message?: string };
    if (payload.message) return payload.message;
  } catch {
    // The API response may not contain a JSON error body.
  }
  return `Request to ${path} failed (${response.status}).`;
};
