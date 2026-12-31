/**
 * `fleet volume`: the volumes boxes mount listed, made and removed.
 * @module @sleepymug/fleet/cli/volume
 */

import type {Volume} from '@sleepymug/fleet-protocol/gateway';
import {
  type Command,
  forEachName,
  isoDate,
  listFlags,
  positionalsOf,
  printJson,
  printTable,
  runVerb,
  UsageError,
  withClient,
} from './command.ts';

const VERBS: Readonly<Record<string, Command>> = {list, create, rm};

/** `fleet volume`: what its first argument names. */
export async function volume(args: string[]): Promise<void> {
  await runVerb('volume', VERBS, args);
}

async function list(args: string[]): Promise<void> {
  const {json, all} = listFlags('volume list', args, 'all');
  await withClient(async fleet => {
    const {volumes} = await fleet.volumes.list({all});
    if (json) {
      printJson(volumes.map(jsonOf));
      return;
    }
    printTable([
      ['VOLUME', 'NAME', 'OWNER', 'BOXES'],
      ...volumes.map(({id, name, owner, boxes}) => [
        id,
        name || '-',
        owner,
        boxes.join(' ') || '-',
      ]),
    ]);
  });
}

function jsonOf(volume: Volume): Record<string, unknown> {
  const {createdAt, ...rest} = volume;
  return {...rest, $typeName: undefined, createdAt: isoDate(createdAt)};
}

async function create(args: string[]): Promise<void> {
  const [name = '', ...others] = positionalsOf(args);
  if (others.length > 0) {
    throw new UsageError('volume create takes one name, or none');
  }
  await withClient(async fleet => {
    const {id} = await fleet.volumes.create({name});
    process.stdout.write(`${id}\n`);
  });
}

async function rm(args: string[]): Promise<void> {
  const ids = positionalsOf(args);
  if (ids.length === 0) {
    throw new UsageError('volume rm takes the volumes to remove');
  }
  await withClient(fleet =>
    forEachName(ids, id => fleet.volumes.remove({volume: id})),
  );
}
