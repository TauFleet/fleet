/**
 * What the gateway's tests share: a gateway of their own (./testing.ts), closed
 * as each test ends, with what it logs; and the echo service, whose schema is
 * built with buf, as a service's server has its own.
 * @module @sleepymug/fleet-gateway/test.util
 */

import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {cp, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {createFileRegistry, type DescService} from '@bufbuild/protobuf';
import {
  type FileDescriptorSet,
  FileDescriptorSetSchema,
} from '@bufbuild/protobuf/wkt';
import {fromBinary} from '@bufbuild/protobuf';
import type {HandlerContext} from '@connectrpc/connect';
import {callerOf, type Fleet, type ServiceDefinition} from '@sleepymug/fleet';
import type {LocalDriver} from './boxes/local.ts';
import type {Database} from './db/database.ts';
import type {Records} from './db/records.ts';
import type {FleetGateway} from './gateway.ts';
import type {FleetPaths} from './home.ts';
import {TestGateway} from './testing.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
/** The package, whose dev dependencies' commands are in its node_modules. */
const PACKAGE = join(HERE, '..');

/** A test's gateway, as `serving` gives it, with what it is served with. */
export interface Serve {
  dir: string;
  paths: FleetPaths;
  driver: LocalDriver;
  /** The gateway served now. */
  readonly gateway: FleetGateway;
  /** A client of it, its admin's. */
  client: Fleet;
  /** The admin's token, which `client` says. */
  token: string;
  /** What the gateway, its helpers and its client said went wrong. */
  logs: string[];
  /**
   * Stop this gateway, its boxes left running, and serve another in the same
   * home, with the same boxes.
   */
  restart(): Promise<void>;
}

/** A gateway of the test's (./testing.ts), closed once the test ends. */
export async function serving(t: {
  after: (fn: () => Promise<void>) => void;
}): Promise<Serve> {
  const logs: string[] = [];
  const test = await TestGateway.open({
    log: message => {
      logs.push(message);
    },
  });
  t.after(() => test.close());
  return {
    dir: test.dir,
    paths: test.paths,
    driver: test.driver,
    get gateway() {
      return test.gateway;
    },
    client: test.fleet,
    token: test.token,
    logs,
    restart: () => test.restart(),
  };
}

/**
 * A gateway served on the loopback too, with users: alice and carol users,
 * bob the admin, each a client of it over TCP.
 */
export async function withUsers(t: {
  after: (fn: () => Promise<void>) => void;
}): Promise<{gateway: TestGateway; alice: Fleet; bob: Fleet; carol: Fleet}> {
  const gateway = await TestGateway.open({tcp: true});
  t.after(() => gateway.close());
  const address = gateway.tcp ?? '';
  assert.match(address, /^http:\/\/127\.0\.0\.1:\d+$/u);
  return {
    gateway,
    alice: await gateway.client('alice', {address}),
    bob: await gateway.client('bob', {admin: true, address}),
    carol: await gateway.client('carol', {address}),
  };
}

/** The records of `gateway`, which has its database open for itself alone. */
export function recordsOf(gateway: FleetGateway): Records {
  const {db} = gateway as unknown as {db: Database};
  return db.records;
}

/** What serves the echo service, as a test's client serves it. */
export type EchoService = ServiceDefinition & {
  readonly services: readonly [DescService];
};

/**
 * The echo service, private, by the name `echo`: `client.serve(await
 * echoService())`. Each answer says who called, as the gateway says it, and
 * what it was told, after `server`, if given, which says whose server answers.
 * A test says otherwise what it is about: `{...await echoService(), env}`.
 */
export async function echoService(server = ''): Promise<EchoService> {
  const schema = await echoSchema();
  const echo = createFileRegistry(schema).getService('echo.v1.Echo');
  assert.ok(echo);
  return {
    name: 'echo',
    description: 'Says back.',
    schema,
    services: [echo],
    routes: echoRoutes(echo, server),
  };
}

/** The echo service's `Say` alone, answered as `say` does. */
export function sayRoutes(
  {services: [echo]}: EchoService,
  say: (req: {text: string}, ctx: HandlerContext) => Promise<{text: string}>,
): ServiceDefinition['routes'] {
  return router => router.service(echo, {say} as never);
}

/** The echo service as `fleet`'s client calls it, by the name `name`. */
export function echoClient(
  fleet: Fleet,
  {services: [echo]}: EchoService,
  name = 'echo',
): {say(req: {text: string}): Promise<{text: string; from: string}>} {
  return fleet.client(name, echo) as never;
}

let built: Promise<FileDescriptorSet> | undefined;

/** The echo service's schema, with its comments, built once by `buf build`. */
function echoSchema(): Promise<FileDescriptorSet> {
  built ??= buildEcho();
  return built;
}

async function buildEcho(): Promise<FileDescriptorSet> {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-echo-'));
  try {
    const proto = join(dir, 'proto');
    await cp(join(HERE, '..', 'src', 'test-proto'), proto, {recursive: true});
    await writeFile(join(proto, 'buf.yaml'), 'version: v2\n');
    await promisify(execFile)(
      join(PACKAGE, 'node_modules', '.bin', 'buf'),
      ['build', '--output', join(dir, 'echo.binpb')],
      {cwd: proto},
    );
    const bytes = await readFile(join(dir, 'echo.binpb'));
    return fromBinary(FileDescriptorSetSchema, bytes);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
}

/** The echo service's routes, as {@link echoService} says them. */
function echoRoutes(
  echo: DescService,
  server: string,
): ServiceDefinition['routes'] {
  const said = (text: string): string =>
    server === '' ? text : `${server}: ${text}`;
  return router =>
    router.service(echo, {
      say: (req: {text: string}, ctx: HandlerContext) => ({
        text: said(req.text),
        ...callerIn(ctx),
      }),
      async *repeat(req: {text: string; times: number}, ctx: HandlerContext) {
        for (let i = 0; i < req.times; i++) {
          yield {text: said(`${req.text} ${i + 1}`), ...callerIn(ctx)};
        }
      },
    } as never);
}

/**
 * Who calls, as the echo service answers it: a box and its owner, or a user.
 */
function callerIn(ctx: HandlerContext): {
  from: string;
  labels: Record<string, string>;
} {
  const {from} = callerOf(ctx);
  if (from.case !== 'box') {
    return {from: `client of ${from.value?.user ?? ''}`, labels: {}};
  }
  const {id, owner, labels} = from.value;
  return {from: `${id} of ${owner}`, labels};
}

/** Settles once `check` holds, checking every 20 ms, or fails after `ms`. */
export async function until(
  check: () => boolean | Promise<boolean>,
  ms = 5000,
  what = 'the condition',
): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}
