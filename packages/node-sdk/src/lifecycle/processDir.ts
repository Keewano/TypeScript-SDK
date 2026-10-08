/**
 * This process's own batch directory and the lock that marks it as
 * taken. Every process writes its batches into `keewano/<owner>/`,
 * never into a neighbour's, so two processes on one dataDir cannot ship
 * a file twice or overwrite each other's numbering. The lock is a small
 * JSON file the owner rewrites on a heartbeat; `reaper.ts` adopts a
 * directory whose owner is gone.
 */

import type {
  DirectoryLock,
  OwnerIsGoneArgs,
  ProcessDir,
  ReadLockArgs,
  StartProcessDirArgs,
  WriteLockArgs,
} from '../types/processDir';

import { hostname } from 'node:os';

import { newUuid } from '@keewano/core';

import { BATCHES_DIR } from './helpers/constants';

/**
 * The directory lock: its file name, how often the owner rewrites it,
 * how long a silence lets another process treat the owner as gone, and
 * how often each process looks for directories to adopt. Thirty seconds
 * of silence is six missed heartbeats; a process paused for longer loses
 * its directory to a neighbour, which ships what it held, and nothing is
 * lost or sent twice.
 */
const DIRECTORY_LOCK = {
  FILE: 'owner.lock',
  HEARTBEAT_MS: 5_000,
  STALE_MS: 30_000,
  REAP_PERIOD_MS: 15_000,
} as const;

const HOSTNAME_MAX_CHARS = 32;
const RANDOM_HEX_CHARS = 8;

/** A file-system-safe owner name, unique per process start. */
function ownerName(): string {
  const host = hostname()
    .replaceAll(/[^A-Za-z0-9-]/g, '-')
    .slice(0, HOSTNAME_MAX_CHARS);
  const random = newUuid().replaceAll('-', '').slice(0, RANDOM_HEX_CHARS);
  return `${host}-${String(process.pid)}-${random}`;
}

function lockPath(dir: string): string {
  return `${dir}/${DIRECTORY_LOCK.FILE}`;
}

async function writeLock({ storage, dir, owner }: WriteLockArgs): Promise<void> {
  const lock: DirectoryLock = {
    owner,
    hostname: hostname(),
    pid: process.pid,
    heartbeatMs: Date.now(),
  };
  await storage.writeFile({
    path: lockPath(dir),
    bytes: new TextEncoder().encode(JSON.stringify(lock)),
  });
}

/** The lock of `dir`, or `null` when there is none or it is unreadable. */
async function readLock({ storage, dir }: ReadLockArgs): Promise<DirectoryLock | null> {
  const bytes = await storage.readFile({ path: lockPath(dir) });
  if (bytes === null) return null;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { owner, hostname: host, pid, heartbeatMs } = parsed as Record<string, unknown>;
    if (
      typeof owner !== 'string' ||
      typeof host !== 'string' ||
      typeof pid !== 'number' ||
      typeof heartbeatMs !== 'number'
    ) {
      return null;
    }
    return { owner, hostname: host, pid, heartbeatMs };
  } catch {
    return null;
  }
}

/** Whether `pid` is a running process on this host. */
function processExists(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error: unknown) {
    /** EPERM is a process this one may not signal, which still exists. */
    return !(
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'ESRCH'
    );
  }
}

/**
 * Whether the owner of a lock can be taken as gone: its pid no longer
 * runs on this host, or it has not rewritten the lock within the stale
 * window. The pid check is what lets a restart on the same host pick up
 * a crashed predecessor's batches at once; the window covers an owner on
 * another host.
 */
function ownerIsGone({ lock, hostname: host, nowMs }: OwnerIsGoneArgs): boolean {
  if (lock.hostname === host && !processExists(lock.pid)) return true;
  return nowMs - lock.heartbeatMs >= DIRECTORY_LOCK.STALE_MS;
}

/**
 * Take a directory for this process: write its lock, which creates the
 * directory, and keep rewriting it on the heartbeat. A disk that refuses
 * the lock fails init: a directory without one would be taken by the
 * first neighbour's sweep while this process writes into it.
 */
async function startProcessDir({
  storage,
  heartbeatMs = DIRECTORY_LOCK.HEARTBEAT_MS,
}: StartProcessDirArgs): Promise<ProcessDir> {
  const owner = ownerName();
  const dir = `${BATCHES_DIR}/${owner}`;
  try {
    await writeLock({ storage, dir, owner });
  } catch (error: unknown) {
    throw new Error('Keewano.init: cannot take a batch directory', { cause: error });
  }
  let failing = false;
  const processDir: ProcessDir = {
    owner,
    dir,
    storage,
    heartbeat: null,
    heartbeatWrite: null,
    reaper: null,
  };
  const heartbeat = setInterval(() => {
    const previousWrite = processDir.heartbeatWrite ?? Promise.resolve();
    processDir.heartbeatWrite = previousWrite
      .then(() => writeLock({ storage, dir, owner }))
      .then(
        () => {
          failing = false;
        },
        (error: unknown) => {
          if (!failing) console.error('Keewano: directory lock heartbeat failed.', error);
          failing = true;
        },
      );
  }, heartbeatMs);
  heartbeat.unref();
  processDir.heartbeat = heartbeat;
  return processDir;
}

/**
 * Give the directory up: stop the heartbeat and the reaper and remove
 * the lock. From then on the directory is unclaimed, and the next sweep
 * of any process takes it with whatever is left in it.
 */
async function stopProcessDir(processDir: ProcessDir): Promise<void> {
  if (processDir.heartbeat !== null) {
    clearInterval(processDir.heartbeat);
    processDir.heartbeat = null;
  }
  if (processDir.reaper !== null) {
    clearInterval(processDir.reaper);
    processDir.reaper = null;
  }
  await processDir.heartbeatWrite;
  await processDir.storage.deleteFile({ path: lockPath(processDir.dir) });
}

export { DIRECTORY_LOCK, ownerIsGone, processExists, readLock, startProcessDir, stopProcessDir };
