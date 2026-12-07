/**
 * `@sleepymug/fleet-gateway/testing`: a gateway for a test, in this process,
 * as a service's server is tested with: its home a folder of its own, its
 * sockets there, its boxes local ones (./boxes/local.ts), and a client of
 * it, `fleet`, which serves the service under test as its server does.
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
import {LocalDriver} from './boxes/local.ts';
import {FleetGateway} from './gateway.ts';
import {fleetPaths, type FleetPaths} from './home.ts';
import {serve, type Serving} from './http/server.ts';
import {systemPlatform} from './platform.ts';

/** The test gateway's owner, whom its client on its socket calls as. */
const OWNER = 'owner';

/** What a test's gateway is opened with. */
export interface TestGatewayOptions {
  /**
   * Told what the gateway, its boxes' helpers and its client say goes wrong;
   * nothing is without it.
   */
  log?: (message: string) => void;
  /** Finds the user a call's token is of; without it, no token is known. */
  authenticator?: Authenticator;
  /**
   * Whether the gateway is served on a TCP port of the loopback too, `tcp`,
   * where every call says a token, as on one with users.
   */
  tcp?: boolean;
}

/** A gateway of a test's, until it is closed. */
export class TestGateway {
  private programs = 0;

  private constructor(
    /** The folder it keeps everything in, which closing removes. */
    readonly dir: string,
    readonly paths: FleetPaths,
    /** Where its boxes are. */
    readonly driver: LocalDriver,
    /** A client of it, connected to its clients' socket. */
    readonly fleet: Fleet,
    private current: {gateway: FleetGateway; serving: Serving},
    private readonly reopen: () => Promise<{
      gateway: FleetGateway;
      serving: Serving;
    }>,
  ) {}

  /** A gateway in a folder of its own, served on its sockets. */
  static async open(options: TestGatewayOptions = {}): Promise<TestGateway> {
    const log = options.log ?? ((): void => {});
    const dir = await mkdtemp(join(tmpdir(), 'fleet-test-'));
    const paths = fleetPaths(join(dir, 'home'));
    const driver = new LocalDriver({
      dir: join(dir, 'boxes'),
      gatewaySocket: paths.gatewaySocket,
      log,
    });
    const reopen = async () => {
      const gateway = await FleetGateway.open({
        paths,
        driver,
        platform: systemPlatform(log),
        image: 'local',
      });
      const serving = await serve(
        gateway,
        {clients: paths.socket, boxes: paths.gatewaySocket},
        {
          owner: OWNER,
          log,
          ...(options.authenticator === undefined
            ? {}
            : {
                users: {
                  authenticator: options.authenticator,
                  ...(options.tcp === true
                    ? {tcp: {address: 'http://127.0.0.1:0'}}
                    : {}),
                },
              }),
        },
      );
      return {gateway, serving};
    };
    // What is opened is closed again if what follows fails.
    let current: {gateway: FleetGateway; serving: Serving} | undefined;
    try {
      current = await reopen();
      return new TestGateway(
        dir,
        paths,
        driver,
        await Fleet.connect({address: paths.socket, log}),
        current,
        reopen,
      );
    } catch (error) {
      await current?.serving.close();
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
   * A box made with `spec`, as `fleet.create` makes one, and started: with
   * the services it names, which must be registered now.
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
    await this.current.serving.close();
    this.current = await this.reopen();
  }

  /** Close the client and the gateway, and remove its boxes and its folder. */
  async close(): Promise<void> {
    await this.fleet.close();
    await this.current.serving.close();
    const owner = {id: OWNER, role: 'admin'} as const;
    for (const box of this.current.gateway.listBoxes({}, owner)) {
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
