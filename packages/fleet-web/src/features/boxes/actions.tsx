import {type Box, BoxState} from '@sleepymug/fleet-protocol/gateway';
import type {ReactNode} from 'react';
import {useApi} from '../../api/context.ts';
import {ActionButton} from '../../ui/action-button.tsx';

/**
 * What is done to a box's life. One of another user's, `isOwn` not, is stopped
 * and removed alone.
 */
export function BoxActions({
  box: {id, state},
  isOwn,
}: {
  box: Box;
  isOwn: boolean;
}): ReactNode {
  const {boxes} = useApi();
  const isStopped = state === BoxState.STOPPED;
  return (
    <>
      {isOwn && isStopped && (
        <ActionButton
          label="Start"
          of={id}
          action={() => boxes.start({box: id})}
        />
      )}
      {!isStopped && state !== BoxState.GONE && (
        <ActionButton
          label="Stop"
          of={id}
          action={() => boxes.stop({box: id})}
        />
      )}
      <ActionButton
        label="Remove"
        of={id}
        action={() => boxes.remove({box: id})}
        confirm="What is in the box goes with it, and so do the boxes made for it."
      />
    </>
  );
}
