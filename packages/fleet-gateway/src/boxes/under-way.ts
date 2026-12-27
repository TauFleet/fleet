/**
 * The makings and the removals of boxes that are under way. They must not
 * cross: a box removed takes the boxes made for it along, so none may be made
 * for it meanwhile and escape. And both write to the gateway's database after
 * their container is made or removed, so the gateway closes after them.
 * @module @sleepymug/fleet-gateway/boxes/under-way
 */

import {noBox} from '../failure.ts';

/** A box being made. */
export interface Making {
  /**
   * Say which boxes it is made for, its lineage, once known and before it is
   * recorded. Refused if one of them is being removed.
   */
  setLineage(lineage: readonly string[]): void;
}

/** What is under way, until it is done, well or not. */
interface Operation {
  /** The boxes it is made for, or the one it removes. */
  boxes: readonly string[];
  readonly done: Promise<void>;
}

/** The makings and the removals under way. */
export class UnderWay {
  private readonly makings = new Set<Operation>();
  private readonly removals = new Set<Operation>();

  /** Make a box with `make`. */
  async making<T>(make: (making: Making) => Promise<T>): Promise<T> {
    return await track(this.makings, [], operation => {
      const setLineage = (lineage: readonly string[]): void => {
        const [maker] = lineage;
        if (maker !== undefined && lineage.some(id => this.isGoing(id))) {
          throw noBox(maker);
        }
        operation.boxes = lineage;
      };
      return make({setLineage});
    });
  }

  /**
   * Remove box `id` with `remove`. From now on no box is made for it, or for a
   * box made for it, on down; `remove` runs once those being made are done.
   */
  async removing(id: string, remove: () => Promise<void>): Promise<void> {
    await track(this.removals, [id], async () => {
      const under = [...this.makings].filter(({boxes}) => boxes.includes(id));
      await Promise.all(under.map(({done}) => done));
      await remove();
    });
  }

  /** Settles once what is under way now is done. */
  async done(): Promise<void> {
    const operations = [...this.makings, ...this.removals];
    await Promise.all(operations.map(({done}) => done));
  }

  private isGoing(id: string): boolean {
    return [...this.removals].some(({boxes}) => boxes.includes(id));
  }
}

/** Run `work` as an operation on `boxes`, in `operations` until it is done. */
async function track<T>(
  operations: Set<Operation>,
  boxes: readonly string[],
  work: (operation: Operation) => Promise<T>,
): Promise<T> {
  const {promise: done, resolve} = Promise.withResolvers<void>();
  const operation: Operation = {boxes, done};
  operations.add(operation);
  try {
    return await work(operation);
  } finally {
    operations.delete(operation);
    resolve();
  }
}
