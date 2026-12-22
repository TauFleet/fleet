/**
 * How much an end lets the other send ahead of it, HTTP/2's flow-control
 * windows: a call goes no faster than its window each round trip, and Node's,
 * HTTP/2's default, are 64 KiB, a few MiB a second to another machine.
 * @module @sleepymug/fleet-protocol/net/window
 */

import type {Http2Session} from 'node:http2';

/**
 * What a stream, a call's, may be sent unread: what a call whose reader is slow
 * may hold in memory at each hop.
 */
export const STREAM_WINDOW: number = 4 * 2 ** 20;
/** What a connection may be sent on the way, all its streams together. */
export const CONNECTION_WINDOW: number = 16 * 2 ** 20;

/**
 * Let the other end of `session`, once it is connected, send
 * {@link STREAM_WINDOW} ahead on each stream, and {@link CONNECTION_WINDOW} in
 * all. Each end says so for what it receives.
 */
export function widen(session: Http2Session): void {
  const say = (): void => {
    if (session.closed || session.destroyed) return;
    session.settings({initialWindowSize: STREAM_WINDOW});
    session.setLocalWindowSize(CONNECTION_WINDOW);
  };
  if (session.connecting) {
    session.once('connect', say);
  } else {
    say();
  }
}
