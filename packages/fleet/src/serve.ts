/**
 * A service served to the gateway, from wherever its server runs: its spec
 * staged, its package, if it has one, staged as installed here and
 * uploaded if the gateway lacks it, then a tunnel opened to the gateway,
 * naming the spec, over which the server serves the service's calls as any
 * Connect server does, each from a box or a client, as the gateway says
 * (./caller.ts). The service is registered for as long as the tunnel
 * lasts; one lost is opened again, the spec staged again if the gateway
 * no longer knows it.
 * @module @sleepymug/fleet/serve
 */

import {mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:http2';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
  create,
  type DescService,
  type MessageInitShape,
} from '@bufbuild/protobuf';
import type {FileDescriptorSet} from '@bufbuild/protobuf/wkt';
import type {Client, ConnectRouter} from '@connectrpc/connect';
import {connectNodeAdapter} from '@connectrpc/connect-node';
import {
  type CapClass,
  CapClassSchema,
  Reason,
  type Services,
  type StageServiceRequestSchema,
  type UploadPackageRequest,
  UploadPackageRequestSchema,
} from '@sleepymug/fleet-protocol/gateway';
import {
  CALL_CAP,
  HEADERS,
  SERVICE_ID,
  TUNNEL_PATH,
  TUNNEL_PROTOCOL,
} from '@sleepymug/fleet-protocol/wire';
import {
  keepTunnel,
  openTunnel,
  TunnelRefused,
} from '@sleepymug/fleet-protocol/net';
import {digestOf, packTree, stagePackage} from '@sleepymug/fleet-protocol/pack';

/**
 * A class of a service's caps (docs/fleet-gateway/caps.md): singular, one
 * cap, granted as its `defaults` say, each holder they leave out not, or
 * `parameterized`, a cap of each param, which the service creates and
 * destroys.
 */
export type CapClassDefinition =
  | {
      /** What holding it lets its holder do, in a sentence. */
      readonly description: string;
      readonly parameterized?: false;
      /**
       * Whom it is granted as made: the gateway's admin, as it becomes the
       * admin; any other user, as the gateway first knows it; a box, if its
       * maker holds it, the box it is made for, or its user. Each is false
       * unless said.
       */
      readonly defaults?: {
        readonly admin?: boolean;
        readonly user?: boolean;
        readonly box?: boolean;
      };
    }
  | {readonly description: string; readonly parameterized: true};

/**
 * The class every service has unless its definition says its own: `call`,
 * calling it, and its client in a box, granted to every holder.
 */
export const DEFAULT_CALL: CapClassDefinition = {
  description: 'Calling the service, and its client in a box.',
  defaults: {admin: true, user: true, box: true},
};

/** A service, as its server serves it. */
export interface ServiceDefinition {
  /** Its name: lowercase letters, digits and hyphens, a letter first. */
  name: string;
  /**
   * Which service it is, of those served by its name: the same id for as long
   * as it is the same service, so kept with what it keeps, as in its folder,
   * and never made anew as it starts. The caps held of it are held of this id
   * alone, revokes with them (docs/fleet-gateway/caps.md). Without one, every
   * server of the name's is the same service.
   */
  id?: string;
  /** What it is, and how a box's programs use it, in a sentence. */
  description: string;
  /**
   * Its schema, with its comments, and every file it imports, as
   * the fleet SDK's `protoc-gen-fleet` gives it.
   */
  schema: FileDescriptorSet;
  /**
   * The protobuf services it serves, as their generated code has them, or by
   * their full names.
   */
  services: ReadonlyArray<DescService | string>;
  /** What serves its calls, as a Connect router takes them. */
  routes: (router: ConnectRouter) => void;
  /**
   * A node package installed on this machine, whose folder each box that has
   * the service gets, its commands on the PATH.
   */
  package?: string;
  /** What it adds to the environment of every process in a box that has it. */
  env?: Record<string, string>;
  /**
   * What each of its package's commands does, in a sentence, by the command's
   * name, for the box's README.
   */
  commands?: Record<string, string>;
  /**
   * How a box's programs use its client, in a sentence, for the box's README,
   * none being made from its schema: its package, imported by its own name;
   * or, for a service without one, another's, as the sentence says, such as
   * tau's, which the gateway's own `tau` brings.
   */
  client?: string;
  /**
   * Whether it is public, reached from every box and told the user each call
   * is of, a holder's of `fleet:services.public` to serve; else, by default,
   * private: its server's user's alone, reached from that user's boxes, and
   * told the box.
   */
  public?: boolean;
  /**
   * Its classes of caps, by name, which it checks, its calls' callers' told
   * it (./caller.ts), and creates and grants with the client: `call`, the
   * gateway's to check, {@link DEFAULT_CALL} unless given.
   */
  caps?: Readonly<Record<string, CapClassDefinition>>;
}

/** A service registered, for as long as its tunnel lasts. */
export interface Registration {
  /** The digest of its spec. */
  readonly spec: string;
  /** Close its tunnel, which unregisters it. */
  close(): void;
}

/** What serving a service is built on, as the client gives it. */
export interface ServeDeps {
  /** The gateway's address. */
  address: string;
  /** The token the client says, if any. */
  token: string | undefined;
  services: Client<typeof Services>;
  log: (message: string) => void;
}

/** Serve a service to the gateway, and settle once it is registered. */
export async function serveService(
  definition: ServiceDefinition,
  deps: ServeDeps,
): Promise<Registration> {
  const {id, package: root} = definition;
  if (id !== undefined && !SERVICE_ID.test(id)) {
    throw new Error(
      `fleet: ${JSON.stringify(id)} is no service's id: letters, digits, ., _ and -`,
    );
  }
  const staged = root === undefined ? undefined : await stage(root);
  try {
    return await serveStaged(definition, staged, deps);
  } catch (error) {
    await staged?.cleanup();
    throw error;
  }
}

/**
 * Serve a service whose package is `staged`, if it has one, which is removed as
 * the service is closed.
 */
async function serveStaged(
  definition: ServiceDefinition,
  staged: StagedPackage | undefined,
  {address, token, services, log}: ServeDeps,
): Promise<Registration> {
  const {name, id} = definition;
  const request = specOf(definition, staged?.digest ?? '');
  const register = (): Promise<string> => stageSpec(services, request, staged);
  let spec = await register();
  const server = createServer(connectNodeAdapter({routes: definition.routes}));
  server.on('sessionError', () => {});
  const tunnel = keepTunnel({
    log: message => log(`${name}: ${message}`),
    open: () =>
      openTunnel({
        address,
        path: TUNNEL_PATH,
        protocol: TUNNEL_PROTOCOL,
        headers: tunnelHeaders({name, id, spec, token}),
        server,
      }),
    // Another server serving the name is not waited out.
    fatal: isNameTaken,
    // A gateway that lost the spec or the package, as one started afresh, is
    // given them again.
    recover: async error => {
      if (needsSpec(error)) spec = await register();
    },
  });
  try {
    await tunnel.opened;
  } catch (error) {
    tunnel.close();
    server.close();
    throw error;
  }
  return {
    get spec() {
      return spec;
    },
    close: () => {
      tunnel.close();
      server.close();
      void staged?.cleanup();
    },
  };
}

/** A service's spec, as the gateway is given it; `digest`, its package's. */
function specOf(
  definition: ServiceDefinition,
  digest: string,
): MessageInitShape<typeof StageServiceRequestSchema> {
  return {
    name: definition.name,
    description: definition.description,
    schema: definition.schema,
    services: definition.services.map(service =>
      typeof service === 'string' ? service : service.typeName,
    ),
    package: digest,
    env: definition.env ?? {},
    commands: definition.commands ?? {},
    client: definition.client ?? '',
    public: definition.public ?? false,
    caps: capClasses({[CALL_CAP]: DEFAULT_CALL, ...definition.caps}),
  };
}

/**
 * Give the gateway a spec, and its package, `staged`, if the gateway lacks it;
 * gives the spec's digest.
 */
async function stageSpec(
  services: Client<typeof Services>,
  request: MessageInitShape<typeof StageServiceRequestSchema>,
  staged: StagedPackage | undefined,
): Promise<string> {
  const {spec, upload} = await services.stage(request);
  if (upload && staged !== undefined) await services.upload(partsOf(staged));
  return spec;
}

/** A package as it is uploaded: its digest, then its archive. */
async function* partsOf({
  digest,
  dir,
}: StagedPackage): AsyncGenerator<UploadPackageRequest> {
  yield create(UploadPackageRequestSchema, {
    part: {case: 'digest', value: digest},
  });
  for await (const chunk of packTree(dir)) {
    yield create(UploadPackageRequestSchema, {
      part: {case: 'chunk', value: chunk},
    });
  }
}

/** What a service's tunnel says of it, and of who serves it. */
function tunnelHeaders({
  name,
  id,
  spec,
  token,
}: {
  name: string;
  id: string | undefined;
  spec: string;
  token: string | undefined;
}): Record<string, string> {
  const headers: Record<string, string> = {};
  if (token !== undefined) headers.authorization = `Bearer ${token}`;
  headers[HEADERS.tunnel] = 'service';
  headers[HEADERS.service] = name;
  headers[HEADERS.spec] = spec;
  if (id !== undefined) headers[HEADERS.serviceId] = id;
  return headers;
}

/** Whether a tunnel was refused as another server serves the name. */
function isNameTaken(error: unknown): boolean {
  return (
    error instanceof TunnelRefused &&
    error.headers[HEADERS.reason] === Reason[Reason.NAME_TAKEN]
  );
}

/**
 * Whether a tunnel lost, or not opened, may have been so as the gateway has
 * not the spec or its package: refused for that, or not refused at all.
 */
function needsSpec(error: unknown): boolean {
  if (!(error instanceof TunnelRefused)) return true;
  const reason = error.headers[HEADERS.reason];
  return (
    reason === Reason[Reason.UNKNOWN_SPEC] ||
    reason === Reason[Reason.NO_PACKAGE]
  );
}

/** A package staged in a folder of its own. */
interface StagedPackage {
  /** The package's folder, with what it depends on. */
  dir: string;
  digest: string;
  /** Remove what was staged. */
  cleanup: () => Promise<void>;
}

/**
 * A package as installed here, staged with what it depends on, and its digest.
 */
async function stage(root: string): Promise<StagedPackage> {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-package-'));
  try {
    await stagePackage(root, join(dir, 'package'));
    const digest = await digestOf(join(dir, 'package'));
    return {
      dir: join(dir, 'package'),
      digest,
      cleanup: () => rm(dir, {recursive: true, force: true}),
    };
  } catch (error) {
    await rm(dir, {recursive: true, force: true});
    throw error;
  }
}

/** A service's classes of caps, as its spec says them. */
function capClasses(
  classes: Readonly<Record<string, CapClassDefinition>>,
): CapClass[] {
  const byName = Object.entries(classes).sort(([a], [b]) => compareText(a, b));
  return byName.map(([name, of]) =>
    create(CapClassSchema, {
      name,
      description: of.description,
      kind: kindOf(of),
    }),
  );
}

function kindOf(
  of: CapClassDefinition,
): MessageInitShape<typeof CapClassSchema>['kind'] {
  if (of.parameterized === true) return {case: 'parameterized', value: {}};
  const {admin = false, user = false, box = false} = of.defaults ?? {};
  return {case: 'singular', value: {admin, user, box}};
}

/** The order of text by its code units, the same in every locale. */
function compareText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
