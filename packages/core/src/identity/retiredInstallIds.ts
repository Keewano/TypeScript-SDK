/**
 * The install ids an install has retired and the batch files that
 * still belong to them. `.kwub` files carry their user and session
 * ids but never the install id, which the sender adds per request
 * from the running identity. When a host replaces that identity, the
 * files sealed under the old one would ship under the new install id
 * unless something remembered the old one for them. This record does:
 * each entry ties a filename suffix (`''` for files without one) to
 * the install id its files were sealed under. A reset records every
 * suffix present on disk, the sender resolves each file through the
 * record, and a sweep at launch drops the entries whose files have
 * all shipped.
 *
 * Callers serialize access: the host runs resets and the launch sweep
 * one at a time and before or between send passes.
 */

import type {
  InstallIdForFileArgs,
  LoadRetiredInstallIdsArgs,
  PersistRetiredInstallIdsArgs,
  RetireInstallIdArgs,
  RetiredInstallIds,
  SweepRetiredInstallIdsArgs,
} from './types/retiredInstallIds';

import { assertUint8Array } from '../encoding/assertions';
import { isValidFilenameSuffix, parseBatchFilename } from '../persistence/helpers/batchFilename';

import { RETIRED_IDS_FILENAME } from './helpers/constants';
import { isAllZeroUuid } from './identifiers';

const UUID_SIZE = 16;

/**
 * On-disk entry: `[installId 16 bytes][suffix length 1 byte][suffix]`,
 * suffix in ASCII. The length byte is enough: a suffix is at most 16
 * characters.
 */
const ENTRY = {
  ID_SIZE: UUID_SIZE,
  LENGTH_SIZE: 1,
} as const;

function encodeRetired(retired: RetiredInstallIds): Uint8Array {
  let total = 0;
  for (const suffix of retired.keys()) {
    total += ENTRY.ID_SIZE + ENTRY.LENGTH_SIZE + suffix.length;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const [suffix, installId] of retired) {
    out.set(installId, offset);
    offset += ENTRY.ID_SIZE;
    out[offset] = suffix.length;
    offset += ENTRY.LENGTH_SIZE;
    for (let i = 0; i < suffix.length; i += 1) {
      out[offset + i] = suffix.codePointAt(i) ?? 0;
    }
    offset += suffix.length;
  }
  return out;
}

/**
 * Entries are read until the bytes end or one does not parse; what
 * parsed before that point is kept, so a truncated tail costs only
 * the entries behind it.
 */
function decodeRetiredInstallIds(bytes: Uint8Array): RetiredInstallIds {
  const retired: RetiredInstallIds = new Map();
  let offset = 0;
  while (offset + ENTRY.ID_SIZE + ENTRY.LENGTH_SIZE <= bytes.length) {
    const installId = bytes.slice(offset, offset + ENTRY.ID_SIZE);
    const length = bytes[offset + ENTRY.ID_SIZE] ?? 0;
    const start = offset + ENTRY.ID_SIZE + ENTRY.LENGTH_SIZE;
    if (start + length > bytes.length) break;
    let suffix = '';
    for (let i = start; i < start + length; i += 1) {
      suffix += String.fromCodePoint(bytes[i] ?? 0);
    }
    if (isAllZeroUuid(installId) || (suffix !== '' && !isValidFilenameSuffix(suffix))) break;
    retired.set(suffix, installId);
    offset = start + length;
  }
  return retired;
}

async function persistRetired({ storage, retired }: PersistRetiredInstallIdsArgs): Promise<void> {
  if (retired.size === 0) {
    await storage.deleteFile({ path: RETIRED_IDS_FILENAME });
    return;
  }
  await storage.writeFile({ path: RETIRED_IDS_FILENAME, bytes: encodeRetired(retired) });
}

/** The record on disk, or an empty one when there is none. */
async function loadRetiredInstallIds({
  storage,
}: LoadRetiredInstallIdsArgs): Promise<RetiredInstallIds> {
  const bytes = await storage.readFile({ path: RETIRED_IDS_FILENAME });
  return bytes === null ? new Map() : decodeRetiredInstallIds(bytes);
}

/**
 * Tie every suffix on disk that the record does not know yet to
 * `installId`, the identity being retired, and persist the record.
 * A suffix already recorded belongs to an earlier identity and stays.
 * The disk is written before `retired` changes: a write that fails
 * leaves the map as it was, so a retry writes the entries again
 * instead of finding them in memory and skipping the disk.
 *
 * @throws TypeError when `installId` is not 16 non-zero bytes.
 * @throws RangeError when a suffix is neither `''` nor a valid filename
 *   suffix.
 */
async function retireInstallId({
  storage,
  retired,
  installId,
  suffixes,
}: RetireInstallIdArgs): Promise<void> {
  assertUint8Array({
    fnName: 'retireInstallId: installId',
    value: installId,
    expectedLength: UUID_SIZE,
  });
  if (isAllZeroUuid(installId)) {
    throw new TypeError('retireInstallId: zero installId');
  }
  const added: RetiredInstallIds = new Map();
  for (const suffix of suffixes) {
    if (suffix !== '' && !isValidFilenameSuffix(suffix)) {
      throw new RangeError('retireInstallId: invalid suffix');
    }
    if (!retired.has(suffix)) added.set(suffix, installId.slice());
  }
  if (added.size === 0) return;
  const next = new Map(retired);
  for (const [suffix, id] of added) next.set(suffix, id);
  await persistRetired({ storage, retired: next });
  for (const [suffix, id] of added) retired.set(suffix, id);
}

/**
 * Drop every entry whose suffix no longer has a batch file on disk and
 * persist the record when something went. The record is deleted when
 * it empties. As in `retireInstallId`, the disk is written first and
 * the map follows.
 */
async function sweepRetiredInstallIds({
  storage,
  retired,
  present,
}: SweepRetiredInstallIdsArgs): Promise<void> {
  const keep = new Set(present);
  const kept: RetiredInstallIds = new Map();
  for (const [suffix, installId] of retired) {
    if (keep.has(suffix)) kept.set(suffix, installId);
  }
  if (kept.size === retired.size) return;
  await persistRetired({ storage, retired: kept });
  retired.clear();
  for (const [suffix, installId] of kept) retired.set(suffix, installId);
}

/** The suffix a batch file carries, `''` when it carries none or the name does not parse. */
function fileSuffix(path: string): string {
  const basename = path.slice(path.lastIndexOf('/') + 1);
  return parseBatchFilename(basename)?.filenameSuffix ?? '';
}

/**
 * The install id to ship a batch file under: the retired one recorded
 * for its suffix, else `current`.
 */
function installIdForFile({ path, retired, current }: InstallIdForFileArgs): Uint8Array {
  return retired.get(fileSuffix(path)) ?? current;
}

export {
  decodeRetiredInstallIds,
  fileSuffix,
  installIdForFile,
  loadRetiredInstallIds,
  retireInstallId,
  sweepRetiredInstallIds,
};
