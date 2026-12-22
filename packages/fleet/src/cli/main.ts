#!/usr/bin/env node
/**
 * `fleet` (docs/fleet/cli/index.md), the gateway's clients: they log in to
 * the gateway at an address, and list, make,
 * start, stop and remove boxes, run programs and shells in them, list the
 * caps held, and grant and revoke a box's, check, admit, list and forget the
 * images boxes run, list and forget the services, and list the models and
 * providers, logging in to and out of them.
 * @module @sleepymug/fleet/cli/main
 */

import {parseArgs} from 'node:util';
import {
  BoxState,
  type CheckImageResponse,
} from '@sleepymug/fleet-protocol/gateway';
import {reportOf} from '../errors.ts';
import {
  ADDRESS_VARIABLE,
  clientConfigFile,
  GATEWAY_TOKEN_VARIABLE,
} from '@sleepymug/fleet-service-client/address';
import {Fleet} from '../fleet.ts';
import type {AuthType} from '../models.ts';
import {loginTo} from './gateway-login.ts';
import {terminalInteraction} from './login.ts';
import {shell} from './shell.ts';

const USAGE = `Usage: fleet <command>

Commands:
  login <address>               reach the gateway at an address, a URL,
                                https://host:port or http://host:port, or a
                                socket's path, saying a user's token, read
                                from stdin, unshown on a terminal; once it
                                answers, write both to the config
  box list [--json]             list the boxes: id, state, image, owner,
                                parent, services, labels
  box create [--image <name>] [--label <key>=<value>]... [--env <name>=<value>]...
             [--for <box>] [--grant <cap>]... [--revoke <cap>]...
                                make a box, stopped, for a box one manages, or
                                for oneself, holding its defaults of the
                                caps its maker holds, those granted, less those
                                revoked, and print its id; a service's
                                <service>:call gives it the service's client
  box start <box>               start a box, which runs until it is stopped
  box stop <box>                stop a box
  box rm <box>...               remove boxes, running or not
  box exec <box> [--cwd <dir>] -- <program> [<arg>...]
                                run a program in a box, started first if it is
                                not, and exit as it does
  box sh <box> [-- <program> [<arg>...]]
                                a terminal in a box, started first if it is
                                not, its shell by default
  caps [--box <box>] [--json]   list the caps one holds, or a box one manages
                                does: cap, what it lets its holder do, and
                                whether its service is not registered now, the
                                cap counting for nothing until it is
  caps grant <box> <cap>...     grant caps one holds to a box one manages; a
                                service's call gives it the client from its
                                next start
  caps revoke <box> <cap>...    revoke caps of a box one manages
  service list [--json]         list the services, one's own and the public:
                                name, mode, commands, what each is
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

The other commands reach the gateway, which fleet-gateway runs, at $FLEET_ADDRESS,
a socket's path or a URL, http://host:port or https://host:port, saying a
user's token, $FLEET_TOKEN, if set; else at the address in
~/.config/fleet/config.yaml ($FLEET_CONFIG), else ~/.fleet/fleet.sock, saying
$FLEET_TOKEN, else the file's token, if either says one.
`;

/** What a thrown value says: an error's message, or the value as text. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A mistake in the command line, answered with a pointer to the usage. */
class UsageError extends Error {}

const STATES: Record<BoxState, string> = {
  [BoxState.UNSPECIFIED]: '?',
  [BoxState.STOPPED]: 'stopped',
  [BoxState.STARTING]: 'starting',
  [BoxState.STARTED]: 'started',
  [BoxState.STOPPING]: 'stopping',
  [BoxState.GONE]: 'gone',
};

/** Run `use` with a client, closing it after. */
async function withClient<T>(use: (fleet: Fleet) => Promise<T>): Promise<T> {
  const fleet = await Fleet.connect();
  try {
    return await use(fleet);
  } finally {
    await fleet.close();
  }
}

/** `<key>=<value>` pairs, as `--label` and `--env` take them. */
function pairs(
  given: readonly string[] | undefined,
  what: string,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of given ?? []) {
    const at = pair.indexOf('=');
    if (at <= 0) throw new UsageError(`${what} is <key>=<value>, not ${pair}`);
    out[pair.slice(0, at)] = pair.slice(at + 1);
  }
  return out;
}

const commands: Record<string, (args: string[]) => Promise<void>> = {
  async login(args) {
    const {positionals} = parseArgs({args, allowPositionals: true});
    const [address, ...more] = positionals;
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
  },
  models,
  async box(args) {
    const [verb, ...rest] = args;
    switch (verb) {
      case 'list': {
        const {values, positionals} = parseArgs({
          args: rest,
          allowPositionals: true,
          options: {json: {type: 'boolean'}},
        });
        if (positionals.length > 0) {
          throw new UsageError('box list takes no arguments');
        }
        await withClient(async fleet => {
          const boxes = await fleet.list();
          if (values.json === true) {
            process.stdout.write(
              `${JSON.stringify(
                boxes.map(box => ({
                  ...box,
                  $typeName: undefined,
                  state: STATES[box.state],
                  createdAt: undefined,
                })),
                null,
                2,
              )}\n`,
            );
            return;
          }
          table([
            ['BOX', 'STATE', 'IMAGE', 'OWNER', 'PARENT', 'SERVICES', 'LABELS'],
            ...boxes.map(box => [
              box.id,
              STATES[box.state],
              box.image,
              box.owner,
              box.parent || '-',
              box.services.join(' ') || '-',
              Object.entries(box.labels)
                .map(([key, value]) => `${key}=${value}`)
                .join(' '),
            ]),
          ]);
        });
        return;
      }
      case 'create': {
        const {values, positionals} = parseArgs({
          args: rest,
          allowPositionals: true,
          options: {
            image: {type: 'string'},
            label: {type: 'string', multiple: true},
            env: {type: 'string', multiple: true},
            for: {type: 'string'},
            grant: {type: 'string', multiple: true},
            revoke: {type: 'string', multiple: true},
          },
        });
        if (positionals.length > 0) {
          throw new UsageError('box create takes no arguments');
        }
        await withClient(async fleet => {
          const box = await fleet.create({
            image: values.image ?? '',
            labels: pairs(values.label, 'a label'),
            env: pairs(values.env, 'an environment variable'),
            maker: values.for ?? '',
            grant: values.grant ?? [],
            revoke: values.revoke ?? [],
          });
          process.stdout.write(`${box.id}\n`);
        });
        return;
      }
      case 'start':
      case 'stop': {
        const {positionals} = parseArgs({args: rest, allowPositionals: true});
        if (positionals.length !== 1) {
          throw new UsageError(`box ${verb} takes one box`);
        }
        await withClient(async fleet => {
          const box = fleet.box(positionals[0] as string);
          await (verb === 'start' ? box.start() : box.stop());
        });
        return;
      }
      case 'rm': {
        const {positionals} = parseArgs({args: rest, allowPositionals: true});
        if (positionals.length === 0) {
          throw new UsageError('box rm takes the boxes to remove');
        }
        await withClient(async fleet => {
          for (const id of positionals) {
            try {
              await fleet.box(id).remove();
            } catch (error) {
              process.stderr.write(`fleet: ${messageOf(error)}\n`);
              process.exitCode = 1;
            }
          }
        });
        return;
      }
      case 'exec': {
        const {values, positionals} = parseArgs({
          args: rest,
          allowPositionals: true,
          options: {cwd: {type: 'string'}},
        });
        const [id, ...argv] = positionals;
        if (id === undefined || argv.length === 0) {
          throw new UsageError(
            'box exec takes a box, then --, then a program and its arguments',
          );
        }
        await withClient(async fleet => {
          const box = fleet.box(id);
          await box.start();
          const {exit, stdout, stderr} = await box.exec(
            argv,
            values.cwd === undefined ? {} : {cwd: values.cwd},
          );
          process.stdout.write(stdout);
          process.stderr.write(stderr);
          process.exitCode = exit?.code ?? 128;
        });
        return;
      }
      case 'sh': {
        const {positionals} = parseArgs({args: rest, allowPositionals: true});
        const [id, ...argv] = positionals;
        if (id === undefined) throw new UsageError('box sh takes a box');
        await withClient(async fleet => {
          const box = fleet.box(id);
          await box.start();
          process.exitCode = await shell(
            box,
            argv.length === 0 ? ['/bin/sh', '-l'] : argv,
          );
        });
        return;
      }
      default:
        throw new UsageError(
          verb === undefined
            ? 'box takes list, create, start, stop, rm, exec or sh'
            : `no command box ${verb}`,
        );
    }
  },

  async service(args) {
    const [verb, ...rest] = args;
    if (verb === 'forget') {
      const {positionals} = parseArgs({args: rest, allowPositionals: true});
      if (positionals.length === 0) {
        throw new UsageError('service forget takes the services to forget');
      }
      await withClient(async fleet => {
        for (const name of positionals) {
          try {
            await fleet.services.forget({name});
          } catch (error) {
            process.stderr.write(`fleet: ${messageOf(error)}\n`);
            process.exitCode = 1;
          }
        }
      });
      return;
    }
    if (verb !== 'list') {
      throw new UsageError(
        verb === undefined
          ? 'service takes list or forget'
          : `no command service ${verb}`,
      );
    }
    const {values, positionals} = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {json: {type: 'boolean'}},
    });
    if (positionals.length > 0) {
      throw new UsageError('service list takes no arguments');
    }
    await withClient(async fleet => {
      const services = await fleet.serviceList();
      if (values.json === true) {
        process.stdout.write(
          `${JSON.stringify(
            services.map(service => ({
              ...service,
              $typeName: undefined,
            })),
            null,
            2,
          )}\n`,
        );
        return;
      }
      table([
        ['SERVICE', 'MODE', 'COMMANDS', 'WHAT IT IS'],
        ...services.map(service => [
          service.name,
          service.public ? 'public' : 'private',
          service.commands.map(command => command.name).join(' ') || '-',
          service.description,
        ]),
      ]);
    });
  },

  async caps(args) {
    const [verb, ...rest] = args;
    if (verb === 'grant' || verb === 'revoke') {
      const {positionals} = parseArgs({args: rest, allowPositionals: true});
      const [box, ...caps] = positionals;
      if (box === undefined || caps.length === 0) {
        throw new UsageError(`caps ${verb} takes a box, then caps`);
      }
      await withClient(async fleet => {
        for (const cap of caps) {
          const request = {
            holder: {of: {case: 'box', value: box}},
            cap,
          } as const;
          await (verb === 'grant'
            ? fleet.caps.grant(request)
            : fleet.caps.revoke(request));
        }
      });
      return;
    }
    const {values, positionals} = parseArgs({
      args,
      allowPositionals: true,
      options: {box: {type: 'string'}, json: {type: 'boolean'}},
    });
    if (positionals.length > 0) {
      throw new UsageError(
        `no command caps ${String(positionals[0])}: caps takes grant or revoke, or no arguments`,
      );
    }
    await withClient(async fleet => {
      const {caps} = await fleet.caps.list(
        values.box === undefined
          ? {}
          : {holder: {of: {case: 'box', value: values.box}}},
      );
      if (values.json === true) {
        process.stdout.write(
          `${JSON.stringify(
            caps.map(({cap, description, registered}) => ({
              cap,
              description,
              registered,
            })),
            null,
            2,
          )}\n`,
        );
        return;
      }
      table([
        ['CAP', 'WHAT IT LETS ITS HOLDER DO'],
        ...caps.map(({cap, description, registered}) => [
          cap,
          registered ? description : `(not registered now) ${description}`,
        ]),
      ]);
    });
  },

  async image(args) {
    const [verb, ...rest] = args;
    switch (verb) {
      case 'check': {
        const {positionals} = parseArgs({args: rest, allowPositionals: true});
        if (positionals.length !== 1) {
          throw new UsageError('image check takes one image');
        }
        const image = positionals[0] as string;
        await withClient(async fleet => {
          const report = await fleet.images.check({image});
          printReport(image, report);
          process.stdout.write(
            report.compatible ? 'compatible\n' : 'not compatible\n',
          );
          if (!report.compatible) process.exitCode = 1;
        });
        return;
      }
      case 'admit': {
        const {values, positionals} = parseArgs({
          args: rest,
          allowPositionals: true,
          options: {description: {type: 'string'}},
        });
        if (positionals.length !== 2) {
          throw new UsageError('image admit takes a name, then an image');
        }
        const [name, image] = positionals as [string, string];
        await withClient(async fleet => {
          try {
            const admitted = await fleet.images.admit({
              name,
              image,
              description: values.description ?? '',
            });
            process.stdout.write(
              `admitted ${image} as ${admitted.name}, Node ${admitted.nodeVersion} at ${admitted.node}\n`,
            );
          } catch (error) {
            const report = reportOf(error);
            if (report === undefined) throw error;
            printReport(image, report);
            process.stdout.write('not admitted\n');
            process.exitCode = 1;
          }
        });
        return;
      }
      case 'list': {
        const {values, positionals} = parseArgs({
          args: rest,
          allowPositionals: true,
          options: {json: {type: 'boolean'}},
        });
        if (positionals.length > 0) {
          throw new UsageError('image list takes no arguments');
        }
        await withClient(async fleet => {
          const images = await fleet.imageList();
          if (values.json === true) {
            process.stdout.write(
              `${JSON.stringify(
                images.map(image => ({
                  ...image,
                  $typeName: undefined,
                  admittedAt: undefined,
                })),
                null,
                2,
              )}\n`,
            );
            return;
          }
          table([
            ['IMAGE', 'REF', 'NODE', 'WHAT IT IS'],
            ...images.map(image => [
              image.name,
              image.ref,
              image.nodeVersion,
              image.description,
            ]),
          ]);
        });
        return;
      }
      case 'rm': {
        const {positionals} = parseArgs({args: rest, allowPositionals: true});
        if (positionals.length === 0) {
          throw new UsageError('image rm takes the images to forget');
        }
        await withClient(async fleet => {
          for (const name of positionals) {
            try {
              await fleet.images.remove({name});
            } catch (error) {
              process.stderr.write(`fleet: ${messageOf(error)}\n`);
              process.exitCode = 1;
            }
          }
        });
        return;
      }
      default:
        throw new UsageError(
          verb === undefined
            ? 'image takes check, admit, list or rm'
            : `no command image ${verb}`,
        );
    }
  },
};

/** `fleet models`: the models one can use, and their providers. */
async function models(args: string[]): Promise<void> {
  const [verb, ...rest] = args;
  if (verb === undefined || verb.startsWith('-')) {
    const {values, positionals} = parseArgs({
      args,
      allowPositionals: true,
      options: {json: {type: 'boolean'}},
    });
    if (positionals.length > 0) {
      throw new UsageError('models takes no arguments');
    }
    await withClient(async fleet => {
      const list = await fleet.models.list();
      if (values.json === true) {
        process.stdout.write(`${JSON.stringify(list, null, 2)}\n`);
        return;
      }
      table([
        ['MODEL', 'CONTEXT', 'NAME'],
        ...list.map(({id, description}) => [
          id,
          String(description.contextWindow ?? '-'),
          String(description.name ?? ''),
        ]),
      ]);
    });
    return;
  }
  switch (verb) {
    case 'providers': {
      const {values, positionals} = parseArgs({
        args: rest,
        allowPositionals: true,
        options: {json: {type: 'boolean'}},
      });
      if (positionals.length > 0) {
        throw new UsageError('models providers takes no arguments');
      }
      await withClient(async fleet => {
        const providers = await fleet.models.providers();
        if (values.json === true) {
          process.stdout.write(`${JSON.stringify(providers, null, 2)}\n`);
          return;
        }
        table([
          ['PROVIDER', 'CREDENTIAL', 'LOGIN', 'WHAT IT IS'],
          ...providers.map(provider => [
            provider.name,
            provider.credential,
            provider.auth
              .filter(option => option.login)
              .map(option => FLAGS[option.method])
              .join(' ') || '-',
            provider.title,
          ]),
        ]);
      });
      return;
    }
    case 'login': {
      const {values, positionals} = parseArgs({
        args: rest,
        allowPositionals: true,
        options: {
          'api-key': {type: 'boolean'},
          oauth: {type: 'boolean'},
          public: {type: 'boolean'},
        },
      });
      const [provider] = positionals;
      if (provider === undefined || positionals.length > 1) {
        throw new UsageError('models login takes one provider');
      }
      if (values['api-key'] === true && values.oauth === true) {
        throw new UsageError(
          'models login takes --api-key or --oauth, not both',
        );
      }
      await withClient(async fleet => {
        const method =
          values.oauth === true
            ? 'oauth'
            : values['api-key'] === true
              ? 'api_key'
              : await methodOf(fleet, provider);
        const stored = await fleet.models.login(
          provider,
          method,
          terminalInteraction(),
          {public: values.public === true},
        );
        process.stdout.write(
          stored.public
            ? `set the public credential of ${stored.provider}\n`
            : `logged in to ${stored.provider}\n`,
        );
      });
      return;
    }
    case 'logout': {
      const {values, positionals} = parseArgs({
        args: rest,
        allowPositionals: true,
        options: {public: {type: 'boolean'}},
      });
      const [provider] = positionals;
      if (provider === undefined || positionals.length > 1) {
        throw new UsageError('models logout takes one provider');
      }
      await withClient(async fleet => {
        await fleet.models.logout(provider, {public: values.public === true});
      });
      return;
    }
    default:
      throw new UsageError(`no command models ${verb}`);
  }
}

/** The flag of each way of logging in. */
const FLAGS: Readonly<Record<AuthType, string>> = {
  api_key: '--api-key',
  oauth: '--oauth',
};

/**
 * How `provider` is logged in to when the command line says not: the one
 * way it has.
 */
async function methodOf(fleet: Fleet, provider: string): Promise<AuthType> {
  const found = (await fleet.models.providers()).find(
    ({name}) => name === provider,
  );
  if (found === undefined) throw new Error(`no provider ${provider}`);
  const ways = found.auth.filter(option => option.login);
  const [only] = ways;
  if (only === undefined) {
    throw new Error(
      `one logs in to ${provider} in no way; its credential is the gateway environment's`,
    );
  }
  if (ways.length > 1) {
    throw new UsageError(
      `${provider} takes ${ways.map(way => `${FLAGS[way.method]} (${way.loginLabel ?? way.name})`).join(' or ')}: say which`,
    );
  }
  return only.method;
}

/** The compatibility check's report of `image`, a requirement a line. */
function printReport(image: string, report: CheckImageResponse): void {
  process.stdout.write(`${image}  ${report.id}\n`);
  for (const requirement of report.requirements) {
    process.stdout.write(
      requirement.met
        ? `  ok    ${requirement.name}  ${requirement.found}\n`
        : `  fail  ${requirement.name}  needs ${requirement.needs}, found ${requirement.found}\n`,
    );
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

async function main(argv: string[]): Promise<void> {
  const [command, ...args] = argv;
  if (command === '--help' || command === '-h' || command === 'help') {
    process.stdout.write(USAGE);
    return;
  }
  if (command === undefined || !Object.hasOwn(commands, command)) {
    throw new UsageError(
      command === undefined ? 'no command given' : `no command ${command}`,
    );
  }
  await (commands[command] as (args: string[]) => Promise<void>)(args);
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
  const usage =
    error instanceof UsageError ||
    (error as {code?: unknown}).code
      ?.toString()
      .startsWith('ERR_PARSE_ARGS') === true;
  process.stderr.write(
    `fleet: ${messageOf(error)}${usage ? '\nRun `fleet --help` for the commands.' : ''}\n`,
  );
  process.exitCode = usage ? 2 : 1;
}
