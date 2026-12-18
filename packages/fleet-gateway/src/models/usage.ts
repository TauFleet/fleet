/**
 * The usage of the gateway's models (./models.ts): each attempt's at a
 * provider, as pi-ai reports it, its tokens and its cost, with the user that
 * called, the box it called from, if a box's program called, the run it was
 * for, if it named one, the provider, the model, which
 * of its call's attempts it was, and how it ended, a JSON line each, appended
 * to a log in the gateway's home, its user's alone. Nothing reads it but a
 * person.
 * @module @sleepymug/fleet-gateway/models/usage
 */

import {appendFile, mkdir} from 'node:fs/promises';
import {dirname} from 'node:path';
import type {StopReason, Usage} from '@earendil-works/pi-ai';
import {Queue} from '../util/queue.ts';

/** An attempt's usage, a line of the log. */
export interface UsageRecord {
  /** When it ended, as an ISO date. */
  readonly at: string;
  /** The user that called, by its id: a box's owner, for a box's call. */
  readonly user: string;
  /** The box that called, by its id, if a box's program called. */
  readonly box?: string;
  /** The tau run it was for, `<service>/<id>`, if it named one. */
  readonly run?: string;
  readonly provider: string;
  /** The model, by its id at its provider. */
  readonly model: string;
  /** Which of its call's attempts it was, the first 1. */
  readonly attempt: number;
  /** How it ended, as pi-ai has a response's stop reason. */
  readonly ended: StopReason;
  /** Its tokens and their cost, as pi-ai reports them. */
  readonly usage: Usage;
}

/** The log, appended to a line an attempt. */
export class UsageLog {
  private readonly appends = new Queue();

  /** @param path - the log, made with its folder when it is first written. */
  constructor(readonly path: string) {}

  /** Append an attempt's usage. */
  append(record: UsageRecord): Promise<void> {
    return this.appends.run(async () => {
      await mkdir(dirname(this.path), {recursive: true, mode: 0o700});
      await appendFile(this.path, `${JSON.stringify(record)}\n`, {mode: 0o600});
    });
  }
}
