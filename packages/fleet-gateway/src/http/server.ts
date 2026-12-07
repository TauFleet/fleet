/**
 * The gateway's HTTP/2 surface (fleet-protocol's wire): its sockets, each
 * taking HTTP/2 and HTTP/1.1 alike (fleet-protocol's net), for three audiences.
 *
 * - Its clients', its owner's alone, and, if asked, a TCP port, plain or TLS,
 *   as harnesses and services' servers reach it, each call's principal found
 *   first (../auth/principal.ts): on the socket, the gateway's owner, unless
 *   the call says a token; a token's user, as the authenticator finds it; a
 *   call over TCP without one refused. There: the gateway's own API,
 *   `fleet.gateway.v1.Boxes`, `Images` and `Services`; a
 *   box's API at `/boxes/<id>/`, carried to the helper of the box, which
 *   is started, but `Box.Terminal`, which the gateway serves itself
 *   (../api/terminal.ts), each of a box its principal reaches; a service at
 *   `/services/<name>/`, carried to its server, which is told the call is
 *   a client's, and, a public one, whose; and a service's tunnel, served
 *   as its principal's, a public service an admin's.
 * - Its boxes' helpers', in a folder every box mounts: a helper's tunnel,
 *   saying its box's token.
 * - Each box's own, in a folder that box alone mounts, which the box's
 *   programs reach: a service at `/services/<name>/`, carried to the
 *   service's server, told the box and its labels as the gateway knows
 *   them, if the box was made with the service; the box is the one whose
 *   socket the call came on.
 *
 * Nothing else is taken on either, and what a caller says of fleet's own,
 * in its `fleet-` headers, is said again by the gateway alone.
 * @module @sleepymug/fleet-gateway/http/server
 */

import {mkdir} from 'node:fs/promises';
import {dirname} from 'node:path';
import {
  Code,
  ConnectError,
  createContextValues,
  type ConnectRouter,
  type Interceptor,
} from '@connectrpc/connect';
import {connectNodeAdapter} from '@connectrpc/connect-node';
import {Box} from '@sleepymug/fleet-protocol/box';
import {BOX_LAYOUT} from '@sleepymug/fleet-protocol/layout';
import {
  HEADERS,
  HELPER_PROTOCOL,
  routeOf,
  tokenOf,
  TUNNEL_PATH,
  TUNNEL_PROTOCOL,
  encodeCaller,
  type TunnelKind,
} from '@sleepymug/fleet-protocol/wire';
import {Reason} from '@sleepymug/fleet-protocol/gateway';
import {
  forward,
  listen,
  refuse,
  type Listener,
  type Request,
  type Response,
  type TunnelRequest,
} from '@sleepymug/fleet-protocol/net';
import type {Authenticator} from '../auth/authenticator.ts';
import {
  isAdmin,
  OWNER,
  ownerIdOf,
  PRINCIPAL,
  type Principal,
} from '../auth/principal.ts';
import {boxesRoutes} from '../api/boxes.ts';
import {imagesRoutes} from '../api/images.ts';
import {servicesRoutes} from '../api/services.ts';
import {TERMINAL_BOX, terminalRoutes} from '../api/terminal.ts';
import {reasonOf} from '../failure.ts';
import type {FleetGateway} from '../gateway.ts';
import type {Registration} from '../services/registrations.ts';
import {messageOf} from '../util/error.ts';

/** Where the gateway listens. */
export interface Sockets {
  /** Its clients' socket, its owner's alone. */
  clients: string;
  /** Its boxes' helpers' socket, in a folder every box mounts. */
  boxes: string;
}

/** How the gateway is served, beyond its sockets. */
export interface ServeOptions {
  /** Told what goes wrong outside a call. */
  log?: (message: string) => void;
  /** Finds the user a call's token is of; without it, no token is known. */
  authenticator?: Authenticator;
  /**
   * A TCP port its clients reach it on too: an address, `http://host:port`,
   * or `https://host:port` with `tls`, its certificate and key, PEM.
   */
  tcp?: {address: string; tls?: {cert: string | Buffer; key: string | Buffer}};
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
  {log = () => {}, authenticator, tcp: tcpOptions}: ServeOptions = {},
): Promise<Serving> {
  // A failure that is no ConnectError is the gateway's own bug, which its
  // caller sees only as internal.
  const interceptors: Interceptor[] = [
    next => async req => {
      try {
        return await next(req);
      } catch (error) {
        if (!(error instanceof ConnectError)) {
          log(
            `${req.method.name} failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
          );
        }
        throw error;
      }
    },
  ];
  // Each client's call's principal, found before it is routed.
  const principals = new WeakMap<Request, Principal>();
  const api = connectNodeAdapter({
    interceptors,
    contextValues: req =>
      createContextValues().set(PRINCIPAL, principals.get(req as Request)),
    routes: (router: ConnectRouter) => {
      boxesRoutes(gateway)(router);
      imagesRoutes(gateway)(router);
      servicesRoutes(gateway)(router);
    },
  });
  // A terminal's box, from its call's path, which the adapter is given
  // without it.
  const terminalBoxes = new WeakMap<Request, string>();
  const terminals = connectNodeAdapter({
    interceptors,
    routes: terminalRoutes(gateway),
    contextValues: req =>
      createContextValues()
        .set(TERMINAL_BOX, terminalBoxes.get(req as Request) ?? '')
        .set(PRINCIPAL, principals.get(req as Request)),
  });
  /** A client's call, on the socket, or over TCP, which needs a token. */
  const fromClients =
    (overTcp: boolean) =>
    (req: Request, res: Response): void => {
      principalFor(authenticator, req.headers.authorization, overTcp).then(
        principal => {
          if (principal === undefined) {
            refuse(req, res, unauthenticated(req.headers.authorization));
            return;
          }
          principals.set(req, principal);
          const route = routeOf(req.url ?? '');
          if (route?.kind === 'box' && route.path === TERMINAL_PATH) {
            terminalBoxes.set(req, route.box);
            req.url = route.path;
            terminals(req, res);
            return;
          }
          fromClient(gateway, principal, req, res, api);
        },
        (error: unknown) => {
          log(`could not authenticate a call: ${messageOf(error)}`);
          refuse(req, res, ConnectError.from(error));
        },
      );
    };
  /** A service's server's tunnel, as its principal's. */
  const tunnelOf =
    (overTcp: boolean) =>
    (request: TunnelRequest): void => {
      principalFor(authenticator, request.headers.authorization, overTcp).then(
        principal => {
          if (principal === undefined) {
            request.refuse(
              401,
              unauthenticated(request.headers.authorization).message,
            );
          } else {
            void serviceTunnel(gateway, principal, request, log);
          }
        },
        (error: unknown) => {
          log(`could not authenticate a tunnel: ${messageOf(error)}`);
          request.refuse(500, messageOf(error));
        },
      );
    };
  const clients = await listen(sockets.clients, {
    mode: 0o600,
    request: fromClients(false),
    tunnel: tunnelOf(false),
  });
  let tcp: Listener | undefined;
  try {
    tcp =
      tcpOptions === undefined
        ? undefined
        : await listen(tcpOptions.address, {
            request: fromClients(true),
            tunnel: tunnelOf(true),
            ...(tcpOptions.tls === undefined ? {} : {tls: tcpOptions.tls}),
          });
  } catch (error) {
    await clients.close();
    throw error;
  }
  await mkdir(dirname(sockets.boxes), {recursive: true, mode: 0o700});
  let boxes: Listener;
  try {
    // The boxes' root, whoever it is on this machine, reaches it through the
    // folder the box mounts.
    boxes = await listen(sockets.boxes, {
      mode: 0o666,
      request: (req, res) => {
        refuse(
          req,
          res,
          new ConnectError(
            `fleet: a box's programs reach its services on its own socket, ${BOX_LAYOUT.servicesSocket}`,
            Code.NotFound,
          ),
        );
      },
      tunnel: request => {
        boxTunnel(gateway, request, log);
      },
    });
  } catch (error) {
    await clients.close();
    await tcp?.close();
    throw error;
  }
  // Each box's own, which anyone in the box may open, since the box is its own.
  const own = new Map<string, Listener>();
  const stop = await gateway.serveSockets({
    open: async (id, path) => {
      own.set(
        id,
        await listen(path, {
          mode: 0o666,
          request: (req, res) => {
            fromBox(gateway, id, req, res);
          },
        }),
      );
    },
    close: async id => {
      const listener = own.get(id);
      own.delete(id);
      await listener?.close();
    },
  });
  return {
    tcp: tcp?.address,
    close: async () => {
      stop();
      await Promise.allSettled([
        clients.close(),
        ...(tcp === undefined ? [] : [tcp.close()]),
        boxes.close(),
        ...[...own.values()].map(listener => listener.close()),
      ]);
      own.clear();
    },
  };
}

/** The path of `Box.Terminal` in a box's API. */
const TERMINAL_PATH = `/${Box.typeName}/${Box.method.terminal.name}`;

/** Whether a header is fleet's own, which only the gateway says. */
function fleets(name: string): boolean {
  return name.startsWith('fleet-');
}

/**
 * Who a client's call is from: on the socket, the gateway's owner, unless it
 * says a token; the user its bearer token is of, if the authenticator knows
 * it; undefined, for a token none is of, or a call over TCP without one.
 */
async function principalFor(
  authenticator: Authenticator | undefined,
  authorization: string | undefined,
  overTcp: boolean,
): Promise<Principal | undefined> {
  if (authorization === undefined || authorization === '') {
    return overTcp ? undefined : OWNER;
  }
  const token = /^Bearer\s+(\S+)$/iu.exec(authorization)?.[1];
  if (token === undefined || authenticator === undefined) return undefined;
  const user = await authenticator.authenticate(token);
  return user === undefined ? undefined : {kind: 'user', ...user};
}

/** Why a call with no principal is refused: what it said of a token. */
function unauthenticated(authorization: string | undefined): ConnectError {
  return new ConnectError(
    authorization === undefined || authorization === ''
      ? "fleet: a call over TCP says a user's token, as its bearer"
      : 'fleet: no user has the token the call says',
    Code.Unauthenticated,
  );
}

/** A call on the clients' socket, or over TCP. */
function fromClient(
  gateway: FleetGateway,
  principal: Principal,
  req: Request,
  res: Response,
  api: ReturnType<typeof connectNodeAdapter>,
): void {
  const route = routeOf(req.url ?? '');
  if (route === undefined) {
    refuse(
      req,
      res,
      new ConnectError(`fleet: nothing is at ${req.url ?? ''}`, Code.NotFound),
    );
    return;
  }
  if (route.kind === 'gateway') {
    api(req, res);
    return;
  }
  if (route.kind === 'service') {
    let registration;
    try {
      registration = gateway.serviceFor(route.name, {by: principal});
    } catch (error) {
      refuse(req, res, ConnectError.from(error));
      return;
    }
    // A token the call says is no server's to see.
    forward(req, res, registration.upstream, {
      path: route.path,
      drop: name => fleets(name) || name === 'authorization',
      headers: {
        [HEADERS.caller]: encodeCaller({
          caller: {case: 'client', value: {}},
          ...userFor(registration, ownerIdOf(principal)),
        }),
      },
    });
    return;
  }
  toBox(gateway, principal, route.box, route.path, req, res);
}

/**
 * A call of a box's API, carried to its helper: the box must be one its
 * principal reaches, and started, which the call does not do.
 */
function toBox(
  gateway: FleetGateway,
  principal: Principal,
  box: string,
  path: string,
  req: Request,
  res: Response,
): void {
  try {
    gateway.reach(box, principal);
    forward(req, res, gateway.box(box).started().upstream, {
      path,
      drop: name => fleets(name) || name === 'authorization',
    });
  } catch (error) {
    refuse(req, res, ConnectError.from(error));
  }
}

/**
 * A call on a box's own socket: a box's program's, to a service the box has.
 */
function fromBox(
  gateway: FleetGateway,
  box: string,
  req: Request,
  res: Response,
): void {
  const route = routeOf(req.url ?? '');
  if (route?.kind !== 'service') {
    refuse(
      req,
      res,
      new ConnectError(
        `fleet: a box reaches services alone, at /services/<name>/, not ${req.url ?? ''}`,
        Code.NotFound,
      ),
    );
    return;
  }
  try {
    const registration = gateway.serviceFor(route.name, {box});
    const caller = encodeCaller({
      caller: {
        case: 'box',
        value: {id: box, labels: {...gateway.labelsOf(box)}},
      },
      ...userFor(registration, gateway.ownerOf(box)),
    });
    // A token the call says is no server's to see.
    forward(req, res, registration.upstream, {
      path: route.path,
      drop: name => fleets(name) || name === 'authorization',
      headers: {[HEADERS.caller]: caller},
    });
  } catch (error) {
    refuse(req, res, ConnectError.from(error));
  }
}

/**
 * What a call tells a service of its user, `user`: a public service, the user;
 * a private one, its server's user's every call, nothing.
 */
function userFor(registration: Registration, user: string): {user?: string} {
  return registration.spec.public ? {user} : {};
}

/**
 * A service's server's tunnel, on the clients' socket, or over TCP, naming
 * the service and its spec: served as its principal's, a private service's
 * name its user's alone; a public service, an admin's.
 */
async function serviceTunnel(
  gateway: FleetGateway,
  principal: Principal,
  request: TunnelRequest,
  log: (message: string) => void,
): Promise<void> {
  if (!isTunnel(request, 'service')) {
    request.refuse(
      400,
      `fleet: a service's tunnel is a WebSocket at ${TUNNEL_PATH}, its subprotocol ${TUNNEL_PROTOCOL}, naming the service and its spec`,
    );
    return;
  }
  const name = String(request.headers[HEADERS.service] ?? '');
  try {
    const spec = await gateway.specForTunnel(
      name,
      String(request.headers[HEADERS.spec] ?? ''),
    );
    if (spec.public && !isAdmin(principal)) {
      request.refuse(
        403,
        `fleet: a public service is for an admin to serve; ${ownerIdOf(principal)} is a user`,
      );
      return;
    }
    const owner = ownerIdOf(principal);
    // Checked again now that the spec is found, so that two servers of one name
    // cannot both be taken.
    if (gateway.registrations.taken(spec, owner)) {
      request.refuse(409, `fleet: another server serves ${name} now`, {
        [HEADERS.reason]: Reason[Reason.NAME_TAKEN],
      });
      return;
    }
    gateway.registrations.register(
      spec,
      owner,
      request.accept(TUNNEL_PROTOCOL),
    );
  } catch (error) {
    const reason = reasonOf(error);
    const status = error instanceof ConnectError ? statusOf(error.code) : 500;
    if (status === 500) {
      log(`could not take the tunnel of ${name}: ${messageOf(error)}`);
    }
    request.refuse(
      status,
      messageOf(error),
      reason === undefined ? {} : {[HEADERS.reason]: Reason[reason]},
    );
  }
}

/** A box's helper's tunnel, on the boxes' socket, saying its box's token. */
function boxTunnel(
  gateway: FleetGateway,
  request: TunnelRequest,
  log: (message: string) => void,
): void {
  const box = gateway.boxOfToken(tokenOf(request.headers.authorization));
  if (!isTunnel(request, 'box')) {
    request.refuse(
      400,
      `fleet: a box's tunnel is a WebSocket at ${TUNNEL_PATH}, its subprotocol ${TUNNEL_PROTOCOL}, saying its box's token`,
    );
    return;
  }
  if (request.headers[HEADERS.helperProtocol] !== String(HELPER_PROTOCOL)) {
    request.refuse(
      426,
      `fleet: the box's helper speaks version ${String(request.headers[HEADERS.helperProtocol] ?? 'none')}, not ${HELPER_PROTOCOL}: make the box from a newer image`,
    );
    return;
  }
  if (box === undefined) {
    request.refuse(
      404,
      'fleet: no box known here has the token the tunnel says',
      {[HEADERS.reason]: Reason[Reason.NO_BOX]},
    );
    return;
  }
  try {
    gateway.attachHelper(box, request.accept(TUNNEL_PROTOCOL));
  } catch (error) {
    log(`could not take the tunnel of ${box}: ${messageOf(error)}`);
    request.refuse(500, messageOf(error));
  }
}

/**
 * Whether `request` asks for a tunnel of `kind`, at fleet's path, speaking
 * fleet's subprotocol.
 */
function isTunnel(request: TunnelRequest, kind: TunnelKind): boolean {
  return (
    request.path === TUNNEL_PATH &&
    request.headers[HEADERS.tunnel] === kind &&
    request.protocols.includes(TUNNEL_PROTOCOL)
  );
}

/** The HTTP status of a refused tunnel, by its error's code. */
function statusOf(code: Code): number {
  switch (code) {
    case Code.NotFound:
      return 404;
    case Code.AlreadyExists:
      return 409;
    case Code.FailedPrecondition:
      return 412;
    case Code.InvalidArgument:
      return 400;
    case Code.PermissionDenied:
      return 403;
    default:
      return 500;
  }
}
