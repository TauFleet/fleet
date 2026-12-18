/**
 * What the gateway's tests share: a gateway of their own, the test gateway
 * (./testing.ts), closed as each ends, with what it logs; a program run in a
 * box, and a box made by one; and the echo service, its schema built with
 * buf, as a server would have it.
 * @module @sleepymug/fleet-gateway/test.util
 */

import {execFile} from 'node:child_process';
import {cp, readFile, writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {createFileRegistry, type DescService} from '@bufbuild/protobuf';
import {
  type FileDescriptorSet,
  FileDescriptorSetSchema,
} from '@bufbuild/protobuf/wkt';
import {fromBinary} from '@bufbuild/protobuf';
import type {ConnectRouter} from '@connectrpc/connect';
import {callerOf, type Fleet} from '@sleepymug/fleet';
import type {LocalDriver} from './boxes/local.ts';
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
  /** A client of it, its operator's. */
  client: Fleet;
  /** The operator's token, which `client` says. */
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

let programs = 0;

/**
 * Run an ES module in box `id`, started, from its `/fleet/programs`, where it
 * imports the box's clients, as its agent would; what it wrote to stdout.
 */
export async function runIn(
  gateway: TestGateway,
  id: string,
  source: readonly string[],
): Promise<string> {
  const program = join(
    gateway.driver.root(id),
    'fleet',
    'programs',
    `program-${++programs}.mjs`,
  );
  await writeFile(program, source.join('\n'));
  return await gateway.fleet.box(id).output([process.execPath, program]);
}

/**
 * Make a box of box `id`'s, as a program of its does, through the fleet SDK,
 * as the box, with the services named, and the capabilities, if any; its id.
 */
export async function makeChild(
  gateway: TestGateway,
  id: string,
  services: readonly string[],
  grants: readonly string[] = [],
): Promise<string> {
  return (
    await runIn(gateway, id, [
      "import { Fleet } from '@sleepymug/fleet'",
      'const fleet = await Fleet.connect()',
      `const child = await fleet.create({ labels: { made: 'by a box' }, services: ${JSON.stringify(services)}, grants: ${JSON.stringify(grants)} })`,
      'console.log(child.id)',
      'await fleet.close()',
    ])
  ).trim();
}

/** The echo service's schema, as `buf build` makes it, with its comments. */
export async function echoSchema(
  dir: string,
): Promise<{schema: FileDescriptorSet; Echo: DescService}> {
  await cp(join(HERE, '..', 'src', 'test-proto'), join(dir, 'echo-proto'), {
    recursive: true,
  });
  await writeFile(join(dir, 'echo-proto', 'buf.yaml'), 'version: v2\n');
  await promisify(execFile)(
    join(PACKAGE, 'node_modules', '.bin', 'buf'),
    ['build', '--output', join(dir, 'echo.binpb')],
    {cwd: join(dir, 'echo-proto')},
  );
  const schema = fromBinary(
    FileDescriptorSetSchema,
    await readFile(join(dir, 'echo.binpb')),
  );
  const Echo = createFileRegistry(schema).getService(
    'echo.v1.Echo',
  ) as DescService;
  return {schema, Echo};
}

/**
 * The echo service's routes: each answer says who called, as the gateway says
 * it, the box, whose, and the boxes it was made under, if any, or a client,
 * and whose, and what it was told, after `server`, if given, which says whose
 * server answers.
 */
export function echoRoutes(
  echo: DescService,
  server = '',
): (router: ConnectRouter) => void {
  const said = (text: string): string =>
    server === '' ? text : `${server}: ${text}`;
  const from = (
    ctx: Parameters<typeof callerOf>[0],
  ): {from: string; labels: Record<string, string>} => {
    const {from} = callerOf(ctx);
    return from.case === 'box'
      ? {
          from: `${from.value.id} of ${from.value.owner}${from.value.parents.length === 0 ? '' : ` under ${from.value.parents.join(' ')}`}`,
          labels: from.value.labels,
        }
      : {from: `client of ${from.value?.user ?? ''}`, labels: {}};
  };
  return router =>
    router.service(echo, {
      say: (req: {text: string}, ctx: Parameters<typeof callerOf>[0]) => ({
        text: said(req.text),
        ...from(ctx),
      }),
      async *repeat(
        req: {text: string; times: number},
        ctx: Parameters<typeof callerOf>[0],
      ) {
        for (let i = 0; i < req.times; i++) {
          yield {text: said(`${req.text} ${i + 1}`), ...from(ctx)};
        }
      },
    } as never);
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
