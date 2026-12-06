import { getDocumentAsync } from 'expo-document-picker';
import { File } from 'expo-file-system';
import type { PickRunFile } from './screens/run-import-model';

/**
 * The system file picker, for adding a run from a GPX, TCX or FIT file
 * (ADR-0020). Any type is offered: Android has no registered type for these
 * files, so a filter would hide them; `runFileProblem` checks the name after.
 * The picker copies the file into the app's cache, which `discard` removes
 * once it has been sent. The file's contents never go to logs.
 */
export const pickRunFile: PickRunFile = async () => {
  const result = await getDocumentAsync({
    type: '*/*',
    copyToCacheDirectory: true,
    multiple: false
  });
  const asset = result.canceled ? undefined : result.assets[0];
  if (!asset) return 'canceled';
  const file = new File(asset.uri);
  return {
    name: asset.name,
    ...(asset.size === undefined ? {} : { size: asset.size }),
    read: () => file.arrayBuffer(),
    discard: () => {
      try {
        if (file.exists) file.delete();
      } catch {
        // The cache is cleared by the system anyway; a leftover copy is harmless.
      }
    }
  };
};
