import type {User} from '@sleepymug/fleet-protocol/gateway';
import type {ReactNode} from 'react';
import {Badge} from '../../ui/badge.tsx';

/** What a user is: the admin, a user, or one that was removed. */
export function Standing({of: {admin, removedAt}}: {of: User}): ReactNode {
  if (removedAt !== undefined) return <Badge tone="quiet">removed</Badge>;
  return admin ? <Badge tone="good">admin</Badge> : 'user';
}
