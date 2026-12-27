/**
 * The calls the gateway's surface takes. Each call's principal is found first:
 * a client's by its token, a box's by the socket it came on. Then the call is
 * routed by its path (fleet-protocol's wire).
 * @module @sleepymug/fleet-gateway/http/calls
 */

import {
  Code,
  ConnectError,
  createContextValues,
  type ConnectRouter,
  type ContextValues,
  type Interceptor,
} from '@connectrpc/connect';
import {connectNodeAdapter} from '@connectrpc/connect-node';
import {Box} from '@sleepymug/fleet-protocol/box';
import {
  forward,
  refuse,
  type Handler,
  type Request,
  type Response,
} from '@sleepymug/fleet-protocol/net';
import {HEADERS, routeOf, type Route} from '@sleepymug/fleet-protocol/wire';
import {FLEET_TAU_SERVICE as TAU_SERVICE} from '@sleepymug/tau/fleet';
import {boxesRoutes} from '../api/boxes.ts';
import {capsRoutes} from '../api/caps.ts';
import {imagesRoutes} from '../api/images.ts';
import {modelsRoutes} from '../api/models.ts';
import {servicesRoutes} from '../api/services.ts';
import {tauRoutes} from '../api/tau.ts';
import {usersRoutes} from '../api/users.ts';
import {TERMINAL_BOX, terminalRoutes} from '../api/terminal.ts';
import {PRINCIPAL, type Principal} from '../users/principal.ts';
import type {FleetGateway} from '../gateway.ts';
import {OWN_CAPS} from '../own/fleet.ts';
import type {Callers} from './callers.ts';
import {refusalOf, traceOf} from './failed.ts';
import {messages, refuseMessages} from './messages.ts';

/** The path of `Box.Terminal` in a box's API. */
const TERMINAL_PATH = `/${Box.typeName}/${Box.method.terminal.name}`;

/** Where a call of a kind goes. */
type RouteOf<Kind extends Route['kind']> = Extract<Route, {kind: Kind}>;

/** Serves each call, as its principal's, where its path says. */
export class Calls {
  /** Each call's principal, found before it is routed. */
  private readonly principals = new WeakMap<Request, Principal>();
  /**
   * A terminal's box, from its call's path, which the adapter is given
   * without it.
   */
  private readonly terminalBoxes = new WeakMap<Request, string>();
  /** The gateway's own API. */
  private readonly api: Handler;
  /** `Box.Terminal`, of any box. */
  private readonly terminals: Handler;
  /** The gateway's own service, `tau`. */
  private readonly tau: Handler;

  constructor(
    private readonly gateway: FleetGateway,
    private readonly callers: Callers,
    private readonly log: (message: string) => void,
  ) {
    const interceptors = [loggingBugs(log)];
    const contextValues = (req: unknown): ContextValues =>
      this.contextOf(req as Request);
    this.api = connectNodeAdapter({
      interceptors,
      contextValues,
      routes: (router: ConnectRouter) => {
        boxesRoutes(gateway)(router);
        imagesRoutes(gateway)(router);
        servicesRoutes(gateway)(router);
        modelsRoutes(gateway)(router);
        capsRoutes(gateway)(router);
        usersRoutes(gateway)(router);
      },
    });
    this.terminals = connectNodeAdapter({
      interceptors,
      contextValues,
      routes: terminalRoutes(gateway),
    });
    this.tau = connectNodeAdapter({
      interceptors,
      contextValues,
      routes: tauRoutes(gateway),
    });
  }

  /** A client's call, on the socket, or over TCP, saying a user's token. */
  async fromClients(req: Request, res: Response): Promise<void> {
    await this.serve(req, res, () =>
      this.callers.find(req.headers.authorization),
    );
  }

  /** A call on box `id`'s own socket: the box's, whatever token it says. */
  async fromBox(id: string, req: Request, res: Response): Promise<void> {
    await this.serve(req, res, async () => this.gateway.boxes.principalOf(id));
  }

  /**
   * Serve a call, as the principal that `find` finds. First, what serves it is
   * worked out, which awaits the database; the call's body is not read
   * meanwhile. Then it is served at once. If its caller has gone by then, it is
   * neither served nor answered.
   */
  private async serve(
    req: Request,
    res: Response,
    find: () => Promise<Principal>,
  ): Promise<void> {
    let isGone = false;
    res.once('close', () => {
      isGone = true;
    });
    const to = routeOf(req.url ?? '');
    try {
      const principal = await find();
      this.principals.set(req, principal);
      const serve = await this.serverOf(principal, to, req);
      if (!isGone) serve(req, res);
    } catch (error) {
      if (!isGone) this.refuseTo(to, req, res, error);
    }
  }

  /**
   * What serves a call to `to`. A service's call needs the service's `call`;
   * every other needs `fleet:call`.
   */
  private async serverOf(
    principal: Principal,
    to: Route | undefined,
    req: Request,
  ): Promise<Handler> {
    if (to === undefined) {
      const nothing = `fleet: nothing is at ${req.url ?? ''}`;
      throw new ConnectError(nothing, Code.NotFound);
    }
    if (to.kind === 'service') return await this.toService(principal, to);
    const {caps} = this.gateway;
    await caps.need(principal, OWN_CAPS.api, "calling the gateway's API");
    switch (to.kind) {
      case 'models':
        return (req, res) => {
          messages(this.gateway, principal, to.path, req, res, this.log);
        };
      case 'gateway':
        return this.api;
      case 'box':
        return await this.toBox(principal, to);
      default:
        throw new TypeError(`no route ${JSON.stringify(to satisfies never)}`);
    }
  }

  /**
   * Refuse a call to `to`, as its wire has a refusal: the models', or
   * Connect's.
   */
  private refuseTo(
    to: Route | undefined,
    req: Request,
    res: Response,
    error: unknown,
  ): void {
    if (to?.kind === 'models') {
      refuseMessages(res, error, this.log);
    } else {
      refuse(req, res, refusalOf(error, 'a call', this.log));
    }
  }

  /**
   * A call of a service, carried to its server, which is told who calls. `tau`
   * is the gateway's own to serve.
   */
  private async toService(
    principal: Principal,
    {name, path}: RouteOf<'service'>,
  ): Promise<Handler> {
    if (name === TAU_SERVICE) {
      return (req, res) => {
        req.url = path;
        this.tau(req, res);
      };
    }
    const {upstream, caller} = await this.gateway.services.callTo(
      name,
      principal,
    );
    const headers = {[HEADERS.caller]: caller};
    return (req, res) => {
      forward(req, res, upstream, {path, drop: isWithheld, headers});
    };
  }

  /**
   * A call of a box's API, carried to the box's helper. The box must be
   * started, which the call does not do. A terminal is the gateway's own to
   * serve.
   */
  private async toBox(
    principal: Principal,
    {box, path}: RouteOf<'box'>,
  ): Promise<Handler> {
    if (path === TERMINAL_PATH) {
      return (req, res) => {
        this.terminalBoxes.set(req, box);
        req.url = path;
        this.terminals(req, res);
      };
    }
    const managed = await this.gateway.boxes.managed(box, principal);
    const {upstream} = managed.started();
    return (req, res) => {
      forward(req, res, upstream, {path, drop: isWithheld});
    };
  }

  /** What the handlers of a call are told of it. */
  private contextOf(req: Request): ContextValues {
    return createContextValues()
      .set(TERMINAL_BOX, this.terminalBoxes.get(req) ?? '')
      .set(PRINCIPAL, this.principals.get(req));
  }
}

/**
 * Whether a header is withheld from whom a call is carried to: fleet's own,
 * which only the gateway says, and the token the call says, no server's to see.
 */
function isWithheld(name: string): boolean {
  return name.startsWith('fleet-') || name === 'authorization';
}

/**
 * Logs a failure that is no ConnectError, the gateway's own bug, which its
 * caller sees only as internal.
 */
function loggingBugs(log: (message: string) => void): Interceptor {
  return next => async req => {
    try {
      return await next(req);
    } catch (error) {
      if (!(error instanceof ConnectError)) {
        log(`${req.method.name} failed: ${traceOf(error)}`);
      }
      throw error;
    }
  };
}
