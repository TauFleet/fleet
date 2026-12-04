#!/usr/bin/env node
/**
 * `fleet-gateway` (docs/fleet-gateway/index.md#the-command): the gateway in
 * its home, on its sockets, until interrupted.
 * @module @sleepymug/fleet-gateway/main
 */

import {join} from 'node:path';
import {parseArgs} from 'node:util';
import {DEFAULT_IMAGE} from '@sleepymug/fleet-protocol/layout';
import {DockerDriver} from './boxes/docker.ts';
import type {BoxDriver} from './boxes/driver.ts';
import {LocalDriver} from './boxes/local.ts';
import {FleetGateway} from './gateway.ts';
import {fleetHome, fleetPaths} from './home.ts';
import {serve} from './http/server.ts';
import {systemPlatform} from './platform.ts';
import {messageOf} from './util/error.ts';

const USAGE = `Usage: fleet-gateway [--image <image>] [--driver docker|local]

Run the gateway, until interrupted; the boxes it started run on. Its own
image, admitted as default, is ${DEFAULT_IMAGE} unless given.

It keeps its home in $FLEET_HOME, or ~/.fleet, and serves its clients on
fleet.sock there.
`;

/** A mistake in the command line, answered with a pointer to the usage. */
class UsageError extends Error {}

async function main(args: string[]): Promise<void> {
  const {values, positionals} = parseArgs({
    args,
    allowPositionals: true,
    options: {
      image: {type: 'string'},
      driver: {type: 'string'},
      help: {type: 'boolean', short: 'h'},
    },
  });
  if (values.help === true) {
    process.stdout.write(USAGE);
    return;
  }
  if (positionals.length > 0) {
    throw new UsageError('fleet-gateway takes no arguments');
  }
  const paths = fleetPaths(fleetHome());
  const platform = systemPlatform();
  let driver: BoxDriver;
  if (values.driver === undefined || values.driver === 'docker') {
    driver = new DockerDriver({gatewayDir: paths.gatewayDir});
  } else if (values.driver === 'local') {
    driver = new LocalDriver({
      dir: join(paths.home, 'local-boxes'),
      gatewaySocket: paths.gatewaySocket,
      log: platform.log,
    });
  } else {
    throw new UsageError('--driver takes docker or local');
  }
  const gateway = await FleetGateway.open({
    paths,
    driver,
    platform,
    image: values.image ?? DEFAULT_IMAGE,
  });
  const served = await serve(
    gateway,
    {clients: paths.socket, boxes: paths.gatewaySocket},
    platform.log,
  );
  platform.log(
    `serving on ${paths.socket}, and to its boxes on ${paths.gatewaySocket}`,
  );
  if (values.driver === 'local') {
    platform.log('its boxes are folders here, which nothing isolates');
  }
  await new Promise<void>(resolve => {
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.once(signal, () => {
        resolve();
      });
    }
  });
  await served.close();
  // Its boxes run on, and their helpers dial the next gateway, unless the
  // driver's cannot outlive it.
  await driver.close?.();
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  const usage =
    error instanceof UsageError ||
    (error as {code?: unknown}).code
      ?.toString()
      .startsWith('ERR_PARSE_ARGS') === true;
  process.stderr.write(
    `fleet-gateway: ${messageOf(error)}${usage ? '\nRun `fleet-gateway --help` for its options.' : ''}\n`,
  );
  process.exitCode = usage ? 2 : 1;
}
