/**
 * What the report layer needs from the object it emits events into:
 * the collection gate, the frame timestamp, one `addEvent*` per wire
 * payload shape, and the two identity setters. `KEventDispatcher`
 * implements it for a device or a single-user process; a per-user
 * queue of `KMultiUserDispatcher` implements it for a server that
 * reports on behalf of many end users, so the same `report*` functions
 * serve both without knowing which one is behind the runtime.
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
} from './dispatcher';

interface EventSink {
  readonly collecting: boolean;
  setFrameTimestamp(unixSec: number): void;
  addEvent(eventId: number): void;
  addEventString(args: AddEventStringArgs): void;
  addEventUint32(args: AddEventNumberArgs): void;
  addEventUint16x2(args: AddEventUint16x2Args): void;
  addEventDateTime(args: AddEventDateTimeArgs): void;
  addEventInt32(args: AddEventNumberArgs): void;
  addEventBool(args: AddEventBoolArgs): void;
  addEventUint8(args: AddEventNumberArgs): void;
  addEventFloat32(args: AddEventNumberArgs): void;
  addEventStringChar(args: AddEventStringCharArgs): void;
  addEventStringItems(args: AddEventStringItemsArgs): void;
  addEventStringItemsExchange(args: AddEventStringItemsExchangeArgs): void;
  setUserId(userId: Uint8Array): void;
  markAsTestUser(testerName: string): void;
}

export type { EventSink };
