/**
 * `@sleepymug/fleet-protocol/net`: how fleet's ends reach one another over
 * HTTP/2, knowing nothing of boxes or services.
 * - {@link listen}: a Unix socket, or a TCP port, plain or TLS, that takes
 *   HTTP/1.1 and HTTP/2 alike.
 * - {@link dial} and {@link sessionUpstream}: where calls go.
 * - {@link endpointOf}: what an address names, a socket's path or a URL.
 * - {@link openTunnel} and {@link TunnelRequest}: a WebSocket its dialer serves
 *   HTTP/2 over.
 * - {@link webSocketStream}: WebSocket as a byte stream.
 * - {@link forward}: a call carried through to an upstream.
 * - {@link refuse}: a call refused as its protocol has it.
 * - {@link connectTransport}: Connect's calls through an upstream.
 * @module @sleepymug/fleet-protocol/net
 */

import type {ClientHttp2Stream} from 'node:http2';
import {PassThrough} from 'node:stream';
import {createConnectTransport} from '@connectrpc/connect-node';
import type {Interceptor, Transport} from '@connectrpc/connect';
import type {Upstream} from './upstream.ts';

export {
  listen,
  type Handler,
  type Listener,
  type ListenOptions,
  type Request,
  type Response,
} from './listen.ts';
export {
  AUTHORITY,
  dial,
  sessionUpstream,
  type Dialed,
  type Upstream,
} from './upstream.ts';
export {
  keepTunnel,
  openTunnel,
  TunnelRefused,
  type AcceptedTunnel,
  type KeepTunnel,
  type KeptTunnel,
  type OpenTunnel,
  type Tunnel,
  type TunnelHandler,
  type TunnelRequest,
  type TunnelVia,
} from './tunnel.ts';
export {webSocketStream} from './websocket.ts';
export {connectTo, endpointOf, originOf, type Endpoint} from './endpoint.ts';
export {forward, type Carry} from './proxy.ts';
export {refuse} from './refuse.ts';

/**
 * Connect's calls, in its binary format, through `upstream`, each at `base` and
 * its method's path, on the upstream's origin; uncompressed, as a server sends
 * what its client accepts no compression of, since gzipping a file's bytes on
 * their way out of a box was most of what reading it took.
 */
export function connectTransport(
  upstream: Upstream,
  base = '',
  interceptors: Interceptor[] = [],
): Transport {
  return createConnectTransport({
    httpVersion: '2',
    baseUrl: `${upstream.authority}${base}`,
    sessionManager: {
      authority: upstream.authority,
      request: async (method, path, headers, options) =>
        readFromStart(await upstream.request(method, path, headers, options)),
      notifyResponseByteRead: stream => {
        upstream.notifyResponseByteRead(stream);
      },
    },
    useBinaryFormat: true,
    acceptCompression: [],
    interceptors,
  });
}

/**
 * `stream`, its response read from the start, as Connect iterates it, through
 * a PassThrough it is piped into at once. Node takes an HTTP/2 stream closed
 * on the wire as closed, so an iterator Connect begins once the response's
 * last bytes are in, still unread, would fail at once, a premature close.
 * The stream is never ended from here, so that Connect's own reset of it, as
 * when its call is cancelled, goes out as it says.
 */
function readFromStart(stream: ClientHttp2Stream): ClientHttp2Stream {
  const body = new PassThrough();
  // Its reader sees a failure as it reads; none may never read.
  body.on('error', () => {});
  stream.pipe(body);
  stream.on('error', error => {
    body.destroy(error);
  });
  stream.on('close', () => {
    if (!stream.readableEnded) body.destroy(new Error('Premature close'));
  });
  stream[Symbol.asyncIterator] = () => body[Symbol.asyncIterator]();
  return stream;
}
