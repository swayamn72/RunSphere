import { Type, type Static } from '@sinclair/typebox';
import { ActivityMetricsSchema, RunHeartRateSchema } from './run-metrics.js';
import { PrivacySettingsSchema, UsernameSchema } from './social-identity.js';
import {
  AppleIdentityTokenSchema,
  AppleNonceSchema,
  EmailSchema,
  GoogleIdTokenSchema
} from './common.js';

const UuidSchema = Type.String({ format: 'uuid' });
const Strict = { additionalProperties: false };

export const HealthResponseSchema = Type.Object(
  {
    status: Type.Literal('ok'),
    service: Type.Literal('api'),
    timestamp: Type.String({ format: 'date-time' })
  },
  { $id: 'HealthResponse' }
);
export const ReadinessResponseSchema = Type.Object(
  {
    status: Type.Union([Type.Literal('ready'), Type.Literal('not_ready')]),
    service: Type.Literal('api')
  },
  { $id: 'ReadinessResponse' }
);
export const StaffReviewAuthorizationHeadersSchema = Type.Object(
  { authorization: Type.String({ pattern: '^Bearer\\s+\\S+$' }) },
  { additionalProperties: true, $id: 'StaffReviewAuthorizationHeaders' }
);
export const StaffReviewItemSchema = Type.Object(
  {
    id: UuidSchema,
    status: Type.Union([
      Type.Literal('flagged'),
      Type.Literal('received'),
      Type.Literal('validating'),
      Type.Literal('rejected')
    ]),
    submittedAt: Type.String({ format: 'date-time' }),
    rejectionReason: Type.Optional(Type.String()),
    validationErrors: Type.Array(Type.String({ maxLength: 160 }), { maxItems: 20 })
  },
  { $id: 'StaffReviewItem' }
);
export const StaffReviewQueueResponseSchema = Type.Object(
  { data: Type.Array(StaffReviewItemSchema, { maxItems: 100 }) },
  { $id: 'StaffReviewQueueResponse' }
);

const AccessibilitySchema = Type.Union([
  Type.Literal('step-free'),
  Type.Literal('mixed'),
  Type.Literal('unknown')
]);
const OpenHoursSchema = Type.Object(
  {
    timezone: Type.String({ minLength: 1, maxLength: 64 }),
    schedule: Type.String({ minLength: 1, maxLength: 500 }),
    status: Type.Union([Type.Literal('open'), Type.Literal('limited'), Type.Literal('closed')])
  },
  Strict
);
/** The crew, by the names the app's own artwork uses. */
export const QuestMascotSchema = Type.Union([
  Type.Literal('rho'),
  Type.Literal('mira'),
  Type.Literal('coda'),
  Type.Literal('bram'),
  Type.Literal('zuri'),
  Type.Literal('kavi')
]);
export const QuestSummarySchema = Type.Object(
  {
    id: Type.String({ minLength: 1 }),
    title: Type.String({ minLength: 1 }),
    distanceMeters: Type.Integer({ minimum: 1 }),
    estimatedActiveMinutes: Type.Integer({ minimum: 1 }),
    accessibility: AccessibilitySchema,
    openHours: OpenHoursSchema,
    checkpointCount: Type.Integer({ minimum: 1 }),
    mapPosition: Type.Optional(
      Type.Tuple([
        Type.Number({ minimum: -180, maximum: 180 }),
        Type.Number({ minimum: -90, maximum: 90 })
      ])
    ),
    /**
     * Minutes from the start of the quest run to pass every stop, set by staff.
     * Absent when the quest has no limit.
     */
    timeLimitMinutes: Type.Optional(Type.Integer({ minimum: 1, maximum: 600 })),
    /**
     * Where the quest's picture is, from the API's address (ADR-0037). It changes
     * when the picture does. Absent when staff haven't added one.
     */
    picturePath: Type.Optional(Type.String({ maxLength: 200 })),
    /** Who stands on the quest's card. Absent when staff left it to the app. */
    mascot: Type.Optional(QuestMascotSchema),
    /** @deprecated Compatibility-only field; v1 API responses never include XP. */
    rewardXp: Type.Optional(Type.Integer({ minimum: 0 }))
  },
  { $id: 'QuestSummary' }
);
/** A quest as staff see it in the console's Quests area. */
export const StaffQuestSchema = Type.Object(
  {
    id: Type.String({ minLength: 1 }),
    title: Type.String({ minLength: 1 }),
    checkpointCount: Type.Integer({ minimum: 0 }),
    estimatedActiveMinutes: Type.Integer({ minimum: 1 }),
    timeLimitMinutes: Type.Union([Type.Integer({ minimum: 1, maximum: 600 }), Type.Null()]),
    published: Type.Boolean(),
    /** Null when the app uses one of its own backdrops. */
    picturePath: Type.Union([Type.String({ maxLength: 200 }), Type.Null()]),
    /** Null when the app picks someone. */
    mascot: Type.Union([QuestMascotSchema, Type.Null()])
  },
  Strict
);
export const StaffQuestListResponseSchema = Type.Object(
  { data: Type.Array(StaffQuestSchema) },
  Strict
);
/** Set or clear (null) a quest's time limit. */
export const StaffQuestTimeLimitRequestSchema = Type.Object(
  { timeLimitMinutes: Type.Union([Type.Integer({ minimum: 1, maximum: 600 }), Type.Null()]) },
  Strict
);
/** Choose who stands on a quest's card, or null to let the app pick. */
export const StaffQuestMascotRequestSchema = Type.Object(
  { mascot: Type.Union([QuestMascotSchema, Type.Null()]) },
  Strict
);
export const QuestCheckpointSchema = Type.Object(
  {
    id: Type.String({ format: 'uuid' }),
    kind: Type.Union([Type.Literal('place'), Type.Literal('route'), Type.Literal('area')]),
    title: Type.String({ minLength: 1 }),
    geometry: Type.Unknown(),
    geometryVersion: Type.Integer({ minimum: 1 }),
    accessibility: AccessibilitySchema,
    openHours: OpenHoursSchema
  },
  Strict
);
export const QuestDetailSchema = Type.Intersect(
  [
    QuestSummarySchema,
    Type.Object({
      checkpoints: Type.Array(QuestCheckpointSchema, { minItems: 1, maxItems: 20 }),
      sourceReviewedAt: Type.String({ format: 'date-time' })
    })
  ],
  { $id: 'QuestDetail' }
);
export const QuestListResponseSchema = Type.Object(
  { data: Type.Array(QuestSummarySchema) },
  { $id: 'QuestListResponse' }
);
export const QuestParamsSchema = Type.Object(
  { questId: Type.String({ minLength: 1 }) },
  { $id: 'QuestParams' }
);
/** The reader's own quests (M6.3): taken on, and when finished. */
export const QuestPictureParamsSchema = Type.Object(
  {
    questId: Type.String({ minLength: 1 }),
    sha256: Type.String({ pattern: '^[0-9a-f]{64}$' })
  },
  Strict
);
export const QuestStatusSchema = Type.Union([Type.Literal('accepted'), Type.Literal('completed')]);
export const QuestAcceptResponseSchema = Type.Object(
  { status: QuestStatusSchema, acceptedAt: Type.String({ format: 'date-time' }) },
  { $id: 'QuestAcceptResponse' }
);
export const MyQuestSchema = Type.Object(
  {
    questId: Type.String({ minLength: 1 }),
    title: Type.String(),
    status: QuestStatusSchema,
    acceptedAt: Type.String({ format: 'date-time' }),
    completedAt: Type.Optional(Type.String({ format: 'date-time' }))
  },
  { $id: 'MyQuest' }
);
export const MyQuestListResponseSchema = Type.Object(
  { data: Type.Array(MyQuestSchema, { maxItems: 100 }) },
  { $id: 'MyQuestListResponse' }
);
export const QuestNotFoundResponseSchema = Type.Object(
  { message: Type.Literal('Quest not found') },
  { $id: 'QuestNotFoundResponse' }
);

export const ErrorResponseSchema = Type.Object(
  { message: Type.String() },
  { $id: 'ErrorResponse' }
);
export const RegisterRequestSchema = Type.Object(
  {
    email: Type.String({ format: 'email', maxLength: 320 }),
    password: Type.String({ minLength: 8, maxLength: 256 }),
    /**
     * `YYYY-MM-DD`. Used only for the 18+ check, then dropped (ADR-0014,
     * migration 052). Required: the old self-declared `ageAssertion` checkbox
     * was removed before launch because it skipped the check.
     */
    dateOfBirth: Type.String({ format: 'date' }),
    username: Type.Optional(Type.String({ minLength: 3, maxLength: 21 })),
    homeArea: Type.Optional(Type.String({ minLength: 1, maxLength: 60 })),
    /**
     * The version the app was built with. Kept for older builds; the server
     * records its own current version, because the legal pages the sign-up
     * screen links to are served live and always show that text.
     */
    policyVersion: Type.String({ minLength: 1, maxLength: 64 })
  },
  { ...Strict, $id: 'RegisterRequest' }
);
const LoginPasswordSchema = Type.String({ minLength: 1, maxLength: 256 });
export const LoginRequestSchema = Type.Union(
  [
    Type.Object({ email: EmailSchema, password: LoginPasswordSchema }, Strict),
    Type.Object({ username: UsernameSchema, password: LoginPasswordSchema }, Strict)
  ],
  { $id: 'LoginRequest' }
);
/**
 * Sign in with Google (ADR-0018). `idToken` is the OpenID Connect ID token the
 * app's Google sign-in returns; the server checks it against Google's keys and
 * its own client ids. A first sign-in creates an account and needs the same
 * 18+ check as `RegisterRequest`: without `dateOfBirth` the answer is 428
 * `GoogleSignInNeedsDetails`, and the app asks and sends it again.
 */
export const GoogleSignInRequestSchema = Type.Object(
  {
    idToken: GoogleIdTokenSchema,
    dateOfBirth: Type.Optional(Type.String({ format: 'date' })),
    username: Type.Optional(Type.String({ minLength: 3, maxLength: 21 })),
    homeArea: Type.Optional(Type.String({ minLength: 1, maxLength: 60 }))
  },
  { ...Strict, $id: 'GoogleSignInRequest' }
);
export const GoogleSignInNeedsDetailsSchema = Type.Object(
  { status: Type.Literal('needs_details'), message: Type.String() },
  { $id: 'GoogleSignInNeedsDetails' }
);
/** Apple's refresh token, sealed by the server; the app only carries it back. */
const AppleGrantSchema = Type.String({ minLength: 1, maxLength: 4096 });
/**
 * Sign in with Apple (ADR-0035), shaped like `GoogleSignInRequest`. Apple's
 * `authorizationCode` works once and for five minutes, which filling in the
 * sign-up details can outlast. So the server uses it on the first call, and a
 * 428 answer carries the result as `grant` for the app to send with the details.
 */
export const AppleSignInRequestSchema = Type.Object(
  {
    identityToken: AppleIdentityTokenSchema,
    nonce: AppleNonceSchema,
    authorizationCode: Type.Optional(Type.String({ minLength: 1, maxLength: 2048 })),
    grant: Type.Optional(AppleGrantSchema),
    dateOfBirth: Type.Optional(Type.String({ format: 'date' })),
    username: Type.Optional(Type.String({ minLength: 3, maxLength: 21 })),
    homeArea: Type.Optional(Type.String({ minLength: 1, maxLength: 60 }))
  },
  { ...Strict, $id: 'AppleSignInRequest' }
);
export const AppleSignInNeedsDetailsSchema = Type.Object(
  { status: Type.Literal('needs_details'), message: Type.String(), grant: AppleGrantSchema },
  { $id: 'AppleSignInNeedsDetails' }
);
export const RefreshRequestSchema = Type.Object(
  { refreshToken: Type.String({ minLength: 32, maxLength: 1024 }) },
  { ...Strict, $id: 'RefreshRequest' }
);
export const LogoutRequestSchema = RefreshRequestSchema;
export const AuthResponseSchema = Type.Object(
  {
    accessToken: Type.String(),
    refreshToken: Type.String(),
    expiresInSeconds: Type.Integer({ minimum: 1 })
  },
  { $id: 'AuthResponse' }
);
const LocationCenterSchema = Type.Object(
  {
    latitude: Type.Number({ minimum: -90, maximum: 90 }),
    longitude: Type.Number({ minimum: -180, maximum: 180 })
  },
  Strict
);
export const PrivacyZoneRequestSchema = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 80 }),
    center: LocationCenterSchema
  },
  { ...Strict, $id: 'PrivacyZoneRequest' }
);
export const PrivacyZoneResponseSchema = Type.Object(
  {
    id: UuidSchema,
    name: Type.String(),
    center: LocationCenterSchema,
    radiusMeters: Type.Literal(200),
    geometryVersion: Type.Integer({ minimum: 1 })
  },
  { $id: 'PrivacyZoneResponse' }
);
/** The account's own zones (M3.6), newest first, so they can be reviewed and removed. */
export const PrivacyZoneListResponseSchema = Type.Object(
  { data: Type.Array(PrivacyZoneResponseSchema) },
  { $id: 'PrivacyZoneListResponse' }
);
export const PrivacyZoneParamsSchema = Type.Object(
  { zoneId: UuidSchema },
  { ...Strict, $id: 'PrivacyZoneParams' }
);
export const WeeklyGoalRequestSchema = Type.Object(
  {
    activeMinutes: Type.Optional(Type.Integer({ minimum: 1, maximum: 10_080 })),
    distanceMeters: Type.Optional(Type.Integer({ minimum: 1, maximum: 1_000_000 }))
  },
  { ...Strict, minProperties: 1, $id: 'WeeklyGoalRequest' }
);
export const WeeklyGoalResponseSchema = Type.Object(
  {
    weekStartsOn: Type.String({ format: 'date' }),
    activeMinutes: Type.Object(
      { goal: Type.Optional(Type.Integer({ minimum: 1 })), actual: Type.Integer({ minimum: 0 }) },
      Strict
    ),
    distanceMeters: Type.Object(
      { goal: Type.Optional(Type.Integer({ minimum: 1 })), actual: Type.Integer({ minimum: 0 }) },
      Strict
    )
  },
  { $id: 'WeeklyGoalResponse' }
);

export const VisibilitySchema = Type.Union([Type.Literal('private'), Type.Literal('followers')]);
export const VisibilityRequestSchema = Type.Object(
  { activityVisibility: VisibilitySchema },
  { ...Strict, $id: 'VisibilityRequest' }
);
export const VisibilityResponseSchema = Type.Object(
  { activityVisibility: VisibilitySchema },
  { $id: 'VisibilityResponse' }
);
export const SafetyContactRequestSchema = Type.Object(
  { email: Type.String({ format: 'email', maxLength: 320 }) },
  { ...Strict, $id: 'SafetyContactRequest' }
);
export const SafetyContactResponseSchema = Type.Object(
  {
    id: UuidSchema,
    email: Type.String({ format: 'email' }),
    status: Type.Union([Type.Literal('pending'), Type.Literal('accepted')])
  },
  { $id: 'SafetyContactResponse' }
);
export const SafetyContactListResponseSchema = Type.Object(
  { data: Type.Array(SafetyContactResponseSchema, { maxItems: 50 }) },
  { $id: 'SafetyContactListResponse' }
);
/**
 * An invitation addressed to you: someone asked you to be their safety
 * contact. Who asked, by name and handle, never their email.
 */
export const SafetyInvitationSchema = Type.Object(
  {
    id: UuidSchema,
    inviterDisplayName: Type.String(),
    inviterUsername: Type.String(),
    invitedAt: Type.String({ format: 'date-time' })
  },
  { $id: 'SafetyInvitation' }
);
export const SafetyInvitationListResponseSchema = Type.Object(
  { data: Type.Array(SafetyInvitationSchema, { maxItems: 50 }) },
  { $id: 'SafetyInvitationListResponse' }
);
export const EmailVerificationCompleteRequestSchema = Type.Object(
  { token: Type.String({ minLength: 32, maxLength: 1024 }) },
  { ...Strict, $id: 'EmailVerificationCompleteRequest' }
);
export const EmailVerificationRequestResponseSchema = Type.Object(
  { status: Type.Literal('requested') },
  { $id: 'EmailVerificationRequestResponse' }
);
export const SafetyContactAcceptResponseSchema = Type.Object(
  { status: Type.Literal('accepted') },
  { $id: 'SafetyContactAcceptResponse' }
);
export const SafetyContactParamsSchema = Type.Object(
  { safetyContactId: UuidSchema },
  { ...Strict, $id: 'SafetyContactParams' }
);
export const SafetyShareRequestSchema = Type.Object(
  {
    safetyContactId: UuidSchema,
    /** Reserved on this phone before recording, then used as the upload idempotency key. */
    recordingId: UuidSchema,
    durationMinutes: Type.Integer({ minimum: 15, maximum: 60 })
  },
  { ...Strict, $id: 'SafetyShareRequest' }
);
export const SafetyShareResponseSchema = Type.Object(
  {
    id: UuidSchema,
    recordingId: UuidSchema,
    safetyContactId: UuidSchema,
    status: Type.Union([Type.Literal('active'), Type.Literal('revoked'), Type.Literal('expired')]),
    delayMinutes: Type.Literal(15),
    tileSizeMeters: Type.Literal(500),
    expiresAt: Type.String({ format: 'date-time' })
  },
  { $id: 'SafetyShareResponse' }
);
/** Your own shares still running, so a stop control and the sender survive leaving the screen. */
export const SafetyShareListResponseSchema = Type.Object(
  { data: Type.Array(SafetyShareResponseSchema, { maxItems: 50 }) },
  { $id: 'SafetyShareListResponse' }
);
/**
 * Shares other runners are sending you (M3.6). Who and until when, never a
 * location: the delayed, coarse tiles are read per share from its updates.
 */
export const SafetyShareReceivedSchema = Type.Object(
  {
    id: UuidSchema,
    sharerDisplayName: Type.String(),
    sharerUsername: Type.String(),
    startedAt: Type.String({ format: 'date-time' }),
    expiresAt: Type.String({ format: 'date-time' })
  },
  { $id: 'SafetyShareReceived' }
);
export const SafetyShareReceivedListResponseSchema = Type.Object(
  { data: Type.Array(SafetyShareReceivedSchema, { maxItems: 50 }) },
  { $id: 'SafetyShareReceivedListResponse' }
);
export const SafetyShareParamsSchema = Type.Object(
  { shareId: UuidSchema },
  { ...Strict, $id: 'SafetyShareParams' }
);
export const SafetyRecordingParamsSchema = Type.Object(
  { recordingId: UuidSchema },
  { ...Strict, $id: 'SafetyRecordingParams' }
);
export const SafetyShareUpdateRequestSchema = Type.Object(
  {
    recordingId: UuidSchema,
    latitude: Type.Number({ minimum: -90, maximum: 90 }),
    longitude: Type.Number({ minimum: -180, maximum: 180 }),
    observedAt: Type.String({ format: 'date-time' })
  },
  { ...Strict, $id: 'SafetyShareUpdateRequest' }
);
/** Owner only. A queued area is still subject to the delay and a later update. */
export const SafetyShareUpdateResponseSchema = Type.Object(
  { outcome: Type.Union([Type.Literal('queued'), Type.Literal('private-zone')]) },
  { ...Strict, $id: 'SafetyShareUpdateResponse' }
);
export const SafetyShareReadResponseSchema = Type.Object(
  {
    status: Type.Union([Type.Literal('active'), Type.Literal('revoked'), Type.Literal('expired')]),
    delayMinutes: Type.Literal(15),
    tileSizeMeters: Type.Literal(500),
    updates: Type.Array(
      Type.Object(
        {
          tileX: Type.Integer(),
          tileY: Type.Integer(),
          observedAt: Type.String({ format: 'date-time' })
        },
        Strict
      ),
      { maxItems: 100 }
    )
  },
  { $id: 'SafetyShareReadResponse' }
);
const ExportTimeSchema = Type.String({ format: 'date-time' });
const NullableExportTime = Type.Union([ExportTimeSchema, Type.Null()]);
const NullableNumber = Type.Union([Type.Number(), Type.Null()]);

/**
 * "See and download your data" (privacy notice; DPDP Act s.11 right to a
 * summary of the personal data held). One section per item the notice lists,
 * so a reader can check the notice against what we actually hold. Runs are
 * summaries: raw GPS points are deleted after 30 days, and `rawGpsKeptUntil`
 * says when for the runs that still have them. Secrets (password hash, push
 * tokens, sign-in codes) never appear.
 */
export const AccountExportResponseSchema = Type.Object(
  {
    status: Type.Literal('ready'),
    generatedAt: ExportTimeSchema,
    data: Type.Object(
      {
        account: Type.Object(
          {
            email: Type.String({ format: 'email' }),
            emailVerified: Type.Boolean(),
            username: Type.String(),
            displayName: Type.Union([Type.String(), Type.Null()]),
            homeArea: Type.Union([Type.String(), Type.Null()]),
            avatar: Type.Unknown(),
            ageCheckedAt: ExportTimeSchema,
            createdAt: ExportTimeSchema,
            /** When a Google account was linked for signing in (ADR-0018); null if none. */
            googleSignInLinkedAt: Type.Optional(NullableExportTime),
            /** The same for an Apple account (ADR-0035). */
            appleSignInLinkedAt: Type.Optional(NullableExportTime)
          },
          Strict
        ),
        privacySettings: Type.Union([PrivacySettingsSchema, Type.Null()]),
        privacyZones: Type.Array(PrivacyZoneResponseSchema),
        runs: Type.Array(
          Type.Object(
            {
              id: UuidSchema,
              recordedAt: ExportTimeSchema,
              status: Type.String(),
              runMode: Type.Union([Type.String(), Type.Null()]),
              distanceMeters: NullableNumber,
              durationSeconds: NullableNumber,
              rawGpsKeptUntil: NullableExportTime,
              /**
               * Average and maximum, as the run detail shows them (ADR-0020
               * decision 6). Null for a run without readings.
               */
              heartRate: Type.Union([RunHeartRateSchema, Type.Null()])
            },
            Strict
          )
        ),
        turfClaims: Type.Array(
          Type.Object(
            {
              id: UuidSchema,
              runId: Type.Union([UuidSchema, Type.Null()]),
              claimedAt: ExportTimeSchema,
              areaSquareMeters: Type.Number(),
              seasonMonth: Type.Union([Type.String(), Type.Null()]),
              releasedAt: NullableExportTime
            },
            Strict
          )
        ),
        xp: Type.Array(
          Type.Object(
            { source: Type.String(), amount: Type.Integer(), awardedAt: ExportTimeSchema },
            Strict
          )
        ),
        achievements: Type.Array(
          Type.Object({ key: Type.String(), awardedAt: ExportTimeSchema }, Strict)
        ),
        friends: Type.Array(
          Type.Object({ username: Type.String(), since: ExportTimeSchema }, Strict)
        ),
        blocked: Type.Array(
          Type.Object({ username: Type.String(), since: ExportTimeSchema }, Strict)
        ),
        safetyContacts: Type.Array(
          Type.Object(
            { email: Type.String(), status: Type.String(), addedAt: ExportTimeSchema },
            Strict
          )
        ),
        reportsMade: Type.Array(
          Type.Object(
            {
              about: Type.String(),
              reason: Type.String(),
              status: Type.String(),
              madeAt: ExportTimeSchema
            },
            Strict
          )
        ),
        notificationChoices: Type.Union([
          Type.Object(
            {
              categories: Type.Unknown(),
              channels: Type.Unknown(),
              quietHours: Type.Unknown(),
              newsEmails: Type.Boolean()
            },
            Strict
          ),
          Type.Null()
        ]),
        devices: Type.Array(
          Type.Object(
            {
              platform: Type.String(),
              addedAt: ExportTimeSchema,
              lastSeenAt: NullableExportTime
            },
            Strict
          )
        ),
        agreements: Type.Array(
          Type.Object(
            {
              kind: Type.String(),
              agreed: Type.Boolean(),
              version: Type.String(),
              recordedAt: ExportTimeSchema
            },
            Strict
          )
        ),
        /** Watch accounts connected for runs (ADR-0020); never their logins. */
        watchAccounts: Type.Optional(
          Type.Array(
            Type.Object(
              {
                brand: Type.String(),
                connectedAt: ExportTimeSchema,
                lastRunAddedAt: NullableExportTime
              },
              Strict
            )
          )
        )
      },
      Strict
    )
  },
  { $id: 'AccountExportResponse' }
);
/**
 * In-app account deletion. The current password is required: erasure is
 * irreversible, so a bearer token alone (which may have been lifted from a
 * device) must not be enough to destroy somebody's data. See ADR-0012. An
 * account with no password (signed up with Google) proves itself with a fresh
 * Google ID token for its linked Google account instead (ADR-0018), or a fresh
 * Apple sign-in for its linked Apple account (ADR-0035).
 */
export const AccountDeletionRequestSchema = Type.Union(
  [
    Type.Object({ password: Type.String({ minLength: 1, maxLength: 256 }) }, Strict),
    Type.Object({ googleIdToken: GoogleIdTokenSchema }, Strict),
    Type.Object(
      { appleIdentityToken: AppleIdentityTokenSchema, appleNonce: AppleNonceSchema },
      Strict
    )
  ],
  { $id: 'AccountDeletionRequest' }
);
export const AccountDeletionResponseSchema = Type.Object(
  { status: Type.Literal('scheduled') },
  { $id: 'AccountDeletionResponse' }
);

export const ActivityParamsSchema = Type.Object(
  { activityId: UuidSchema },
  { ...Strict, $id: 'ActivityParams' }
);
/**
 * Starting an activity.
 *
 * `movementType` has one legal value. RunSphere is running-only
 * (`product.md`, 2026-09-06): walking and hiking were removed from scope, and
 * `walk` and `hike` were legal here until then.
 *
 * The field is kept rather than dropped so the request still says what it is
 * starting, and so a second approved type is a change to this union rather than
 * a change to the shape of every activity payload. A client that sends the old
 * values now gets a 400, which is the correct answer: the product does not
 * record those.
 */
/**
 * How the person at the start of a run was confirmed by the device.
 *
 * The four members, and why there is no `failed`, are explained in
 * `@runsphere/domain`'s `run-verification.ts`. Kept as a literal union here
 * rather than imported so the wire schema stays a self-contained description of
 * the payload; `isRunVerificationMethod` in the domain package is the runtime
 * check that must agree with it.
 */
export const RunVerificationMethodSchema = Type.Union(
  [
    Type.Literal('biometric'),
    Type.Literal('device-credential'),
    Type.Literal('unenrolled'),
    Type.Literal('unsupported')
  ],
  { $id: 'RunVerificationMethod' }
);
/**
 * Evidence that a device confirmed somebody before this run started.
 *
 * Carries no biometric data and cannot: the operating system returns a boolean
 * and keeps the face, fingerprint, and passcode inside secure hardware.
 * `deviceId` is an opaque per-installation value the client generates — not a
 * hardware identifier, and not joinable to anything outside RunSphere.
 */
export const RunVerificationSchema = Type.Object(
  {
    method: RunVerificationMethodSchema,
    verifiedAt: Type.String({ format: 'date-time' }),
    deviceId: UuidSchema
  },
  { ...Strict, $id: 'RunVerification' }
);
/**
 * The four run modes (M9). Chosen before a run starts and enforced by the
 * server: only `turf` and `ghost` runs may claim ground, and a `quest` run
 * can complete only the quest it was started for. Optional on create so app
 * builds that predate modes keep working; their runs have no mode and keep
 * the old behaviour.
 */
export const RunModeSchema = Type.Union(
  [Type.Literal('free'), Type.Literal('turf'), Type.Literal('quest'), Type.Literal('ghost')],
  { $id: 'RunMode' }
);

/** The stores of runs kept on a phone: Health Connect on Android, Apple Health on iPhone (ADR-0020). */
export const PhoneHealthSourceSchema = Type.Union([
  Type.Literal('health_connect'),
  Type.Literal('apple_health')
]);
export type PhoneHealthSource = Static<typeof PhoneHealthSourceSchema>;
export const ActivityCreateRequestSchema = Type.Object(
  {
    movementType: Type.Literal('run'),
    /**
     * Optional, and permanently so. App builds that predate run verification
     * omit it, and their runs are honestly recorded as unverified rather than
     * rejected — a client too old to prompt is not a client that cheated.
     *
     * `startedAt` travels with it because the server's one checkable claim is
     * that the verification happened near the start of *this* run; see
     * `assessRunVerification`.
     */
    verification: Type.Optional(RunVerificationSchema),
    startedAt: Type.Optional(Type.String({ format: 'date-time' })),
    runMode: Type.Optional(RunModeSchema),
    /** Required for, and only allowed on, a `quest` run: an accepted quest. */
    questId: Type.Optional(UuidSchema),
    /** Required for, and only allowed on, a `ghost` run: a rival claim you may race. */
    ghostClaimId: Type.Optional(UuidSchema),
    /**
     * A run read from Health Connect or Apple Health rather than recorded by the app
     * (ADR-0020). Absent for app runs. Comes with `sourceActivityId` and
     * `startedAt`, and without a mode, quest, ghost race or verification:
     * the run was started on a watch, not in TURFR.
     */
    source: Type.Optional(PhoneHealthSourceSchema),
    /** The source's own id for the run, so a re-sync never adds it twice. */
    sourceActivityId: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    /** What recorded it, such as a watch model or app. */
    sourceDevice: Type.Optional(Type.String({ minLength: 1, maxLength: 80 }))
  },
  { ...Strict, $id: 'ActivityCreateRequest' }
);
const PointSchema = Type.Object(
  {
    latitude: Type.Number({ minimum: -90, maximum: 90 }),
    longitude: Type.Number({ minimum: -180, maximum: 180 }),
    recordedAt: Type.String({ format: 'date-time' }),
    accuracyMeters: Type.Optional(Type.Number({ minimum: 0, maximum: 10000 })),
    /**
     * GPS altitude, for elevation in the run's metrics (M9 9.9). Optional: builds
     * before it never send it, and a run already part-uploaded without it keeps
     * uploading without it, or its finalize checksum would stop matching.
     */
    altitudeMeters: Type.Optional(Type.Number({ minimum: -1000, maximum: 10000 })),
    /**
     * The first point saved after the runner resumed: the step into it was made
     * while paused, so it adds no distance or time. Sent only when true, and
     * only by runs recorded from recorder schema 13, whose chunks were never
     * uploaded without it. It can only ever lower a run's totals.
     */
    afterPause: Type.Optional(Type.Boolean()),
    /**
     * Heart rate at this point, from a watch or strap (ADR-0020). Only imported
     * runs carry it so far. The runner's own: it never scores (ADR-0005).
     */
    heartRateBpm: Type.Optional(Type.Integer({ minimum: 25, maximum: 250 })),
    /**
     * Android said this fix came from a mock-location app (B100). Sent only
     * when true, so no run recorded without it changes a byte and a
     * part-uploaded run still finalizes. A review signal for the claim check,
     * never a refusal on its own (`run-integrity.ts`).
     */
    mocked: Type.Optional(Type.Boolean())
  },
  Strict
);
export const ActivityChunkRequestSchema = Type.Object(
  {
    // Finalize accepts at most 10,000 chunks, so a sequence past 9,999 can
    // never be part of a finished run. Bounded so one upload can't store
    // chunks without end.
    sequence: Type.Integer({ minimum: 0, maximum: 9_999 }),
    points: Type.Array(PointSchema, { minItems: 1, maxItems: 500 })
  },
  { ...Strict, $id: 'ActivityChunkRequest' }
);
const BearerAuthorizationSchema = Type.String({ pattern: '^Bearer\\s+\\S+$' });
export const ActivityAuthorizationHeadersSchema = Type.Object(
  { authorization: BearerAuthorizationSchema },
  { additionalProperties: true, $id: 'ActivityAuthorizationHeaders' }
);
export const ActivityCreateHeadersSchema = Type.Object(
  {
    authorization: BearerAuthorizationSchema,
    'idempotency-key': Type.String({ minLength: 1, maxLength: 128 })
  },
  { additionalProperties: true, $id: 'ActivityCreateHeaders' }
);
export const ActivityChunkHeadersSchema = Type.Object(
  {
    authorization: BearerAuthorizationSchema,
    'content-encoding': Type.Optional(Type.Literal('identity')),
    'x-chunk-checksum': Type.String({ pattern: '^[a-f0-9]{64}$' })
  },
  { additionalProperties: true, $id: 'ActivityChunkHeaders' }
);
export const ActivityFinalizeRequestSchema = Type.Object(
  {
    expectedChunkCount: Type.Integer({ minimum: 1, maximum: 10000 }),
    checksum: Type.String({ pattern: '^[a-f0-9]{64}$' })
  },
  { ...Strict, $id: 'ActivityFinalizeRequest' }
);
export const ActivitySyncQuerySchema = Type.Object(
  { expectedChunkCount: Type.Integer({ minimum: 1, maximum: 10000 }) },
  { ...Strict, $id: 'ActivitySyncQuery' }
);

/** Stable UTF-8 input for hashing a JSON value across the API and mobile runtimes. */
export const canonicalJson = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(',')}}`;
};

/** Concatenate sequence-ordered per-chunk SHA-256 values before SHA-256 hashing the result. */
export const activityFinalizeChecksumInput = (
  chunks: ReadonlyArray<
    Pick<Static<typeof ActivityChunkRequestSchema>, 'sequence'> & { checksum: string }
  >
): string =>
  [...chunks]
    .sort((left, right) => left.sequence - right.sequence)
    .map((chunk) => chunk.checksum)
    .join('');
const ActivitySummarySchema = Type.Object(
  {
    distanceMeters: Type.Number({ minimum: 0 }),
    durationSeconds: Type.Number({ minimum: 0 }),
    pointCount: Type.Integer({ minimum: 0 }),
    rejectedPointCount: Type.Integer({ minimum: 0 }),
    rejectedGapCount: Type.Integer({ minimum: 0 }),
    privacyTrimmed: Type.Boolean(),
    /** A qualifying loop in a phone run. It still takes an explicit request to publish a claim. */
    loopDetected: Type.Optional(Type.Boolean())
  },
  Strict
);
export const ActivityStatusSchema = Type.Union([
  Type.Literal('received'),
  Type.Literal('validating'),
  Type.Literal('accepted'),
  Type.Literal('rejected'),
  Type.Literal('derived'),
  Type.Literal('deleted')
]);
const ActivityProvenanceSchema = Type.Object(
  {
    policyVersion: Type.String(),
    algorithmVersion: Type.String(),
    removedPointCount: Type.Integer({ minimum: 0 }),
    outcome: Type.String()
  },
  Strict
);
/**
 * What the server says back about a run's verification.
 *
 * `deviceId` is deliberately not projected. It answers one internal question —
 * whether many accounts verify from a single phone — and echoing it to the
 * client serves nothing while handing out a stable identifier to anything that
 * reads the response.
 *
 * `trust` is the server's own reading, not the client's claim: a pass stamped
 * an hour before the run comes back `unverified` whatever `method` says.
 */
const ActivityVerificationResponseSchema = Type.Object(
  {
    method: RunVerificationMethodSchema,
    trust: Type.Union([Type.Literal('verified'), Type.Literal('unverified')]),
    verifiedAt: Type.String({ format: 'date-time' })
  },
  Strict
);
/** Where a run came from (ADR-0020, migration 070). `phone` is the app's own recorder. */
export const ActivitySourceSchema = Type.Union(
  [
    Type.Literal('phone'),
    Type.Literal('file'),
    Type.Literal('health_connect'),
    Type.Literal('apple_health'),
    Type.Literal('garmin'),
    Type.Literal('polar'),
    Type.Literal('coros'),
    Type.Literal('suunto'),
    Type.Literal('wahoo')
  ],
  { $id: 'ActivitySource' }
);
export type ActivitySource = Static<typeof ActivitySourceSchema>;

export const ActivityStatusResponseSchema = Type.Object(
  {
    id: UuidSchema,
    status: ActivityStatusSchema,
    verification: Type.Optional(ActivityVerificationResponseSchema),
    /** Always `run`; see `ActivityCreateRequestSchema`. */
    movementType: Type.Optional(Type.Literal('run')),
    createdAt: Type.Optional(Type.String({ format: 'date-time' })),
    summary: Type.Optional(ActivitySummarySchema),
    rejectionReason: Type.Optional(Type.String()),
    validationErrors: Type.Optional(Type.Array(Type.String({ maxLength: 160 }), { maxItems: 20 })),
    missingSequences: Type.Optional(Type.Array(Type.Integer({ minimum: 0 }), { maxItems: 10000 })),
    /** Whether this run has already made its one territory claim (B4). Set on list reads. */
    territoryClaimed: Type.Optional(Type.Boolean()),
    /**
     * Whether the season this run started in has ended, so it can no longer
     * claim (B32). Set on list reads, from the same start time the claim uses.
     */
    claimSeasonEnded: Type.Optional(Type.Boolean()),
    /** Where the run came from (ADR-0020). Absent for runs recorded by the app. */
    source: Type.Optional(ActivitySourceSchema),
    /** What recorded an imported run, such as a watch model or app. */
    sourceDevice: Type.Optional(Type.String({ maxLength: 80 })),
    /**
     * When a run not recorded by the app actually started (ADR-0020): its first
     * point once processed, or the start its source sent. Lists date these runs
     * by it, so a synced month or an old file doesn't land in this week.
     */
    runStartedAt: Type.Optional(Type.String({ format: 'date-time' })),
    /** The run's mode (M9); absent for runs recorded before modes existed. */
    runMode: Type.Optional(RunModeSchema),
    questId: Type.Optional(UuidSchema),
    ghostClaimId: Type.Optional(UuidSchema)
  },
  { $id: 'ActivityStatusResponse' }
);
export const ActivityDetailResponseSchema = Type.Object(
  {
    id: UuidSchema,
    status: ActivityStatusSchema,
    verification: Type.Optional(ActivityVerificationResponseSchema),
    /** Always `run`; see `ActivityCreateRequestSchema`. */
    movementType: Type.Optional(Type.Literal('run')),
    createdAt: Type.Optional(Type.String({ format: 'date-time' })),
    summary: Type.Optional(ActivitySummarySchema),
    rejectionReason: Type.Optional(Type.String()),
    validationErrors: Type.Optional(Type.Array(Type.String({ maxLength: 160 }), { maxItems: 20 })),
    missingSequences: Type.Optional(Type.Array(Type.Integer({ minimum: 0 }), { maxItems: 10000 })),
    territoryClaimed: Type.Optional(Type.Boolean()),
    claimSeasonEnded: Type.Optional(Type.Boolean()),
    geometry: Type.Optional(Type.Union([Type.Null(), Type.Unknown()])),
    provenance: Type.Optional(ActivityProvenanceSchema),
    /** Where the run came from (ADR-0020). Absent for runs recorded by the app. */
    source: Type.Optional(ActivitySourceSchema),
    /** What recorded an imported run, such as a watch model or app. */
    sourceDevice: Type.Optional(Type.String({ maxLength: 80 })),
    /**
     * When a run not recorded by the app actually started (ADR-0020): its first
     * point once processed, or the start its source sent. Lists date these runs
     * by it, so a synced month or an old file doesn't land in this week.
     */
    runStartedAt: Type.Optional(Type.String({ format: 'date-time' })),
    runMode: Type.Optional(RunModeSchema),
    questId: Type.Optional(UuidSchema),
    ghostClaimId: Type.Optional(UuidSchema),
    /** On a derived run that has them (M9 9.11). Older runs whose raw points were purged have none. */
    metrics: Type.Optional(ActivityMetricsSchema)
  },
  { $id: 'ActivityDetailResponse' }
);
/**
 * `season=current` keeps only runs uploaded in this Turf season (the Kolkata
 * calendar month): the only ones that can still claim. Without it, the newest
 * 100 runs.
 */
export const ActivityListQuerySchema = Type.Object(
  { season: Type.Optional(Type.Literal('current')) },
  { ...Strict, $id: 'ActivityListQuery' }
);
export type ActivityListQuery = Static<typeof ActivityListQuerySchema>;
export const ActivityListResponseSchema = Type.Object(
  { data: Type.Array(ActivityStatusResponseSchema, { maxItems: 100 }) },
  { $id: 'ActivityListResponse' }
);
/**
 * The run log (M9 9.13–9.15): one card per counted run, 20 a page, newest first.
 *
 * The same item serves your own log and someone else's (9.14), so what may be
 * hidden is optional or nullable: `startedAt` only when start times are shown
 * (`startedOn`, the date, always is), and `route` is null when route maps are
 * off or nothing is left after trimming. `route` is the privacy-trimmed route
 * simplified to at most 100 points (`routeThumbnail`), for a drawn line rather
 * than a map.
 */
export const RUN_LOG_PAGE_SIZE = 20;

/** The signed-in runner's last twelve calendar weeks, oldest first, including this week. */
export const TRAINING_WEEKS = 12;
export const ProfileTrainingResponseSchema = Type.Object(
  {
    weeks: Type.Array(
      Type.Object(
        {
          startsOn: Type.String({ format: 'date' }),
          distanceMeters: Type.Number({ minimum: 0 }),
          activeSeconds: Type.Number({ minimum: 0 }),
          runCount: Type.Integer({ minimum: 0 })
        },
        Strict
      ),
      { minItems: TRAINING_WEEKS, maxItems: TRAINING_WEEKS }
    ),
    /** Fastest measured 5 km effort across the entire counted log. */
    best5kSeconds: Type.Union([Type.Number({ exclusiveMinimum: 0 }), Type.Null()])
  },
  { $id: 'ProfileTrainingResponse', ...Strict }
);
export type ProfileTrainingResponse = Static<typeof ProfileTrainingResponseSchema>;

const RoutePositionSchema = Type.Tuple([
  Type.Number({ minimum: -180, maximum: 180 }),
  Type.Number({ minimum: -90, maximum: 90 })
]);
export const RunLogResultSchema = Type.Object(
  {
    /** Ground this run claimed, if it claimed any. */
    claimedAreaSqm: Type.Optional(Type.Number({ exclusiveMinimum: 0 })),
    /** A quest run: whether it finished its quest, and which. */
    questCompleted: Type.Optional(Type.Boolean()),
    questTitle: Type.Optional(Type.String({ maxLength: 200 })),
    /** A Ghost Race: whether this run took the ground it raced. */
    ghostWon: Type.Optional(Type.Boolean())
  },
  Strict
);
export const RunLogItemSchema = Type.Object(
  {
    id: UuidSchema,
    startedOn: Type.String({ format: 'date' }),
    startedAt: Type.Optional(Type.String({ format: 'date-time' })),
    distanceMeters: Type.Number({ minimum: 0 }),
    durationSeconds: Type.Number({ minimum: 0 }),
    movingSeconds: Type.Union([Type.Number({ minimum: 0 }), Type.Null()]),
    paceSecondsPerKm: Type.Union([Type.Number({ minimum: 0 }), Type.Null()]),
    elevationGainMeters: Type.Union([Type.Number({ minimum: 0 }), Type.Null()]),
    runMode: Type.Optional(RunModeSchema),
    /** Where the run came from (ADR-0020). Absent for runs recorded by the app. */
    source: Type.Optional(ActivitySourceSchema),
    /** What recorded an imported run. Only in your own log, never in someone else's. */
    sourceDevice: Type.Optional(Type.String({ maxLength: 80 })),
    result: RunLogResultSchema,
    route: Type.Union([
      Type.Array(Type.Array(RoutePositionSchema, { minItems: 2, maxItems: 100 }), {
        minItems: 1,
        maxItems: 50
      }),
      Type.Null()
    ])
  },
  Strict
);
export const RunLogQuerySchema = Type.Object(
  {
    /** Includes cursors returned before the switch to run IDs. */
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    /** A shorter page, such as your profile's first few runs; 20 without it. */
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: RUN_LOG_PAGE_SIZE }))
  },
  { ...Strict, $id: 'RunLogQuery' }
);
/** Only the last run's ID may leave the server as a cursor, even for imported runs. */
const RunLogCursorSchema = Type.Union([UuidSchema, Type.Null()]);
export const RunLogResponseSchema = Type.Object(
  {
    data: Type.Array(RunLogItemSchema, { maxItems: RUN_LOG_PAGE_SIZE }),
    /** Pass back as `cursor` for the next page; null on the last one. */
    nextCursor: RunLogCursorSchema
  },
  { $id: 'RunLogResponse' }
);
/**
 * Someone's runs from their profile (M9 9.14). `visible` is false when their
 * profile is open to you but their runs aren't; `data` is then empty.
 */
export const ProfileRunsResponseSchema = Type.Object(
  {
    visible: Type.Boolean(),
    data: Type.Array(RunLogItemSchema, { maxItems: RUN_LOG_PAGE_SIZE }),
    nextCursor: RunLogCursorSchema
  },
  { $id: 'ProfileRunsResponse' }
);
export type ProfileRunsResponse = Static<typeof ProfileRunsResponseSchema>;
export type RunLogItem = Static<typeof RunLogItemSchema>;
export type RunLogResponse = Static<typeof RunLogResponseSchema>;
/** Lifecycle responses reuse the safe status projection; raw submitted points are never included. */
export const ActivityCreateResponseSchema = ActivityStatusResponseSchema;

/**
 * The answer to importing a run from a file (ADR-0020). The run then goes
 * through the same processing as a recorded one; read its status as usual.
 * `imported: false` means this exact file was imported before, and `id` is
 * that run.
 */
export const ActivityImportResponseSchema = Type.Object(
  {
    id: UuidSchema,
    status: ActivityStatusSchema,
    imported: Type.Boolean(),
    source: Type.Literal('file'),
    sourceDevice: Type.Optional(Type.String({ maxLength: 80 }))
  },
  { ...Strict, $id: 'ActivityImportResponse' }
);
export type ActivityImportResponse = Static<typeof ActivityImportResponseSchema>;
export const ActivityFinalizeResponseSchema = ActivityStatusResponseSchema;
export const ActivitySyncStatusResponseSchema = ActivityStatusResponseSchema;
export const ActivityChunkResponseSchema = Type.Null({ $id: 'ActivityChunkResponse' });
export const ActivityDeleteResponseSchema = Type.Null({ $id: 'ActivityDeleteResponse' });

/**
 * A source the runner connects and can disconnect (ADR-0020 decision 7):
 * never `phone` or `file`, so deleting "a source's runs" can't reach the
 * runs TURFR recorded or files added one by one.
 */
export const ConnectedRunSourceSchema = Type.Union(
  [
    Type.Literal('health_connect'),
    Type.Literal('apple_health'),
    Type.Literal('garmin'),
    Type.Literal('polar'),
    Type.Literal('coros'),
    Type.Literal('suunto'),
    Type.Literal('wahoo')
  ],
  { $id: 'ConnectedRunSource' }
);
export type ConnectedRunSource = Static<typeof ConnectedRunSourceSchema>;
export const ConnectedSourceParamsSchema = Type.Object(
  { source: ConnectedRunSourceSchema },
  { ...Strict, $id: 'ConnectedSourceParams' }
);
/** Deleting every run a source added, when the runner disconnects it and chooses to. */
export const SourceRunsDeleteResponseSchema = Type.Object(
  { source: ConnectedRunSourceSchema, deleted: Type.Integer({ minimum: 0 }) },
  { ...Strict, $id: 'SourceRunsDeleteResponse' }
);
export type SourceRunsDeleteResponse = Static<typeof SourceRunsDeleteResponseSchema>;

/** A watch brand whose cloud TURFR connects to (ADR-0020 phases 3 and 4). */
export const WearableProviderIdSchema = Type.Union(
  [
    Type.Literal('garmin'),
    Type.Literal('polar'),
    Type.Literal('coros'),
    Type.Literal('suunto'),
    Type.Literal('wahoo')
  ],
  { $id: 'WearableProviderId' }
);
export type WearableProviderId = Static<typeof WearableProviderIdSchema>;
export const WearableProviderParamsSchema = Type.Object(
  { provider: WearableProviderIdSchema },
  { ...Strict, $id: 'WearableProviderParams' }
);
/** One brand the runner can connect, or has. */
export const WearableConnectionSchema = Type.Object(
  {
    provider: WearableProviderIdSchema,
    connected: Type.Boolean(),
    /** False when the brand is connected but TURFR has stopped offering it. */
    available: Type.Boolean(),
    connectedAt: Type.Optional(Type.String({ format: 'date-time' })),
    lastSyncedAt: Type.Optional(Type.String({ format: 'date-time' })),
    /** The brand stopped taking TURFR's access (revoked or lapsed): connect again. */
    needsReconnect: Type.Optional(Type.Boolean())
  },
  { ...Strict, $id: 'WearableConnection' }
);
export type WearableConnection = Static<typeof WearableConnectionSchema>;
export const WearableConnectionListResponseSchema = Type.Object(
  { connections: Type.Array(WearableConnectionSchema, { maxItems: 10 }) },
  { ...Strict, $id: 'WearableConnectionListResponse' }
);
export type WearableConnectionListResponse = Static<typeof WearableConnectionListResponseSchema>;
/** Where to send the runner to sign in to the brand; the API brings them back to the app. */
export const WearableConnectResponseSchema = Type.Object(
  { authorizeUrl: Type.String({ format: 'uri', maxLength: 2048 }) },
  { ...Strict, $id: 'WearableConnectResponse' }
);
export type WearableConnectResponse = Static<typeof WearableConnectResponseSchema>;
/**
 * What the brand sends back after sign-in. Not strict: brands add their own
 * parameters. `error` is set when the runner said no.
 */
export const WearableCallbackQuerySchema = Type.Object(
  {
    code: Type.Optional(Type.String({ minLength: 1, maxLength: 2048 })),
    state: Type.Optional(Type.String({ minLength: 1, maxLength: 256 })),
    error: Type.Optional(Type.String({ maxLength: 256 }))
  },
  { $id: 'WearableCallbackQuery' }
);
export type WearableCallbackQuery = Static<typeof WearableCallbackQuerySchema>;
/**
 * The app finishing a sign-in with what the brand answered (the API's
 * callback passes it on to `runsphere://wearables/<brand>`). Only a sign-in
 * this runner started can finish.
 */
export const WearableFinishRequestSchema = Type.Object(
  {
    state: Type.String({ minLength: 1, maxLength: 256 }),
    code: Type.Optional(Type.String({ minLength: 1, maxLength: 2048 })),
    error: Type.Optional(Type.String({ maxLength: 256 }))
  },
  { ...Strict, $id: 'WearableFinishRequest' }
);
export type WearableFinishRequest = Static<typeof WearableFinishRequestSchema>;
/**
 * How sign-in ended: `taken` means that brand account is connected to another
 * TURFR account; `consent` that the runner must first accept the brand's own
 * data-sharing terms (Polar: at account.polar.com), then connect again.
 */
export const WearableFinishResponseSchema = Type.Object(
  {
    result: Type.Union([
      Type.Literal('connected'),
      Type.Literal('denied'),
      Type.Literal('taken'),
      Type.Literal('expired'),
      Type.Literal('consent'),
      Type.Literal('failed')
    ])
  },
  { ...Strict, $id: 'WearableFinishResponse' }
);
export type WearableFinishResponse = Static<typeof WearableFinishResponseSchema>;
/** Disconnecting keeps or deletes the runs the brand added: the runner's choice (decision 7). */
export const WearableDisconnectQuerySchema = Type.Object(
  { runs: Type.Union([Type.Literal('keep'), Type.Literal('delete')]) },
  { ...Strict, $id: 'WearableDisconnectQuery' }
);
export type WearableDisconnectQuery = Static<typeof WearableDisconnectQuerySchema>;
export const WearableDisconnectResponseSchema = Type.Object(
  { provider: WearableProviderIdSchema, deleted: Type.Integer({ minimum: 0 }) },
  { ...Strict, $id: 'WearableDisconnectResponse' }
);
export type WearableDisconnectResponse = Static<typeof WearableDisconnectResponseSchema>;

export type HealthResponse = Static<typeof HealthResponseSchema>;
export type StaffReviewItem = Static<typeof StaffReviewItemSchema>;
export type StaffReviewQueueResponse = Static<typeof StaffReviewQueueResponseSchema>;
export type QuestSummary = Static<typeof QuestSummarySchema>;
export type QuestDetail = Static<typeof QuestDetailSchema>;
export type StaffQuest = Static<typeof StaffQuestSchema>;
export type StaffQuestTimeLimitRequest = Static<typeof StaffQuestTimeLimitRequestSchema>;
export type WeeklyGoalRequest = Static<typeof WeeklyGoalRequestSchema>;
export type WeeklyGoalResponse = Static<typeof WeeklyGoalResponseSchema>;
export type QuestParams = Static<typeof QuestParamsSchema>;
export type RegisterRequest = Static<typeof RegisterRequestSchema>;
export type LoginRequest = Static<typeof LoginRequestSchema>;
export type GoogleSignInRequest = Static<typeof GoogleSignInRequestSchema>;
export type GoogleSignInNeedsDetails = Static<typeof GoogleSignInNeedsDetailsSchema>;
export type AppleSignInRequest = Static<typeof AppleSignInRequestSchema>;
export type AppleSignInNeedsDetails = Static<typeof AppleSignInNeedsDetailsSchema>;
export type RefreshRequest = Static<typeof RefreshRequestSchema>;
export type PrivacyZoneRequest = Static<typeof PrivacyZoneRequestSchema>;
export type PrivacyZoneResponse = Static<typeof PrivacyZoneResponseSchema>;
export type PrivacyZoneListResponse = Static<typeof PrivacyZoneListResponseSchema>;
export type QuestAcceptResponse = Static<typeof QuestAcceptResponseSchema>;
export type QuestMascot = Static<typeof QuestMascotSchema>;
export type QuestPictureParams = Static<typeof QuestPictureParamsSchema>;
export type StaffQuestMascotRequest = Static<typeof StaffQuestMascotRequestSchema>;
export type MyQuest = Static<typeof MyQuestSchema>;
export type MyQuestListResponse = Static<typeof MyQuestListResponseSchema>;
export type SafetyShareReceived = Static<typeof SafetyShareReceivedSchema>;
export type SafetyShareReceivedListResponse = Static<typeof SafetyShareReceivedListResponseSchema>;
export type VisibilityRequest = Static<typeof VisibilityRequestSchema>;
export type VisibilityResponse = Static<typeof VisibilityResponseSchema>;
export type SafetyContactRequest = Static<typeof SafetyContactRequestSchema>;
export type SafetyContactResponse = Static<typeof SafetyContactResponseSchema>;
export type SafetyInvitation = Static<typeof SafetyInvitationSchema>;
export type SafetyShareListResponse = Static<typeof SafetyShareListResponseSchema>;
export type SafetyInvitationListResponse = Static<typeof SafetyInvitationListResponseSchema>;
export type EmailVerificationCompleteRequest = Static<
  typeof EmailVerificationCompleteRequestSchema
>;
export type SafetyShareRequest = Static<typeof SafetyShareRequestSchema>;
export type SafetyShareResponse = Static<typeof SafetyShareResponseSchema>;
export type SafetyShareUpdateRequest = Static<typeof SafetyShareUpdateRequestSchema>;
export type SafetyShareUpdateResponse = Static<typeof SafetyShareUpdateResponseSchema>;
export type SafetyShareReadResponse = Static<typeof SafetyShareReadResponseSchema>;
export type AccountExportResponse = Static<typeof AccountExportResponseSchema>;
export type AccountDeletionRequest = Static<typeof AccountDeletionRequestSchema>;
export type AccountDeletionResponse = Static<typeof AccountDeletionResponseSchema>;
export type RunVerificationMethod = Static<typeof RunVerificationMethodSchema>;
export type RunVerificationPayload = Static<typeof RunVerificationSchema>;
export type RunMode = Static<typeof RunModeSchema>;
export type ActivityCreateRequest = Static<typeof ActivityCreateRequestSchema>;
export type ActivityCreateHeaders = Static<typeof ActivityCreateHeadersSchema>;
export type ActivityAuthorizationHeaders = Static<typeof ActivityAuthorizationHeadersSchema>;
export type ActivityChunkRequest = Static<typeof ActivityChunkRequestSchema>;
export type ActivityChunkHeaders = Static<typeof ActivityChunkHeadersSchema>;
export type ActivityFinalizeRequest = Static<typeof ActivityFinalizeRequestSchema>;
export type ActivitySyncQuery = Static<typeof ActivitySyncQuerySchema>;
export type ActivityLifecycleStatus = Static<typeof ActivityStatusSchema>;
export type ActivityStatusResponse = Static<typeof ActivityStatusResponseSchema>;
export type ActivityDetailResponse = Static<typeof ActivityDetailResponseSchema>;

export * from './social.js';
export * from './account-lifecycle.js';
export * from './achievement.js';
export * from './notifications.js';
export * from './progression.js';
export * from './challenge.js';
export * from './club.js';
export * from './global-board.js';
export * from './moderation.js';
export * from './competition.js';
export * from './legal.js';
export * from './campaign.js';
export * from './territory.js';
export * from './territory-claim.js';
export * from './territory-leaderboard.js';
export * from './route-suggestion.js';
export * from './quest-recommendation.js';
export * from './social-identity.js';
export * from './run-metrics.js';
