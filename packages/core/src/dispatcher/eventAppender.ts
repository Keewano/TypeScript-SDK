/**
 * Validates an `addEvent*` call and appends the encoded record to a
 * builder. The one implementation of the input rules every event
 * passes through (payload ranges, string types, the header's
 * timestamp and event id), shared by `KEventDispatcher` and by the
 * per-user queues of `KMultiUserDispatcher`, so a server and a device
 * cannot drift apart in what they accept or encode.
 */

import type { EventAppenderArgs } from './types/eventAppender';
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
import type { BatchBuilder } from '../codec/types/codec';

import { assertIntInRange } from '../encoding/assertions';
import { LIMITS } from '../encoding/limits';

class EventAppender {
  private frameTimestamp: number;
  private readonly target: () => BatchBuilder;
  private readonly afterAppend: () => void;

  constructor({ initialTimestamp, target, afterAppend }: EventAppenderArgs) {
    this.frameTimestamp = initialTimestamp;
    this.target = target;
    this.afterAppend = afterAppend;
  }

  /**
   * Replace the timestamp written into every subsequent event-record
   * header.
   *
   * @param unixSec - UTC Unix seconds.
   */
  setFrameTimestamp(unixSec: number): void {
    assertIntInRange({
      fnName: 'setFrameTimestamp',
      max: LIMITS.UINT32_MAX,
      min: 0,
      n: unixSec,
    });
    this.frameTimestamp = unixSec;
  }

  addEvent(eventId: number): void {
    const timestamp = this.resolveHeader(eventId);
    this.target().addEvent({ eventId, timestamp });
    this.afterAppend();
  }

  addEventString({ eventId, str }: AddEventStringArgs): void {
    if (typeof str !== 'string') {
      throw new TypeError('addEventString: not a string');
    }
    const timestamp = this.resolveHeader(eventId);
    this.target().addEventString({ eventId, timestamp, str });
    this.afterAppend();
  }

  addEventUint32({ eventId, value }: AddEventNumberArgs): void {
    assertIntInRange({
      fnName: 'addEventUint32',
      max: LIMITS.UINT32_MAX,
      min: 0,
      n: value,
    });
    const timestamp = this.resolveHeader(eventId);
    this.target().addEventUint32({ eventId, timestamp, value });
    this.afterAppend();
  }

  addEventUint16x2({ eventId, x, y }: AddEventUint16x2Args): void {
    assertIntInRange({
      fnName: 'addEventUint16x2 x',
      max: LIMITS.UINT16_MAX,
      min: 0,
      n: x,
    });
    assertIntInRange({
      fnName: 'addEventUint16x2 y',
      max: LIMITS.UINT16_MAX,
      min: 0,
      n: y,
    });
    const timestamp = this.resolveHeader(eventId);
    this.target().addEventUint16x2({ eventId, timestamp, x, y });
    this.afterAppend();
  }

  addEventDateTime({ eventId, date }: AddEventDateTimeArgs): void {
    const dateUnixSec = typeof date === 'number' ? date : Math.floor(date.getTime() / 1000);
    assertIntInRange({
      fnName: 'addEventDateTime',
      max: LIMITS.UINT32_MAX,
      min: 0,
      n: dateUnixSec,
    });
    const timestamp = this.resolveHeader(eventId);
    this.target().addEventDateTime({ eventId, timestamp, dateUnixSec });
    this.afterAppend();
  }

  addEventInt32({ eventId, value }: AddEventNumberArgs): void {
    assertIntInRange({
      fnName: 'addEventInt32',
      max: LIMITS.INT32_MAX,
      min: LIMITS.INT32_MIN,
      n: value,
    });
    const timestamp = this.resolveHeader(eventId);
    this.target().addEventInt32({ eventId, timestamp, value });
    this.afterAppend();
  }

  addEventBool({ eventId, flag }: AddEventBoolArgs): void {
    if (typeof flag !== 'boolean') {
      throw new TypeError('addEventBool: not a boolean');
    }
    const timestamp = this.resolveHeader(eventId);
    this.target().addEventBool({ eventId, timestamp, flag });
    this.afterAppend();
  }

  addEventUint8({ eventId, value }: AddEventNumberArgs): void {
    assertIntInRange({
      fnName: 'addEventUint8',
      max: 0xff,
      min: 0,
      n: value,
    });
    const timestamp = this.resolveHeader(eventId);
    this.target().addEventUint8({ eventId, timestamp, value });
    this.afterAppend();
  }

  addEventFloat32({ eventId, value }: AddEventNumberArgs): void {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new TypeError('addEventFloat32: not a finite number');
    }
    // A finite double past the float32 range would otherwise encode as Infinity.
    if (!Number.isFinite(Math.fround(value))) {
      throw new RangeError(`addEventFloat32: out of range ${value}`);
    }
    const timestamp = this.resolveHeader(eventId);
    this.target().addEventFloat32({ eventId, timestamp, value });
    this.afterAppend();
  }

  addEventStringChar({ eventId, str, charCode }: AddEventStringCharArgs): void {
    if (typeof str !== 'string') {
      throw new TypeError('addEventStringChar: not a string');
    }
    assertIntInRange({
      fnName: 'addEventStringChar charCode',
      max: 0xff,
      min: 0,
      n: charCode,
    });
    const timestamp = this.resolveHeader(eventId);
    this.target().addEventStringChar({ eventId, timestamp, str, charCode });
    this.afterAppend();
  }

  addEventStringItems({ eventId, str, items }: AddEventStringItemsArgs): void {
    if (typeof str !== 'string') {
      throw new TypeError('addEventStringItems: not a string');
    }
    const timestamp = this.resolveHeader(eventId);
    this.target().addEventStringItems({ eventId, timestamp, str, items });
    this.afterAppend();
  }

  addEventStringItemsExchange({ eventId, str, from, to }: AddEventStringItemsExchangeArgs): void {
    if (typeof str !== 'string') {
      throw new TypeError('addEventStringItemsExchange: not a string');
    }
    const timestamp = this.resolveHeader(eventId);
    this.target().addEventStringItemsExchange({ eventId, timestamp, str, from, to });
    this.afterAppend();
  }

  /**
   * The header fields of the next record, checked at the last moment:
   * the frame timestamp a host set and the event id a caller passed are
   * both external inputs, and a record with either out of range would
   * corrupt the stream for every record after it.
   */
  private resolveHeader(eventId: number): number {
    const ts = this.frameTimestamp;
    assertIntInRange({
      fnName: 'writeHeader frameTimestamp',
      max: LIMITS.UINT32_MAX,
      min: 0,
      n: ts,
    });
    assertIntInRange({
      fnName: 'writeHeader eventId',
      max: LIMITS.UINT16_MAX,
      min: 0,
      n: eventId,
    });
    return ts;
  }
}

export { EventAppender };
