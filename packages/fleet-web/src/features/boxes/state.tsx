import {BoxState} from '@sleepymug/fleet-protocol/gateway';
import type {ReactNode} from 'react';
import {Badge, type Tone} from '../../ui/badge.tsx';

const STATES: Readonly<Record<BoxState, readonly [string, Tone]>> = {
  [BoxState.UNSPECIFIED]: ['unknown', 'quiet'],
  [BoxState.STOPPED]: ['stopped', 'quiet'],
  [BoxState.STARTING]: ['starting', 'busy'],
  [BoxState.STARTED]: ['started', 'good'],
  [BoxState.STOPPING]: ['stopping', 'busy'],
  [BoxState.GONE]: ['gone', 'bad'],
};

/** Where a box is in its life. */
export function State({of}: {of: BoxState}): ReactNode {
  const [name, tone] = STATES[of];
  return <Badge tone={tone}>{name}</Badge>;
}
