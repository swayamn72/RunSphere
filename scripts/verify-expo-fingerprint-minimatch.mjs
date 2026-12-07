import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mobileRequire = createRequire(path.join(repositoryRoot, 'apps/mobile/package.json'));
const expoManifestPath = mobileRequire.resolve('expo/package.json');
const expoRequire = createRequire(expoManifestPath);
const fingerprintManifestPath = expoRequire.resolve('@expo/fingerprint/package.json');
const fingerprintRequire = createRequire(fingerprintManifestPath);
const fingerprintManifest = fingerprintRequire('./package.json');
const minimatchManifest = fingerprintRequire('minimatch/package.json');
const pathUtils = fingerprintRequire(path.join(path.dirname(fingerprintManifestPath), 'build/utils/Path.js'));

assert.equal(
  fingerprintManifest.version,
  '0.20.17',
  'Expo SDK 57.0.34 must retain the tested fingerprint implementation',
);
assert.equal(
  minimatchManifest.version,
  '11.0.10',
  'the parent-scoped fingerprint minimatch security override must resolve',
);

const fixtures = [
  {
    name: 'strips monorepo parent paths before node_modules matching',
    ignorePaths: ['**/node_modules/**'],
    filePath: '../node_modules/@scope/package/index.js',
    expected: true,
  },
  {
    name: 'matches a POSIX build directory',
    ignorePaths: ['**/build/**'],
    filePath: 'android/build/generated/app.js',
    expected: true,
  },
  {
    name: 'retains a negated iOS path',
    ignorePaths: ['ios/**', '!ios/keep/**'],
    filePath: 'ios/keep/AppDelegate.m',
    expected: false,
  },
  {
    name: 'ignores a non-negated iOS path',
    ignorePaths: ['ios/**', '!ios/keep/**'],
    filePath: 'ios/TURFR/AppDelegate.swift',
    expected: true,
  },
  {
    name: 'retains a negated Android source path',
    ignorePaths: ['android/**', '!android/app/src/**'],
    filePath: 'android/app/src/main/AndroidManifest.xml',
    expected: false,
  },
  {
    name: 'matches a Windows node_modules path after Expo normalizes it to POSIX',
    ignorePaths: ['**/node_modules/**'],
    filePath: 'packages/ui/node_modules/dependency/index.js',
    expected: true,
  },
  {
    name: 'matches a Windows Android build path after Expo normalizes it to POSIX',
    ignorePaths: ['**/build/**'],
    filePath: 'android/build/generated/app.js',
    expected: true,
  },
];

for (const fixture of fixtures) {
  assert.equal(
    pathUtils.isIgnoredPath(fixture.filePath, fixture.ignorePaths),
    fixture.expected,
    fixture.name,
  );
}

console.log(
  `Verified @expo/fingerprint ${fingerprintManifest.version} ignore parity with minimatch ${minimatchManifest.version}.`,
);
