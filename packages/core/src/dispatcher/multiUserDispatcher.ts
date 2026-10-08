/**
 * Event accumulator for a process that reports on behalf of many end
 * users at once. One queue per user, each its own data session: a
 * session id allocated when the queue is created, batch numbers from 0,
 * and a file-name suffix derived from the session so two sessions of
 * one user never collide on disk. A user who stays idle is sealed and
 * forgotten; the next time the user is seen the queue starts over with
 * a new session, which is how the backend tells the two visits apart.
 *
 * Queues live in a map kept in access order, so the first entry is
 * always the least recently active user: that is the one evicted when
 * `maxUsers` is reached and the first one examined by `sealIdle`.
 * Memory is bounded by `maxUsers` queues of at most the cut threshold
 * each, because a queue is sealed as soon as it reaches it.
 *
 * Nothing here persists or sends: every seal hands its batches to the
 * host through `onSealed`, as the dispatcher or sink call that caused
 * the seal returns, and the host owns the rest. No timers either; the
 * host decides when to call `sealIdle`.
 */

import type {
  KMultiUserDispatcherArgs,
  SealedUserBatches,
  UserQueue,
} from './types/multiUserDispatcher';
import type { Codec, EncodedBatch } from '../codec/types/codec';

import { BinaryCodec } from '../codec/binaryCodec';
import { assertIntInRange, assertNonZeroBytes, assertUint8Array } from '../encoding/assertions';
import { uuidBytesToString, uuidToBytes, newUuid } from '../encoding/uuid';
import { KBatch } from './batch';
import { THRESHOLDS } from './dispatcher';
import { UserEventSink } from './userEventSink';

const MS_PER_SECOND = 1000;

/**
 * The batch file name takes 8 to 16 lowercase hex characters as its
 * discriminator; the first half of the session id is plenty to keep
 * two sessions apart and keeps the file name short.
 */
const FILENAME_SUFFIX_HEX_CHARS = 16;

/**
 * Args bag for the private `createQueue` helper.
 *
 * key - Map key of the new queue.
 * userId - The end user the queue is for.
 */
interface CreateQueueArgs {
  key: string;
  userId: Uint8Array;
}

class KMultiUserDispatcher {
  private readonly queues: Map<string, UserQueue>;
  private readonly codec: Codec;
  private readonly maxUsers: number;
  private readonly customEventsVersion: number;
  private readonly onSealed: (sealed: SealedUserBatches) => void;
  private readonly now: () => number;
  private readonly pendingSealed: SealedUserBatches[];

  constructor({
    codec,
    maxUsers,
    customEventsVersion = 0,
    onSealed,
    now = () => Date.now(),
  }: KMultiUserDispatcherArgs) {
    assertIntInRange({
      fnName: 'KMultiUserDispatcher maxUsers',
      max: Number.MAX_SAFE_INTEGER,
      min: 1,
      n: maxUsers,
    });
    this.queues = new Map<string, UserQueue>();
    this.codec = codec ?? new BinaryCodec();
    this.maxUsers = maxUsers;
    this.customEventsVersion = customEventsVersion;
    this.onSealed = onSealed;
    this.now = now;
    this.pendingSealed = [];
  }

  /** How many users currently hold a queue. */
  get size(): number {
    return this.queues.size;
  }

  /**
   * The sink for `userId`, creating the queue (and with it a new data
   * session) when the user has none. Using it marks the user as the most
   * recently active one.
   *
   * @param userId - 16-byte user UUID; the all-zero "no user" id is refused.
   */
  forUser(userId: Uint8Array): UserEventSink {
    return this.operation(() => {
      assertUint8Array({
        fnName: 'KMultiUserDispatcher.forUser userId',
        value: userId,
        expectedLength: 16,
      });
      assertNonZeroBytes({ bytes: userId, fnName: 'KMultiUserDispatcher.forUser userId' });
      const key = uuidBytesToString(userId);
      const existing = this.queues.get(key);
      if (existing !== undefined) {
        existing.lastActivityMs = this.now();
        this.touch(existing);
        return existing.sink;
      }
      this.makeRoom();
      const queue = this.createQueue({ key, userId });
      this.queues.set(key, queue);
      return queue.sink;
    });
  }

  /**
   * Seal what `userId` has accumulated, keeping the session: the next
   * batch continues the numbering. Nothing happens for a user without a
   * queue or without events.
   */
  sealUser(userId: Uint8Array): void {
    this.operation(() => {
      const queue = this.queues.get(uuidBytesToString(userId));
      if (queue !== undefined) this.seal(queue);
    });
  }

  /**
   * Seal and forget every user whose last event is at least `idleMs`
   * old. Walks from the least recently active user and stops at the
   * first one still within the window.
   */
  sealIdle(idleMs: number): void {
    this.operation(() => {
      const now = this.now();
      for (const queue of this.queues.values()) {
        if (now - queue.lastActivityMs < idleMs) break;
        this.forget(queue);
      }
    });
  }

  /**
   * Seal, keeping the session, every queue whose oldest event is at
   * least `maxAgeMs` old: a bound on how long an event waits in memory
   * while its user stays active, which the idle window never gives.
   */
  sealAged(maxAgeMs: number): void {
    this.operation(() => {
      const now = this.now();
      for (const queue of this.queues.values()) {
        if (queue.firstEventMs !== null && now - queue.firstEventMs >= maxAgeMs) this.seal(queue);
      }
    });
  }

  /** Seal every queue, keeping every session: a flush, not a reset. */
  sealAll(): void {
    this.operation(() => {
      for (const queue of this.queues.values()) {
        this.seal(queue);
      }
    });
  }

  private createQueue({ key, userId: callerUserId }: CreateQueueArgs): UserQueue {
    /** A copy: the queue outlives the call, and the caller keeps its array. */
    const userId = callerUserId.slice();
    const dataSessionId = uuidToBytes(newUuid());
    const batch = new KBatch({
      installId: userId,
      userId,
      dataSessionId,
      builder: this.codec.createBuilder({ cutThresholdBytes: THRESHOLDS.CUT }),
    });
    batch.customEventsVersion = this.customEventsVersion;
    const queue: UserQueue = {
      key,
      userId,
      dataSessionId,
      filenameSuffix: uuidBytesToString(dataSessionId)
        .replaceAll('-', '')
        .slice(0, FILENAME_SUFFIX_HEX_CHARS),
      nextBatchNum: 0,
      batch,
      lastActivityMs: this.now(),
      firstEventMs: null,
      sink: new UserEventSink({
        builder: () => batch.builder,
        initialTimestamp: Math.floor(this.now() / MS_PER_SECOND),
        afterAppend: () => {
          this.afterAppend(queue);
        },
      }),
    };
    return queue;
  }

  /** Seal and forget the least recently active user once the map is full. */
  private makeRoom(): void {
    if (this.queues.size < this.maxUsers) return;
    const leastRecent = this.queues.values().next().value;
    if (leastRecent !== undefined) this.forget(leastRecent);
  }

  /** Re-insert so the map's order stays "least recently active first". */
  private touch(queue: UserQueue): void {
    this.queues.delete(queue.key);
    this.queues.set(queue.key, queue);
  }

  /**
   * A sink may outlive its queue's place in the map: a host that holds
   * user A's sink and reports for user B inside the same synchronous
   * call can evict A. The events still arrive here, so an evicted queue
   * is put back when nobody has replaced it, and sealed at once under
   * its own session when a newer session of the same user exists.
   * Dropping them would be the only alternative, and silently.
   */
  private afterAppend(queue: UserQueue): void {
    this.operation(() => {
      queue.lastActivityMs = this.now();
      queue.firstEventMs ??= queue.lastActivityMs;
      const live = this.queues.get(queue.key);
      if (live === queue) {
        this.touch(queue);
      } else if (live === undefined) {
        this.makeRoom();
        this.queues.set(queue.key, queue);
      } else {
        this.seal(queue);
        return;
      }
      if (queue.batch.byteSize() >= THRESHOLDS.CUT) this.seal(queue);
    });
  }

  /**
   * The hand-off is not made from inside `seal`, because the callback is
   * host code: were it to call back in while an operation is half-way
   * through, it would see a queue the operation is about to replace or
   * forget, and append into a batch nobody would ever seal again. A
   * callback that throws leaves the rest of the hand-offs queued for the
   * next operation and surfaces the error to the caller.
   */
  private operation<T>(run: () => T): T {
    try {
      return run();
    } finally {
      this.handOff();
    }
  }

  /** Oldest first, one at a time: a callback that calls back in hands over the rest itself. */
  private handOff(): void {
    let next = this.pendingSealed.shift();
    while (next !== undefined) {
      this.onSealed(next);
      next = this.pendingSealed.shift();
    }
  }

  private seal(queue: UserQueue): void {
    if (queue.batch.byteSize() === 0) return;
    const slices = queue.batch.builder.seal({
      finalBatchEndTime: Math.floor(this.now() / MS_PER_SECOND),
    });
    const batches: EncodedBatch[] = slices
      .filter((slice) => slice.payload.length > 0)
      .map((slice) => ({
        codecId: this.codec.id,
        metadata: {
          userId: queue.userId,
          dataSessionId: queue.dataSessionId,
          batchVersion: queue.batch.batchVersion,
          customEventsVersion: queue.batch.customEventsVersion,
        },
        batchNum: queue.nextBatchNum++,
        batchStartTime: slice.batchStartTime,
        batchEndTime: slice.batchEndTime,
        payload: slice.payload,
      }));
    queue.batch.resetForReuse();
    queue.firstEventMs = null;
    if (batches.length > 0) {
      this.pendingSealed.push({
        userId: queue.userId,
        filenameSuffix: queue.filenameSuffix,
        batches,
      });
    }
  }

  private forget(queue: UserQueue): void {
    this.seal(queue);
    this.queues.delete(queue.key);
  }
}

export { KMultiUserDispatcher };
