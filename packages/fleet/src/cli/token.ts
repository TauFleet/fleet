/**
 * `fleet token`: a user's tokens, one's own unless `--user` names another,
 * listed, made and removed.
 * @module @sleepymug/fleet/cli/token
 */

import {parseArgs} from 'node:util';
import type {Token} from '@sleepymug/fleet-protocol/gateway';
import {
  type Command,
  forEachName,
  isoDate,
  printJson,
  printTable,
  runVerb,
  UsageError,
  withClient,
} from './command.ts';

const VERBS: Readonly<Record<string, Command>> = {list, create, rm};

/** `fleet token`: what its first argument names. */
export async function token(args: string[]): Promise<void> {
  await runVerb('token', VERBS, args);
}

async function list(args: string[]): Promise<void> {
  const {values, positionals} = parseArgs({
    args,
    allowPositionals: true,
    options: {user: {type: 'string'}, json: {type: 'boolean'}},
  });
  if (positionals.length > 0) {
    throw new UsageError('token list takes no arguments');
  }
  await withClient(async fleet => {
    const {tokens} = await fleet.users.listTokens({user: values.user});
    if (values.json === true) {
      printJson(tokens.map(jsonOf));
      return;
    }
    printTable([['NAME', 'CREATED', 'MADE BY'], ...tokens.map(rowOf)]);
  });
}

function jsonOf({name, createdAt, createdBy}: Token): Record<string, unknown> {
  return {name, createdAt: isoDate(createdAt), createdBy};
}

function rowOf({name, createdAt, createdBy}: Token): string[] {
  return [name, isoDate(createdAt) ?? '-', createdBy || '-'];
}

async function create(args: string[]): Promise<void> {
  const {user, names} = tokensOf(args);
  const [name, ...more] = names;
  if (name === undefined || more.length > 0) {
    throw new UsageError('token create takes one name');
  }
  await withClient(async fleet => {
    const made = await fleet.users.createToken({user, name});
    process.stdout.write(`${made.token}\n`);
  });
}

async function rm(args: string[]): Promise<void> {
  const {user, names} = tokensOf(args);
  if (names.length === 0) {
    throw new UsageError('token rm takes the tokens to remove, by name');
  }
  await withClient(fleet =>
    forEachName(names, name => fleet.users.removeToken({user, name})),
  );
}

/** The tokens `args` name, and whose they are, if `--user` says. */
function tokensOf(args: string[]): {user?: string; names: string[]} {
  const {values, positionals} = parseArgs({
    args,
    allowPositionals: true,
    options: {user: {type: 'string'}},
  });
  return {user: values.user, names: positionals};
}
