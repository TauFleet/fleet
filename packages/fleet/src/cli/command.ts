/**
 * What the commands share: their arguments read, one verb of several run, the
 * gateway's client for as long as one uses it, and what they found printed.
 * @module @sleepymug/fleet/cli/command
 */

import {parseArgs} from 'node:util';
import {type Timestamp, timestampDate} from '@bufbuild/protobuf/wkt';
import {Fleet} from '../fleet.ts';

/** A command, given the arguments after its name. */
export type Command = (args: string[]) => Promise<void>;

/** A mistake in the command line, answered with a pointer to the usage. */
export class UsageError extends Error {}

/** What a thrown value says: an error's message, or the value as text. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Run the one of `verbs` that `args` of the command `name` begin with. */
export async function runVerb(
  name: string,
  verbs: Readonly<Record<string, Command>>,
  args: string[],
): Promise<void> {
  const [verb, ...rest] = args;
  if (verb === undefined) {
    throw new UsageError(`${name} takes ${either(Object.keys(verbs))}`);
  }
  if (!Object.hasOwn(verbs, verb)) {
    throw new UsageError(`no command ${name} ${verb}`);
  }
  await (verbs[verb] as Command)(rest);
}

/** The arguments of a command that takes no options. */
export function positionalsOf(args: string[]): string[] {
  return parseArgs({args, allowPositionals: true}).positionals;
}

/** Whether `command`, a list that takes `--json` alone, is to be JSON. */
export function wantsJson(command: string, args: string[]): boolean {
  return listFlags(command, args).json;
}

/** Whether `command`, a list, is given `--json`, and each of `names`. */
export function listFlags<Name extends string>(
  command: string,
  args: string[],
  ...names: Name[]
): Record<Name | 'json', boolean> {
  const flags = ['json', ...names] as const;
  const {values, positionals} = parseArgs({
    args,
    allowPositionals: true,
    options: Object.fromEntries(
      flags.map(flag => [flag, {type: 'boolean'} as const]),
    ),
  });
  if (positionals.length > 0) {
    throw new UsageError(`${command} takes no arguments`);
  }
  const given = flags.map(flag => [flag, values[flag] === true]);
  return Object.fromEntries(given) as Record<Name | 'json', boolean>;
}

/** Run `use` with a client, closing it after. */
export async function withClient<T>(
  use: (fleet: Fleet) => Promise<T>,
): Promise<T> {
  const fleet = await Fleet.connect();
  try {
    return await use(fleet);
  } finally {
    await fleet.close();
  }
}

/**
 * Do `act` to each of `names` in turn, one that fails told and gone past, the
 * command then exiting 1.
 */
export async function forEachName(
  names: readonly string[],
  act: (name: string) => Promise<unknown>,
): Promise<void> {
  for (const name of names) {
    try {
      await act(name);
    } catch (error) {
      process.stderr.write(`fleet: ${messageOf(error)}\n`);
      process.exitCode = 1;
    }
  }
}

/** Labels as text, each `<key>=<value>`. */
export function labelsText(labels: Readonly<Record<string, string>>): string {
  return Object.entries(labels)
    .map(([key, value]) => `${key}=${value}`)
    .join(' ');
}

/** `<key>=<value>` pairs, as `--label` and `--env` take them. */
export function pairs(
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

/** When `at` is, as an ISO date; undefined for no time. */
export function isoDate(at: Timestamp | undefined): string | undefined {
  return at === undefined ? undefined : timestampDate(at).toISOString();
}

/** Print `value` as JSON. */
export function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

/** Print rows as columns, the last as it is. */
export function printTable(rows: string[][]): void {
  const widths = (rows[0] ?? []).map((_, column) =>
    Math.max(...rows.map(row => (row[column] ?? '').length)),
  );
  for (const row of rows) {
    const last = row.length - 1;
    const cells = row.map((cell, column) =>
      column === last ? cell : cell.padEnd(widths[column] ?? 0),
    );
    process.stdout.write(`${cells.join('  ')}\n`);
  }
}

/** Two names or more as a choice: `a, b or c`. */
function either(names: string[]): string {
  return `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;
}
