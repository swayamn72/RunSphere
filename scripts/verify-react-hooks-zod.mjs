import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rootRequire = createRequire(path.join(repositoryRoot, 'package.json'));
const hooksManifestPath = rootRequire.resolve('eslint-plugin-react-hooks/package.json');
const hooksRequire = createRequire(hooksManifestPath);
const hooksManifest = hooksRequire('./package.json');
const zodManifest = hooksRequire('zod/package.json');
const zodValidationError = hooksRequire('zod-validation-error');

assert.equal(hooksManifest.version, '7.0.1', 'the tested React Hooks plugin must resolve');
assert.equal(
  zodManifest.version,
  '4.6.6',
  'the parent-scoped React Hooks Zod security override must resolve'
);
assert.ok(zodValidationError, 'the React Hooks Zod validation helper must load with Zod 4');

const eslint = new ESLint({
  cwd: repositoryRoot,
  overrideConfigFile: path.join(repositoryRoot, 'eslint.config.mjs')
});
const validResults = await eslint.lintText(
  "import { useState } from 'react';\nexport function ValidComponent() { const [value] = useState(0); return value; }\n",
  { filePath: 'dependency-security-fixtures/valid.ts' }
);
const invalidResults = await eslint.lintText(
  "import { useState } from 'react';\nexport function invalidHookLocation() { const [value] = useState(0); return value; }\n",
  { filePath: 'dependency-security-fixtures/invalid.ts' }
);

assert.equal(validResults[0].errorCount, 0, 'a valid Hooks component must lint cleanly');
assert.ok(
  invalidResults[0].messages.some((message) => message.ruleId === 'react-hooks/rules-of-hooks'),
  'an invalid Hooks call must be rejected by react-hooks/rules-of-hooks'
);

console.log(
  `Verified eslint-plugin-react-hooks ${hooksManifest.version} resolves Zod ${zodManifest.version}, loads zod-validation-error, and rejects an invalid Hook call.`
);
