/**
 * Where a client reaches the gateway: its address, which is all a client
 * knows of it, and the token it says there, if the gateway asks for one. The
 * gateway's home, where it keeps its things, is the gateway's alone
 * (@sleepymug/fleet-gateway/gateway's `fleetHome`).
 * @module @sleepymug/fleet-protocol/address
 */

import {homedir} from 'node:os';
import {join, resolve} from 'node:path';

type Env = Readonly<Record<string, string | undefined>>;

/** The variable that names the gateway's address in place of the default. */
export const ADDRESS_VARIABLE = 'FLEET_ADDRESS';

/** The variable that holds the token a client says to the gateway. */
export const GATEWAY_TOKEN_VARIABLE = 'FLEET_TOKEN';

/**
 * The gateway's address: `$FLEET_ADDRESS`, a socket's path or a URL,
 * `http://host:port` or `https://host:port`; or `~/.fleet/fleet.sock`, the
 * clients' socket of a gateway in its default home.
 */
export function gatewayAddress(env: Env = process.env): string {
  const given = (env[ADDRESS_VARIABLE] ?? '').trim();
  if (given === '') return join(homedir(), '.fleet', 'fleet.sock');
  return /^https?:\/\//u.test(given) ? given : resolve(given);
}

/** The token a client says to the gateway, `$FLEET_TOKEN`, if any. */
export function gatewayToken(env: Env = process.env): string | undefined {
  const given = (env[GATEWAY_TOKEN_VARIABLE] ?? '').trim();
  return given === '' ? undefined : given;
}
