/**
 * `@sleepymug/fleet-gateway/testing`: a gateway for a test, in this process,
 * as a service's server is tested with: its home a folder of its own, its
 * sockets there, its boxes local ones (./boxes/local.ts), its users in
 * memory (./auth/memory.ts), and a client of it, `fleet`, the admin's, which
 * serves the service under test as its server does.
 * Its models see none of this machine's credentials, but those `models.env`
 * gives.
 * A local box is no container: its layout, `/fleet` and `/run/fleet`, is
 * rooted in its folder, which `TestBox.path` says, but its programs run on
 * this machine, as the test's user, with this machine's Node, and every
 * other path they name is this machine's own.
 * @module @sleepymug/fleet-gateway/testing
 */

import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {MessageInitShape} from '@bufbuild/protobuf';
import type {CreateBoxRequestSchema} from '@sleepymug/fleet-protocol/gateway';
import {Fleet, type FleetBox} from '@sleepymug/fleet';
import type {Authenticator} from './auth/authenticator.ts';
import {MemoryUsers} from './auth/memory.ts';
import {LocalDriver} from './boxes/local.ts';
import {Registry} from './boxes/registry.ts';
import {FleetGateway} from './gateway.ts';
import type {ProviderConfig} from './models/providers.ts';
import type {RetryPolicy} from './models/retries.ts';
import {fleetPaths, type FleetPaths} from './home.ts';
import {serve, type Serving} from './http/server.ts';
import {systemPlatform} from './platform.ts';

/** What a test's gateway is opened with. */
export interface TestGatewayOptions {
  /**
   * Told what the gateway, its boxes' helpers and its client say goes wrong;
   * nothing is without it.
   */
  log?: (message: string) => void;
  /**
   * Its users: what finds the user a token is of, and `token`, the admin's,
   * which `fleet` says. Without it, they are in memory, the admin
   * {@link ADMIN} among them, and `client` adds others.
   */
  users?: {authenticator: Authenticator; token: string};
  /** Whether the gateway is served on a TCP port of the loopback too, `tcp`. */
  tcp?: boolean;
  /**
   * Its models: custom providers, beside pi-ai's own, lanes, retries and the
   * silence a response is given up after, as its config file says them;
   * `heartbeatMs`, how often a call's stream says it is alive, which the
   * config does not say; and `env`, its own environment, whose credentials
   * are public, which is empty without it, and has no files.
   */
  models?: {
    providers?: Readonly<Record<string, ProviderConfig>>;
    lanes?: number;
    retry?: RetryPolicy;
    stallMs?: number;
    heartbeatMs?: number;
    env?: Readonly<Record<string, string>>;
  };
}

/** The admin of a test's gateway whose users are in memory, by its id. */
export const ADMIN = 'admin';

/** A gateway, and it served. */
interface Served {
  gateway: FleetGateway;
  serving: Serving;
}

/** What a test's gateway is served with, each time it is. */
interface ServedWith {
  paths: FleetPaths;
  driver: LocalDriver;
  authenticator: Authenticator;
  log: (message: string) => void;
  /** Its own environment. */
  env: Readonly<Record<string, string>>;
  options: TestGatewayOptions;
}

/** Open a gateway in its home, and serve it on its sockets. */
async function serveGateway({
  paths,
  driver,
  authenticator,
  log,
  env,
  options,
}: ServedWith): Promise<Served> {
  const gateway = await FleetGateway.open({
    paths,
    driver,
    platform: systemPlatform(log),
    image: 'local',
    models: {
      providers: options.models?.providers,
      lanes: options.models?.lanes,
      retry: options.models?.retry,
      stallMs: options.models?.stallMs,
      heartbeatMs: options.models?.heartbeatMs,
      ambient: {
        env: async name => env[name],
        fileExists: async () => false,
      },
    },
  });
  const tcp =
    options.tcp === true ? {address: 'http://127.0.0.1:0'} : undefined;
  try {
    const serving = await serve(
      gateway,
      {clients: paths.socket, boxes: paths.gatewaySocket},
      {authenticator, log, tcp},
    );
    return {gateway, serving};
  } catch (error) {
    await gateway.close();
    throw error;
  }
}

/** Stop serving a gateway, then close it. */
async function closeServed({gateway, serving}: Served): Promise<void> {
  await serving.close();
  await gateway.close();
}

/** A gateway of a test's, until it is closed. */
export class TestGateway {
  private programs = 0;
  /** The clients `client` connected, which closing closes. */
  private readonly clients: Fleet[] = [];

  private constructor(
    /** The folder it keeps everything in, which closing removes. */
    readonly dir: string,
    readonly paths: FleetPaths,
    /** Where its boxes are. */
    readonly driver: LocalDriver,
    /** A client of it, the admin's, connected to its clients' socket. */
    readonly fleet: Fleet,
    /** The admin's token, which `fleet` says. */
    readonly token: string,
    /** Its users, unless the test gave its own. */
    private readonly users: MemoryUsers | undefined,
    private current: Served,
    private readonly reopen: () => Promise<Served>,
  ) {}

  /** A gateway in a folder of its own, served on its sockets. */
  static async open(options: TestGatewayOptions = {}): Promise<TestGateway> {
    const log = options.log ?? ((): void => {});
    let users: MemoryUsers | undefined;
    let given = options.users;
    if (given === undefined) {
      users = new MemoryUsers();
      given = {authenticator: users, token: users.add(ADMIN, true)};
    }
    const {authenticator, token} = given;
    const dir = await mkdtemp(join(tmpdir(), 'fleet-test-'));
    const paths = fleetPaths(join(dir, 'home'));
    const driver = new LocalDriver({
      dir: join(dir, 'boxes'),
      gatewaySocket: paths.gatewaySocket,
      log,
    });
    const env = options.models?.env ?? {};
    const reopen = () =>
      serveGateway({paths, driver, authenticator, log, env, options});
    // What is opened is closed again if what follows fails.
    let current: Served | undefined;
    try {
      current = await reopen();
      return new TestGateway(
        dir,
        paths,
        driver,
        await Fleet.connect({address: paths.socket, token, log}),
        token,
        users,
        current,
        reopen,
      );
    } catch (error) {
      if (current !== undefined) await closeServed(current);
      await rm(dir, {recursive: true, force: true});
      throw error;
    }
  }

  /** The gateway, the one served now. */
  get gateway(): FleetGateway {
    return this.current.gateway;
  }

  /**
   * The TCP address the gateway is served on, if `tcp` asked for one; its port
   * is another once it restarts.
   */
  get tcp(): string | undefined {
    return this.current.serving.tcp;
  }

  /**
   * A client of user `id`'s, which is added, the admin if `admin`, connected at
   * `address`, the clients' socket unless given, as the TCP port `tcp` says;
   * closed as the gateway is. A test that gave its own users connects its
   * own.
   */
  async client(
    id: string,
    {admin = false, address}: {admin?: boolean; address?: string} = {},
  ): Promise<Fleet> {
    if (this.users === undefined) {
      throw new Error(
        "fleet: the test gave the gateway's users, and connects its clients itself",
      );
    }
    const fleet = await Fleet.connect({
      address: address ?? this.paths.socket,
      token: this.users.add(id, admin),
    });
    this.clients.push(fleet);
    return fleet;
  }

  /**
   * A box made with `spec`, as `fleet.create` makes one, and started: with
   * its default caps, those `spec.grant` names, less `spec.revoke`, and,
   * as it starts, the client of each service whose `call` it holds then.
   */
  async box(
    spec: MessageInitShape<typeof CreateBoxRequestSchema> = {},
  ): Promise<TestBox> {
    const box = await this.fleet.create(spec);
    await box.start();
    return new TestBox(
      box.id,
      box,
      this.driver.root(box.id),
      () => ++this.programs,
    );
  }

  /**
   * Stop the gateway, its boxes left running, and serve another in the same
   * home, with the same boxes, as when a gateway restarts.
   */
  async restart(): Promise<void> {
    await closeServed(this.current);
    this.current = await this.reopen();
  }

  /** Close the clients and the gateway, and remove its boxes and its folder. */
  async close(): Promise<void> {
    await Promise.allSettled(
      [this.fleet, ...this.clients].map(fleet => fleet.close()),
    );
    await closeServed(this.current);
    for (const box of await new Registry(this.paths.boxes).list()) {
      await this.driver.remove(box.id).catch(() => {});
    }
    await rm(this.dir, {recursive: true, force: true});
  }
}

/** A box of a test's gateway, started. */
export class TestBox {
  /** @internal */
  constructor(
    readonly id: string,
    /** The box, as the fleet SDK asks of it. */
    readonly box: FleetBox,
    private readonly root: string,
    private readonly nextProgram: () => number,
  ) {}

  /**
   * Where a path of the box's layout, as `/fleet/README.md`, is on this
   * machine.
   */
  path(path: string): string {
    return join(this.root, path);
  }

  /**
   * Run a program in the box to its end, as its agent would, from
   * `/fleet/programs`, where it imports the box's clients: its `source` an ES
   * module, run with `node` and given `args`; what it wrote to stdout, an exit
   * other than 0 failing with its stderr.
   */
  async run(source: string, args: readonly string[] = []): Promise<string> {
    const program = this.path(
      `/fleet/programs/program-${this.nextProgram()}.mjs`,
    );
    await writeFile(program, source);
    return await this.box.output([process.execPath, program, ...args]);
  }
}
