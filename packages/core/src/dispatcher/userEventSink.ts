/**
 * The `EventSink` of one user's queue inside `KMultiUserDispatcher`.
 * Every `addEvent*` goes through the shared `EventAppender`, so a
 * server batch is validated and encoded exactly like a device batch.
 *
 * A server reports on behalf of users it has already identified, so a
 * queue's identity is fixed at creation: the identity setters are
 * refused rather than silently ignored, because a host calling them
 * believes it changed something.
 *
 * onboardingCounters - Per-user dedup counters for onboarding
 *   milestones; the host swaps them in for the duration of a call, the
 *   same way it swaps the sink itself.
 */

import type {
  AddEventBoolArgs,
  AddEventDateTimeArgs,
  AddEventNumberArgs,
  AddEventStringArgs,
  AddEventStringCharArgs,
  AddEventStringItemsArgs,
  AddEventStringItemsExchangeArgs,
  AddEventUint16x2Args,
} from './types/dispatcher';
import type { EventSink } from './types/eventSink';
import type { UserEventSinkArgs } from './types/multiUserDispatcher';

import { EventAppender } from './eventAppender';

class UserEventSink implements EventSink {
  readonly onboardingCounters: Map<string, number>;
  private readonly appender: EventAppender;

  constructor({ builder, initialTimestamp, afterAppend }: UserEventSinkArgs) {
    this.onboardingCounters = new Map<string, number>();
    this.appender = new EventAppender({ initialTimestamp, target: builder, afterAppend });
  }

  /** A server queue has no consent gate; the host decides before it reports. */
  get collecting(): boolean {
    return true;
  }

  setFrameTimestamp(unixSec: number): void {
    this.appender.setFrameTimestamp(unixSec);
  }

  addEvent(eventId: number): void {
    this.appender.addEvent(eventId);
  }

  addEventString(args: AddEventStringArgs): void {
    this.appender.addEventString(args);
  }

  addEventUint32(args: AddEventNumberArgs): void {
    this.appender.addEventUint32(args);
  }

  addEventUint16x2(args: AddEventUint16x2Args): void {
    this.appender.addEventUint16x2(args);
  }

  addEventDateTime(args: AddEventDateTimeArgs): void {
    this.appender.addEventDateTime(args);
  }

  addEventInt32(args: AddEventNumberArgs): void {
    this.appender.addEventInt32(args);
  }

  addEventBool(args: AddEventBoolArgs): void {
    this.appender.addEventBool(args);
  }

  addEventUint8(args: AddEventNumberArgs): void {
    this.appender.addEventUint8(args);
  }

  addEventFloat32(args: AddEventNumberArgs): void {
    this.appender.addEventFloat32(args);
  }

  addEventStringChar(args: AddEventStringCharArgs): void {
    this.appender.addEventStringChar(args);
  }

  addEventStringItems(args: AddEventStringItemsArgs): void {
    this.appender.addEventStringItems(args);
  }

  addEventStringItemsExchange(args: AddEventStringItemsExchangeArgs): void {
    this.appender.addEventStringItemsExchange(args);
  }

  setUserId(): void {
    throw new Error('UserEventSink.setUserId: not supported');
  }

  markAsTestUser(): void {
    throw new Error('UserEventSink.markAsTestUser: not supported');
  }
}

export { UserEventSink };
