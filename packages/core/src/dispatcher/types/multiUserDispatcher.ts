/**
 * Types of `KMultiUserDispatcher`, the per-user sink it hands out, and
 * the queue it keeps behind each one.
 */

import type { KBatch } from '../batch';
import type { UserEventSink } from '../userEventSink';
import type { BatchBuilder, Codec, EncodedBatch } from '../../codec/types/codec';

/**
 * Args bag for `KMultiUserDispatcher`.
 *
 * codec - Codec whose builders encode every queue. Defaults to the
 *   binary codec.
 * maxUsers - How many users may hold a queue at once. When a new user
 *   arrives at the limit, the least recently active queue is sealed and
 *   forgotten to make room.
 * customEventsVersion - Registered custom-events schema version stamped
 *   on every sealed batch; 0 when the host registers none.
 * onSealed - Receives every set of sealed batches, each exactly once,
 *   before the dispatcher or sink call that caused the seal returns. It
 *   may call back into the dispatcher. If it throws, the sets not yet
 *   handed over wait for the next call and the error reaches that call's
 *   caller. The host persists them; the dispatcher keeps nothing once it
 *   has handed them over.
 * now - Millisecond clock behind the per-user activity stamps and the
 *   batch end times. Tests pass a controlled one.
 */
interface KMultiUserDispatcherArgs {
  codec?: Codec;
  maxUsers: number;
  customEventsVersion?: number;
  onSealed: (sealed: SealedUserBatches) => void;
  now?: () => number;
}

/**
 * What one seal hands the host.
 *
 * userId - The end user the batches belong to.
 * filenameSuffix - Discriminator of the user's current data session,
 *   for the batch file names, so two sessions numbering from 0 never
 *   collide on disk.
 * batches - The sealed batches, in batch-number order.
 */
interface SealedUserBatches {
  userId: Uint8Array;
  filenameSuffix: string;
  batches: EncodedBatch[];
}

/**
 * Args bag for `UserEventSink`.
 *
 * builder - Returns the builder the next event is appended to.
 * initialTimestamp - Frame timestamp until the first `setFrameTimestamp`.
 * afterAppend - Called once after every appended event.
 */
interface UserEventSinkArgs {
  builder: () => BatchBuilder;
  initialTimestamp: number;
  afterAppend: () => void;
}

/**
 * One user's data session as the dispatcher keeps it.
 *
 * key - Map key, the user id as text.
 * userId - The end user.
 * dataSessionId - Allocated when the queue is created; a user who was
 *   forgotten and comes back gets a new one.
 * filenameSuffix - Derived from `dataSessionId`, see `SealedUserBatches`.
 * nextBatchNum - Next batch number in this session; 0 when the queue
 *   is created.
 * batch - The accumulating batch.
 * lastActivityMs - When the last event was appended, on the `now` clock.
 * firstEventMs - When the oldest event still in the batch was appended,
 *   on the `now` clock; `null` while the batch is empty.
 * sink - The `EventSink` handed to callers for this user.
 */
interface UserQueue {
  key: string;
  userId: Uint8Array;
  dataSessionId: Uint8Array;
  filenameSuffix: string;
  nextBatchNum: number;
  batch: KBatch;
  lastActivityMs: number;
  firstEventMs: number | null;
  sink: UserEventSink;
}

export type { KMultiUserDispatcherArgs, SealedUserBatches, UserEventSinkArgs, UserQueue };
