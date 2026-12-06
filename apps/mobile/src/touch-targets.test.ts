import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { MIN_TOUCH, slopFor, TEXT_TAP_SLOP } from './components/touch';

/**
 * Fitts's law (docs/plans/motion-and-feel.md, tip 8): every Pressable either
 * has a style, which is where its size is set, or a hitSlop that grows it to
 * 48 dp. A bare Pressable around a line of text is about 20 dp tall and easy
 * to miss with a thumb, which is the mistake this catches.
 */
const SRC = join(__dirname);

const tsxFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return tsxFiles(path);
    return path.endsWith('.tsx') && !path.includes('.test.') ? [path] : [];
  });

const barePressables = (path: string): string[] => {
  const source = ts.createSourceFile(
    path,
    readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.tagName.getText(source) === 'Pressable'
    ) {
      const names = node.attributes.properties.flatMap((attribute) =>
        ts.isJsxAttribute(attribute) ? [attribute.name.getText(source)] : []
      );
      if (!names.includes('style') && !names.includes('hitSlop')) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
        found.push(`${relative(SRC, path)}:${line + 1}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

describe('touch targets', () => {
  it('gives every Pressable a style or a hitSlop', () => {
    const bare = tsxFiles(SRC).flatMap(barePressables);
    expect(bare, 'Add hitSlop={TEXT_TAP_SLOP} (components/touch) or a style').toEqual([]);
  });

  it('grows a 40 dp control and a line of text to at least 48 dp', () => {
    expect(40 + 2 * slopFor(40)).toBeGreaterThanOrEqual(MIN_TOUCH);
    expect(slopFor(56)).toBe(0);
    expect(20 + TEXT_TAP_SLOP.top + TEXT_TAP_SLOP.bottom).toBeGreaterThanOrEqual(MIN_TOUCH);
  });
});
