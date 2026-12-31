/**
 * `fleet volume`: the volumes boxes mount listed, made and removed.
 * @module @sleepymug/fleet/cli/volume
 */

import {parseArgs} from 'node:util';
import type {Volume} from '@sleepymug/fleet-protocol/gateway';
import {
  type Command,
  forEachName,
  isoDate,
  labelsText,
  listFlags,
  pairs,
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
      ['VOLUME', 'OWNER', 'BOXES', 'LABELS'],
      ...volumes.map(({id, owner, boxes, labels}) => [
        id,
        owner,
        boxes.join(' ') || '-',
        labelsText(labels),
      ]),
    ]);
  });
}

function jsonOf(volume: Volume): Record<string, unknown> {
  const {createdAt, ...rest} = volume;
  return {...rest, $typeName: undefined, createdAt: isoDate(createdAt)};
}

async function create(args: string[]): Promise<void> {
  const {values, positionals} = parseArgs({
    args,
    allowPositionals: true,
    options: {label: {type: 'string', multiple: true}},
  });
  if (positionals.length > 0) {
    throw new UsageError('volume create takes no arguments');
  }
  const labels = pairs(values.label, 'a label');
  await withClient(async fleet => {
    const {id} = await fleet.volumes.create({labels});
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
