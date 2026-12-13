import type { StorageAdapter } from '../../storage';

/**
 * The install ids this install has retired, keyed by the filename
 * suffix the batches sealed under each of them carry (`''` for files
 * without one). A batch file holds its user and session ids but not
 * the install id, which the sender adds at ship time; once an install
 * id is replaced, this record is what still ties the files written
 * under the old one to it.
 */
type RetiredInstallIds = Map<string, Uint8Array>;

/**
 * Args bag for `loadRetiredInstallIds`.
 *
 * storage - Adapter holding the identity files.
 */
interface LoadRetiredInstallIdsArgs {
  storage: StorageAdapter;
}

/**
 * Args bag for the private `persistRetired`.
 *
 * storage - Adapter holding the identity files.
 * retired - The record to write; an empty one deletes the file.
 */
interface PersistRetiredInstallIdsArgs {
  storage: StorageAdapter;
  retired: RetiredInstallIds;
}

/**
 * Args bag for `retireInstallId`.
 *
 * storage - Adapter holding the identity files.
 * retired - The record as loaded; updated in place and persisted.
 * installId - The 16-byte install id being replaced.
 * suffixes - The suffixes of every batch file on disk right now,
 *   `''` for files without one. Each suffix not yet in the record is
 *   tied to `installId`; a suffix already recorded keeps its earlier,
 *   older install id.
 */
interface RetireInstallIdArgs {
  storage: StorageAdapter;
  retired: RetiredInstallIds;
  installId: Uint8Array;
  suffixes: Iterable<string>;
}

/**
 * Args bag for `sweepRetiredInstallIds`.
 *
 * storage - Adapter holding the identity files.
 * retired - The record as loaded; updated in place and persisted when
 *   an entry goes.
 * present - The suffixes of every batch file still on disk, `''` for
 *   files without one. An entry whose suffix is not among them has no
 *   batch left to serve and is dropped.
 */
interface SweepRetiredInstallIdsArgs {
  storage: StorageAdapter;
  retired: RetiredInstallIds;
  present: Iterable<string>;
}

/**
 * Args bag for `installIdForFile`.
 *
 * path - The batch file's adapter-relative path.
 * retired - The record of retired install ids.
 * current - The install id of the running identity, used for every
 *   file the record does not cover.
 */
interface InstallIdForFileArgs {
  path: string;
  retired: RetiredInstallIds;
  current: Uint8Array;
}

export type {
  InstallIdForFileArgs,
  LoadRetiredInstallIdsArgs,
  PersistRetiredInstallIdsArgs,
  RetireInstallIdArgs,
  RetiredInstallIds,
  SweepRetiredInstallIdsArgs,
};
