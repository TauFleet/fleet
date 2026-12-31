/**
 * The gateway's HTTP/2 surface: the sockets it listens on, each for its own
 * callers. What is at each path is in docs/fleet-gateway/index.md, under "Its
 * HTTP/2 surface".
 *
 * - **The clients' socket**, and a TCP port if asked: a call is that of the
 *   user whose token it says, or whose session a browser does. A service's
 *   server opens its tunnel here, and a browser a terminal in a box. The TCP
 *   port, which alone a browser reaches, serves the web UI too.
 * - **The boxes' socket**, which every box mounts: a box's helper opens its
 *   tunnel here, saying its box's token. It takes no calls.
 * - **Each box's own socket**, which that box alone mounts: a call is the
 *   box's, whichever of its programs makes it. It takes no tunnels.
 *
 * ./callers.ts finds whose a client's call is, ./calls.ts routes and serves
 * calls, ./tunnels.ts takes tunnels, ./terminals.ts runs terminals, and
 * ./web.ts serves the web UI. Each asks the gateway's parts
 * (../gateway.ts), and holds nothing itself.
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
  type ListenOptions,
  type Request,
  type Response,
  type TunnelRequest,
} from '@sleepymug/fleet-protocol/net';
import {terminalBoxOf, WEB_PATH} from '@sleepymug/fleet-protocol/wire';
import type {SocketServer} from '../boxes/sockets.ts';
import type {FleetGateway} from '../gateway.ts';
import {Callers} from './callers.ts';
import {Calls} from './calls.ts';
import {Terminals} from './terminals.ts';
import {Tunnels} from './tunnels.ts';
import {Web, webDir} from './web.ts';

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
  /**
   * Whether the gateway is served without the port when another process has it,
   * which the log says, as when nobody asked for the port.
   */
  optional?: boolean;
}

/** How the gateway is served, beyond its sockets. */
export interface ServeOptions {
  /** A TCP port its users reach it on too; none served without it. */
  tcp?: TcpOptions;
  /** Told what goes wrong outside a call. */
  log?: (message: string) => void;
}

/** The gateway, served on its sockets until it is closed. */
export interface Serving {
  /** The TCP address listened on, its port as bound, if one was asked. */
  readonly tcp: string | undefined;
  /** Where the web UI is there, if it is served. */
  readonly web: string | undefined;
  close(): Promise<void>;
}

/** Serve `gateway` on its sockets. */
export async function serve(
  gateway: FleetGateway,
  sockets: Sockets,
  {tcp: tcpOptions, log = () => {}}: ServeOptions = {},
): Promise<Serving> {
  const callers = new Callers(gateway, log);
  const calls = new Calls(gateway, callers, log);
  const tunnels = new Tunnels(gateway, callers, log);
  const terminals = new Terminals(gateway, callers, log);
  const toClients = {
    request: (req: Request, res: Response): void => {
      void calls.fromClients(req, res);
    },
    tunnel: (request: TunnelRequest): void => {
      const box = terminalBoxOf(request.path);
      void (box === undefined
        ? tunnels.fromClients(request)
        : terminals.open(request, box));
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
    let tcp: ServedTcp | undefined;
    if (tcpOptions !== undefined) {
      tcp = await listenTcp(tcpOptions, toClients, log);
      if (tcp !== undefined) listeners.push(tcp.listener);
    }
    await mkdir(dirname(sockets.boxes), {recursive: true, mode: 0o700});
    // The boxes' root, whoever it is on this machine, reaches it through the
    // folder the box mounts.
    const boxes = await listen(sockets.boxes, {
      mode: 0o666,
      request: refuseOnHelpers,
      tunnel: request => {
        void tunnels.fromBoxes(request);
      },
    });
    listeners.push(boxes);
    const stop = await gateway.boxes.serveSockets(own);
    return {
      tcp: tcp?.listener.address,
      web: tcp?.web,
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

/** The TCP port, listened on. */
interface ServedTcp {
  readonly listener: Listener;
  /** Where the web UI is there, if it is served. */
  readonly web: string | undefined;
}

/**
 * Take on a TCP port what the clients' socket takes, and serve the web UI; none
 * for an optional port that another process has.
 */
async function listenTcp(
  {address, tls, optional = false}: TcpOptions,
  toClients: Pick<ListenOptions, 'request' | 'tunnel'>,
  log: (message: string) => void,
): Promise<ServedTcp | undefined> {
  const ui = await Web.load(webDir(), log);
  let listener: Listener;
  try {
    listener = await listen(address, {
      ...toClients,
      tls,
      request: (req, res) => {
        if (!ui.answer(req, res)) toClients.request(req, res);
      },
    });
  } catch (error) {
    if (!optional || !isTaken(error)) throw error;
    log(
      `another process has ${address}, so the web UI is not served: say another port with --listen, or none`,
    );
    return undefined;
  }
  const web = new URL(WEB_PATH, listener.address).href;
  return {listener, web: ui.isThere ? web : undefined};
}

/** Whether `error` says that another process has the port listened on. */
function isTaken(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'EADDRINUSE';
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
class OwnSockets implements SocketServer {
  /** Each socket served, by its box's id. */
  private readonly listeners = new Map<string, Listener>();

  constructor(private readonly calls: Calls) {}

  async open(id: string, path: string): Promise<void> {
    const listener = await listen(path, {
      mode: 0o666,
      request: (req, res) => {
        void this.calls.fromBox(id, req, res);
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
