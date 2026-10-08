/**
 * Types of the per-process batch directory: the lock that marks it as
 * taken, the handle the runtime keeps on it, and the args bags of the
 * functions that run it.
 *
 * owner - Name of the directory under the batches root, unique per
 *   process start: `<hostname>-<pid>-<random>`.
 * hostname - Where the owner runs; a dead pid only means something on
 *   the same host.
 * pid - The owner process.
 * heartbeatMs - When the owner last rewrote the lock, on its own clock.
 * dir - Adapter-relative path of the directory.
 * storage - The adapter the directory lives in.
 * heartbeat - The interval rewriting the lock; `null` once stopped.
 * heartbeatWrite - The tail of the heartbeat's lock writes, each queued
 *   behind the one before; `null` until the first tick. Stopping waits
 *   for it, so no write is left to recreate the lock just removed.
 * reaper - The interval adopting leftover directories; `null` until
 *   started and once stopped.
 * lock - A lock as read back from a neighbour's directory.
 * nowMs - The reader's clock, compared with the lock's heartbeat.
 * runtime - The installed runtime; names the directory batches move to.
 * fromDir - Adapter-relative directory a batch file is moved out of.
 * name - The batch file's name in `fromDir`.
 */

import type { NodeStorageAdapter } from '../storage';

import type { NodeRuntime } from './runtime';

interface DirectoryLock {
  owner: string;
  hostname: string;
  pid: number;
  heartbeatMs: number;
}

interface ProcessDir {
  owner: string;
  dir: string;
  storage: NodeStorageAdapter;
  heartbeat: ReturnType<typeof setInterval> | null;
  heartbeatWrite: Promise<void> | null;
  reaper: ReturnType<typeof setInterval> | null;
}

interface StartProcessDirArgs {
  storage: NodeStorageAdapter;
  heartbeatMs?: number;
}

interface WriteLockArgs {
  storage: NodeStorageAdapter;
  dir: string;
  owner: string;
}

interface ReadLockArgs {
  storage: NodeStorageAdapter;
  dir: string;
}

interface OwnerIsGoneArgs {
  lock: DirectoryLock;
  hostname: string;
  nowMs: number;
}

interface AdoptDirectoryArgs {
  runtime: NodeRuntime;
  dir: string;
}

interface MoveBatchInArgs {
  runtime: NodeRuntime;
  fromDir: string;
  name: string;
}

export type {
  AdoptDirectoryArgs,
  DirectoryLock,
  MoveBatchInArgs,
  OwnerIsGoneArgs,
  ProcessDir,
  ReadLockArgs,
  StartProcessDirArgs,
  WriteLockArgs,
};
