/**
 * Build gate for the ES module entry. Runs from a package directory
 * after both tsc builds and fails the process when the entry that the
 * `exports` map advertises to bundlers is missing or is not an ES
 * module: a CommonJS file there is served to every tree-shaking
 * consumer and silently costs them the whole package again.
 *
 * The `import` branch of the map also has to keep its fallback on the
 * CommonJS build. Node and React Native match none of the bundler
 * conditions and take that fallback, while a sibling package that
 * `require`s this one already loads the CommonJS build, so an ES
 * module fallback would hand such a host two copies of the package,
 * each with its own runtime singleton.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const packageRoot = process.cwd();

/**
 * Lines that tsc emits only into CommonJS output, anchored at column 0:
 * a comment or a string in the entry may carry the same words, and tsc
 * never starts a line of ES module output with them.
 */
const COMMONJS_LINE_STARTS = [/^"use strict";/m, /^Object\.defineProperty\(exports\b/m];

function fail(message) {
  console.error(`esm-entry: ${message}`);
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(resolve(packageRoot, 'package.json'), 'utf8'));
const entry = manifest.module;
if (typeof entry !== 'string') fail('"module" is not declared.');
const importBranch = manifest.exports?.['.']?.import;
if (typeof importBranch !== 'object' || importBranch === null) {
  fail('exports["."].import is not a condition object.');
}
if (!Object.values(importBranch).includes(entry))
  fail(`exports["."].import does not reach ${entry}.`);
if (importBranch.default === entry)
  fail('exports["."].import.default must stay on the CommonJS build.');

let source;
try {
  source = readFileSync(resolve(packageRoot, entry), 'utf8');
} catch {
  fail(`${entry} is missing; run the ES module build first.`);
}
const marker = COMMONJS_LINE_STARTS.map((pattern) => source.match(pattern)?.[0]).find(Boolean);
if (marker !== undefined) fail(`${entry} starts a line with ${marker} and is not an ES module.`);
if (!/^export\b/m.test(source)) fail(`${entry} has no export statement.`);

console.log(`esm-entry: ${entry} OK`);
