/**
 * A login's interaction on this terminal, for `fleet models login`: what the
 * login tells, links, device codes and progress, written to stderr, and each
 * question it asks read from stdin, a secret not shown as it is typed, a
 * choice by its number or its id; a question the login no longer waits on is
 * dropped, and an interrupt gives the login up.
 * @module @sleepymug/fleet/cli/login
 */

import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
import type {AuthEvent, AuthInteraction, AuthPrompt} from '../models.ts';

/** The interaction, until the login is given up, as `signal` then says. */
export function terminalInteraction(): AuthInteraction & {
  signal: AbortSignal;
} {
  const giveUp = new AbortController();
  return {
    signal: giveUp.signal,
    notify: event => {
      process.stderr.write(said(event));
    },
    prompt: async prompt => {
      try {
        return await ask(prompt, giveUp);
      } catch (error) {
        // Withdrawn, the question is not to be answered from here on.
        if (prompt.signal?.aborted === true) process.stderr.write('\n');
        throw error;
      }
    },
  };
}

/** What an event tells, as lines. */
function said(event: AuthEvent): string {
  switch (event.type) {
    case 'info':
      return `${event.message}\n${(event.links ?? [])
        .map(link => `  ${link.label ?? 'More'}: ${link.url}\n`)
        .join('')}`;
    case 'auth_url':
      return `Open this in a browser:\n  ${event.url}\n${event.instructions === undefined ? '' : `${event.instructions}\n`}`;
    case 'device_code':
      return `Open ${event.verificationUri} and enter the code ${event.userCode}\n`;
    case 'progress':
      return `${event.message}\n`;
    default:
      throw new TypeError(
        `no login event ${JSON.stringify(event satisfies never)}`,
      );
  }
}

/**
 * The answer to `prompt`, read from stdin; an interrupt aborts `giveUp`, and
 * the question.
 */
async function ask(
  prompt: AuthPrompt,
  giveUp: AbortController,
): Promise<string> {
  let hidden = false;
  // A secret's echo goes nowhere once its question is asked.
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!hidden) process.stderr.write(chunk as Buffer);
      done();
    },
  });
  const lines = createInterface({
    input: process.stdin,
    output,
    terminal: process.stdin.isTTY === true,
  });
  lines.on('SIGINT', () => {
    giveUp.abort(new Error('fleet: the login was given up'));
  });
  const signal = AbortSignal.any([
    giveUp.signal,
    ...(prompt.signal === undefined ? [] : [prompt.signal]),
  ]);
  try {
    if (prompt.type === 'select') {
      process.stderr.write(
        `${prompt.message}\n${prompt.options
          .map(
            (option, index) =>
              `  ${index + 1}) ${option.label}${option.description === undefined ? '' : ` - ${option.description}`}\n`,
          )
          .join('')}`,
      );
      for (;;) {
        const answer = (await lines.question('> ', {signal})).trim();
        const chosen =
          prompt.options[Number(answer) - 1] ??
          prompt.options.find(option => option.id === answer);
        if (chosen !== undefined) return chosen.id;
        process.stderr.write(
          `Answer with a number from 1 to ${prompt.options.length}.\n`,
        );
      }
    }
    const question = `${prompt.message}${prompt.placeholder === undefined ? '' : ` (${prompt.placeholder})`} `;
    const answer = lines.question(question, {signal});
    hidden = prompt.type === 'secret';
    const value = (await answer).trim();
    if (hidden) process.stderr.write('\n');
    return value;
  } finally {
    lines.close();
  }
}
