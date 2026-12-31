/**
 * The gateway's client: one HTTP/2 connection to the gateway's address,
 * dialed again as a call needs it once it is lost, as after the gateway
 * restarts, which carries every call the client makes: of the gateway's
 * own API, its caps and users among it, of its boxes' (./box.ts), of its
 * services, and of its models (./models.ts). A service's
 * server serves it through the client too (./serve.ts), over a tunnel of
 * its own. What the client holds, its watches and services, it lets
 * go as it closes.
 * @module @sleepymug/fleet/fleet
 */

import type {DescService, MessageInitShape} from '@bufbuild/protobuf';
import {
  Code,
  ConnectError,
  createClient,
  type Client,
} from '@connectrpc/connect';
import {
  type Box,
  Boxes,
  Caps,
  type CreateBoxRequestSchema,
  type Image,
  Images,
  Models,
  type Service,
  Services,
  Sessions,
  Users,
  Volumes,
} from '@sleepymug/fleet-protocol/gateway';
import {MODELS_PATH, servicePath} from '@sleepymug/fleet-protocol/wire';
import {
  connectTransport,
  dial,
  type Dialed,
} from '@sleepymug/fleet-protocol/net';
import {
  gatewayAddress,
  type GatewayAddress,
} from '@sleepymug/fleet-service-client/address';
import {FleetBox} from './box.ts';
import {FleetUnreachable} from './errors.ts';
import {gatewayFetch} from './fetch.ts';
import {FleetModels} from './models.ts';
import {
  serveService,
  type Registration,
  type ServiceDefinition,
} from './serve.ts';

/** How a client reaches the gateway. */
export interface ConnectOptions {
  /**
   * The gateway's address, a socket's path or a URL, `http://host:port` or
   * `https://host:port`: by default `$FLEET_ADDRESS`, or the client's config
   * file's, or `~/.fleet/fleet.sock`, with the token said with it there.
   */
  address?: string;
  /**
   * The token the client says, a user's (`fleet token create`): by
   * default, with no address given, the one said with the default address,
   * `$FLEET_TOKEN` or the config file's; with one, none. The gateway refuses
   * every call without one, on its socket too.
   */
  token?: string;
  /** Told what goes wrong outside a call, as a tunnel lost. */
  log?: (message: string) => void;
}

/**
 * Whether `error` says no gateway answered: unavailable, as Connect has a
 * connection refused or a host unknown, or the connection's own failure,
 * which Connect wraps, as a socket that is not there, which it has as
 * internal; not a gateway's refusal.
 */
function unanswered(error: unknown): boolean {
  return (
    !(error instanceof ConnectError) ||
    error.code === Code.Unavailable ||
    (error.cause instanceof Error && !(error.cause instanceof ConnectError))
  );
}

/**
 * The key a pi-messages client says for a client without a token, which no
 * user has.
 */
const NO_TOKEN = 'none';

/** A client of the gateway, made by `Fleet.connect`. */
export class Fleet {
  /** The gateway's boxes, as its API has them. */
  readonly boxes: Client<typeof Boxes>;
  /**
   * The gateway's volumes, as its API has them, which a box mounts as it is
   * made, `mounts` of `create` (docs/fleet-gateway/volumes.md).
   */
  readonly volumes: Client<typeof Volumes>;
  /** The gateway's services, as its API has them. */
  readonly services: Client<typeof Services>;
  /** The images the gateway admitted, as its API has them. */
  readonly images: Client<typeof Images>;
  /**
   * The caps, as its API has them: those held, a box's granted and revoked,
   * and a service's instances created and destroyed by its server
   * (docs/fleet-gateway/caps.md).
   */
  readonly caps: Client<typeof Caps>;
  /**
   * The gateway's users, as its API has them, listed, added, removed and made
   * the admin by a holder of `fleet:users.admin`; and their tokens, the
   * client's own user's unless a call names another.
   */
  readonly users: Client<typeof Users>;
  /**
   * Who the client's user is, and its password, which it signs in to the web UI
   * with, as the gateway's API has them.
   */
  readonly sessions: Client<typeof Sessions>;
  /**
   * The gateway's models: those the caller can use, the providers, logging in
   * and out of them, and where a pi-ai pi-messages client calls them.
   */
  readonly models: FleetModels;
  private readonly closing = new AbortController();
  private readonly registrations = new Set<Registration>();

  private constructor(
    readonly address: string,
    private readonly token: string | undefined,
    private readonly upstream: Dialed,
    private readonly log: (message: string) => void,
  ) {
    const transport = connectTransport(upstream);
    this.boxes = createClient(Boxes, transport);
    this.volumes = createClient(Volumes, transport);
    this.services = createClient(Services, transport);
    this.images = createClient(Images, transport);
    this.caps = createClient(Caps, transport);
    this.users = createClient(Users, transport);
    this.sessions = createClient(Sessions, transport);
    this.models = new FleetModels(createClient(Models, transport), {
      baseUrl: `${upstream.authority}${MODELS_PATH}`,
      // pi-ai says a key on every call; a client without a token, as in a
      // box, whose own socket says who calls, says one no user has.
      apiKey: token ?? NO_TOKEN,
      fetch: gatewayFetch(upstream),
    });
  }

  /**
   * A client of the gateway at `address`, which must answer now.
   * @throws FleetUnreachable when no gateway answers; the gateway's
   *     ConnectError when it refuses, as unauthenticated when it knows no user
   *     by the token.
   */
  static async connect({
    address,
    token,
    log = () => {},
  }: ConnectOptions = {}): Promise<Fleet> {
    // A token goes to the address it is given with alone.
    const at: GatewayAddress =
      address === undefined ? gatewayAddress() : {address};
    const said = token ?? at.token;
    const fleet = new Fleet(at.address, said, dial(at.address, said), log);
    try {
      await fleet.services.list({});
    } catch (error) {
      fleet.upstream.close();
      throw unanswered(error) ? new FleetUnreachable(at.address, error) : error;
    }
    return fleet;
  }

  /**
   * Make a box, stopped, for its maker, `maker`, a box this client manages, or
   * this client's box, or user, its caps its defaults of what its maker holds,
   * those `grant` names, less those `revoke` does, its services' clients those
   * whose `call` it holds, the volumes `mounts` names mounted in it, and give
   * it to ask of.
   */
  async create(
    spec: MessageInitShape<typeof CreateBoxRequestSchema> = {},
  ): Promise<FleetBox> {
    const {id} = await this.boxes.create(spec);
    return this.box(id);
  }

  /** Every box, oldest first, or those whose labels hold each of `labels`. */
  async list(labels: Record<string, string> = {}): Promise<Box[]> {
    const {boxes} = await this.boxes.list({labels});
    return boxes;
  }

  /** A box, to ask of. */
  box(id: string): FleetBox {
    return new FleetBox(id, this.boxes, this.upstream, this.closing.signal);
  }

  /** The images admitted, `default` first. */
  async imageList(): Promise<Image[]> {
    const {images} = await this.images.list({});
    return images;
  }

  /** The services registered now. */
  async serviceList(): Promise<Service[]> {
    const {services} = await this.services.list({});
    return services;
  }

  /**
   * A service's client, which calls it through the gateway as this client's.
   */
  client<T extends DescService>(name: string, service: T): Client<T> {
    return createClient(
      service,
      connectTransport(this.upstream, servicePath(name)),
    );
  }

  /**
   * Serve a service to the gateway, and settle once it is registered; it is for
   * as long as its tunnel lasts, or this client does.
   */
  async serve(definition: ServiceDefinition): Promise<Registration> {
    const registration = await serveService(definition, {
      address: this.address,
      token: this.token,
      services: this.services,
      log: this.log,
    });
    this.registrations.add(registration);
    return {
      get spec() {
        return registration.spec;
      },
      close: () => {
        this.registrations.delete(registration);
        registration.close();
      },
    };
  }

  /**
   * Close the client: its services' tunnels, its watches, and its connection.
   */
  async close(): Promise<void> {
    this.closing.abort();
    for (const registration of this.registrations) {
      registration.close();
    }
    this.registrations.clear();
    this.upstream.close();
  }
}
