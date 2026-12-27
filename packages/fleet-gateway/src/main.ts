#!/usr/bin/env node
/**
 * `fleet-gateway` (docs/fleet-gateway/index.md#the-command): the gateway in
 * its home, on its sockets, and a TCP port if asked, until interrupted; its
 * admin and a client config reaching it as that admin (./init.ts);
 * and the users of the file authenticator (./auth/file.ts) and their
 * tokens.
 * @module @sleepymug/fleet-gateway/main
 */

import {readFile} from 'node:fs/promises';
import {isIP} from 'node:net';
import {userInfo} from 'node:os';
import {join} from 'node:path';
import {parseArgs} from 'node:util';
import {cleanupSessionResources} from '@earendil-works/pi-ai';
import {DEFAULT_IMAGE} from '@sleepymug/fleet-protocol/layout';
import {clientConfigFile} from '@sleepymug/fleet-service-client/address';
import {FileUsers, type UserEntry} from './auth/file.ts';
import {
  commandLineLayer,
  gatewayConfig,
  type CommandLine,
  type ConfigLayer,
  type GatewayConfig,
} from './config.ts';
import {USER_ID} from './auth/principal.ts';
import {DockerDriver} from './boxes/docker.ts';
import type {BoxDriver} from './boxes/driver.ts';
import {LocalDriver} from './boxes/local.ts';
import {FleetGateway} from './gateway.ts';
import {fleetPaths, type FleetPaths} from './home.ts';
import {serve, type ServeOptions, type TcpOptions} from './http/server.ts';
import {init} from './init.ts';
import {systemPlatform} from './platform.ts';
import {messageOf} from './util/error.ts';

/**
 * What the command does once the reader of its output is gone, as
 * `fleet-gateway … | head` leaves it once it read its lines, which SIGPIPE
 * ends a program for, Node ignoring it and failing the write, EPIPE, in its
 * place: it ends at once, saying nothing, 141, as a program SIGPIPE ends;
 * serving, it stops as an interrupt stops it first.
 */
function readerGone(): void {
  if (stopServing === undefined) process.exit(141);
  process.exitCode = 141;
  stopServing();
}

/** What stops the serving, as an interrupt does, while it serves. */
let stopServing: (() => void) | undefined;

const USAGE = `Usage: fleet-gateway [--image <image>] [--driver docker|local]
                     [--listen <url> [--tls-cert <file> --tls-key <file>]]
                     [--auth file[:<path>]] [--config <file>]
       fleet-gateway init [<user>] [--auth …] [--config …]
       fleet-gateway user add <user> [--admin] [--auth …] [--config …]
       fleet-gateway user rm <user> [--auth …] [--config …]
       fleet-gateway user list [--auth …] [--config …]
       fleet-gateway token create <user> <name> [--auth …] [--config …]
       fleet-gateway token rm <user> <name> [--auth …] [--config …]

Run the gateway, until interrupted; the boxes it started run on. Its own
image, admitted as default, is ${DEFAULT_IMAGE} unless given.

It keeps its home in $FLEET_HOME, or ~/.fleet, and serves its clients on
fleet.sock there; and, with --listen, on a TCP port too, http://host:port,
or https://host:port with a certificate and its key, its boxes Docker's,
since a local one is not isolated from this machine. Every call, on either,
says a user's token.

--auth names the authenticator, which finds the user a token is of: file,
the users in users.json in the home, or in the file it names. Each user
reaches its own boxes, services and credentials alone, each call doing what
its caller holds, its caps; the admin, one user, is granted the admin's,
admitting images and serving and setting what every user shares, the
public services and credentials, as are its boxes. init makes <user>, this
machine's user's name unless given, the admin, unless another is, and a
token of its, and writes the client config, $FLEET_CONFIG or
~/.config/fleet/config.yaml, saying fleet.sock and that token, so that
fleet reaches the gateway from here as the admin; it leaves a config that
holds a token as it is. user and token manage the file's users, --admin
making one the admin in place of any other; a token is printed once, as it
is made; a user removed keeps its id, which no user added later takes.

Each option may be said in its config file instead, YAML, $FLEET_GATEWAY_CONFIG,
or ~/.config/fleet-gateway/config.yaml, unless --config names another: home,
listen, tls (cert and key), image, driver and auth. The command line
comes first, then $FLEET_HOME, then the file; a listen and its certificate
are said together, in one of them. The file alone says what of its models is
not pi-ai's own: lanes, how many calls of them run at once; retry, how a
call is tried again while none of its response has reached its caller,
retries, delayMs and maxDelayMs; stallMs, how long a response falls silent
before it is given up; and providers, custom ones, as pi's models.json has
them.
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
      ...CONFIG,
    },
  });
  if (positionals.length > 0) {
    throw new UsageError(`no command ${positionals[0] ?? ''}`);
  }
  await serveUntilStopped(await configOf(values));
}

/** Serve the gateway the config says, until interrupted. */
async function serveUntilStopped(config: GatewayConfig): Promise<void> {
  const paths = fleetPaths(config.home);
  const platform = systemPlatform();
  const driver = driverOf(config, paths, platform.log);
  const tcp = await tcpOf(config, driver, platform.log);
  const users = usersOf(config);
  const canCall = await hasToken(users);
  if (!canCall) {
    platform.log(
      `no user in ${users.path} has a token, so nobody can call yet: run \`fleet-gateway init\`, or \`fleet-gateway user add\` and \`fleet-gateway token create\``,
    );
  }
  const {image, providers, lanes, retry, stallMs} = config;
  const gateway = await FleetGateway.open({
    paths,
    driver,
    platform,
    image,
    models: {providers, lanes, retry, stallMs},
  });
  try {
    const options = {authenticator: users, log: platform.log, tcp};
    await serveUntilInterrupted(gateway, paths, driver, options);
  } finally {
    await gateway.close();
  }
  // Its boxes run on, and their helpers dial the next gateway, unless the
  // driver's cannot outlive it.
  await driver.close?.();
  // The connections pi-ai keeps to providers for their next call, minutes
  // after the last, which would keep the process as long.
  cleanupSessionResources();
}

/** Serve `gateway` on its sockets, saying where, until interrupted. */
async function serveUntilInterrupted(
  gateway: FleetGateway,
  paths: FleetPaths,
  driver: BoxDriver,
  options: ServeOptions & {log: (message: string) => void},
): Promise<void> {
  const {log} = options;
  const served = await serve(
    gateway,
    {clients: paths.socket, boxes: paths.gatewaySocket},
    options,
  );
  // Before it says it serves, so that whoever reads so may interrupt it.
  const interrupted = interruption();
  const clients = [paths.socket, served.tcp].filter(at => at !== undefined);
  log(
    `serving on ${clients.join(' and ')}, and to its boxes on ${paths.gatewaySocket}`,
  );
  if (!driver.isolates) {
    log('its boxes are folders here, which nothing isolates');
  }
  await interrupted;
  await served.close();
}

/** The driver the config names. */
function driverOf(
  {driver}: GatewayConfig,
  {gatewayDir, gatewaySocket, home}: FleetPaths,
  log: (message: string) => void,
): BoxDriver {
  if (driver === 'docker') return new DockerDriver({gatewayDir});
  return new LocalDriver({dir: join(home, 'local-boxes'), gatewaySocket, log});
}

/**
 * The TCP port the config says, if it says one, its certificate and key read;
 * refused beside a driver that isolates nothing, and told of when it is plain
 * off the loopback.
 */
async function tcpOf(
  {listen, driver: driverName}: GatewayConfig,
  driver: BoxDriver,
  log: (message: string) => void,
): Promise<TcpOptions | undefined> {
  if (listen === undefined) return undefined;
  const {address, host, tls} = listen;
  if (!driver.isolates) {
    // A user over the port would make a box, and from it read the users'
    // file, or the gateway's home, as this machine's user.
    throw new Error(
      `fleet: the ${driverName} driver's boxes run as this machine's user that runs the gateway, which nothing isolates, so a user over ${address} would do everything from one; serve a TCP port with the docker driver`,
    );
  }
  if (tls !== undefined) {
    const cert = await readFile(tls.cert);
    const key = await readFile(tls.key);
    return {address, tls: {cert, key}};
  }
  if (!isLoopback(host)) {
    log(
      `${address} is plain TCP off this machine's loopback: its calls' tokens cross the network in the clear`,
    );
  }
  return {address};
}

/** Whether any user has a token, to call with. */
async function hasToken(users: FileUsers): Promise<boolean> {
  const entries = await users.list();
  return entries.some(
    entry => !('removed' in entry) && entry.tokens.length > 0,
  );
}

/** Settles once the serving is stopped, by a signal or {@link stopServing}. */
function interruption(): Promise<void> {
  return new Promise(resolve => {
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.once(signal, () => {
        resolve();
      });
    }
    stopServing = resolve;
  });
}

/** Whether `host` is this machine's loopback. */
function isLoopback(host: string): boolean {
  return (
    host === 'localhost' ||
    (isIP(host) === 4 && host.startsWith('127.')) ||
    host === '::1'
  );
}

/** `fleet-gateway init [<user>]`: the admin, and a client config. */
async function initCommand(args: string[]): Promise<void> {
  const {values, positionals} = parseArgs({
    args,
    allowPositionals: true,
    options: CONFIG,
  });
  if (positionals.length > 1) throw new UsageError('init takes one user');
  const [named] = positionals;
  const user = named ?? userInfo().username;
  if (named === undefined && !USER_ID.test(user)) {
    throw new UsageError(
      `this machine's user, ${JSON.stringify(user)}, is no user's id, lowercase letters, digits, ., _ and -: name one`,
    );
  }
  const config = await configOf(values);
  const users = usersOf(config);
  const configFile = clientConfigFile();
  const socket = fleetPaths(config.home).socket;
  const {added, tokenName} = await init({users, user, socket, configFile});
  const did = added ? 'added the admin' : 'made a token of the admin';
  process.stdout.write(
    `${did} ${user}, ${tokenName}, in ${users.path}, and wrote ${configFile}, which reaches ${socket} as ${user}\n`,
  );
}

/** `fleet-gateway user …`: the file's users. */
async function user(args: string[]): Promise<void> {
  const [verb, ...rest] = args;
  const {values, positionals} = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {...CONFIG, admin: {type: 'boolean'}},
  });
  const users = usersOf(await configOf(values));
  switch (verb) {
    case 'add': {
      const [id] = positionals;
      if (id === undefined || positionals.length > 1) {
        throw new UsageError('user add takes one user');
      }
      await users.setUser(id, values.admin === true);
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
      const entries = await users.list();
      table([['USER', 'ADMIN', 'TOKENS'], ...entries.map(rowOf)]);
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

/** A user, as a row of the table of them. */
function rowOf(entry: UserEntry): string[] {
  if ('removed' in entry) return [entry.id, 'removed', '-'];
  const names = entry.tokens.map(token => token.name).join(' ');
  return [entry.id, entry.admin ? 'admin' : '-', names || '-'];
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
    const cells = row.map((cell, column) =>
      column === row.length - 1 ? cell : cell.padEnd(widths[column] ?? 0),
    );
    process.stdout.write(`${cells.join('  ')}\n`);
  }
}

async function main(args: string[]): Promise<void> {
  const [command, ...rest] = args;
  if (command === '--help' || command === '-h' || command === 'help') {
    process.stdout.write(USAGE);
    return;
  }
  if (command === 'init') return initCommand(rest);
  if (command === 'user') return user(rest);
  if (command === 'token') return token(rest);
  return run(args);
}

for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code !== 'EPIPE' && error.code !== 'ERR_STREAM_DESTROYED') {
      throw error;
    }
    readerGone();
  });
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  const usage =
    error instanceof UsageError ||
    (error as {code?: unknown}).code
      ?.toString()
      .startsWith('ERR_PARSE_ARGS') === true;
  const pointer = usage ? '\nRun `fleet-gateway --help` for its commands.' : '';
  process.stderr.write(`fleet-gateway: ${messageOf(error)}${pointer}\n`);
  process.exitCode = usage ? 2 : 1;
}
