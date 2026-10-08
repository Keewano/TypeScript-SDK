/**
 * Web page session: the DataSessionId and batch counter a tab keeps
 * across the pages of one visit, the claim that keeps two live pages
 * from sharing them, and the exit journal that carries a page's last
 * batches to the next page.
 */

export type {
  IngestExitJournalArgs,
  JournalExitTailArgs,
  PurgeExitJournalArgs,
  RejoinExitJournalArgs,
} from './types/exitJournal';
export type {
  AttachPageSessionArgs,
  AttachSessionReturnArgs,
  ClaimSessionArgs,
  OwnerRecord,
  PageSession,
  PageTransitionEventLike,
  ReleaseSessionArgs,
  ResolvePageSessionArgs,
  SessionDocumentLike,
  SessionEnv,
  SessionLinkState,
  SessionLockManagerLike,
  SessionRecord,
  SessionWindowLike,
  WebStorageAreaLike,
  WriteSessionLinkArgs,
  WriteSessionRecordArgs,
} from './types/pageSession';

export {
  CLAIM_LOCK_NAME,
  SESSION_KEYS,
  SESSION_TIMING,
  abortPageSession,
  attachPageSession,
  attachSessionReturn,
  claimPageSession,
  claimSession,
  createSessionEnv,
  readSessionNext,
  releaseSession,
  requestReclaim,
  resolvePageSession,
  writeSessionLink,
  writeSessionNext,
  writeSessionRecord,
} from './pageSession';
export {
  EXIT_JOURNAL,
  ingestExitJournal,
  journalExitTail,
  purgeExitJournal,
  rejoinExitJournal,
} from './exitJournal';
