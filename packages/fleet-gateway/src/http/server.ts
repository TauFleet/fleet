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
  type TunnelKind,
} from '@sleepymug/fleet-protocol/wire';
import {Reason} from '@sleepymug/fleet-protocol/gateway';
import {FLEET_TAU_SERVICE as TAU_SERVICE} from '@sleepymug/tau/fleet';
import {
  forward,
  listen,
  refuse,
  type Listener,
  type Request,
  type Response,
  type TunnelRequest,
} from '@sleepymug/fleet-protocol/net';
import {tauRoutes} from '../api/tau.ts';
import type {Authenticator} from '../auth/authenticator.ts';
import {PRINCIPAL, type Principal, type User} from '../auth/principal.ts';
import {boxesRoutes} from '../api/boxes.ts';
import {capsRoutes} from '../api/caps.ts';
import {imagesRoutes} from '../api/images.ts';
import {modelsRoutes} from '../api/models.ts';
import {servicesRoutes} from '../api/services.ts';
import {TERMINAL_BOX, terminalRoutes} from '../api/terminal.ts';
import {reasonOf} from '../failure.ts';
import type {FleetGateway} from '../gateway.ts';
import {messageOf} from '../util/error.ts';
import {messages} from './messages.ts';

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
  // Each call's principal, found before it is routed.
  const principals = new WeakMap<Request, Principal>();
  const api = connectNodeAdapter({
    interceptors,
    contextValues: req =>
      createContextValues().set(PRINCIPAL, principals.get(req as Request)),
    routes: (router: ConnectRouter) => {
      boxesRoutes(gateway)(router);
      imagesRoutes(gateway)(router);
      servicesRoutes(gateway)(router);
      modelsRoutes(gateway)(router);
      capsRoutes(gateway)(router);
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
  // The gateway's own service, `tau`, each call as its principal's.
  const tau = connectNodeAdapter({
    interceptors,
    routes: tauRoutes(gateway),
    contextValues: req =>
      createContextValues().set(PRINCIPAL, principals.get(req as Request)),
  });
  /**
   * A call of `principal`'s, routed: a service's, which needs its `call`, as
   * the box's for a box; and, for one holding `fleet:call`, the models, a
   * terminal, the gateway's API, or a box's.
   */
  const route = (principal: Principal, req: Request, res: Response): void => {
    const to = routeOf(req.url ?? '');
    principals.set(req, principal);
    if (to !== undefined && to.kind !== 'service') {
      try {
        gateway.needOwn(principal, 'call', "calling the gateway's API");
      } catch (error) {
        if (to.kind === 'models') {
          // Refused as the models' wire has it.
          messages(
            gateway,
            () => {
              throw error;
            },
            to.path,
            req,
            res,
            log,
          );
        } else {
          refuse(req, res, ConnectError.from(error));
        }
        return;
      }
    }
    if (to?.kind === 'service') {
      if (to.name === TAU_SERVICE) {
        req.url = to.path;
        tau(req, res);
        return;
      }
      toService(gateway, principal, to.name, to.path, req, res);
      return;
    }
    if (to?.kind === 'models') {
      messages(gateway, () => principal, to.path, req, res, log);
      return;
    }
    if (to === undefined) {
      refuse(
        req,
        res,
        new ConnectError(
          `fleet: nothing is at ${req.url ?? ''}`,
          Code.NotFound,
        ),
      );
      return;
    }
    if (to.kind === 'gateway') {
      api(req, res);
      return;
    }
    if (to.path === TERMINAL_PATH) {
      terminalBoxes.set(req, to.box);
      req.url = to.path;
      terminals(req, res);
      return;
    }
    toBox(gateway, principal, to.box, to.path, req, res);
  };
  /**
   * The principal of a call, or a tunnel, as it says: undefined, refused
   * `unauthenticated`; an authenticator that fails is logged, its failure
   * no caller's to see.
   */
  const findPrincipal = async (
    authorization: string | undefined,
  ): Promise<Principal | undefined> => {
    try {
      const user = await principalFor(authenticator, authorization);
      if (user === undefined) return undefined;
      await gateway.caps.know(user.id, await authenticator.admin());
      return {id: user.id};
    } catch (error) {
      log(`could not authenticate: ${messageOf(error)}`);
      throw new ConnectError(
        'fleet: the gateway could not authenticate the call',
        Code.Internal,
      );
    }
  };
  /** A client's call, on the socket, or over TCP, saying a user's token. */
  const fromClients = (req: Request, res: Response): void => {
    void (async () => {
      try {
        const principal = await findPrincipal(req.headers.authorization);
        if (principal !== undefined) {
          route(principal, req, res);
          return;
        }
        const to = routeOf(req.url ?? '');
        if (to?.kind === 'models') {
          // Refused as the models' wire has it.
          messages(
            gateway,
            () => {
              throw unauthenticated();
            },
            to.path,
            req,
            res,
            log,
          );
          return;
        }
        refuse(req, res, unauthenticated());
      } catch (error) {
        refuse(req, res, internal(error, log));
      }
    })();
  };
  /**
   * A call on box `id`'s own socket, the box's, whatever it says of a token:
   * the socket says the box.
   */
  const fromBox = (id: string, req: Request, res: Response): void => {
    let principal: Principal;
    try {
      principal = gateway.principalOfBox(id);
    } catch (error) {
      refuse(req, res, ConnectError.from(error));
      return;
    }
    route(principal, req, res);
  };
  /** A service's server's tunnel, as its principal's. */
  const tunnelOf = (request: TunnelRequest): void => {
    void (async () => {
      try {
        const principal = await findPrincipal(request.headers.authorization);
        if (principal === undefined) {
          request.refuse(
            statusOf(Code.Unauthenticated),
            unauthenticated().message,
          );
          return;
        }
        await serviceTunnel(gateway, principal, request, log);
      } catch (error) {
        const refusal = internal(error, log);
        request.refuse(statusOf(refusal.code), refusal.message);
      }
    })();
  };
  const clients = await listen(sockets.clients, {
    mode: 0o600,
    request: fromClients,
    tunnel: tunnelOf,
  });
  let tcp: Listener | undefined;
  try {
    tcp =
      tcpOptions === undefined
        ? undefined
        : await listen(tcpOptions.address, {
            request: fromClients,
            tunnel: tunnelOf,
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
            `fleet: a box's programs reach the gateway on its own socket, ${BOX_LAYOUT.socket}`,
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
  // Each box's own, which anyone in the box may open, since the box is its
  // own; it takes no tunnel, so no box serves a service.
  const own = new Map<string, Listener>();
  const stop = await gateway.serveSockets({
    open: async (id, path) => {
      own.set(
        id,
        await listen(path, {
          mode: 0o666,
          request: (req, res) => {
            fromBox(id, req, res);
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
 * Who a client's call is from: the user its bearer token is of, if the
 * authenticator knows it; undefined, for no token, a token none is of, or an
 * authorization that says no bearer token.
 */
async function principalFor(
  authenticator: Authenticator,
  authorization: string | undefined,
): Promise<User | undefined> {
  const token = tokenOf(authorization);
  return token === '' ? undefined : await authenticator.authenticate(token);
}

/**
 * What a caller is told of a failure the gateway did not mean: a ConnectError
 * as it is; anything else, its own bug, logged, and said to be internal alone.
 */
function internal(
  error: unknown,
  log: (message: string) => void,
): ConnectError {
  if (error instanceof ConnectError) return error;
  log(
    `a call failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
  );
  return new ConnectError('fleet: the gateway failed', Code.Internal);
}

/** Why a call with no principal is refused, and what it is to say. */
function unauthenticated(): ConnectError {
  return new ConnectError(
    "fleet: the call says no user's token: say one as its bearer, made with `fleet-gateway token create`, or `fleet-gateway init`",
    Code.Unauthenticated,
  );
}

/**
 * A call of service `name`, at `path` in it, as `principal`'s, which holds its
 * `call`: its user's own, else the public one; carried to its server, told
 * who calls, and the caps it holds of the service.
 */
function toService(
  gateway: FleetGateway,
  principal: Principal,
  name: string,
  path: string,
  req: Request,
  res: Response,
): void {
  try {
    const {registration, caller} = gateway.serviceFor(name, principal);
    // A token the call says is no server's to see.
    forward(req, res, registration.upstream, {
      path,
      drop: name => fleets(name) || name === 'authorization',
      headers: {[HEADERS.caller]: caller},
    });
  } catch (error) {
    refuse(req, res, ConnectError.from(error));
  }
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
    forward(req, res, gateway.boxFor(box, principal).started().upstream, {
      path,
      drop: name => fleets(name) || name === 'authorization',
    });
  } catch (error) {
    refuse(req, res, ConnectError.from(error));
  }
}

/**
 * A service's server's tunnel, on the clients' socket, or over TCP, naming
 * the service, its spec and its id, if it has one: served as its principal's,
 * a private service's name its user's alone; a public service, a holder's of
 * `fleet:services.public`.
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
    if (spec.public) {
      gateway.needOwn(principal, 'publicServices', 'serving a public service');
    }
    const id = request.headers[HEADERS.serviceId];
    await gateway.register(
      spec,
      id === undefined ? undefined : String(id),
      principal.id,
      () => request.accept(TUNNEL_PROTOCOL),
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
    case Code.InvalidArgument:
    case Code.OutOfRange:
      return 400;
    case Code.Unauthenticated:
      return 401;
    case Code.PermissionDenied:
      return 403;
    case Code.NotFound:
      return 404;
    case Code.AlreadyExists:
    case Code.Aborted:
      return 409;
    case Code.FailedPrecondition:
      return 412;
    case Code.ResourceExhausted:
      return 429;
    case Code.Unimplemented:
      return 501;
    case Code.Unavailable:
      return 503;
    case Code.DeadlineExceeded:
      return 504;
    default:
      return 500;
  }
}
