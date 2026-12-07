#!/usr/bin/env node
/**
 * `fleet-gateway` (docs/fleet-gateway/index.md#the-command): the gateway in
 * its home, on its sockets, and a TCP port if asked, until interrupted; and
 * the users of the file authenticator (./auth/file.ts) and their tokens.
 * @module @sleepymug/fleet-gateway/main
 */

import {readFile} from 'node:fs/promises';
import {isIP} from 'node:net';
import {join} from 'node:path';
import {parseArgs} from 'node:util';
import {DEFAULT_IMAGE} from '@sleepymug/fleet-protocol/layout';
import {FileUsers} from './auth/file.ts';
import {
  commandLineLayer,
  gatewayConfig,
  type CommandLine,
  type ConfigLayer,
  type GatewayConfig,
} from './config.ts';
import type {Role} from './auth/principal.ts';
import {DockerDriver} from './boxes/docker.ts';
import type {BoxDriver} from './boxes/driver.ts';
import {LocalDriver} from './boxes/local.ts';
import {FleetGateway} from './gateway.ts';
import {fleetPaths} from './home.ts';
import {serve} from './http/server.ts';
import {systemPlatform} from './platform.ts';
import {messageOf} from './util/error.ts';

const USAGE = `Usage: fleet-gateway [--image <image>] [--driver docker|local]
                     [--listen <url> [--tls-cert <file> --tls-key <file>]]
                     [--auth file[:<path>]] [--owner <user>] [--config <file>]
       fleet-gateway user add <user> [--role admin|user] [--auth …] [--config …]
       fleet-gateway user rm <user> [--auth …] [--config …]
       fleet-gateway user list [--auth …] [--config …]
       fleet-gateway token create <user> <name> [--auth …] [--config …]
       fleet-gateway token rm <user> <name> [--auth …] [--config …]

Run the gateway, until interrupted; the boxes it started run on. Its own
image, admitted as default, is ${DEFAULT_IMAGE} unless given.

It keeps its home in $FLEET_HOME, or ~/.fleet, and serves its clients on
fleet.sock there, each the gateway's owner unless it says a token, the user
--owner names, this machine's user's name by default; and, with --listen, on
a TCP port too, http://host:port, or https://host:port with a certificate
and its key, each call saying a user's token, its boxes Docker's, since a
local one is not isolated from this machine.

--auth names the authenticator, which finds the user a token is of: file,
the users in users.json in the home, or in the file it names. user and token
manage that file's users, an admin's role doing everything, a user's its own
boxes alone; a token is printed once, as it is made; a user removed keeps
its id, which no user added later takes.

Each option may be said in its config file instead, YAML, $FLEET_GATEWAY_CONFIG,
or ~/.config/fleet-gateway/config.yaml, unless --config names another: home,
listen, tls (cert and key), image, driver, auth and owner. The command line
comes first, then $FLEET_HOME, then the file; a listen and its certificate
are said together, in one of them.
`;

/** A mistake in the command line, answered with a pointer to the usage. */
class UsageError extends Error {}

const CONFIG = {auth: {type: 'string'}, config: {type: 'string'}} as const;

/**
 * The config the command line's `values` say, with the environment's and the
 * config file's, `--config`'s or the default one.
 */
async function configOf(
  values: CommandLine & {readonly config?: string},
): Promise<GatewayConfig> {
  let commandLine: ConfigLayer;
  try {
    commandLine = commandLineLayer(values);
  } catch (error) {
    throw new UsageError(messageOf(error));
  }
  return gatewayConfig(commandLine, values.config);
}

/** The users of the authenticator the config names. */
function usersOf(config: GatewayConfig): FileUsers {
  return new FileUsers(config.auth.path);
}

/** Run the gateway, until interrupted. */
async function run(args: string[]): Promise<void> {
  const {values, positionals} = parseArgs({
    args,
    allowPositionals: true,
    options: {
      image: {type: 'string'},
      driver: {type: 'string'},
      listen: {type: 'string'},
      'tls-cert': {type: 'string'},
      'tls-key': {type: 'string'},
      owner: {type: 'string'},
      ...CONFIG,
    },
  });
  if (positionals.length > 0) {
    throw new UsageError(`no command ${positionals[0] ?? ''}`);
  }
  const config = await configOf(values);
  const paths = fleetPaths(config.home);
  const platform = systemPlatform();
  const driver: BoxDriver =
    config.driver === 'docker'
      ? new DockerDriver({gatewayDir: paths.gatewayDir})
      : new LocalDriver({
          dir: join(paths.home, 'local-boxes'),
          gatewaySocket: paths.gatewaySocket,
          log: platform.log,
        });
  const {listen} = config;
  if (listen !== undefined && !driver.isolates) {
    // A user over the port would make a box, and from it read the users'
    // file, or open the clients' socket, as the gateway's owner.
    throw new Error(
      `fleet: the ${config.driver} driver's boxes run as this machine's user that runs the gateway, which nothing isolates, so a user over ${listen.address} would have the owner's powers from one; serve a TCP port with the docker driver`,
    );
  }
  const tcp =
    listen === undefined
      ? undefined
      : listen.tls === undefined
        ? {address: listen.address}
        : {
            address: listen.address,
            tls: {
              cert: await readFile(listen.tls.cert),
              key: await readFile(listen.tls.key),
            },
          };
  if (listen !== undefined && !listen.tls && !isLoopback(listen.host)) {
    platform.log(
      `${listen.address} is plain TCP off this machine's loopback: its calls' tokens cross the network in the clear`,
    );
  }
  const gateway = await FleetGateway.open({
    paths,
    driver,
    platform,
    image: config.image,
  });
  const served = await serve(
    gateway,
    {clients: paths.socket, boxes: paths.gatewaySocket},
    {
      owner: config.owner,
      log: platform.log,
      users: {
        authenticator: usersOf(config),
        ...(tcp === undefined ? {} : {tcp}),
      },
    },
  );
  platform.log(
    `serving on ${paths.socket}${served.tcp === undefined ? '' : ` and ${served.tcp}`}, and to its boxes on ${paths.gatewaySocket}`,
  );
  if (!driver.isolates) {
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

/** Whether `host` is this machine's loopback. */
function isLoopback(host: string): boolean {
  return (
    host === 'localhost' ||
    (isIP(host) === 4 && host.startsWith('127.')) ||
    host === '::1'
  );
}

/** `fleet-gateway user …`: the file's users. */
async function user(args: string[]): Promise<void> {
  const [verb, ...rest] = args;
  const {values, positionals} = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {...CONFIG, role: {type: 'string'}},
  });
  const users = usersOf(await configOf(values));
  switch (verb) {
    case 'add': {
      const [id] = positionals;
      if (id === undefined || positionals.length > 1) {
        throw new UsageError('user add takes one user');
      }
      const role = values.role ?? 'user';
      if (role !== 'admin' && role !== 'user') {
        throw new UsageError('--role takes admin or user');
      }
      await users.setUser(id, role as Role);
      return;
    }
    case 'rm': {
      const [id] = positionals;
      if (id === undefined || positionals.length > 1) {
        throw new UsageError('user rm takes one user');
      }
      await users.removeUser(id);
      return;
    }
    case 'list': {
      const rows = (await users.list()).map(entry =>
        'removed' in entry
          ? [entry.id, 'removed', '-']
          : [
              entry.id,
              entry.role,
              entry.tokens.map(token => token.name).join(' ') || '-',
            ],
      );
      table([['USER', 'ROLE', 'TOKENS'], ...rows]);
      return;
    }
    default:
      throw new UsageError(
        verb === undefined
          ? 'user takes add, rm or list'
          : `no command user ${verb}`,
      );
  }
}

/** `fleet-gateway token …`: the file's users' tokens. */
async function token(args: string[]): Promise<void> {
  const [verb, ...rest] = args;
  const {values, positionals} = parseArgs({
    args: rest,
    allowPositionals: true,
    options: CONFIG,
  });
  const users = usersOf(await configOf(values));
  const [id, name] = positionals;
  if (id === undefined || name === undefined || positionals.length > 2) {
    throw new UsageError(`token ${verb ?? ''} takes a user and a token's name`);
  }
  switch (verb) {
    case 'create':
      process.stdout.write(`${await users.createToken(id, name)}\n`);
      return;
    case 'rm':
      await users.removeToken(id, name);
      return;
    default:
      throw new UsageError(`no command token ${verb ?? ''}`);
  }
}

/** Rows as columns, the last as it is. */
function table(rows: string[][]): void {
  const widths = (rows[0] ?? []).map((_, column) =>
    Math.max(...rows.map(row => (row[column] ?? '').length)),
  );
  for (const row of rows) {
    process.stdout.write(
      `${row.map((cell, column) => (column === row.length - 1 ? cell : cell.padEnd(widths[column] ?? 0))).join('  ')}\n`,
    );
  }
}

async function main(args: string[]): Promise<void> {
  const [command, ...rest] = args;
  if (command === '--help' || command === '-h' || command === 'help') {
    process.stdout.write(USAGE);
    return;
  }
  if (command === 'user') return user(rest);
  if (command === 'token') return token(rest);
  return run(args);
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
    `fleet-gateway: ${messageOf(error)}${usage ? '\nRun `fleet-gateway --help` for its commands.' : ''}\n`,
  );
  process.exitCode = usage ? 2 : 1;
}
