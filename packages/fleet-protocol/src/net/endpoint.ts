/**
 * Where an end listens, or dials, as an address says it: a Unix socket's
 * path, or a URL, `http://host:port` for plain TCP and `https://host:port`
 * for TLS. HTTP/2 goes over either, as over a socket.
 * @module @sleepymug/fleet-protocol/net/endpoint
 */

import {connect, isIP, type Socket} from 'node:net';
import {connect as connectTls} from 'node:tls';

/** The authority a call names on a socket, since a socket names its server. */
export const AUTHORITY = 'fleet';

/** An address, read. */
export type Endpoint =
  | {readonly kind: 'unix'; readonly path: string}
  | {
      readonly kind: 'tcp';
      readonly host: string;
      readonly port: number;
      readonly tls: boolean;
    };

/**
 * The endpoint `address` names: a URL, `http:` or `https:`, its host and
 * port; anything else, a socket's path.
 */
export function endpointOf(address: string): Endpoint {
  if (!/^https?:\/\//u.test(address)) return {kind: 'unix', path: address};
  const url = new URL(address);
  const tls = url.protocol === 'https:';
  if ((url.pathname !== '/' && url.pathname !== '') || url.search !== '') {
    throw new Error(`fleet: ${address} names a host and a port alone`);
  }
  return {
    kind: 'tcp',
    // A URL's IPv6 host is bracketed, as Node's sockets do not take it.
    host: url.hostname.replace(/^\[(.*)\]$/u, '$1'),
    port: url.port === '' ? (tls ? 443 : 80) : Number(url.port),
    tls,
  };
}

/** The origin calls to `address` name: its URL's, or fleet's for a socket. */
export function originOf(address: string): string {
  const endpoint = endpointOf(address);
  return endpoint.kind === 'unix'
    ? `http://${AUTHORITY}`
    : new URL(address).origin;
}

/**
 * A connection to `address`; over TLS, asking for `protocol` by ALPN, as
 * HTTP/2's `h2` or HTTP/1.1's `http/1.1`.
 */
export function connectTo(
  address: string,
  protocol: 'h2' | 'http/1.1',
): Socket {
  const endpoint = endpointOf(address);
  if (endpoint.kind === 'unix') return connect(endpoint.path);
  // Each write goes out at once: held back until what went before it is
  // acknowledged, a call through a tunnel, whose frames are several writes,
  // takes tens of milliseconds more, however near its server.
  if (!endpoint.tls) {
    return connect(endpoint.port, endpoint.host).setNoDelay();
  }
  return connectTls({
    host: endpoint.host,
    port: endpoint.port,
    // A host named by its IP address is checked against the certificate's IP
    // addresses, and SNI names no IP address.
    ...(isIP(endpoint.host) === 0 ? {servername: endpoint.host} : {}),
    ALPNProtocols: [protocol],
  }).setNoDelay();
}
