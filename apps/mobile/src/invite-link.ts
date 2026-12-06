/**
 * Friend invite links (ADR-0014, SI.3): `runsphere://invite/<token>`. The
 * token is the server's; the app only reads it out of the link and hands it
 * back, so anything that isn't exactly this shape is ignored.
 */
export const inviteTokenFromUrl = (url: string | null | undefined): string | undefined =>
  /^runsphere:\/\/invite\/([A-Za-z0-9_-]{20,64})\/?$/.exec(url?.trim() ?? '')?.[1];

/**
 * Whether the invite sheet may take the screen. It replaces the whole app, so
 * opening it during a run unmounted the run screen, its location stream and
 * heartbeat, while the run stayed live: a gap in the route. A link opened
 * mid-run waits until the run is finished or set aside.
 */
export const showInviteSheet = (state: {
  pendingInvite: string | undefined;
  signedIn: boolean;
  onboardingComplete: boolean;
  recordingRun: boolean;
}): boolean =>
  Boolean(state.pendingInvite) && state.signedIn && state.onboardingComplete && !state.recordingRun;
