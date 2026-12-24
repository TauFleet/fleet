/**
 * The calls the gateway's surface takes, each a principal's, found first, a
 * client's by its token, a box's by the socket it came on, and routed by its
 * path (fleet-protocol's wire), as ./server.ts says.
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
import {TERMINAL_BOX, terminalRoutes} from '../api/terminal.ts';
import {PRINCIPAL, type Principal} from '../auth/principal.ts';
import type {FleetGateway} from '../gateway.ts';
import {unauthenticated, type Callers} from './callers.ts';
import {refusalOf, traceOf} from './failed.ts';
import {messages} from './messages.ts';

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
    try {
      const principal = await this.callers.find(req.headers.authorization);
      if (principal === undefined) {
        this.refuseTo(routeOf(req.url ?? ''), req, res, unauthenticated());
      } else {
        this.route(principal, req, res);
      }
    } catch (error) {
      refuse(req, res, refusalOf(error, 'a call', this.log));
    }
  }

  /**
   * A call on box `id`'s own socket, the box's, whatever it says of a token:
   * the socket says the box.
   */
  fromBox(id: string, req: Request, res: Response): void {
    let principal: Principal;
    try {
      principal = this.gateway.principalOfBox(id);
    } catch (error) {
      refuse(req, res, ConnectError.from(error));
      return;
    }
    this.route(principal, req, res);
  }

  /**
   * A call of `principal`'s, routed: a service's, which needs its `call`, as
   * the box's for a box; and, for one holding `fleet:call`, the models, a
   * terminal, the gateway's API, or a box's.
   */
  private route(principal: Principal, req: Request, res: Response): void {
    const to = routeOf(req.url ?? '');
    this.principals.set(req, principal);
    if (to === undefined) {
      const nothing = `fleet: nothing is at ${req.url ?? ''}`;
      refuse(req, res, new ConnectError(nothing, Code.NotFound));
      return;
    }
    if (to.kind === 'service') {
      this.toService(principal, to, req, res);
      return;
    }
    try {
      this.gateway.needOwn(principal, 'call', "calling the gateway's API");
    } catch (error) {
      this.refuseTo(to, req, res, error);
      return;
    }
    switch (to.kind) {
      case 'models':
        messages(this.gateway, () => principal, to.path, req, res, this.log);
        break;
      case 'gateway':
        this.api(req, res);
        break;
      case 'box':
        this.toBox(principal, to, req, res);
        break;
      default:
        throw new TypeError(`no route ${JSON.stringify(to satisfies never)}`);
    }
  }

  /** Refuse a call to `to`, as the models' wire has it for one of theirs. */
  private refuseTo(
    to: Route | undefined,
    req: Request,
    res: Response,
    error: unknown,
  ): void {
    if (to?.kind !== 'models') {
      refuse(req, res, ConnectError.from(error));
      return;
    }
    const refused = (): never => {
      throw error;
    };
    messages(this.gateway, refused, to.path, req, res, this.log);
  }

  /**
   * A call of a service, as `principal`'s, which holds its `call`: its user's
   * own, else the public one; carried to its server, told who calls, and the
   * caps it holds of the service; but `tau`, which the gateway serves itself.
   */
  private toService(
    principal: Principal,
    {name, path}: RouteOf<'service'>,
    req: Request,
    res: Response,
  ): void {
    if (name === TAU_SERVICE) {
      req.url = path;
      this.tau(req, res);
      return;
    }
    try {
      const {registration, caller} = this.gateway.serviceFor(name, principal);
      forward(req, res, registration.upstream, {
        path,
        drop: isWithheld,
        headers: {[HEADERS.caller]: caller},
      });
    } catch (error) {
      refuse(req, res, ConnectError.from(error));
    }
  }

  /**
   * A call of a box's API, carried to its helper: the box must be one its
   * principal reaches, and started, which the call does not do; but a
   * terminal's, which the gateway serves itself.
   */
  private toBox(
    principal: Principal,
    {box, path}: RouteOf<'box'>,
    req: Request,
    res: Response,
  ): void {
    if (path === TERMINAL_PATH) {
      this.terminalBoxes.set(req, box);
      req.url = path;
      this.terminals(req, res);
      return;
    }
    try {
      const {upstream} = this.gateway.boxFor(box, principal).started();
      forward(req, res, upstream, {path, drop: isWithheld});
    } catch (error) {
      refuse(req, res, ConnectError.from(error));
    }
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
