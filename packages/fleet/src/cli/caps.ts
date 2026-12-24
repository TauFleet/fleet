/**
 * `fleet caps`: the caps one holds, or a box one manages does, listed, and a
 * box's granted and revoked.
 * @module @sleepymug/fleet/cli/caps
 */

import {parseArgs} from 'node:util';
import type {Holder} from '@sleepymug/fleet-protocol/gateway';
import {
  positionalsOf,
  printJson,
  printTable,
  UsageError,
  withClient,
} from './command.ts';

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
  const [box, ...names] = positionalsOf(args);
  if (box === undefined || names.length === 0) {
    throw new UsageError(`caps ${verb} takes a box, then caps`);
  }
  await withClient(async fleet => {
    for (const cap of names) {
      await fleet.caps[verb]({holder: holderOf(box), cap});
    }
  });
}

async function list(args: string[]): Promise<void> {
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
  const {box, json} = values;
  await withClient(async fleet => {
    const held = await fleet.caps.list(
      box === undefined ? {} : {holder: holderOf(box)},
    );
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

function holderOf(box: string): Pick<Holder, 'of'> {
  return {of: {case: 'box', value: box}};
}
