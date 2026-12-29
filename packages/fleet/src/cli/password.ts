/**
 * `fleet password`: the password one signs in to the web UI with, set.
 * @module @sleepymug/fleet/cli/password
 */

import {positionalsOf, UsageError, withClient} from './command.ts';
import {terminalInteraction} from './login.ts';

/** `fleet password`: read from this terminal, twice, or from stdin, once. */
export async function password(args: string[]): Promise<void> {
  if (positionalsOf(args).length > 0) {
    throw new UsageError('password takes no arguments: it is read from stdin');
  }
  const chosen = await ask('New password:');
  if (process.stdin.isTTY && (await ask('Again:')) !== chosen) {
    throw new Error('the two are not the same');
  }
  await withClient(async fleet => {
    await fleet.sessions.setPassword({password: chosen});
    const {user} = await fleet.sessions.whoAmI({});
    process.stderr.write(`Set the password of ${user}\n`);
  });
}

/** What is typed, unshown on a terminal. */
async function ask(message: string): Promise<string> {
  const interaction = terminalInteraction();
  const {signal} = interaction;
  return await interaction.prompt({type: 'secret', message, signal});
}
