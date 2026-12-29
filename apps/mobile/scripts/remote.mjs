// Runs the app against the deployed API instead of the one on this machine.
// iOS uses this by default; Android and `expo start` stay on the local setup.
//
//   pnpm --filter @runsphere/mobile remote:check   verify settings and the API
//   pnpm --filter @runsphere/mobile ios            build, install and run on iOS
//   pnpm --filter @runsphere/mobile ios:release    the same, as a Release build
//   pnpm --filter @runsphere/mobile start:ios      Metro for an installed dev build
//
// Settings come from `.env.remote` (untracked; copy `.env.remote.example`).
// Shell variables win over the file. Rules live in `src/remote-env-model.ts`.
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { buildRemoteEnv } from '../src/remote-env-model.ts';

const { process, console, fetch, AbortSignal } = globalThis;
const COMMANDS = {
  check: undefined,
  start: ['expo', 'start', '--dev-client', '--clear'],
  ios: ['expo', 'run:ios'],
  release: ['expo', 'run:ios', '--configuration', 'Release']
};

const fail = (lines) => {
  console.error(['', ...lines.map((line) => `✖ ${line}`), ''].join('\n'));
  process.exit(1);
};

const mode = process.argv[2] ?? 'check';
if (!(mode in COMMANDS)) fail([`Unknown mode "${mode}". Use check, start, ios or release.`]);

const root = fileURLToPath(new URL('..', import.meta.url));
const file = await readFile(new URL('../.env.remote', import.meta.url), 'utf8').catch(() => '');
const shell = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => key.startsWith('EXPO_PUBLIC_'))
);
const { env, apiBaseUrl, problems } = buildRemoteEnv({ ...parseEnv(file), ...shell });
if (problems.length)
  fail([...problems, ...(file ? [] : ['No apps/mobile/.env.remote. Copy .env.remote.example.'])]);

// Better to stop here than to open an app that fails on every screen.
for (const [path, expected] of [
  ['/health', 'ok'],
  ['/ready', 'ready']
]) {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    signal: AbortSignal.timeout(15_000)
  }).catch((error) => fail([`${apiBaseUrl}${path} did not answer (${error.name}).`]));
  const body = await response.json().catch(() => undefined);
  if (!response.ok || body?.status !== expected || body?.service !== 'api')
    fail([`${apiBaseUrl}${path} answered ${response.status}, not a ready TURFR API.`]);
}

console.log(`✔ ${apiBaseUrl} is up and ready.`);
console.log('  This is the deployed backend: accounts, runs and claims you create are real.');

const command = COMMANDS[mode];
if (command) {
  // A Metro that is already running was started with other settings, and the app
  // would load its bundle: a "live" run that silently talks to the local server.
  const metro = await fetch('http://127.0.0.1:8081/status', { signal: AbortSignal.timeout(2_000) })
    .then((response) => response.text())
    .catch(() => '');
  if (metro.includes('packager-status:running'))
    fail(['Metro is already running on port 8081. Stop it, then run this again.']);

  const child = spawn('pnpm', ['exec', ...command, ...process.argv.slice(3)], {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: 'inherit'
  });
  child.on('exit', (code) => process.exit(code ?? 1));
}
