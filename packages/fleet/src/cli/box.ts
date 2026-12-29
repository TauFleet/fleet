/**
 * `fleet box`: the boxes listed, made, started, stopped and removed, and
 * programs and shells run in them.
 * @module @sleepymug/fleet/cli/box
 */

import {parseArgs} from 'node:util';
import {type Box, BoxState} from '@sleepymug/fleet-protocol/gateway';
import {
  type Command,
  forEachName,
  listFlags,
  positionalsOf,
  printJson,
  printTable,
  runVerb,
  UsageError,
  withClient,
} from './command.ts';
import {shell} from './shell.ts';

const VERBS: Readonly<Record<string, Command>> = {
  list,
  create,
  start,
  stop,
  rm,
  exec,
  sh,
};

const STATES: Record<BoxState, string> = {
  [BoxState.UNSPECIFIED]: '?',
  [BoxState.STOPPED]: 'stopped',
  [BoxState.STARTING]: 'starting',
  [BoxState.STARTED]: 'started',
  [BoxState.STOPPING]: 'stopping',
  [BoxState.GONE]: 'gone',
};

/** `fleet box`: what its first argument names. */
export async function box(args: string[]): Promise<void> {
  await runVerb('box', VERBS, args);
}

async function list(args: string[]): Promise<void> {
  const {json, all} = listFlags('box list', args, 'all');
  await withClient(async fleet => {
    const {boxes} = await fleet.boxes.list({all});
    if (json) {
      printJson(boxes.map(jsonOf));
      return;
    }
    printTable([
      ['BOX', 'STATE', 'IMAGE', 'OWNER', 'PARENT', 'SERVICES', 'LABELS'],
      ...boxes.map(rowOf),
    ]);
  });
}

function jsonOf(box: Box): Record<string, unknown> {
  return {
    ...box,
    $typeName: undefined,
    state: STATES[box.state],
    createdAt: undefined,
  };
}

function rowOf(box: Box): string[] {
  const labels = Object.entries(box.labels).map(
    ([key, value]) => `${key}=${value}`,
  );
  return [
    box.id,
    STATES[box.state],
    box.image,
    box.owner,
    box.parent || '-',
    box.services.join(' ') || '-',
    labels.join(' '),
  ];
}

async function create(args: string[]): Promise<void> {
  const {values, positionals} = parseArgs({
    args,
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
    const made = await fleet.create({
      image: values.image ?? '',
      labels: pairs(values.label, 'a label'),
      env: pairs(values.env, 'an environment variable'),
      maker: values.for ?? '',
      grant: values.grant ?? [],
      revoke: values.revoke ?? [],
    });
    process.stdout.write(`${made.id}\n`);
  });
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

async function start(args: string[]): Promise<void> {
  const id = oneBox('start', args);
  await withClient(fleet => fleet.box(id).start());
}

async function stop(args: string[]): Promise<void> {
  const id = oneBox('stop', args);
  await withClient(fleet => fleet.box(id).stop());
}

function oneBox(verb: string, args: string[]): string {
  const positionals = positionalsOf(args);
  if (positionals.length !== 1) {
    throw new UsageError(`box ${verb} takes one box`);
  }
  return positionals[0] as string;
}

async function rm(args: string[]): Promise<void> {
  const ids = positionalsOf(args);
  if (ids.length === 0) {
    throw new UsageError('box rm takes the boxes to remove');
  }
  await withClient(fleet => forEachName(ids, id => fleet.box(id).remove()));
}

async function exec(args: string[]): Promise<void> {
  const {values, positionals} = parseArgs({
    args,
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
    const {exit, stdout, stderr} = await box.exec(argv, {cwd: values.cwd});
    process.stdout.write(stdout);
    process.stderr.write(stderr);
    process.exitCode = exit?.code ?? 128;
  });
}

async function sh(args: string[]): Promise<void> {
  const [id, ...argv] = positionalsOf(args);
  if (id === undefined) throw new UsageError('box sh takes a box');
  const program = argv.length === 0 ? ['/bin/sh', '-l'] : argv;
  await withClient(async fleet => {
    const box = fleet.box(id);
    await box.start();
    process.exitCode = await shell(box, program);
  });
}
