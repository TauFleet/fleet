/**
 * The records of what the models were used for: each attempt at a provider, and
 * what they sum to.
 * @module @sleepymug/fleet-gateway/models/records
 */

import type {StopReason, Usage} from '@earendil-works/pi-ai';
import {sql} from 'kysely';
import type {Handle} from '../db/schema.ts';

/** An attempt at a provider: a call that is tried again is several. */
export interface AttemptRecord {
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
  readonly usage: Pick<
    Usage,
    'input' | 'output' | 'cacheRead' | 'cacheWrite'
  > & {readonly cost: Pick<Usage['cost'], 'total'>};
}

/** What a user used of a model in a day. */
export interface DayUsage {
  /** The day, UTC, as `2026-12-28`. */
  readonly day: string;
  readonly user: string;
  readonly provider: string;
  readonly model: string;
  readonly attempts: number;
  /** The attempts that failed, of those. */
  readonly failed: number;
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly cost: number;
}

/** The records of the attempts. */
export class UsageRecords {
  constructor(private readonly handle: Handle) {}

  async add({usage, ...attempt}: AttemptRecord): Promise<void> {
    await this.handle
      .insertInto('usage')
      .values({
        ...attempt,
        box: attempt.box ?? null,
        run: attempt.run ?? null,
        input: usage.input,
        output: usage.output,
        cache_read: usage.cacheRead,
        cache_write: usage.cacheWrite,
        cost: usage.cost.total,
      })
      .execute();
  }

  /**
   * What was used by day, by user and by model, the latest day first: since
   * the ISO date `since`, if given, and by `user` alone, if given.
   */
  async byDay(since?: string, user?: string): Promise<DayUsage[]> {
    // An ISO date's first ten characters are its day.
    const day = sql<string>`substr(at, 1, 10)`;
    return await this.handle
      .selectFrom('usage')
      .$if(since !== undefined, query => query.where('at', '>=', since ?? ''))
      .$if(user !== undefined, query => query.where('user', '=', user ?? ''))
      .groupBy([day, 'user', 'provider', 'model'])
      .select(({fn}) => [
        day.as('day'),
        'user',
        'provider',
        'model',
        fn.countAll<number>().as('attempts'),
        sql<number>`sum(ended = 'error')`.as('failed'),
        fn.sum<number>('input').as('input'),
        fn.sum<number>('output').as('output'),
        fn.sum<number>('cache_read').as('cacheRead'),
        fn.sum<number>('cache_write').as('cacheWrite'),
        fn.sum<number>('cost').as('cost'),
      ])
      .orderBy('day', 'desc')
      .orderBy('user')
      .orderBy('provider')
      .orderBy('model')
      .execute();
  }
}
