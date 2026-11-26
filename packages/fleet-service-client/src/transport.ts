/**
 * How a program reaches a service, wherever it runs: in a box, through the
 * box's services socket; elsewhere, as a client of the gateway, at its
 * address. Every transport to a socket in a process shares one HTTP/2
 * connection, made as a call needs it.
 * @module @sleepymug/fleet-service-client/transport
 */

import {existsSync} from 'node:fs';
import {connect} from 'node:net';
import type {Transport} from '@connectrpc/connect';
import {
  createConnectTransport,
  Http2SessionManager,
} from '@connectrpc/connect-node';
import {gatewayAddress} from '@sleepymug/fleet-protocol/address';
import {
  BOX_LAYOUT,
  SERVICES_SOCKET_VARIABLE,
} from '@sleepymug/fleet-protocol/layout';
import {servicePath} from '@sleepymug/fleet-protocol/wire';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Calls to the service `name`, in Connect's protocol and protobuf's binary
 * form, through the socket {@link serviceSocket} finds, at the service's
 * path, `/services/<name>`.
 */
export function serviceTransport(
  name: string,
  env: Env = process.env,
): Transport {
  return createConnectTransport({
    baseUrl: `${ORIGIN}${servicePath(name)}`,
    httpVersion: '2',
    useBinaryFormat: true,
    sessionManager: sessionOf(serviceSocket(env)),
  });
}

/**
 * The socket a program reaches the services on: in a box, the box's own,
 * `$FLEET_SERVICES_SOCKET`, which the helper gives every program it runs, or
 * `/run/fleet/box/services.sock`; elsewhere, the gateway's address.
 */
export function serviceSocket(env: Env = process.env): string {
  const named = env[SERVICES_SOCKET_VARIABLE] ?? '';
  if (named.trim() !== '') return named;
  if (existsSync(BOX_LAYOUT.servicesSocket)) return BOX_LAYOUT.servicesSocket;
  return gatewayAddress(env);
}

/** The origin every call names, since a socket names its server. */
const ORIGIN = 'http://fleet';

/**
 * The connection to each socket, by its path, which a process's calls share.
 */
const sessions = new Map<string, Http2SessionManager>();

/**
 * The connection to `socket`, made as a call needs it, and again once it is
 * lost; an idle one keeps no process alive.
 */
function sessionOf(socket: string): Http2SessionManager {
  let session = sessions.get(socket);
  if (session === undefined) {
    session = new Http2SessionManager(
      ORIGIN,
      {},
      {createConnection: () => connect(socket)},
    );
    sessions.set(socket, session);
  }
  return session;
}
