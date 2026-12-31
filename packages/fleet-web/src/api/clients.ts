/**
 * The gateway's API, as the UI calls it: `fleet.gateway.v1`, and tau's, which
 * the gateway serves as its service `tau`. Nothing else in the UI knows how a
 * call is made, or where.
 */

import {type Client, createClient, type Transport} from '@connectrpc/connect';
import {createConnectTransport} from '@connectrpc/connect-web';
import {
  Boxes,
  Caps,
  Images,
  Models,
  Services,
  Sessions,
  Users,
  Volumes,
} from '@sleepymug/fleet-protocol/gateway';
import {servicePath} from '@sleepymug/fleet-protocol/wire';
import {Agents, Runs} from '@sleepymug/tau/rpc/schema';

/** The gateway's API. */
export interface Api {
  readonly boxes: Client<typeof Boxes>;
  readonly caps: Client<typeof Caps>;
  readonly images: Client<typeof Images>;
  readonly models: Client<typeof Models>;
  readonly services: Client<typeof Services>;
  readonly sessions: Client<typeof Sessions>;
  readonly users: Client<typeof Users>;
  readonly volumes: Client<typeof Volumes>;
  /** The agents of every tau backend the user reaches. */
  readonly agents: Client<typeof Agents>;
  /** Their runs. */
  readonly runs: Client<typeof Runs>;
}

/** The API over `gateway`, and tau's over `tau`. */
export function apiOver(gateway: Transport, tau: Transport): Api {
  return {
    boxes: createClient(Boxes, gateway),
    caps: createClient(Caps, gateway),
    images: createClient(Images, gateway),
    models: createClient(Models, gateway),
    services: createClient(Services, gateway),
    sessions: createClient(Sessions, gateway),
    users: createClient(Users, gateway),
    volumes: createClient(Volumes, gateway),
    agents: createClient(Agents, tau),
    runs: createClient(Runs, tau),
  };
}

/** The API of the gateway that serves this page. */
export function gatewayApi(): Api {
  const {origin} = window.location;
  return apiOver(
    createConnectTransport({baseUrl: origin}),
    createConnectTransport({baseUrl: `${origin}${servicePath('tau')}`}),
  );
}
