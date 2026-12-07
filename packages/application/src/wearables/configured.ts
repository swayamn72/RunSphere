import { polarCredentialsFrom, polarProvider } from './polar.js';
import { wearableSetupFrom, type WearableProvider, type WearableSetup } from './providers.js';
import { wahooCredentialsFrom, wahooProvider } from './wahoo.js';

/**
 * The brands whose settings are present, and the setup built from them. The
 * API and the worker both read it, so both need the same environment:
 * `WEARABLE_TOKEN_KEY`, `APP_BASE_URL` and each brand's client settings.
 */
export const configuredWearableProviders = (environment: NodeJS.ProcessEnv): WearableProvider[] => {
  const polar = polarCredentialsFrom(environment);
  const wahoo = wahooCredentialsFrom(environment);
  return [...(polar ? [polarProvider(polar)] : []), ...(wahoo ? [wahooProvider(wahoo)] : [])];
};

export const configuredWearableSetup = (
  environment: NodeJS.ProcessEnv = process.env
): WearableSetup | undefined =>
  wearableSetupFrom(environment, configuredWearableProviders(environment));
