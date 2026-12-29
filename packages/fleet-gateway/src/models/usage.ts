/**
 * The usage of the gateway's models (./models.ts), in the database: each
 * attempt's at a provider, as pi-ai reports it, and what it sums to by day,
 * user and model.
 * @module @sleepymug/fleet-gateway/models/usage
 */

import type {Database} from '../db/database.ts';
import type {Platform} from '../platform.ts';
import {messageOf} from '../util/error.ts';
import type {AttemptRecord, DayUsage} from './records.ts';

/** The usage, written as each attempt ends. */
export class Usage {
  /** The writes under way. */
  private readonly writes = new Set<Promise<void>>();

  constructor(
    private readonly db: Database,
    private readonly platform: Pick<Platform, 'log'>,
  ) {}

  /** Keep an attempt's usage; a failure to is logged. */
  add(attempt: AttemptRecord): void {
    const write = this.db.records.usage.add(attempt).catch(error => {
      this.platform.log(`cannot keep a call's usage: ${messageOf(error)}`);
    });
    this.writes.add(write);
    void write.then(() => {
      this.writes.delete(write);
    });
  }

  /**
   * What was used from `since` on, or ever, by day, by `user`, or by every
   * user: the latest day first, then by user, then by model.
   */
  async byDay(since?: Date, user?: string): Promise<DayUsage[]> {
    return await this.db.records.usage.byDay(since?.toISOString(), user);
  }

  /** Settles once nothing more is written, if no more attempts end. */
  async settled(): Promise<void> {
    await Promise.all(this.writes);
  }
}
