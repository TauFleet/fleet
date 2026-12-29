import type {State} from '@sleepymug/tau/rpc/schema';
import type {ReactNode} from 'react';
import {Badge} from '../../ui/badge.tsx';

/** Where a run is, and why its latest result failed, if it did. */
export function RunState({of}: {of: State | undefined}): ReactNode {
  const state = of?.state;
  switch (state?.case) {
    case 'running':
      return <Badge tone="busy">running</Badge>;
    case 'ended':
      if (state.value.ok) return <Badge tone="good">done</Badge>;
      return (
        <>
          <Badge tone="bad">failed</Badge> {state.value.failure}
        </>
      );
    default:
      return <Badge tone="quiet">unknown</Badge>;
  }
}
