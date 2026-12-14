/**
 * A WHATWG fetch that reaches the gateway, wherever its address is, a Unix
 * socket or a TCP port, plain or TLS: each request goes over the client's own
 * HTTP/2 connection to the gateway, whatever origin its URL names, its body
 * whole, and its response's body streams as it comes. Aborting its signal
 * cancels the request, its response's body too.
 * @module @sleepymug/fleet/fetch
 */

import {STATUS_CODES} from 'node:http';
import {
  constants,
  type ClientHttp2Stream,
  type IncomingHttpHeaders,
  type IncomingHttpStatusHeader,
  type OutgoingHttpHeaders,
} from 'node:http2';
import type {Upstream} from '@sleepymug/fleet-protocol/net';

/** Headers HTTP/2 has no place for, as they are the connection's. */
const CONNECTION_HEADERS = new Set([
  'connection',
  'host',
  'keep-alive',
  'proxy-connection',
  'transfer-encoding',
  'upgrade',
]);

/** A response's statuses that have no body. */
const NO_BODY = new Set([101, 204, 205, 304]);

/** A fetch whose requests go to the gateway through `upstream`. */
export function gatewayFetch(upstream: Upstream): typeof globalThis.fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    const {signal} = request;
    signal.throwIfAborted();
    const url = new URL(request.url);
    const headers: OutgoingHttpHeaders = {};
    request.headers.forEach((value, name) => {
      if (!CONNECTION_HEADERS.has(name)) headers[name] = value;
    });
    const body =
      request.body === null
        ? undefined
        : Buffer.from(await request.arrayBuffer());
    const stream = await upstream.request(
      request.method,
      `${url.pathname}${url.search}`,
      headers,
      {endStream: body === undefined},
    );
    // Its failures are told whoever waits on it, if anyone does.
    stream.on('error', () => {});
    const cancel = (): void => {
      stream.close(constants.NGHTTP2_CANCEL);
    };
    if (body !== undefined) stream.end(body);
    const head = await responseOf(stream, signal, cancel);
    const status = head[':status'] ?? 500;
    const answer = new Headers();
    for (const [name, value] of Object.entries(head)) {
      if (name.startsWith(':') || value === undefined) continue;
      for (const each of Array.isArray(value) ? value : [value]) {
        answer.append(name, String(each));
      }
    }
    return new Response(
      NO_BODY.has(status) ? null : bodyOf(upstream, stream, signal, cancel),
      {status, statusText: STATUS_CODES[status] ?? '', headers: answer},
    );
  };
}

/** The response's headers, once they come, or why none will. */
function responseOf(
  stream: ClientHttp2Stream,
  signal: AbortSignal,
  cancel: () => void,
): Promise<IncomingHttpHeaders & IncomingHttpStatusHeader> {
  return new Promise((resolve, reject) => {
    const settle = (): void => {
      signal.removeEventListener('abort', aborted);
      stream.off('response', answered);
      stream.off('error', failed);
      stream.off('close', closed);
    };
    const answered = (
      head: IncomingHttpHeaders & IncomingHttpStatusHeader,
    ): void => {
      settle();
      resolve(head);
    };
    const failed = (error: Error): void => {
      settle();
      reject(new TypeError('fetch failed', {cause: error}));
    };
    const closed = (): void => {
      settle();
      reject(new TypeError('fetch failed: the gateway closed the stream'));
    };
    const aborted = (): void => {
      settle();
      cancel();
      reject(signal.reason);
    };
    stream.once('response', answered);
    stream.once('error', failed);
    stream.once('close', closed);
    signal.addEventListener('abort', aborted, {once: true});
  });
}

/**
 * The response's body, read from `stream` as it is asked for; aborting
 * `signal`, or cancelling the body, cancels the stream.
 */
function bodyOf(
  upstream: Upstream,
  stream: ClientHttp2Stream,
  signal: AbortSignal,
  cancel: () => void,
): ReadableStream<Uint8Array> {
  let settled = false;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const fail = (error: unknown): void => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', abort);
        controller.error(error);
      };
      const abort = (): void => {
        fail(signal.reason);
        cancel();
      };
      stream.on('data', (chunk: Buffer) => {
        upstream.notifyResponseByteRead(stream);
        if (settled) return;
        controller.enqueue(new Uint8Array(chunk));
        if ((controller.desiredSize ?? 1) <= 0) stream.pause();
      });
      stream.once('end', () => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', abort);
        controller.close();
      });
      stream.once('error', error => {
        fail(new TypeError('the response was cut short', {cause: error}));
      });
      stream.once('close', () => {
        fail(new TypeError('the response was cut short'));
      });
      if (signal.aborted) {
        abort();
      } else {
        signal.addEventListener('abort', abort, {once: true});
      }
    },
    pull() {
      stream.resume();
    },
    cancel() {
      settled = true;
      cancel();
    },
  });
}
