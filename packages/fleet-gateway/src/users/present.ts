/**
 * @module @sleepymug/fleet-gateway/users/present
 */

import type {Records} from '../db/records.ts';
import {noUser} from '../failure.ts';
import type {UserRecord} from './records.ts';

/** The user `id`; refused if there is none, or it was removed. */
export async function needUser(
  records: Records,
  id: string,
): Promise<UserRecord> {
  const user = await records.users.get(id);
  if (user === undefined || user.removedAt !== undefined) throw noUser(id);
  return user;
}
