/**
 * The tunnels the gateway takes (fleet-protocol's net). A service's server
 * opens one on the clients' socket or over TCP, and its service is registered
 * for as long as it lasts. A box's helper opens one on the boxes' socket.
 * @module @sleepymug/fleet-gateway/http/tunnels
 */

import type {ConnectError} from '@connectrpc/connect';
import {Code} from '@connectrpc/connect';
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
import {failure, reasonOf} from '../failure.ts';
import type {FleetGateway} from '../gateway.ts';
import type {NamedService} from '../services/services.ts';
import {hashOf} from '../util/hash.ts';
import type {Callers} from './callers.ts';
import {refusalOf} from './failed.ts';

/** Takes, or refuses, each tunnel asked for. */
export class Tunnels {
  constructor(
    private readonly gateway: FleetGateway,
    private readonly callers: Callers,
    private readonly log: (message: string) => void,
  ) {}

  /**
   * A tunnel of a service's server, on the clients' socket or over TCP. It
   * names the service, its spec, and its id if it has one. The service is the
   * user's whose token the tunnel says.
   */
  async fromClients(request: TunnelRequest): Promise<void> {
    if (!isTunnel(request, 'service')) {
      request.refuse(
        400,
        `fleet: a service's tunnel is a WebSocket at ${TUNNEL_PATH}, its subprotocol ${TUNNEL_PROTOCOL}, naming the service and its spec`,
      );
      return;
    }
    const {authorization} = request.headers;
    const service = namedBy(request);
    try {
      const {user} = await this.callers.find(authorization);
      const opener = {user, tokenHash: hashOf(tokenOf(authorization))};
      await this.gateway.services.register(service, opener, () =>
        request.accept(TUNNEL_PROTOCOL),
      );
    } catch (error) {
      this.refuse(request, `the tunnel of ${service.name}`, error);
    }
  }

  /**
   * A tunnel of a box's helper, on the boxes' socket. It says its box's token.
   */
  async fromBoxes(request: TunnelRequest): Promise<void> {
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
    try {
      const {boxes} = this.gateway;
      const box = await boxes.withToken(tokenOf(request.headers.authorization));
      if (box === undefined) throw noBoxOfToken();
      boxes.attachHelper(box, request.accept(TUNNEL_PROTOCOL));
    } catch (error) {
      this.refuse(request, "a box's tunnel", error);
    }
  }

  /**
   * Refuse a tunnel, `what`, for `error`, with the error's reason if it has
   * one. A failure that is no refusal is logged.
   */
  private refuse(request: TunnelRequest, what: string, error: unknown): void {
    const refusal = refusalOf(error, what, this.log);
    const reason = reasonOf(refusal);
    request.refuse(
      statusOf(refusal.code),
      refusal.message,
      reason === undefined ? {} : {[HEADERS.reason]: Reason[reason]},
    );
  }
}

/** The service a server's tunnel names. */
function namedBy({headers}: TunnelRequest): NamedService {
  const id = headers[HEADERS.serviceId];
  return {
    name: String(headers[HEADERS.service] ?? ''),
    spec: String(headers[HEADERS.spec] ?? ''),
    id: id === undefined ? undefined : String(id),
  };
}

/** A refusal: no box is there whose token the tunnel says. */
function noBoxOfToken(): ConnectError {
  return failure(
    Reason.NO_BOX,
    Code.NotFound,
    'fleet: no box known here has the token the tunnel says',
  );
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
