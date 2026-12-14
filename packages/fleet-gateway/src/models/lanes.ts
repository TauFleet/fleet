/**
 * The lanes the gateway's calls of models share (./models.ts): at most so
 * many at once, of every user, one pool, first come first served. A call
 * holds a lane from before it reaches its provider until its response ends,
 * however it ends; a call given up while it waits takes none. Without a
 * count, there is a lane for every call.
 * @module @sleepymug/fleet-gateway/models/lanes
 */

/** The lanes, at most `count` taken at once, or any number without it. */
export class Lanes {
  private taken = 0;
  /** The calls waiting for a lane, the first first. */
  private readonly waiting: Array<() => void> = [];

  constructor(private readonly count: number | undefined) {}

  /**
   * A lane, once one is free, the calls that waited longer served first.
   * @returns what gives it back, once, to the next call waiting, if any.
   * @throws `signal`'s reason, once the call is given up while it waits,
   *     which then takes none.
   */
  async take(signal: AbortSignal): Promise<() => void> {
    signal.throwIfAborted();
    if (this.count === undefined) return () => {};
    if (this.taken < this.count) {
      this.taken++;
      return this.giving();
    }
    await new Promise<void>((resolve, reject) => {
      const grant = (): void => {
        signal.removeEventListener('abort', giveUp);
        resolve();
      };
      const giveUp = (): void => {
        const at = this.waiting.indexOf(grant);
        if (at >= 0) this.waiting.splice(at, 1);
        reject(signal.reason);
      };
      this.waiting.push(grant);
      signal.addEventListener('abort', giveUp, {once: true});
    });
    return this.giving();
  }

  /** What gives a lane taken back, once: to the next call, or to the pool. */
  private giving(): () => void {
    let given = false;
    return () => {
      if (given) return;
      given = true;
      const next = this.waiting.shift();
      if (next === undefined) {
        this.taken--;
      } else {
        next();
      }
    };
  }
}
