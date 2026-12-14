/**
 * `fleet login <address>`: the client's config file made to reach the gateway
 * at an address, saying a token there, once the gateway answers to it as a
 * user's.
 * @module @sleepymug/fleet/cli/gateway-login
 */

import {resolve} from 'node:path';
import {endpointOf} from '@sleepymug/fleet-protocol/net';
import {writeClientConfig} from '@sleepymug/fleet-service-client/address';
import {Fleet} from '../fleet.ts';

/** What `fleet login` is given. */
export interface LoginOptions {
  /** The gateway's address: a URL, or a socket's path, from `cwd`. */
  address: string;
  /** The token said there, a user's. */
  token: string;
  /** The client's config file, written with the address and the token. */
  configFile: string;
  /** The folder a socket's path is from. */
  cwd: string;
}

/**
 * Reach the gateway at `address`, saying `token`, and, once it answers, write
 * the client's config file, in place of what it said, so that the client
 * reaches it so from then on; gives the address as written.
 * @throws FleetUnreachable when no gateway answers there; the gateway's
 *     ConnectError when it refuses the token; and nothing is written then.
 */
export async function loginTo({
  address,
  token,
  configFile,
  cwd,
}: LoginOptions): Promise<string> {
  const said = token.trim();
  if (said === '') throw new Error('fleet: login takes a token');
  const at =
    endpointOf(address).kind === 'unix' ? resolve(cwd, address) : address;
  const fleet = await Fleet.connect({address: at, token: said});
  await fleet.close();
  await writeClientConfig(configFile, {address: at, token: said});
  return at;
}
