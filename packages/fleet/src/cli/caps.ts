/**
 * `fleet caps`: the caps one holds, or a box one manages does, or a user,
 * listed, and a box's or a user's granted and revoked.
 * @module @sleepymug/fleet/cli/caps
 */

import {parseArgs} from 'node:util';
import type {Holder} from '@sleepymug/fleet-protocol/gateway';
import {printJson, printTable, UsageError, withClient} from './command.ts';

/** `fleet caps`: the caps held, unless its first argument says otherwise. */
export async function caps(args: string[]): Promise<void> {
  const [verb, ...rest] = args;
  if (verb === 'grant' || verb === 'revoke') {
    await change(verb, rest);
    return;
  }
  await list(args);
}

async function change(verb: 'grant' | 'revoke', args: string[]): Promise<void> {
  const {values, positionals} = parseArgs({
    args,
    allowPositionals: true,
    options: {user: {type: 'string'}},
  });
  const {user} = values;
  const [box, ...ofBox] = positionals;
  const names = user === undefined ? ofBox : positionals;
  if (names.length === 0) {
    throw new UsageError(
      `caps ${verb} takes a box, or --user and a user, then caps`,
    );
  }
  const holder = holderOf(user === undefined ? {box} : {user});
  await withClient(async fleet => {
    for (const cap of names) {
      await fleet.caps[verb]({holder, cap});
    }
  });
}

async function list(args: string[]): Promise<void> {
  const {values, positionals} = parseArgs({
    args,
    allowPositionals: true,
    options: {
      box: {type: 'string'},
      user: {type: 'string'},
      json: {type: 'boolean'},
    },
  });
  if (positionals.length > 0) {
    throw new UsageError(
      `no command caps ${String(positionals[0])}: caps takes grant or revoke, or no arguments`,
    );
  }
  const {box, user, json} = values;
  if (box !== undefined && user !== undefined) {
    throw new UsageError('caps takes --box or --user, not both');
  }
  await withClient(async fleet => {
    const held = await fleet.caps.list({holder: holderOf({box, user})});
    if (json === true) {
      printJson(
        held.caps.map(({cap, description, registered}) => ({
          cap,
          description,
          registered,
        })),
      );
      return;
    }
    printTable([
      ['CAP', 'WHAT IT LETS ITS HOLDER DO'],
      ...held.caps.map(({cap, description, registered}) => [
        cap,
        registered ? description : `(not registered now) ${description}`,
      ]),
    ]);
  });
}

/** The box or the user said; none, the caller, for neither. */
function holderOf({
  box,
  user,
}: {
  box?: string;
  user?: string;
}): Pick<Holder, 'of'> | undefined {
  if (box !== undefined) return {of: {case: 'box', value: box}};
  if (user !== undefined) return {of: {case: 'user', value: user}};
  return undefined;
}
