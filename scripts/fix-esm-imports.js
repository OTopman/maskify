'use strict';

const fs = require('fs');
const path = require('path');
const ts = require('typescript');

function isFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isRelativeSpecifier(specifier) {
  return (
    specifier === '.' ||
    specifier === '..' ||
    specifier.startsWith('./') ||
    specifier.startsWith('../')
  );
}

function resolveEsmSpecifier(specifier, fromFile, isDts) {
  if (!isRelativeSpecifier(specifier)) {
    return specifier;
  }

  const fromDir = path.dirname(fromFile);
  const resolved = path.resolve(fromDir, specifier);

  // Already points directly to an existing file (e.g., .js, .mjs, .cjs, .json)
  if (isFile(resolved)) {
    return specifier;
  }

  const normalized = specifier.endsWith('/')
    ? specifier.slice(0, -1)
    : specifier;

  if (isFile(`${resolved}.js`)) {
    return `${normalized}.js`;
  }

  if (isFile(path.join(resolved, 'index.js'))) {
    return `${normalized}/index.js`;
  }

  // Type-only modules in .d.ts may not emit a corresponding .js file
  if (isDts) {
    if (isFile(`${resolved}.d.ts`)) {
      return `${normalized}.js`;
    }
    if (isFile(path.join(resolved, 'index.d.ts'))) {
      return `${normalized}/index.js`;
    }
  }

  throw new Error(
    `Cannot resolve relative ESM specifier "${specifier}" from "${fromFile}"`,
  );
}

function collectSpecifierLiterals(sourceFile) {
  const literals = [];

  function visit(node) {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      literals.push(node.moduleSpecifier);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length >= 1 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      literals.push(node.arguments[0]);
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      literals.push(node.argument.literal);
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return literals;
}

function rewriteFile(filePath) {
  const content = fs.readFileSync(filePath, 'utf8');
  const isDts = filePath.endsWith('.d.ts');
  const scriptKind = isDts ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const sourceFile = ts.createSourceFile(
    filePath,
    content,
    ts.ScriptTarget.Latest,
    false,
    scriptKind,
  );

  const literals = collectSpecifierLiterals(sourceFile);
  const edits = [];

  for (const literal of literals) {
    const original = literal.text;
    const rewritten = resolveEsmSpecifier(original, filePath, isDts);
    if (rewritten !== original) {
      const start = literal.getStart(sourceFile);
      const end = literal.getEnd();
      const quote = content[start];
      edits.push({ start, end, text: `${quote}${rewritten}${quote}` });
    }
  }

  if (edits.length === 0) {
    return false;
  }

  edits.sort((a, b) => b.start - a.start);
  let updated = content;
  for (const edit of edits) {
    updated =
      updated.slice(0, edit.start) + edit.text + updated.slice(edit.end);
  }

  fs.writeFileSync(filePath, updated, 'utf8');
  return true;
}

function walkDir(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkDir(fullPath, files);
    } else if (
      entry.isFile() &&
      (entry.name.endsWith('.js') || entry.name.endsWith('.d.ts'))
    ) {
      files.push(fullPath);
    }
  }
  return files;
}

function main() {
  const targetDir = path.resolve(
    process.argv[2] || path.join(__dirname, '..', 'dist', 'esm'),
  );
  if (!fs.existsSync(targetDir)) {
    throw new Error(`ESM output directory does not exist: ${targetDir}`);
  }

  const files = walkDir(targetDir);
  let rewrittenCount = 0;
  for (const file of files) {
    if (rewriteFile(file)) {
      rewrittenCount += 1;
    }
  }

  if (files.length === 0) {
    throw new Error(`No JS/d.ts files found in ${targetDir}`);
  }

  console.log(
    `Rewrote ESM relative imports in ${rewrittenCount}/${files.length} files under ${path.relative(process.cwd(), targetDir)}`,
  );
}

main();
