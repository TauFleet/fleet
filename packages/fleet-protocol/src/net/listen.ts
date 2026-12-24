/**
 * A Unix socket, or a TCP port, plain or TLS, that takes HTTP/1.1 and HTTP/2
 * alike: each connection is HTTP/2 when it opens with HTTP/2's preface, as a
 * Connect or gRPC client's does, or asks for `h2` by ALPN over TLS, and
 * HTTP/1.1 otherwise, as curl's is. Both are handed to one handler, as
 * Node's servers give them, so a Connect router serves either; and a tunnel
 * is taken over either, a WebSocket's upgrade or its extended CONNECT.
 * @module @sleepymug/fleet-protocol/net/listen
 */

import {chmod, rm} from 'node:fs/promises';
import {
  createServer as createHttp1Server,
  type IncomingMessage,
  type Server as Http1Server,
  type ServerResponse,
} from 'node:http';
import {
  createServer as createHttp2Server,
  type Http2Server,
  type Http2ServerRequest,
  type Http2ServerResponse,
} from 'node:http2';
import {
  connect,
  createServer,
  type AddressInfo,
  type Server,
  type Socket,
} from 'node:net';
import type {Duplex} from 'node:stream';
import {createServer as createTlsServer, type TLSSocket} from 'node:tls';
import {endpointOf, type Endpoint} from './endpoint.ts';
import {connectRequest, upgradeRequest, type TunnelHandler} from './tunnel.ts';
import {widen} from './window.ts';

/** A request, as either of Node's servers gives it. */
export type Request = IncomingMessage | Http2ServerRequest;
/** A response, as either of Node's servers gives it. */
export type Response = ServerResponse | Http2ServerResponse;

/** Serves a request, HTTP/1.1 or HTTP/2. */
export type Handler = (req: Request, res: Response) => void;

/** How a socket listened on is served. */
export interface ListenOptions {
  /** Every request, HTTP/1.1 or HTTP/2. */
  request: Handler;
  /** Every tunnel asked for; without it, none is taken. */
  tunnel?: TunnelHandler;
  /** A socket's permission bits; 0600, its owner's alone, without them. */
  mode?: number;
  /** An `https:` address's certificate and key, PEM. */
  tls?: {cert: string | Buffer; key: string | Buffer};
}

/** An address listened on, until it is closed. */
export interface Listener {
  /** The address, its port the one listened on for a URL that said 0. */
  readonly address: string;
  /** Stop listening, end every connection, and remove a socket. */
  close(): Promise<void>;
}

/** HTTP/2's connection preface, which a client sends first. */
const PREFACE = Buffer.from('PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n', 'latin1');

/**
 * Listen on `address` (./endpoint.ts): a Unix socket, taken over if it is
 * there and no one answers on it; or a TCP port, over TLS for `https:`.
 * @throws when another process serves on it.
 */
export async function listen(
  address: string,
  options: ListenOptions,
): Promise<Listener> {
  const endpoint = endpointOf(address);
  if (endpoint.kind === 'unix') await claim(endpoint.path);
  if (endpoint.kind === 'tcp' && endpoint.tls && options.tls === undefined) {
    throw new Error(`fleet: ${address} needs a certificate and its key`);
  }
  const connections = new Connections(options);
  const server = serverOf(endpoint, options, connections);
  await bind(server, endpoint);
  let listened = address;
  if (endpoint.kind === 'unix') {
    await chmod(endpoint.path, options.mode ?? 0o600);
  } else {
    const url = new URL(address);
    url.port = String((server.address() as AddressInfo).port);
    listened = url.origin;
  }
  let closing: Promise<void> | undefined;
  return {
    address: listened,
    close: () => {
      closing ??= end(server, endpoint, connections);
      return closing;
    },
  };
}

/** The server `endpoint` asks for, handing its connections on. */
function serverOf(
  endpoint: Endpoint,
  options: ListenOptions,
  connections: Connections,
): Server {
  if (endpoint.kind === 'tcp' && endpoint.tls) {
    return createTlsServer(
      {...options.tls, ALPNProtocols: ['h2', 'http/1.1'], noDelay: true},
      socket => {
        connections.takeTls(socket);
      },
    );
  }
  return createServer({noDelay: true}, socket => {
    connections.takePlain(socket);
  });
}

/** Have `server` listen on `endpoint`; fails if it cannot. */
function bind(server: Server, endpoint: Endpoint): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    const listening = (): void => {
      server.off('error', reject);
      resolve();
    };
    if (endpoint.kind === 'unix') {
      server.listen(endpoint.path, listening);
    } else {
      server.listen(endpoint.port, endpoint.host, listening);
    }
  });
}

/** Stop `server`, end its connections, and remove its socket. */
async function end(
  server: Server,
  endpoint: Endpoint,
  connections: Connections,
): Promise<void> {
  const closed = new Promise<void>(resolve => {
    server.close(() => {
      resolve();
    });
  });
  connections.end();
  await closed;
  if (endpoint.kind === 'unix') await rm(endpoint.path, {force: true});
}

/** A listener's connections, each handed to the server of its protocol. */
class Connections {
  private readonly open = new Set<Socket>();
  private readonly http1: Http1Server;
  private readonly http2: Http2Server;

  constructor(options: ListenOptions) {
    this.http1 = http1Server(options);
    this.http2 = http2Server(options);
  }

  /** Take a connection over TLS, whose ALPN says its protocol. */
  takeTls(socket: TLSSocket): void {
    this.keep(socket);
    this.serve(socket, socket.alpnProtocol === 'h2');
  }

  /** Take a connection whose first bytes tell its protocol. */
  takePlain(socket: Socket): void {
    this.keep(socket);
    sniff(socket).then(
      isHttp2 => {
        this.serve(socket, isHttp2);
      },
      () => {
        socket.destroy();
      },
    );
  }

  /** End every connection, and the servers with them. */
  end(): void {
    for (const socket of this.open) {
      socket.destroy();
    }
    this.http2.close();
    this.http1.closeAllConnections();
  }

  private keep(socket: Socket): void {
    this.open.add(socket);
    socket.once('close', () => {
      this.open.delete(socket);
    });
    socket.on('error', () => {
      socket.destroy();
    });
  }

  private serve(socket: Socket, isHttp2: boolean): void {
    const server = isHttp2 ? this.http2 : this.http1;
    server.emit('connection', socket);
  }
}

/** Serves HTTP/1.1, and takes the tunnels asked for by an upgrade. */
function http1Server({request, tunnel}: ListenOptions): Http1Server {
  const server = createHttp1Server(request);
  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (tunnel === undefined) {
      socket.destroy();
      return;
    }
    const asked = upgradeRequest(req, socket, head);
    if (asked !== undefined) tunnel(asked);
  });
  server.on('clientError', (_error, socket: Duplex) => {
    socket.destroy();
  });
  return server;
}

/** Serves HTTP/2, and takes the tunnels asked for by an extended CONNECT. */
function http2Server({request, tunnel}: ListenOptions): Http2Server {
  const server = createHttp2Server(
    {settings: {enableConnectProtocol: tunnel !== undefined}},
    request,
  );
  server.on('session', widen);
  // A CONNECT is a tunnel's, or refused.
  server.on('connect', (req: Http2ServerRequest, res: Http2ServerResponse) => {
    if (tunnel === undefined) {
      res.writeHead(405).end();
      return;
    }
    const asked = connectRequest(req.stream, req.headers);
    if (asked !== undefined) tunnel(asked);
  });
  // A client that breaks its protocol loses its connection, not the listener.
  server.on('sessionError', () => {});
  return server;
}

/**
 * Whether a connection opens with HTTP/2's preface, reading no more than tells,
 * and leaving what it read to be read again.
 */
function sniff(socket: Socket): Promise<boolean> {
  return new Promise((resolve, reject) => {
    let read = Buffer.alloc(0);
    const done = (isHttp2: boolean): void => {
      socket.off('readable', onReadable);
      socket.off('error', reject);
      socket.off('end', onEnd);
      socket.unshift(read);
      resolve(isHttp2);
    };
    const onEnd = (): void => {
      reject(new Error('the connection ended before its first request'));
    };
    const onReadable = (): void => {
      for (
        let chunk: Buffer | null = socket.read() as Buffer | null;
        chunk !== null;
        chunk = socket.read() as Buffer | null
      ) {
        read = Buffer.concat([read, chunk]);
      }
      const length = Math.min(read.length, PREFACE.length);
      const matches = read
        .subarray(0, length)
        .equals(PREFACE.subarray(0, length));
      if (!matches) {
        done(false);
      } else if (length === PREFACE.length) {
        done(true);
      }
    };
    socket.on('readable', onReadable);
    socket.once('error', reject);
    socket.once('end', onEnd);
  });
}

/** Make `path` free to listen on: a socket no one answers on is removed. */
async function claim(path: string): Promise<void> {
  const answered = await new Promise<boolean>(resolve => {
    const probe = connect(path);
    probe.once('connect', () => {
      probe.destroy();
      resolve(true);
    });
    probe.once('error', () => {
      resolve(false);
    });
  });
  if (answered) throw new Error(`another process serves on ${path}`);
  await rm(path, {force: true});
}
