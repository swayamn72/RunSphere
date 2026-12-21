import { SessionEndedError } from './api.js';
import type { Runner } from './area-types.js';

/** What the shell shows about the work in flight. */
export interface RunSurface {
  setBusy: (busy: boolean) => void;
  setNotice: (notice: string | undefined) => void;
  /** A refused action. It stays until the next action, or until staff move on. */
  setActionError: (error: string | undefined) => void;
  /** A list that did not load. The next load clears it. */
  setLoadError: (error: string | undefined) => void;
  onSessionEnded: (message: string) => void;
}

/**
 * The one place work is wrapped. Work with a success message is an action;
 * without one it is a load.
 *
 * The two keep separate errors because a load usually follows an action: when
 * the server answers "that report is already resolved", the queue is read
 * again at once, and that read used to wipe the refusal before anyone saw it.
 */
export const createRunner = (surface: RunSurface) => {
  // Replaced when the area changes, so an answer for the area just left can
  // neither complain on the next one nor end its loading state.
  let scope = { pending: 0 };
  let session = {};

  const clear = () => {
    scope = { pending: 0 };
    surface.setBusy(false);
    surface.setNotice(undefined);
    surface.setActionError(undefined);
    surface.setLoadError(undefined);
  };

  const run: Runner = async (work, success) => {
    const startedScope = scope;
    const startedSession = session;
    const isAction = success !== undefined;
    startedScope.pending += 1;
    surface.setBusy(true);
    if (isAction) {
      surface.setNotice(undefined);
      surface.setActionError(undefined);
    } else surface.setLoadError(undefined);
    // Whoever signed out must not see the answer. Whoever only changed area
    // must still learn how their action went, but not that an old list failed.
    const stillWanted = () => session === startedSession && (isAction || scope === startedScope);
    try {
      await work();
      if (isAction && stillWanted()) surface.setNotice(success);
      return true;
    } catch (reason) {
      if (session !== startedSession) return false;
      if (reason instanceof SessionEndedError) surface.onSessionEnded(reason.message);
      else if (stillWanted()) {
        // The server's message is the useful one: a role refusal, a rule that
        // does not allow something, a state that has moved on.
        const message = reason instanceof Error ? reason.message : 'That did not work';
        if (isAction) surface.setActionError(message);
        else surface.setLoadError(message);
      }
      return false;
    } finally {
      startedScope.pending -= 1;
      if (scope === startedScope) surface.setBusy(startedScope.pending > 0);
    }
  };

  return {
    run,
    enterArea: clear,
    endSession: () => {
      session = {};
      clear();
    }
  };
};
