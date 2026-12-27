import { requireOptionalNativeModule } from 'expo';
import { appleHealthSource, type AppleHealthModule } from './apple-health-model';

/**
 * On iPhone the phone's own store of runs is Apple Health (ADR-0020). It keeps
 * the name the rest of the app imports; Android gets `health-connect.native.ts`.
 */
export const healthConnect = appleHealthSource(
  requireOptionalNativeModule<AppleHealthModule>('TurfrHealth')
);
