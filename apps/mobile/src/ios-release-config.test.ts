import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import config, { releaseApiProblem, releaseSignInProblem } from '../app.config';

/**
 * What an App Store build needs from the config and the committed native
 * project. Each of these failed silently before: the app built, ran in the
 * simulator and passed every other test.
 */
const nativeFile = (path: string) => readFileSync(resolve(__dirname, '../ios', path), 'utf8');

describe('the committed iOS project', () => {
  const plist = nativeFile('TURFR/Info.plist');

  it('adopts the scene life cycle, without which iOS 27 kills the app at launch', () => {
    expect(plist).toContain('<key>UIApplicationSceneManifest</key>');
    expect(plist).toContain('EXExpoAppSceneDelegate');
    expect(nativeFile('TURFR/AppDelegate.swift')).toContain('ExpoReactNativeFactoryProvider');
  });

  it.each([
    'NSLocationWhenInUseUsageDescription',
    'NSFaceIDUsageDescription',
    'NSPhotoLibraryAddUsageDescription'
  ])('explains %s', (key) => {
    expect(plist).toContain(`<key>${key}</key>`);
  });

  it('keeps recording with the screen locked', () => {
    expect(plist).toMatch(/<key>UIBackgroundModes<\/key>[\s\S]*?<string>location<\/string>/);
  });

  it('declares what it collects, matching the config', () => {
    const manifest = nativeFile('TURFR/PrivacyInfo.xcprivacy');
    const types = (
      config.ios!.privacyManifests!.NSPrivacyCollectedDataTypes as {
        NSPrivacyCollectedDataType: string;
        NSPrivacyCollectedDataTypeTracking: boolean;
      }[]
    ).map((entry) => {
      expect(entry.NSPrivacyCollectedDataTypeTracking).toBe(false);
      return entry.NSPrivacyCollectedDataType;
    });

    expect(types).toContain('NSPrivacyCollectedDataTypePreciseLocation');
    expect(types).toContain('NSPrivacyCollectedDataTypeHealth');
    for (const type of types) expect(manifest).toContain(`<string>${type}</string>`);
  });
});

describe('Sign in with Apple (ADR-0032)', () => {
  it('has its entitlement in the config and the committed project', () => {
    expect(config.ios!.usesAppleSignIn).toBe(true);
    expect(nativeFile('TURFR/TURFR.entitlements')).toMatch(
      /<key>com\.apple\.developer\.applesignin<\/key>\s*<array>\s*<string>Default<\/string>/
    );
  });

  it('stops an iPhone release that offers Google without Apple', () => {
    const google = { EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: 'id.apps.googleusercontent.com' };
    const release = { CONFIGURATION: 'Release', ...google };
    expect(releaseSignInProblem(release)).toContain('EXPO_PUBLIC_APPLE_SIGN_IN');
    expect(
      releaseSignInProblem({
        EAS_BUILD_PLATFORM: 'ios',
        EAS_BUILD_PROFILE: 'production',
        ...google
      })
    ).toContain('EXPO_PUBLIC_APPLE_SIGN_IN');
    expect(releaseSignInProblem({ ...release, EXPO_PUBLIC_APPLE_SIGN_IN: 'true' })).toBeUndefined();
    expect(releaseSignInProblem({ CONFIGURATION: 'Release' })).toBeUndefined();
    expect(releaseSignInProblem({ CONFIGURATION: 'Debug', ...google })).toBeUndefined();
  });
});

describe('the API address of a release build', () => {
  const release = (url?: string) =>
    releaseApiProblem({ CONFIGURATION: 'Release', EXPO_PUBLIC_API_BASE_URL: url });

  it('accepts a public HTTPS server', () => {
    expect(release('https://api.example.in')).toBeUndefined();
  });

  it.each([
    undefined,
    '',
    'http://localhost:3001',
    'https://localhost:3001',
    'http://api.example.in',
    'https://192.168.1.4:3001',
    'https://10.0.2.2',
    'https://my-mac.local'
  ])('refuses %j', (url) => {
    expect(release(url)).toContain('public HTTPS');
  });

  it('checks the production build on EAS too', () => {
    expect(releaseApiProblem({ EAS_BUILD: 'true', EAS_BUILD_PROFILE: 'production' })).toContain(
      'public HTTPS'
    );
  });

  it('leaves development builds alone', () => {
    const url = 'http://localhost:3001';
    expect(
      releaseApiProblem({ CONFIGURATION: 'Debug', EXPO_PUBLIC_API_BASE_URL: url })
    ).toBeUndefined();
    expect(releaseApiProblem({ EXPO_PUBLIC_API_BASE_URL: url })).toBeUndefined();
  });
});
