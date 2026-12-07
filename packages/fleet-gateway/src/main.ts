#!/usr/bin/env node
/**
 * `fleet-gateway` (docs/fleet-gateway/index.md#the-command): the gateway in
 * its home, on its sockets, and a TCP port if asked, until interrupted; and
 * the users of the file authenticator (./auth/file.ts) and their tokens.
 * @module @sleepymug/fleet-gateway/main
 */

import {readFile} from 'node:fs/promises';
import {isIP} from 'node:net';
import {join, resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {DEFAULT_IMAGE} from '@sleepymug/fleet-protocol/layout';
import {endpointOf} from '@sleepymug/fleet-protocol/net';
import {FileUsers} from './auth/file.ts';
import {
  gatewayConfigFile,
  loadGatewayConfig,
  type GatewayConfig,
} from './config.ts';
import type {Role} from './auth/principal.ts';
import {DockerDriver} from './boxes/docker.ts';
import type {BoxDriver} from './boxes/driver.ts';
import {LocalDriver} from './boxes/local.ts';
import {FleetGateway} from './gateway.ts';
import {fleetHome, fleetPaths} from './home.ts';
import {serve} from './http/server.ts';
import {systemPlatform} from './platform.ts';
import {messageOf} from './util/error.ts';

const USAGE = `Usage: fleet-gateway [--image <image>] [--driver docker|local]
                     [--listen <url> [--tls-cert <file> --tls-key <file>]]
                     [--auth file[:<path>]] [--config <file>]
       fleet-gateway user add <user> [--role admin|user] [--auth …] [--config …]
       fleet-gateway user rm <user> [--auth …] [--config …]
       fleet-gateway user list [--auth …] [--config …]
       fleet-gateway token create <user> <name> [--auth …] [--config …]
       fleet-gateway token rm <user> <name> [--auth …] [--config …]

Run the gateway, until interrupted; the boxes it started run on. Its own
image, admitted as default, is ${DEFAULT_IMAGE} unless given.

It keeps its home in $FLEET_HOME, or ~/.fleet, and serves its clients on
fleet.sock there, each the gateway's owner unless it says a token; and, with
--listen, on a TCP port too, http://host:port, or https://host:port with a
certificate and its key, each call saying a user's token.

--auth names the authenticator, which finds the user a token is of: file,
the users in users.json in the home, or in the file it names. user and token
manage that file's users, an admin's role doing everything, a user's its own
boxes alone; a token is printed once, as it is made.

Each option may be said in its config file instead, YAML, $FLEET_GATEWAY_CONFIG,
or ~/.config/fleet-gateway/config.yaml, unless --config names another: home,
listen, tls (cert and key), image, driver and auth. The command line comes
first, then $FLEET_HOME, then the file.
`;

/** A mistake in the command line, answered with a pointer to the usage. */
class UsageError extends Error {}

/** The users of the file `auth` names, `home`'s by default. */
function fileUsers(auth: string | undefined, home: string): FileUsers {
  const spec = auth ?? 'file';
  if (spec === 'file') {
    return new FileUsers(join(home, 'users.json'));
  }
  if (spec.startsWith('file:') && spec.length > 'file:'.length) {
    return new FileUsers(resolve(spec.slice('file:'.length)));
  }
  throw new UsageError(
    `--auth takes file, or file:<path>, the authenticator there is, not ${spec}`,
  );
}

const AUTH = {auth: {type: 'string'}, config: {type: 'string'}} as const;

/** The config file `--config` names, or the default one, read. */
function configOf(file: string | undefined): Promise<GatewayConfig> {
  return loadGatewayConfig(file ?? gatewayConfigFile());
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
      ...AUTH,
    },
  });
  if (positionals.length > 0) {
    throw new UsageError(`no command ${positionals[0] ?? ''}`);
  }
  const config = await configOf(values.config);
  const home = fleetHome(process.env, config.home);
  const users = fileUsers(values.auth ?? config.auth, home);
  const paths = fleetPaths(home);
  const platform = systemPlatform();
  if (
    (values['tls-cert'] === undefined) !==
    (values['tls-key'] === undefined)
  ) {
    throw new UsageError('--tls-cert and --tls-key go together');
  }
  const listen = values.listen ?? config.listen;
  // A port on the command line takes its certificate from there alone.
  const tlsFiles =
    values['tls-cert'] !== undefined
      ? {cert: values['tls-cert'], key: values['tls-key'] ?? ''}
      : values.listen === undefined
        ? config.tls
        : undefined;
  let tcp: {address: string; tls?: {cert: Buffer; key: Buffer}} | undefined;
  if (listen !== undefined) {
    const endpoint = endpointOf(listen);
    if (endpoint.kind !== 'tcp') {
      throw new UsageError(
        `listen takes http://host:port or https://host:port, not ${listen}`,
      );
    }
    if (endpoint.tls !== (tlsFiles !== undefined)) {
      throw new UsageError(
        'an https:// listen takes a certificate and its key, an http:// one neither',
      );
    }
    tcp =
      tlsFiles === undefined
        ? {address: listen}
        : {
            address: listen,
            tls: {
              cert: await readFile(tlsFiles.cert),
              key: await readFile(tlsFiles.key),
            },
          };
    if (!endpoint.tls && !isLoopback(endpoint.host)) {
      platform.log(
        `${listen} is plain TCP off this machine's loopback: its calls' tokens cross the network in the clear`,
      );
    }
  } else if (tlsFiles !== undefined) {
    throw new UsageError('a certificate is for an https:// listen');
  }
  const driverName = values.driver ?? config.driver ?? 'docker';
  let driver: BoxDriver;
  if (driverName === 'docker') {
    driver = new DockerDriver({gatewayDir: paths.gatewayDir});
  } else if (driverName === 'local') {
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
    image: values.image ?? config.image ?? DEFAULT_IMAGE,
  });
  const served = await serve(
    gateway,
    {clients: paths.socket, boxes: paths.gatewaySocket},
    {
      log: platform.log,
      authenticator: users,
      ...(tcp === undefined ? {} : {tcp}),
    },
  );
  platform.log(
    `serving on ${paths.socket}${served.tcp === undefined ? '' : ` and ${served.tcp}`}, and to its boxes on ${paths.gatewaySocket}`,
  );
  if (driverName === 'local') {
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
    options: {...AUTH, role: {type: 'string'}},
  });
  const config = await configOf(values.config);
  const users = fileUsers(
    values.auth ?? config.auth,
    fleetHome(process.env, config.home),
  );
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
      const rows = (await users.list()).map(({id, role, tokens}) => [
        id,
        role,
        tokens.map(token => token.name).join(' ') || '-',
      ]);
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
    options: AUTH,
  });
  const config = await configOf(values.config);
  const users = fileUsers(
    values.auth ?? config.auth,
    fleetHome(process.env, config.home),
  );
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
