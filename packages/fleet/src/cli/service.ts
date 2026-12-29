/**
 * `fleet service`: the services listed, and those gone for good forgotten.
 * @module @sleepymug/fleet/cli/service
 */

import type {Service} from '@sleepymug/fleet-protocol/gateway';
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

const VERBS: Readonly<Record<string, Command>> = {list, forget};

/** `fleet service`: what its first argument names. */
export async function service(args: string[]): Promise<void> {
  await runVerb('service', VERBS, args);
}

async function list(args: string[]): Promise<void> {
  const {json, away} = listFlags('service list', args, 'away');
  await withClient(async fleet => {
    const {services} = await fleet.services.list({away});
    if (json) {
      printJson(services.map(each => ({...each, $typeName: undefined})));
      return;
    }
    printTable([
      ['SERVICE', 'MODE', 'COMMANDS', 'WHAT IT IS'],
      ...services.map(rowOf),
    ]);
  });
}

function rowOf(service: Service): string[] {
  const commands = service.commands.map(command => command.name);
  const mode = service.public ? 'public' : 'private';
  return [
    service.name,
    service.away ? `${mode}, away` : mode,
    commands.join(' ') || '-',
    service.description,
  ];
}

async function forget(args: string[]): Promise<void> {
  const names = positionalsOf(args);
  if (names.length === 0) {
    throw new UsageError('service forget takes the services to forget');
  }
  await withClient(fleet =>
    forEachName(names, name => fleet.services.forget({name})),
  );
}
