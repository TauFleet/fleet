/**
 * Where the gateway keeps its things, in its home.
 * @module @sleepymug/fleet-gateway/home
 */

import {homedir} from 'node:os';
import {isAbsolute, join, resolve} from 'node:path';
import {GATEWAY_SOCKET} from '@sleepymug/fleet-protocol/layout';

/** The places in a fleet home, as `fleetPaths` gives them. */
export interface FleetPaths {
  home: string;
  /** The socket its clients reach it on. */
  socket: string;
  /**
   * The folder of the socket its boxes' helpers reach it on, which every box
   * mounts.
   */
  gatewayDir: string;
  /** That socket. */
  gatewaySocket: string;
  /**
   * The folders of the boxes' own sockets, one a box, by its id, which that
   * box alone mounts: outside {@link FleetPaths.gatewayDir}, which every box
   * mounts.
   */
  boxSockets: string;
  /** The records of its boxes (./boxes/registry.ts). */
  boxes: string;
  /**
   * Trees by their digest: services' packages and clients, and what the clients
   * import (./store.ts).
   */
  store: string;
  /** The services' specs, as staged (./services/specs.ts). */
  specs: string;
  /** The images admitted (./images/registry.ts). */
  images: string;
  /**
   * What its models keep: the credentials, each user's and the public, and
   * the log of their usage (./models/models.ts).
   */
  models: string;
  /** What each holder holds, its caps (./caps/caps.ts). */
  caps: string;
}

/**
 * The gateway's home: `$FLEET_HOME`, or `configured`, as its config file
 * says it, or `~/.fleet`.
 */
export function fleetHome(
  env: Readonly<Record<string, string | undefined>> = process.env,
  configured?: string,
): string {
  const given = (env.FLEET_HOME ?? '').trim();
  if (given !== '') return resolve(given);
  return configured ?? join(homedir(), '.fleet');
}

/** The places in a fleet home. */
export function fleetPaths(home: string): FleetPaths {
  if (!isAbsolute(home)) {
    throw new Error(
      `fleet: the home is an absolute path, not ${JSON.stringify(home)}`,
    );
  }
  const gatewayDir = join(home, 'gateway');
  return {
    home,
    socket: join(home, 'fleet.sock'),
    gatewayDir,
    gatewaySocket: join(gatewayDir, GATEWAY_SOCKET),
    boxSockets: join(home, 'box-sockets'),
    boxes: join(home, 'boxes'),
    store: join(home, 'store'),
    specs: join(home, 'specs'),
    images: join(home, 'images'),
    models: join(home, 'models'),
    caps: join(home, 'caps.json'),
  };
}
