import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createDatabase,
  defaultDatabaseUrl,
  migrate,
  postgisIntegrationEnabled,
  requirePostgisInCi
} from '@runsphere/db';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * PostgreSQL reads every SQL statement the API and worker send, without
 * running any (`PREPARE`). Unit tests use a fake database that accepts
 * anything, so starting a challenge, a club challenge or a competition shipped
 * as SQL PostgreSQL refuses (`date + $4`), and every one answered 500.
 */
const enabled = postgisIntegrationEnabled();
const describePostgis = enabled ? describe : describe.skip;
const db = createDatabase(defaultDatabaseUrl(process.env));
const root = fileURLToPath(new URL('../../../', import.meta.url));

/** Text built at run time that the reader below can't follow. */
const BUILT_AT_RUN_TIME = new Map([['SHARING_KIND_LIST', "'social_suspension'"]]);

const sources = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.ts$/.test(path) && !/\.(test|d)\.ts$/.test(path) ? [path] : [];
  });

/** Every `.query(...)` text, with `${}` filled in from constants and one-line helpers. */
const statements = (): { at: string; sql: string }[] => {
  const files = ['services/api/src', 'services/worker/src', 'packages/application/src']
    .flatMap((directory) => sources(join(root, directory)))
    .map((path) =>
      ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
    );

  const constants = new Map<string, { file: string; value: ts.Expression }[]>();
  const collect = (file: ts.SourceFile) => {
    const visit = (node: ts.Node): void => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer)
        constants.set(node.name.text, [
          ...(constants.get(node.name.text) ?? []),
          { file: file.fileName, value: node.initializer }
        ]);
      ts.forEachChild(node, visit);
    };
    visit(file);
  };
  files.forEach(collect);

  const textOf = (
    node: ts.Expression,
    file: string,
    scope: ReadonlyMap<string, string>,
    depth = 0
  ): string | undefined => {
    if (depth > 12) return undefined;
    const read = (next: ts.Expression, inner = scope) => textOf(next, file, inner, depth + 1);
    const constant = (name: string) => {
      const found = constants.get(name);
      return (found?.find((entry) => entry.file === file) ?? found?.[0])?.value;
    };
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return read(node.expression);
    if (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) return node.text;
    if (node.kind === ts.SyntaxKind.TrueKeyword) return 'true';
    if (node.kind === ts.SyntaxKind.FalseKeyword) return 'false';
    if (ts.isConditionalExpression(node)) return read(node.whenTrue) ?? read(node.whenFalse);
    if (ts.isTemplateExpression(node)) {
      let text = node.head.text;
      for (const span of node.templateSpans) {
        const value = read(span.expression);
        if (value === undefined) return undefined;
        text += value + span.literal.text;
      }
      return text;
    }
    if (ts.isIdentifier(node)) {
      const known = scope.get(node.text) ?? BUILT_AT_RUN_TIME.get(node.text);
      const value = known === undefined ? constant(node.text) : undefined;
      return known ?? (value && read(value, new Map()));
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const helper = constant(node.expression.text);
      if (!helper || !ts.isArrowFunction(helper) || ts.isBlock(helper.body)) return undefined;
      const inner = new Map<string, string>();
      helper.parameters.forEach((parameter, index) => {
        const argument = node.arguments[index] ?? parameter.initializer;
        const value = argument && read(argument);
        if (value !== undefined) inner.set(parameter.name.getText(), value);
      });
      return read(helper.body, inner);
    }
    return undefined;
  };

  return files.flatMap((file) => {
    const found: { at: string; sql: string }[] = [];
    const visit = (node: ts.Node): void => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'query' &&
        node.arguments[0]
      ) {
        const sql = textOf(node.arguments[0], file.fileName, new Map());
        const line = file.getLineAndCharacterOfPosition(node.arguments[0].getStart()).line + 1;
        if (sql && /^\s*(--.*\n\s*)*(SELECT|INSERT|UPDATE|DELETE|WITH)\b/i.test(sql))
          found.push({ at: `${relative(root, file.fileName)}:${line}`, sql });
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    return found;
  });
};

beforeAll(async () => {
  if (enabled) await migrate(db);
}, 120_000);

afterAll(async () => {
  await db.end();
});

describePostgis('every SQL statement', () => {
  it('is one PostgreSQL accepts', async () => {
    const all = statements();
    // If the reader above stops finding them, this must fail, not pass on none.
    expect(all.length).toBeGreaterThan(650);

    const refused: string[] = [];
    const client = await db.connect();
    try {
      for (const { at, sql } of all)
        try {
          await client.query(`PREPARE statement_check AS ${sql}`);
          await client.query('DEALLOCATE statement_check');
        } catch (error) {
          refused.push(`${at} ${(error as Error).message}`);
        }
    } finally {
      client.release();
    }
    expect(refused).toEqual([]);
  }, 60_000);
});

describe('PostGIS gate', () => {
  it('is open in CI', () => requirePostgisInCi());
});
