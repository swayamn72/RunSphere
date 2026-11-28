// Runs the app against the deployed API instead of the one on this machine.
//
//   pnpm --filter @runsphere/mobile remote:check   verify settings and the API
//   pnpm --filter @runsphere/mobile start:remote   Metro for an installed dev build
//   pnpm --filter @runsphere/mobile ios:remote     build, install and run on iOS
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
  ios: ['expo', 'run:ios']
};

const fail = (lines) => {
  console.error(['', ...lines.map((line) => `✖ ${line}`), ''].join('\n'));
  process.exit(1);
};

const mode = process.argv[2] ?? 'check';
if (!(mode in COMMANDS)) fail([`Unknown mode "${mode}". Use check, start or ios.`]);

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
  const child = spawn('pnpm', ['exec', ...command, ...process.argv.slice(3)], {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: 'inherit'
  });
  child.on('exit', (code) => process.exit(code ?? 1));
}
