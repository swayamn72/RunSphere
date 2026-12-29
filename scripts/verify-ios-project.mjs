import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';

// Expo allocates fresh object IDs for these three objects on every prebuild.
// Match each definition once, then replace references consistently. Everything
// else, including file paths, build phases and script contents, must still match.
const project = 'apps/mobile/ios/TURFR.xcodeproj/project.pbxproj';
const canonical = (text) => {
  const definitions = [
    ...text.matchAll(
      /^\s*([A-F0-9]{24}) \/\* (PrivacyInfo\.xcprivacy(?: in Resources)?|\[Expo Dev Launcher\] Strip Local Network Keys for Release) \*\/ = \{/gm
    )
  ];
  const objects = new Map(definitions.map(([, id, name]) => [id, name]));
  assert.equal(definitions.length, 3);
  assert.equal(objects.size, 3);
  assert.equal(new Set(objects.values()).size, 3);
  return text
    .replaceAll('\r\n', '\n')
    .replace(/\b[A-F0-9]{24}\b/g, (id) => (objects.has(id) ? 'GENERATED-' + objects.get(id) : id));
};

const committed = execFileSync('git', ['show', 'HEAD:' + project], { encoding: 'utf8' });
assert.equal(
  canonical(readFileSync(project, 'utf8')),
  canonical(committed),
  'Generated Xcode project differs from the committed project'
);
