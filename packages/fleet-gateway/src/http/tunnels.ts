/**
 * The tunnels the gateway takes (fleet-protocol's net): a service's server's,
 * on the clients' socket or over TCP, which registers the service for as long
 * as it lasts; and a box's helper's, on the boxes' socket.
 * @module @sleepymug/fleet-gateway/http/tunnels
 */

import {Code, ConnectError} from '@connectrpc/connect';
import {Reason} from '@sleepymug/fleet-protocol/gateway';
import type {TunnelRequest} from '@sleepymug/fleet-protocol/net';
import {
  HEADERS,
  HELPER_PROTOCOL,
  tokenOf,
  TUNNEL_PATH,
  TUNNEL_PROTOCOL,
  type TunnelKind,
} from '@sleepymug/fleet-protocol/wire';
import type {Principal} from '../auth/principal.ts';
import {reasonOf} from '../failure.ts';
import type {FleetGateway} from '../gateway.ts';
import {messageOf} from '../util/error.ts';
import {unauthenticated, type Callers} from './callers.ts';
import {refusalOf} from './failed.ts';

/** Takes, or refuses, each tunnel asked for. */
export class Tunnels {
  constructor(
    private readonly gateway: FleetGateway,
    private readonly callers: Callers,
    private readonly log: (message: string) => void,
  ) {}

  /** A service's server's tunnel, as its principal's. */
  async fromClients(request: TunnelRequest): Promise<void> {
    try {
      const {authorization} = request.headers;
      const principal = await this.callers.find(authorization);
      if (principal === undefined) throw unauthenticated();
      await this.takeService(principal, request);
    } catch (error) {
      const refusal = refusalOf(error, 'a call', this.log);
      request.refuse(statusOf(refusal.code), refusal.message);
    }
  }

  /**
   * A service's server's tunnel, on the clients' socket, or over TCP, naming
   * the service, its spec and its id, if it has one: served as its principal's,
   * a private service's name its user's alone; a public service, a holder's of
   * `fleet:services.public`.
   */
  private async takeService(
    principal: Principal,
    request: TunnelRequest,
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
      const spec = await this.gateway.specForTunnel(
        name,
        String(request.headers[HEADERS.spec] ?? ''),
      );
      if (spec.public) {
        this.gateway.needOwn(
          principal,
          'publicServices',
          'serving a public service',
        );
      }
      const id = request.headers[HEADERS.serviceId];
      await this.gateway.register(
        spec,
        id === undefined ? undefined : String(id),
        principal.id,
        () => request.accept(TUNNEL_PROTOCOL),
      );
    } catch (error) {
      const reason = reasonOf(error);
      const status = error instanceof ConnectError ? statusOf(error.code) : 500;
      if (status === 500) {
        this.log(`could not take the tunnel of ${name}: ${messageOf(error)}`);
      }
      request.refuse(
        status,
        messageOf(error),
        reason === undefined ? {} : {[HEADERS.reason]: Reason[reason]},
      );
    }
  }

  /** A box's helper's tunnel, on the boxes' socket, saying its box's token. */
  fromBoxes(request: TunnelRequest): void {
    const box = this.gateway.boxOfToken(tokenOf(request.headers.authorization));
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
      this.gateway.attachHelper(box, request.accept(TUNNEL_PROTOCOL));
    } catch (error) {
      this.log(`could not take the tunnel of ${box}: ${messageOf(error)}`);
      request.refuse(500, messageOf(error));
    }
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
