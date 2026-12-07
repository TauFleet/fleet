/**
 * How a program reaches a service, wherever it runs: in a box, through the
 * box's services socket, as the box; elsewhere, as a client of the gateway,
 * at its address, saying its token, if any. Every transport to an address in
 * a process shares one HTTP/2 connection, made as a call needs it.
 * @module @sleepymug/fleet-service-client/transport
 */

import {existsSync} from 'node:fs';
import type {Transport} from '@connectrpc/connect';
import {gatewayAddress, gatewayToken} from '@sleepymug/fleet-protocol/address';
import {
  BOX_LAYOUT,
  SERVICES_SOCKET_VARIABLE,
} from '@sleepymug/fleet-protocol/layout';
import {
  connectTransport,
  dial,
  type Dialed,
} from '@sleepymug/fleet-protocol/net';
import {servicePath} from '@sleepymug/fleet-protocol/wire';

type Env = Readonly<Record<string, string | undefined>>;

/** Where a program reaches the services, and the token it says there. */
export interface ServiceAddress {
  /** A socket's path, or the gateway's URL. */
  address: string;
  /** The token said to the gateway, as a client of it; none from a box. */
  token?: string;
}

/**
 * Calls to the service `name`, in Connect's protocol and protobuf's binary
 * form, at the address {@link serviceAddress} finds, at the service's path,
 * `/services/<name>`.
 */
export function serviceTransport(
  name: string,
  env: Env = process.env,
): Transport {
  return connectTransport(upstreamOf(serviceAddress(env)), servicePath(name));
}

/**
 * Where a program reaches the services: in a box, the box's own socket,
 * `$FLEET_SERVICES_SOCKET`, which the helper gives every program it runs, or
 * `/run/fleet/box/services.sock`; elsewhere, the gateway's address, with its
 * token, `$FLEET_ADDRESS` and `$FLEET_TOKEN`.
 */
export function serviceAddress(env: Env = process.env): ServiceAddress {
  const named = env[SERVICES_SOCKET_VARIABLE] ?? '';
  if (named.trim() !== '') return {address: named};
  if (existsSync(BOX_LAYOUT.servicesSocket)) {
    return {address: BOX_LAYOUT.servicesSocket};
  }
  const token = gatewayToken(env);
  return {
    address: gatewayAddress(env),
    ...(token === undefined ? {} : {token}),
  };
}

/** The connection to each address, with its token, which a process shares. */
const upstreams = new Map<string, Dialed>();

/**
 * The connection to `address`, made as a call needs it, and again once it is
 * lost; an idle one keeps no process alive.
 */
function upstreamOf({address, token}: ServiceAddress): Dialed {
  const key = `${address}\n${token ?? ''}`;
  let upstream = upstreams.get(key);
  if (upstream === undefined) {
    upstream = dial(address, token);
    upstreams.set(key, upstream);
  }
  return upstream;
}
