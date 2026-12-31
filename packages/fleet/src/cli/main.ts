#!/usr/bin/env node
/**
 * `fleet` (docs/fleet/cli/index.md), the gateway's clients: they log in to
 * the gateway at an address, and list, make,
 * start, stop and remove boxes, run programs and shells in them, list, make
 * and remove the volumes they mount, list the
 * caps held, and grant and revoke a box's, check, admit, list and forget the
 * images boxes run, list and forget the services, list the models and
 * providers, logging in to and out of them, and what was used, and manage the
 * users, their tokens and one's own password.
 * @module @sleepymug/fleet/cli/main
 */

import {
  ADDRESS_VARIABLE,
  clientConfigFile,
  GATEWAY_TOKEN_VARIABLE,
} from '@sleepymug/fleet-service-client/address';
import {box} from './box.ts';
import {caps} from './caps.ts';
import {type Command, messageOf, positionalsOf, UsageError} from './command.ts';
import {loginTo} from './gateway-login.ts';
import {image} from './image.ts';
import {terminalInteraction} from './login.ts';
import {models} from './models.ts';
import {password} from './password.ts';
import {service} from './service.ts';
import {token} from './token.ts';
import {user} from './user.ts';
import {volume} from './volume.ts';

const USAGE = `Usage: fleet <command>

Commands:
  login <address>               reach the gateway at an address, a URL,
                                https://host:port or http://host:port, or a
                                socket's path, saying a user's token, read
                                from stdin, unshown on a terminal; once it
                                answers, write both to the config
  box list [--all] [--json]     list the boxes one manages, or, --all, every
                                user's, for a holder of fleet:boxes.admin,
                                who stops and removes any too: id, state,
                                image, owner, parent, services
  box create [--image <name>] [--env <name>=<value>]...
             [--mount <volume>:<path>[:ro]]...
             [--for <box>] [--grant <cap>]... [--revoke <cap>]...
                                make a box, stopped, for a box one manages, or
                                for oneself, holding its defaults of the
                                caps its maker holds, those granted, less those
                                revoked, and print its id; a service's
                                <service>:call gives it the service's client;
                                each volume, by its id or name, mounted at a
                                path in it, for as long as the box is there,
                                :ro to read alone
  box start <box>               start a box, which runs until it is stopped
  box stop <box>                stop a box
  box rm <box>...               remove boxes, running or not
  box exec <box> [--cwd <dir>] -- <program> [<arg>...]
                                run a program in a box, started first if it is
                                not, and exit as it does
  box sh <box> [-- <program> [<arg>...]]
                                a terminal in a box, started first if it is
                                not, its shell by default
  volume list [--all] [--json]  list the volumes one holds, or, --all, every
                                user's, for a holder of fleet:volumes.admin,
                                who removes any too: id, name, owner, the
                                boxes that mount it
  volume create [<name>]        make a volume, empty, which boxes mount as
                                they are made, called by a name that no other
                                of one's own has, if any, and print its id
  volume rm <volume>...         remove volumes, by id or name, with what is in
                                them; one that a box mounts, running or not,
                                stays until the box is removed
  caps [--box <box> | --user <user>] [--json]
                                list the caps one holds, or a box one manages
                                does, or, for a holder of fleet:users.admin, a
                                user: cap, what it lets its holder do, and
                                whether its service is not registered now, the
                                cap counting for nothing until it is
  caps grant <box> <cap>...     grant caps one holds to a box one manages; a
                                service's call gives it the client from its
                                next start
  caps revoke <box> <cap>...    revoke caps of a box one manages
  caps grant --user <user> <cap>...
  caps revoke --user <user> <cap>...
                                likewise a user's, for a holder of
                                fleet:users.admin
  service list [--away] [--json]
                                list the services, one's own and the public,
                                with those away, if asked: name, mode,
                                commands, what each is
  service forget <name>...      forget services whose servers are gone for
                                good, one's own by the name, else the public
                                one, for a holder of fleet:services.public:
                                every cap of theirs held is dropped
  image check <image>           check an image Docker has against what a box
                                needs, and exit 1 unless it has it all
  image admit <name> <image> [--description <text>]
                                check an image Docker has, and admit it by a
                                name, which a box is made with; the
                                description, what it has, is its boxes'
                                README's
  image list [--json]           list the images admitted: name, image, Node
  image rm <name>...            forget images' names
  models [--json]               list the models one can use now: id, name,
                                context window
  models providers [--json]     list the providers: name, whose credential
                                one's calls use, own, public or none, how
                                one logs in, what each is
  models login <provider> [--api-key|--oauth] [--public]
                                log in to a provider, here, its credential
                                one's own, or, --public, every user's that
                                has none of its own, for a holder of
                                fleet:credentials.public
  models logout <provider> [--public]
                                drop one's own credential for a provider, or
                                the public one
  models usage [--days <n>] [--all] [--json]
                                what one used in the last 30 days, or n, or,
                                --all, every user did, for a holder of
                                fleet:users.admin, by day and model: calls,
                                tokens in, read from the cache and out, and
                                their cost at list prices
  user list [--json]            list the users: id, whether each is the admin,
                                or removed, when it was added; this and what
                                else is of users is for a holder of
                                fleet:users.admin, as the admin is
  user add <user>               add a user, and print its first token, first,
                                said this once, which it logs in with
  user rm <user>...             remove users that own no box and no volume,
                                with their tokens and caps; their ids are not
                                taken again
  user admin <user>             make a user the gateway's admin, in place of
                                the one there is
  token list [--user <user>] [--json]
                                list one's own tokens, or, for a holder of
                                fleet:users.admin, any user's: name, when it
                                was made, who made it
  token create <name> [--user <user>]
                                make a token of one's own, or, for such a
                                holder, any user's, by a name, and print it,
                                said this once
  token rm <name>... [--user <user>]
                                remove tokens, refused from the next call on
  password                      set one's own password, which one signs in to
                                the gateway's web UI with, read from stdin,
                                unshown on a terminal

The other commands reach the gateway, which fleet-gateway runs, at $FLEET_ADDRESS,
a socket's path or a URL, http://host:port or https://host:port, saying a
user's token, $FLEET_TOKEN, if set; else at the address in
~/.config/fleet/config.yaml ($FLEET_CONFIG), else ~/.fleet/fleet.sock, saying
$FLEET_TOKEN, else the file's token, if either says one.
`;

const COMMANDS: Readonly<Record<string, Command>> = {
  login,
  models,
  box,
  volume,
  service,
  caps,
  image,
  user,
  token,
  password,
};

/** `fleet login`: the client's config made to reach a gateway. */
async function login(args: string[]): Promise<void> {
  const [address, ...more] = positionalsOf(args);
  if (address === undefined || more.length > 0) {
    throw new UsageError("login takes the gateway's address");
  }
  const interaction = terminalInteraction();
  const token = await interaction.prompt({
    type: 'secret',
    message: 'Token:',
    signal: interaction.signal,
  });
  const configFile = clientConfigFile();
  const at = await loginTo({address, token, configFile, cwd: process.cwd()});
  process.stderr.write(`The gateway at ${at} answers; wrote ${configFile}\n`);
  for (const variable of [ADDRESS_VARIABLE, GATEWAY_TOKEN_VARIABLE]) {
    if ((process.env[variable] ?? '').trim() !== '') {
      process.stderr.write(
        `$${variable} is set, which the commands say in place of the config's\n`,
      );
    }
  }
}

async function main(argv: string[]): Promise<void> {
  const [command, ...args] = argv;
  if (command === '--help' || command === '-h' || command === 'help') {
    process.stdout.write(USAGE);
    return;
  }
  if (command === undefined) throw new UsageError('no command given');
  if (!Object.hasOwn(COMMANDS, command)) {
    throw new UsageError(`no command ${command}`);
  }
  await (COMMANDS[command] as Command)(args);
}

/** Whether `error` is a mistake in the command line, `parseArgs`'s too. */
function isUsageError(error: unknown): boolean {
  if (error instanceof UsageError) return true;
  const code = (error as {code?: unknown}).code?.toString();
  return code?.startsWith('ERR_PARSE_ARGS') === true;
}

// The reader of its output gone, as `fleet … | head` leaves it once it read
// its lines: the command ends at once, saying nothing, 141, as a program that
// SIGPIPE ends, which Node ignores, failing the write, EPIPE, in its place.
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EPIPE') process.exit(141);
    throw error;
  });
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  const isUsage = isUsageError(error);
  const hint = isUsage ? '\nRun `fleet --help` for the commands.' : '';
  process.stderr.write(`fleet: ${messageOf(error)}${hint}\n`);
  process.exitCode = isUsage ? 2 : 1;
}
