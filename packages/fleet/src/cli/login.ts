/**
 * A login's interaction on this terminal, for `fleet models login`: what the
 * login tells, links, device codes and progress, written to stderr, and each
 * question it asks read from stdin, a secret not shown as it is typed, a
 * choice by its number or its id; a question the login no longer waits on is
 * dropped, and an interrupt gives the login up.
 * @module @sleepymug/fleet/cli/login
 */

import {createInterface, type Interface} from 'node:readline/promises';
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
      return [event.message, ...(event.links ?? []).map(linkLine)]
        .map(line => `${line}\n`)
        .join('');
    case 'auth_url': {
      const open = `Open this in a browser:\n  ${event.url}\n`;
      const {instructions} = event;
      return instructions === undefined ? open : `${open}${instructions}\n`;
    }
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

function linkLine({url, label}: {url: string; label?: string}): string {
  return `  ${label ?? 'More'}: ${url}`;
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
    if (prompt.type === 'select') return await choose(prompt, lines, signal);
    const {message, placeholder} = prompt;
    const example = placeholder === undefined ? '' : ` (${placeholder})`;
    const question = `${message}${example} `;
    const asked = lines.question(question, {signal});
    hidden = prompt.type === 'secret';
    const answer = await asked;
    if (hidden) process.stderr.write('\n');
    return answer.trim();
  } finally {
    lines.close();
  }
}

/** The id of the choice made of `prompt`'s, asked for until it is one. */
async function choose(
  {message, options}: Extract<AuthPrompt, {type: 'select'}>,
  lines: Interface,
  signal: AbortSignal,
): Promise<string> {
  const choices = options.map(({label, description}, index) => {
    const choice = `  ${index + 1}) ${label}`;
    return description === undefined ? choice : `${choice} - ${description}`;
  });
  process.stderr.write(`${[message, ...choices].join('\n')}\n`);
  for (;;) {
    const typed = await lines.question('> ', {signal});
    const answer = typed.trim();
    const chosen =
      options[Number(answer) - 1] ??
      options.find(option => option.id === answer);
    if (chosen !== undefined) return chosen.id;
    process.stderr.write(`Answer with a number from 1 to ${options.length}.\n`);
  }
}
