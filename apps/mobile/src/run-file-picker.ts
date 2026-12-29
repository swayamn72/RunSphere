import type { PickRunFile } from './screens/run-import-model';

/**
 * Off everywhere but a native build (`run-file-picker.native.ts`): tests and
 * web have no document picker, so picking always comes back cancelled.
 */
export const pickRunFile: PickRunFile = async () => 'canceled';
