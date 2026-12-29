import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { expect, it } from 'vitest';

it('loads Checkout runtime imports before initializing routes in source-order previews', () => {
  // Vite's dev server can rewrite React's CommonJS exports into non-hoisted
  // bindings. A production bundle can hide a lazy() call before that import.
  const app = ts.createSourceFile('App.tsx', readFileSync('src/App.tsx', 'utf8'), ts.ScriptTarget.Latest);
  const statements = [...app.statements];
  const firstInitializer = statements.findIndex(ts.isVariableStatement);
  expect(firstInitializer).toBeGreaterThan(0);
  const lateImports = statements.slice(firstInitializer).filter(ts.isImportDeclaration)
    .filter(node => !node.importClause?.isTypeOnly);
  expect(lateImports.map(node => node.moduleSpecifier.getText(app))).toEqual([]);
});
