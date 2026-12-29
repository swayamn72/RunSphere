import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * The app may only take types from `@runsphere/contracts`. A value import
 * pulls TypeBox into the phone's bundle, and TypeBox's `Object` export breaks
 * `Object.defineProperty` there: the app stops at startup, while every unit
 * test still passes under Node (found on the emulator, ADR-0020 step 4c).
 * `@runsphere/domain` is loaded by the app too, so it is held to the same rule.
 */
const ROOTS = [
  join(__dirname),
  join(__dirname, '..', 'App.tsx'),
  join(__dirname, '..', '..', '..', 'packages', 'domain', 'src')
];

const sourceFiles = (path: string): string[] =>
  statSync(path).isDirectory()
    ? readdirSync(path).flatMap((name) => sourceFiles(join(path, name)))
    : /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path)
      ? [path]
      : [];

const valueImports = (file: string): string[] => {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
  const found: string[] = [];
  for (const statement of source.statements) {
    if (
      (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
      statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text === '@runsphere/contracts'
    ) {
      if (ts.isImportDeclaration(statement)) {
        const clause = statement.importClause;
        if (!clause || clause.isTypeOnly) continue;
        const bindings = clause.namedBindings;
        const onlyTypes =
          !clause.name &&
          bindings !== undefined &&
          ts.isNamedImports(bindings) &&
          bindings.elements.every((element) => element.isTypeOnly);
        if (!onlyTypes) found.push(statement.getText(source).replace(/\s+/g, ' '));
      } else if (!statement.isTypeOnly) {
        found.push(statement.getText(source).replace(/\s+/g, ' '));
      }
    }
  }
  return found;
};

describe('what the app takes from @runsphere/contracts', () => {
  it('takes types only, so TypeBox never reaches the phone', () => {
    const offenders = ROOTS.flatMap(sourceFiles).flatMap((file) =>
      valueImports(file).map((text) => `${relative(join(__dirname, '..'), file)}: ${text}`)
    );
    expect(offenders).toEqual([]);
  });
});
