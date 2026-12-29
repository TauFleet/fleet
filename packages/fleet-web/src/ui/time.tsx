import type {ReactNode} from 'react';

const FORMAT = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

/** A time, as it is where the reader is. */
export function Time({at}: {at: Date | undefined}): ReactNode {
  if (at === undefined) return '–';
  return <time dateTime={at.toISOString()}>{FORMAT.format(at)}</time>;
}
