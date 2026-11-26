// Layer-boundary checker working on RESOLVED imports (TypeScript module resolution incl. paths
// aliases), not folder-name greps. Layers: adapters -> application -> domain; composition files
// may import everything; nothing but composition may import composition.
import { builtinModules } from 'node:module';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';

const COMPOSITION = new Set(['src/app.ts', 'src/server.ts', 'src/config.ts', 'src/lifecycle.ts']);

export function layerOf(rel) {
  const p = rel.split(sep).join('/');
  if (COMPOSITION.has(p)) return 'composition';
  if (p.startsWith('src/domain/')) return 'domain';
  if (p.startsWith('src/application/')) return 'application';
  if (p.startsWith('src/adapters/')) return 'adapters';
  return 'other';
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.ts$/.test(name) && !name.endsWith('.d.ts')) out.push(full);
  }
  return out;
}

function importsOf(sourceFile) {
  const found = [];
  const add = (spec, kind, node) =>
    found.push({
      spec,
      kind,
      line: sourceFile.getLineAndCharacterOfPosition(node.getStart()).line + 1,
    });
  const visit = (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const typeOnly = node.importClause?.isTypeOnly === true;
      add(node.moduleSpecifier.text, typeOnly ? 'import type' : 'import', node);
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      add(node.moduleSpecifier.text, node.exportClause ? 're-export' : 'export *', node);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteral(node.moduleReference.expression)
    ) {
      add(node.moduleReference.expression.text, 'import =', node);
    } else if (ts.isCallExpression(node)) {
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
      const isDynamic = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      if (isRequire || isDynamic) {
        const arg = node.arguments[0];
        add(
          arg && ts.isStringLiteralLike(arg) ? arg.text : '<non-literal>',
          isRequire ? 'require()' : 'dynamic import()',
          node,
        );
      }
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      add(node.argument.literal.text, 'import("...") type', node);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

const ENVIRONMENT_GLOBALS = new Set(['process', 'globalThis', 'global']);

/** True when the identifier only names a property (`o.process`, `{ process: 1 }`), not a reference. */
function isPropertyName(node) {
  const parent = node.parent;
  return (
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isQualifiedName(parent) && parent.right === node) ||
    ((ts.isPropertyAssignment(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isMethodDeclaration(parent)) &&
      parent.name === node)
  );
}

/** The name being declared (`declare const process`) is not a read of the global. */
function isAmbientDeclarationName(node) {
  const parent = node.parent;
  return (
    (ts.isVariableDeclaration(parent) ||
      ts.isFunctionDeclaration(parent) ||
      ts.isModuleDeclaration(parent) ||
      ts.isClassDeclaration(parent) ||
      ts.isEnumDeclaration(parent)) &&
    parent.name === node &&
    (parent.flags & ts.NodeFlags.Ambient) !== 0
  );
}

/**
 * A name bound by the file itself (parameter, local, catch, destructured) is not the ambient
 * global. A TypeScript ambient declaration (`declare const process`, `declare global`, ...) is
 * compile-time only: it supplies no runtime value, so it does not count as a binding.
 */
function isLexicallyBound(checker, node) {
  const symbol = ts.isShorthandPropertyAssignment(node.parent)
    ? checker.getShorthandAssignmentValueSymbol(node.parent)
    : checker.getSymbolAtLocation(node);
  return (
    symbol?.declarations?.some(
      (declaration) =>
        !declaration.getSourceFile().isDeclarationFile &&
        (declaration.flags & ts.NodeFlags.Ambient) === 0,
    ) === true
  );
}

/**
 * Any ambient reference to process, globalThis or global is forbidden in the domain, which also
 * covers `globalThis.process.env`, `process['env']` and `const { env } = process`. References to
 * a name the file binds itself (for example a parameter called process) are not ambient.
 */
function processUse(sourceFile, checker) {
  const hits = new Set();
  const visit = (node) => {
    if (
      ts.isIdentifier(node) &&
      ENVIRONMENT_GLOBALS.has(node.text) &&
      !isPropertyName(node) &&
      !isAmbientDeclarationName(node) &&
      !isLexicallyBound(checker, node)
    ) {
      hits.add(sourceFile.getLineAndCharacterOfPosition(node.getStart()).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return [...hits];
}

function allowedTargets(from) {
  switch (from) {
    case 'domain':
      return ['domain'];
    case 'application':
      return ['application', 'domain'];
    case 'adapters':
      return ['adapters', 'application', 'domain'];
    default:
      return ['composition', 'adapters', 'application', 'domain', 'other'];
  }
}

export function check(root) {
  const errors = [];
  const configPath = join(root, 'tsconfig.json');
  let options = {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
  };
  if (existsSync(configPath)) {
    const raw = ts.readConfigFile(configPath, ts.sys.readFile);
    options = ts.parseJsonConfigFileContent(raw.config, ts.sys, root).options;
  }
  const files = walk(join(root, 'src'));
  if (files.length === 0) errors.push('no source files found under src/');
  const program = ts.createProgram(files, { ...options, noEmit: true, noLib: true, types: [] });
  const checker = program.getTypeChecker();
  for (const file of files) {
    const rel = relative(root, file);
    const from = layerOf(rel);
    const source =
      program.getSourceFile(file) ??
      ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    if (from === 'domain') {
      for (const line of processUse(source, checker))
        errors.push(`${rel}:${line}: domain must not touch process/environment`);
    }
    for (const imp of importsOf(source)) {
      const where = `${rel}:${imp.line}: ${imp.kind} of "${imp.spec}"`;
      if (imp.spec === '<non-literal>') {
        if (from === 'domain' || from === 'application')
          errors.push(`${where} is unresolvable in the ${from} layer`);
        continue;
      }
      const resolved = ts.resolveModuleName(imp.spec, file, options, ts.sys).resolvedModule;
      const external =
        imp.spec.startsWith('node:') ||
        builtinModules.includes(imp.spec) ||
        resolved?.isExternalLibraryImport === true ||
        (!imp.spec.startsWith('.') && resolved === undefined && !imp.spec.startsWith('#'));
      if (external) {
        if (from === 'domain')
          errors.push(`${where}: domain may import no third-party, node: or I/O module`);
        if (from === 'application')
          errors.push(`${where}: application may import only application and domain modules`);
        continue;
      }
      if (!resolved) {
        errors.push(`${where} does not resolve`);
        continue;
      }
      const target = relative(root, resolved.resolvedFileName);
      const to = layerOf(target);
      const allowed = allowedTargets(from);
      if (!allowed.includes(to))
        errors.push(`${where} resolves to ${target}: ${from} must not depend on ${to}`);
    }
  }
  return errors;
}

export const GOOD = {
  'tsconfig.json': JSON.stringify({
    compilerOptions: {
      module: 'NodeNext',
      moduleResolution: 'NodeNext',
      strict: true,
      baseUrl: '.',
      paths: { '@adapters/*': ['src/adapters/*'] },
    },
  }),
  'src/domain/interval.ts':
    'export interface UtcInterval { readonly start: number; readonly end: number }\nexport const overlaps = (a: UtcInterval, b: UtcInterval): boolean => a.start < b.end && b.start < a.end;\n',
  'src/domain/index.ts': "export * from './interval.js';\n",
  'src/application/ports/calendar.ts':
    "import type { UtcInterval } from '../../domain/interval.js';\nexport interface CalendarPort { opening(date: string): UtcInterval[] }\n",
  'src/adapters/calendar/temporal.ts':
    "import { Temporal } from 'temporal-polyfill';\nimport type { CalendarPort } from '../../application/ports/calendar.js';\nexport const calendar: CalendarPort = { opening: () => [{ start: Temporal.Now.instant().epochMilliseconds, end: 0 }] };\n",
  // Healthy lookalikes that must stay accepted: names that merely contain "process", a property
  // called process, and the word in strings and comments.
  'src/domain/queue.ts':
    "export const processed = [1];\nexport const pick = (o: { process: number }): number => o.process;\nexport const note = 'process.env is forbidden here';\n",
  'src/app.ts':
    "import { calendar } from './adapters/calendar/temporal.js';\nimport { overlaps } from './domain/index.js';\nexport const wired = [calendar, overlaps];\n",
};

export const VIOLATIONS = {
  direct: {
    files: {
      'src/domain/bad.ts':
        "import { calendar } from '../adapters/calendar/temporal.js';\nexport const x = calendar;\n",
    },
    expect: /domain must not depend on adapters/,
  },
  alias: {
    files: {
      'src/domain/bad.ts':
        "import { calendar } from '@adapters/calendar/temporal.js';\nexport const x = calendar;\n",
    },
    expect: /resolves to src\/adapters\/calendar\/temporal\.ts: domain must not depend on adapters/,
  },
  barrel: {
    files: {
      'src/domain/index.ts':
        "export * from './interval.js';\nexport * from '../adapters/calendar/temporal.js';\n",
    },
    expect: /export \* of "\.\.\/adapters/,
  },
  'import-type': {
    files: {
      'src/domain/bad.ts':
        "import type { CalendarPort } from '../application/ports/calendar.js';\nexport type X = CalendarPort;\n",
    },
    expect: /import type of "\.\.\/application[^"]*"[^\n]*domain must not depend on application/,
  },
  dynamic: {
    files: {
      'src/domain/bad.ts':
        "export const load = () => import('../adapters/calendar/temporal.js');\n",
    },
    expect: /dynamic import\(\)/,
  },
  require: {
    files: {
      'src/domain/bad.ts':
        "declare const require: (s: string) => unknown;\nexport const x = require('../adapters/calendar/temporal.js');\n",
    },
    expect: /require\(\)/,
  },
  'third-party': {
    files: {
      'src/domain/bad.ts':
        "import { Temporal } from 'temporal-polyfill';\nimport fs from 'node:fs';\nexport const x = [Temporal, fs];\n",
    },
    expect: /domain may import no third-party/,
  },
  'process-access': {
    files: { 'src/domain/bad.ts': 'export const x = process.env.TZ;\n' },
    expect: /domain must not touch process/,
  },
  'globalthis-process-env': {
    files: { 'src/domain/bad.ts': 'export const x = globalThis.process.env.TZ;\n' },
    expect: /domain must not touch process/,
  },
  'computed-process-env': {
    files: { 'src/domain/bad.ts': "export const x = process['env'].TZ;\n" },
    expect: /domain must not touch process/,
  },
  'destructured-process': {
    files: { 'src/domain/bad.ts': 'const { env } = process;\nexport const x = env.TZ;\n' },
    expect: /domain must not touch process/,
  },
  'composition-laundering': {
    files: {
      'src/application/bad.ts': "import { wired } from '../app.js';\nexport const x = wired;\n",
    },
    expect: /application must not depend on composition/,
  },
  'application-imports-adapter': {
    files: {
      'src/application/bad.ts':
        "import { calendar } from '../adapters/calendar/temporal.js';\nexport const x = calendar;\n",
    },
    expect: /application must not depend on adapters/,
  },
};
