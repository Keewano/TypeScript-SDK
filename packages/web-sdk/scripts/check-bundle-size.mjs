/**
 * Bundle-size budget gate for the browser bundles. Fails the process
 * when a bundle is missing (a silent-pass on "nothing built" would
 * make the gate meaningless) or when its gzip size exceeds the
 * budget. The budget is a guard against accidental bloat (a stray
 * heavyweight dependency), not a forecast of the SDK's final size -
 * raising it is a deliberate, reviewable change to this file.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * 36KB gzip for the IIFE bundle. Raised from the original 25KB when
 * the delivery-correctness work landed: persisting in tabs that do
 * not hold the sender role, gating the exit send on schema
 * registration, and propagating a consent withdrawal that lives on
 * the cookie rung. Those cost about 1KB and each of them closes a
 * path that silently lost data. Raised again from 30KB for the page
 * session: one session id and batch counter across the pages of a
 * visit, a page back from the back/forward cache moving to a session
 * of its own when another tab took its session, the exit journal that
 * carries a page's last events to the next page, and the hold that
 * keeps an exit-sent batch from being sent twice at once. Those cost
 * about 5KB. Raised again from 33KB for the identity reset: forgetting
 * the install and user ids on a logout while the batches sealed under
 * the old identity stay tied to it, and the other open pages of the
 * site following the switch. That cost about 1.2KB. Raised again from
 * 35KB for the ingress throttle: honoring `Retry-After` on a throttled
 * custom-events registration and keeping the throttle on a monotonic
 * clock. That cost about 200 B. A CI build stamps a longer pre-release
 * version into the bundle than a local build does, about 50 B more.
 */
const GZIP_BUDGET_BYTES = 36 * 1024;

/**
 * The IIFE (the unpkg/jsdelivr artifact) is the only browser bundle.
 * Bundlers get the ES module build in `dist/esm` through the
 * `exports` map, with `@keewano/core` as a real dependency, which
 * kills the dual-package hazard of an inlined core copy; no bundled
 * browser ESM artifact is built or published.
 */
const BUNDLES = ['dist/browser/keewano.iife.js'];

let failed = false;
for (const relativePath of BUNDLES) {
  let bytes;
  try {
    bytes = readFileSync(resolve(packageRoot, relativePath));
  } catch {
    console.error(`bundle-size: ${relativePath} is missing; run the browser build first.`);
    failed = true;
    continue;
  }
  const gzipBytes = gzipSync(bytes).length;
  const withinBudget = gzipBytes <= GZIP_BUDGET_BYTES;
  console.log(
    `bundle-size: ${relativePath} - ${String(gzipBytes)} B gzip / budget ${String(GZIP_BUDGET_BYTES)} B ${withinBudget ? 'OK' : 'EXCEEDED'}`,
  );
  if (!withinBudget) failed = true;
}

process.exit(failed ? 1 : 0);
