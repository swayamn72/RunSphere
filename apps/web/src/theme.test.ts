import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const source = fileURLToPath(new URL('.', import.meta.url));
const files = (directory: string): string[] =>
  readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });

describe('site colours', () => {
  it('come from @runsphere/ui, never a hex literal', () => {
    const offenders = files(source).filter(
      (path) =>
        /\.(astro|css|ts)$/.test(path) &&
        /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})(?![-\w])/i.test(readFileSync(path, 'utf8'))
    );
    expect(offenders).toEqual([]);
  });
});
