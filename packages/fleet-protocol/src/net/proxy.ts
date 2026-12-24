/**
 * Carrying a call through: a request that came in, HTTP/1.1 or HTTP/2, goes
 * on as an HTTP/2 stream of an upstream, at a path of the carrier's
 * choosing, with headers it adds, and the answer comes back as it is, its
 * headers, its body and its trailers, read as they come both ways, so each
 * side's flow control paces the other. The call is never decoded, so a
 * Connect, gRPC or gRPC-Web call is carried alike. A side that goes away
 * cancels the other's.
 * @module @sleepymug/fleet-protocol/net/proxy
 */

import type {ServerResponse} from 'node:http';
import {
  constants,
  Http2ServerResponse,
  type ClientHttp2Stream,
  type IncomingHttpHeaders,
  type IncomingHttpStatusHeader,
  type OutgoingHttpHeaders,
} from 'node:http2';
import {Code, ConnectError} from '@connectrpc/connect';
import type {Request, Response} from './listen.ts';
import {refuse} from './refuse.ts';
import type {Upstream} from './upstream.ts';

/**
 * Headers that are a hop's own, or HTTP/2's pseudo-headers, which a carried
 * call does not keep.
 */
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'transfer-encoding',
  'upgrade',
  'http2-settings',
  'host',
]);

/** Where and how a call goes on its upstream. */
export interface Carry {
  /** Where the call goes on the upstream. */
  path: string;
  /** Headers to add, or set in place of the caller's. */
  headers?: Readonly<Record<string, string>>;
  /**
   * Whether to drop one of the caller's headers, by its lowercase name, before
   * `headers` are added.
   */
  drop?: (name: string) => boolean;
}

/** Carry the call of `req` to `upstream`, and its answer back to `res`. */
export function forward(
  req: Request,
  response: Response,
  upstream: Upstream,
  carry: Carry,
): void {
  const headers = headersToCarry(req, carry);
  const call = new Call(req, response, upstream);
  upstream.request(req.method ?? 'POST', carry.path, headers, {}).then(
    stream => {
      call.carry(stream);
    },
    (error: unknown) => {
      call.fail(error);
    },
  );
}

/** The headers a call goes on with: its caller's, and those `carry` adds. */
function headersToCarry(req: Request, carry: Carry): OutgoingHttpHeaders {
  const headers: OutgoingHttpHeaders = {};
  const received = req.headers as IncomingHttpHeaders;
  for (const [name, value] of Object.entries(received)) {
    if (isOfHop(name) || value === undefined) continue;
    // HTTP/2 allows `te: trailers` alone, which gRPC asks.
    if (name === 'te' && value !== 'trailers') continue;
    if (carry.drop?.(name) === true) continue;
    headers[name] = value;
  }
  return Object.assign(headers, carry.headers);
}

/** The headers an upstream's answer goes back with. */
function headersToAnswer(received: IncomingHttpHeaders): OutgoingHttpHeaders {
  const headers: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(received)) {
    if (!isOfHop(name) && value !== undefined) headers[name] = value;
  }
  return headers;
}

/** The trailers an upstream's answer goes back with. */
function trailersToAnswer(
  received: IncomingHttpHeaders,
): Record<string, string | string[]> {
  const trailers: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(received)) {
    if (!isPseudo(name) && value !== undefined) trailers[name] = value;
  }
  return trailers;
}

function isOfHop(name: string): boolean {
  return isPseudo(name) || HOP_BY_HOP.has(name);
}

function isPseudo(name: string): boolean {
  return name.startsWith(':');
}

/** A call being carried, until its answer ends or either side goes. */
class Call {
  /** Whether it ended, failed or was cancelled, after which nothing is said. */
  private settled = false;
  /** Both Node's responses take what is written here alike. */
  private readonly res: ServerResponse;

  constructor(
    private readonly req: Request,
    private readonly response: Response,
    private readonly upstream: Upstream,
  ) {
    this.res = response as ServerResponse;
  }

  /** Carry the call over `stream`, the upstream's, and its answer back. */
  carry(stream: ClientHttp2Stream): void {
    // The caller gone before the answer's end, the call is cancelled upstream.
    this.res.once('close', () => {
      if (this.settled) return;
      this.settled = true;
      stream.close(constants.NGHTTP2_CANCEL);
    });
    this.req.on('error', () => {
      stream.close(constants.NGHTTP2_CANCEL);
    });
    this.req.pipe(stream);
    stream.once('response', headers => {
      this.answer(stream, headers);
    });
    let trailers: IncomingHttpHeaders | undefined;
    stream.once('trailers', received => {
      trailers = received;
    });
    stream.once('end', () => {
      this.end(trailers);
    });
    stream.once('error', error => {
      this.fail(error);
    });
    stream.once('close', () => {
      // Reset without an end: the upstream cut the call.
      if (!this.settled) {
        this.fail(new ConnectError('the call was cut', Code.Unavailable));
      }
    });
  }

  /** Fail the call: refused, or cut once its answer has begun. */
  fail(error: unknown): void {
    if (this.settled) return;
    this.settled = true;
    if (this.res.headersSent) {
      this.cut();
      return;
    }
    const reason = ConnectError.from(error, Code.Unavailable);
    refuse(this.req, this.response, reason);
  }

  /** Cut the answer short, as a failure the caller sees. */
  private cut(): void {
    if (this.response instanceof Http2ServerResponse) {
      // Destroyed, its stream would end as if its answer were whole.
      this.response.stream.close(constants.NGHTTP2_INTERNAL_ERROR);
    } else {
      this.res.destroy();
    }
  }

  /** Begin the answer with the upstream's `headers`, and carry its body. */
  private answer(
    stream: ClientHttp2Stream,
    headers: IncomingHttpHeaders & IncomingHttpStatusHeader,
  ): void {
    const {res, upstream} = this;
    if (this.settled || res.headersSent) return;
    const status = Number(headers[':status'] ?? 502);
    res.writeHead(status, headersToAnswer(headers));
    // Its body is read only once its head is written: Node gives a stream's
    // data as it comes, but its response a tick later.
    stream.on('data', (chunk: Buffer) => {
      upstream.notifyResponseByteRead(stream);
      if (!res.write(chunk)) {
        stream.pause();
        res.once('drain', () => {
          stream.resume();
        });
      }
    });
  }

  /** End the answer, as the upstream ended its own. */
  private end(trailers: IncomingHttpHeaders | undefined): void {
    this.settled = true;
    if (!this.res.headersSent) this.res.writeHead(502);
    // Trailers go only on HTTP/2, where gRPC has them; Connect over
    // HTTP/1.1 sends none.
    if (
      trailers !== undefined &&
      this.response instanceof Http2ServerResponse
    ) {
      this.response.addTrailers(trailersToAnswer(trailers));
    }
    this.res.end();
  }
}
