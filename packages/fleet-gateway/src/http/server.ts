/**
 * The gateway's HTTP/2 surface (fleet-protocol's wire): its sockets, each
 * taking HTTP/2 and HTTP/1.1 alike (fleet-protocol's net), for three audiences.
 *
 * - Its clients', the gateway's user's alone, and, if asked, a TCP port,
 *   plain or TLS, as harnesses and services' servers reach it, each call's
 *   principal found first (../auth/principal.ts): the user its token is of,
 *   as the authenticator finds it, on either alike; a call without one
 *   refused. There, for a principal holding `fleet:call`
 *   (../caps/caps.ts): the gateway's own API, `fleet.gateway.v1.Boxes`,
 *   `Images`, `Services`, `Models` and `Caps`; a box's API at
 *   `/boxes/<id>/`, carried to the helper of the box, which is started, but
 *   `Box.Terminal`, which the gateway serves itself (../api/terminal.ts),
 *   each of a box its principal manages; and a call of a model, at
 *   `/models/messages`, in pi-messages, pi-ai's own wire (./messages.ts),
 *   which refuses a call without a principal as that wire has it. A service
 *   at `/services/<name>/`, the principal's own, else the public one, for
 *   one holding its `call`, carried to its server, which is told the call
 *   is a client's, and whose, and the caps it holds of the service, but the
 *   gateway's own, `tau`, which it serves itself (../api/tau.ts), for one
 *   holding `tau:call`; and a service's tunnel, served as its principal's,
 *   registered first, then its caps declared, a public service a holder's
 *   of `fleet:services.public`.
 * - Its boxes' helpers', in a folder every box mounts: a helper's tunnel,
 *   saying its box's token.
 * - Each box's own, in a folder that box alone mounts, the box's programs'
 *   address of the gateway, each call the box's, the one whose socket it came
 *   on, of its owner's, doing what it holds: what the clients' socket takes
 *   but tunnels, a service's server told the box, its labels, its owner and
 *   its lineage as the gateway knows them (docs/fleet-gateway/fleet.md).
 *
 * Nothing else is taken on either, and what a caller says of fleet's own,
 * in its `fleet-` headers, is said again by the gateway alone. A call is
 * routed in ./calls.ts, a tunnel taken in ./tunnels.ts, each once its caller
 * is found (./callers.ts).
 * @module @sleepymug/fleet-gateway/http/server
 */

import {mkdir} from 'node:fs/promises';
import {dirname} from 'node:path';
import {Code, ConnectError} from '@connectrpc/connect';
import {BOX_LAYOUT} from '@sleepymug/fleet-protocol/layout';
import {
  listen,
  refuse,
  type Listener,
  type Request,
  type Response,
  type TunnelRequest,
} from '@sleepymug/fleet-protocol/net';
import type {Authenticator} from '../auth/authenticator.ts';
import type {BoxSockets, FleetGateway} from '../gateway.ts';
import {Callers} from './callers.ts';
import {Calls} from './calls.ts';
import {Tunnels} from './tunnels.ts';

/** Where the gateway listens. */
export interface Sockets {
  /** Its clients' socket, the gateway's user's alone. */
  clients: string;
  /** Its boxes' helpers' socket, in a folder every box mounts. */
  boxes: string;
}

/**
 * A TCP port the gateway's clients reach it on too: an address,
 * `http://host:port`, or `https://host:port` with `tls`, its certificate and
 * key, PEM.
 */
export interface TcpOptions {
  address: string;
  tls?: {cert: string | Buffer; key: string | Buffer};
}

/** How the gateway is served, beyond its sockets. */
export interface ServeOptions {
  /** What finds the user a token is of, as every call says one. */
  authenticator: Authenticator;
  /** A TCP port its users reach it on too; none served without it. */
  tcp?: TcpOptions;
  /** Told what goes wrong outside a call. */
  log?: (message: string) => void;
}

/** The gateway, served on its sockets until it is closed. */
export interface Serving {
  /** The TCP address listened on, its port as bound, if one was asked. */
  readonly tcp: string | undefined;
  close(): Promise<void>;
}

/** Serve `gateway` on its sockets. */
export async function serve(
  gateway: FleetGateway,
  sockets: Sockets,
  {authenticator, tcp: tcpOptions, log = () => {}}: ServeOptions,
): Promise<Serving> {
  const callers = new Callers(gateway, authenticator, log);
  const calls = new Calls(gateway, callers, log);
  const tunnels = new Tunnels(gateway, callers, log);
  const toClients = {
    request: (req: Request, res: Response): void => {
      void calls.fromClients(req, res);
    },
    tunnel: (request: TunnelRequest): void => {
      void tunnels.fromClients(request);
    },
  };
  const listeners: Listener[] = [];
  const own = new OwnSockets(calls);
  const closeAll = async (): Promise<void> => {
    const closing = listeners.map(listener => listener.close());
    await Promise.allSettled([...closing, own.closeAll()]);
  };
  try {
    listeners.push(await listen(sockets.clients, {mode: 0o600, ...toClients}));
    let tcp: Listener | undefined;
    if (tcpOptions !== undefined) {
      const {address, tls} = tcpOptions;
      tcp = await listen(address, {...toClients, tls});
      listeners.push(tcp);
    }
    await mkdir(dirname(sockets.boxes), {recursive: true, mode: 0o700});
    // The boxes' root, whoever it is on this machine, reaches it through the
    // folder the box mounts.
    const boxes = await listen(sockets.boxes, {
      mode: 0o666,
      request: refuseOnHelpers,
      tunnel: request => {
        tunnels.fromBoxes(request);
      },
    });
    listeners.push(boxes);
    const stop = await gateway.serveSockets(own);
    return {
      tcp: tcp?.address,
      close: async () => {
        stop();
        await closeAll();
      },
    };
  } catch (error) {
    await closeAll();
    throw error;
  }
}

/** Refuse a call on the socket of the boxes' helpers, which takes none. */
function refuseOnHelpers(req: Request, res: Response): void {
  refuse(
    req,
    res,
    new ConnectError(
      `fleet: a box's programs reach the gateway on its own socket, ${BOX_LAYOUT.socket}`,
      Code.NotFound,
    ),
  );
}

/**
 * Each box's own socket, which anyone in the box may open, since the box is
 * its own; it takes no tunnel, so no box serves a service.
 */
class OwnSockets implements BoxSockets {
  /** Each socket served, by its box's id. */
  private readonly listeners = new Map<string, Listener>();

  constructor(private readonly calls: Calls) {}

  async open(id: string, path: string): Promise<void> {
    const listener = await listen(path, {
      mode: 0o666,
      request: (req, res) => {
        this.calls.fromBox(id, req, res);
      },
    });
    this.listeners.set(id, listener);
  }

  async close(id: string): Promise<void> {
    const listener = this.listeners.get(id);
    this.listeners.delete(id);
    await listener?.close();
  }

  /** Stop serving every one. */
  async closeAll(): Promise<void> {
    const listeners = [...this.listeners.values()];
    await Promise.allSettled(listeners.map(listener => listener.close()));
    this.listeners.clear();
  }
}
