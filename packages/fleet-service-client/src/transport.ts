/**
 * How a program reaches a service, wherever it runs, at the gateway's address
 * (./address.ts): in a box, the box's own socket, as the box; elsewhere, as a
 * client of the gateway, saying its token, if any. Every transport to an
 * address in a process shares one HTTP/2 connection, made as a call needs it.
 * @module @sleepymug/fleet-service-client/transport
 */

import type {Transport} from '@connectrpc/connect';
import {
  connectTransport,
  dial,
  type Dialed,
} from '@sleepymug/fleet-protocol/net';
import {servicePath} from '@sleepymug/fleet-protocol/wire';
import {gatewayAddress, type GatewayAddress} from './address.ts';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Calls to the service `name`, in Connect's protocol and protobuf's binary
 * form, at the gateway's address, as {@link gatewayAddress} finds it, at the
 * service's path, `/services/<name>`.
 */
export function serviceTransport(
  name: string,
  env: Env = process.env,
): Transport {
  return connectTransport(upstreamOf(gatewayAddress(env)), servicePath(name));
}

/** The connection to each address, with its token, which a process shares. */
const upstreams = new Map<string, Dialed>();

/**
 * The connection to `address`, made as a call needs it, and again once it is
 * lost; an idle one keeps no process alive.
 */
function upstreamOf({address, token}: GatewayAddress): Dialed {
  const key = `${address}\n${token ?? ''}`;
  let upstream = upstreams.get(key);
  if (upstream === undefined) {
    upstream = dial(address, token);
    upstreams.set(key, upstream);
  }
  return upstream;
}
