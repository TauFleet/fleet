/**
 * `fleet user`: the gateway's users, listed, added with their first token,
 * removed, and one of them made the admin.
 * @module @sleepymug/fleet/cli/user
 */

import type {User} from '@sleepymug/fleet-protocol/gateway';
import type {Fleet} from '../fleet.ts';
import {
  type Command,
  forEachName,
  isoDate,
  messageOf,
  positionalsOf,
  printJson,
  printTable,
  runVerb,
  UsageError,
  wantsJson,
  withClient,
} from './command.ts';

const VERBS: Readonly<Record<string, Command>> = {list, add, rm, admin};

/** The name of the token a user is added with. */
const FIRST_TOKEN = 'first';

/** `fleet user`: what its first argument names. */
export async function user(args: string[]): Promise<void> {
  await runVerb('user', VERBS, args);
}

async function list(args: string[]): Promise<void> {
  const asJson = wantsJson('user list', args);
  await withClient(async fleet => {
    const {users} = await fleet.users.list({});
    if (asJson) {
      printJson(users.map(jsonOf));
      return;
    }
    printTable([['USER', 'ADMIN', 'CREATED'], ...users.map(rowOf)]);
  });
}

function jsonOf(user: User): Record<string, unknown> {
  return {
    id: user.id,
    admin: user.admin,
    createdAt: isoDate(user.createdAt),
    removedAt: isoDate(user.removedAt),
  };
}

function rowOf(user: User): string[] {
  return [user.id, standingOf(user), isoDate(user.createdAt) ?? '-'];
}

/** What a user is, in the table: the admin, one removed, or neither. */
function standingOf({admin, removedAt}: User): string {
  if (removedAt !== undefined) return 'removed';
  return admin ? 'admin' : '-';
}

async function add(args: string[]): Promise<void> {
  const id = oneUser('add', args);
  await withClient(async fleet => {
    await fleet.users.add({user: id});
    const token = await firstToken(fleet, id);
    process.stdout.write(`${token}\n`);
    process.stderr.write(
      `Added ${id}. Its first token is said this once: ${id} runs \`fleet login <address>\` with it, the gateway's address as ${id} reaches it\n`,
    );
  });
}

/** Make the first token of the user `id`, just added. */
async function firstToken(fleet: Fleet, id: string): Promise<string> {
  try {
    const {token} = await fleet.users.createToken({
      user: id,
      name: FIRST_TOKEN,
    });
    return token;
  } catch (error) {
    throw new Error(
      `${id} was added, but its first token was not made: ${messageOf(error)}; make it with \`fleet token create ${FIRST_TOKEN} --user ${id}\``,
      {cause: error},
    );
  }
}

async function rm(args: string[]): Promise<void> {
  const ids = positionalsOf(args);
  if (ids.length === 0) {
    throw new UsageError('user rm takes the users to remove');
  }
  await withClient(fleet =>
    forEachName(ids, id => fleet.users.remove({user: id})),
  );
}

async function admin(args: string[]): Promise<void> {
  const id = oneUser('admin', args);
  await withClient(fleet => fleet.users.setAdmin({user: id}));
}

function oneUser(verb: string, args: string[]): string {
  const [id, ...more] = positionalsOf(args);
  if (id === undefined || more.length > 0) {
    throw new UsageError(`user ${verb} takes one user`);
  }
  return id;
}
