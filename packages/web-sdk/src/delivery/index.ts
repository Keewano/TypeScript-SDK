/**
 * Web delivery layer: the batch queue's write bookkeeping, the
 * single-sender election with its persist-only loop for queued tabs,
 * exit-time persistence, and cross-tab consent propagation (the ship
 * pass itself is the shared core loop, wired in the facade).
 */

export type {
  PersistQueuedBatchesArgs,
  QueueObservers,
  ReadQueueSeedArgs,
} from './types/batchQueue';
export type {
  AdoptableConsentArgs,
  AttachConsentSyncArgs,
  ConsentSyncDocumentLike,
  ConsentSyncWindowLike,
} from './types/consentSync';
export type {
  AttachExitFlushArgs,
  ExitFlushDocumentLike,
  ExitFlushHandle,
  ExitFlushWindowLike,
} from './types/exitFlush';
export type { ConfirmExitSendArgs, DropHoldArgs, NoteExitSendArgs } from './types/exitHold';
export type { AttachIdentitySyncArgs } from './types/identitySync';
export type { RunPersistLoopArgs } from './types/persistLoop';
export type {
  LockManagerLike,
  QueuedLoop,
  QueuedLoopArgs,
  RunAsSingleSenderArgs,
} from './types/senderLock';
export {
  BATCHES_DIR,
  canSendAtExit,
  persistQueuedBatches,
  queueObservers,
  readQueueSeed,
} from './batchQueue';
export { adoptRecordedConsentSync, adoptableConsent, attachConsentSync } from './consentSync';
export { attachIdentitySync } from './identitySync';
export { attachExitFlush } from './exitFlush';
export { EXIT_HOLD, confirmExitSend, noteExitSend, sendLoopConsent } from './exitHold';
export { runPersistLoop } from './persistLoop';
export { SENDER_LOCK_NAME, runAsSingleSender } from './senderLock';
