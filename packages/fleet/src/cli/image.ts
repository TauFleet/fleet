/**
 * `fleet image`: the images boxes run checked, admitted, listed and
 * forgotten.
 * @module @sleepymug/fleet/cli/image
 */

import {parseArgs} from 'node:util';
import type {
  CheckImageResponse,
  Image,
  Requirement,
} from '@sleepymug/fleet-protocol/gateway';
import {reportOf} from '../errors.ts';
import {
  type Command,
  forEachName,
  positionalsOf,
  printJson,
  printTable,
  runVerb,
  UsageError,
  wantsJson,
  withClient,
} from './command.ts';

const VERBS: Readonly<Record<string, Command>> = {check, admit, list, rm};

/** `fleet image`: what its first argument names. */
export async function image(args: string[]): Promise<void> {
  await runVerb('image', VERBS, args);
}

async function check(args: string[]): Promise<void> {
  const positionals = positionalsOf(args);
  if (positionals.length !== 1) {
    throw new UsageError('image check takes one image');
  }
  const ref = positionals[0] as string;
  await withClient(async fleet => {
    const report = await fleet.images.check({image: ref});
    printReport(ref, report);
    process.stdout.write(
      report.compatible ? 'compatible\n' : 'not compatible\n',
    );
    if (!report.compatible) process.exitCode = 1;
  });
}

async function admit(args: string[]): Promise<void> {
  const {values, positionals} = parseArgs({
    args,
    allowPositionals: true,
    options: {description: {type: 'string'}},
  });
  if (positionals.length !== 2) {
    throw new UsageError('image admit takes a name, then an image');
  }
  const [name, ref] = positionals as [string, string];
  const description = values.description ?? '';
  await withClient(async fleet => {
    try {
      const admitted = await fleet.images.admit({
        name,
        image: ref,
        description,
      });
      process.stdout.write(
        `admitted ${ref} as ${admitted.name}, Node ${admitted.nodeVersion} at ${admitted.node}\n`,
      );
    } catch (error) {
      const report = reportOf(error);
      if (report === undefined) throw error;
      printReport(ref, report);
      process.stdout.write('not admitted\n');
      process.exitCode = 1;
    }
  });
}

/** The compatibility check's report of `ref`, a requirement a line. */
function printReport(ref: string, report: CheckImageResponse): void {
  process.stdout.write(`${ref}  ${report.id}\n`);
  for (const requirement of report.requirements) {
    process.stdout.write(lineOf(requirement));
  }
}

function lineOf({met, name, needs, found}: Requirement): string {
  return met
    ? `  ok    ${name}  ${found}\n`
    : `  fail  ${name}  needs ${needs}, found ${found}\n`;
}

async function list(args: string[]): Promise<void> {
  const asJson = wantsJson('image list', args);
  await withClient(async fleet => {
    const images = await fleet.imageList();
    if (asJson) {
      printJson(images.map(jsonOf));
      return;
    }
    printTable([
      ['IMAGE', 'REF', 'NODE', 'WHAT IT IS'],
      ...images.map(({name, ref, nodeVersion, description}) => [
        name,
        ref,
        nodeVersion,
        description,
      ]),
    ]);
  });
}

function jsonOf(image: Image): Record<string, unknown> {
  return {...image, $typeName: undefined, admittedAt: undefined};
}

async function rm(args: string[]): Promise<void> {
  const names = positionalsOf(args);
  if (names.length === 0) {
    throw new UsageError('image rm takes the images to forget');
  }
  await withClient(fleet =>
    forEachName(names, name => fleet.images.remove({name})),
  );
}
