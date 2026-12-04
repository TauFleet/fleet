/**
 * Where a client reaches the gateway: its address, which is all a client
 * knows of it. The gateway's home, where it keeps its things, is the
 * gateway's alone (@sleepymug/fleet-gateway/gateway's `fleetHome`).
 * @module @sleepymug/fleet-protocol/address
 */

import {homedir} from 'node:os';
import {join, resolve} from 'node:path';

type Env = Readonly<Record<string, string | undefined>>;

/** The variable that names the gateway's address in place of the default. */
export const ADDRESS_VARIABLE = 'FLEET_SOCKET';

/**
 * The gateway's address, its clients' socket: `$FLEET_SOCKET`, or
 * `~/.fleet/fleet.sock`, where a gateway in its default home serves.
 */
export function gatewayAddress(env: Env = process.env): string {
  const given = env[ADDRESS_VARIABLE] ?? '';
  return given.trim() === ''
    ? join(homedir(), '.fleet', 'fleet.sock')
    : resolve(given);
}
