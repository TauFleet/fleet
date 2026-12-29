import type {ReactNode} from 'react';
import {ErrorNote} from './error-note.tsx';

/** What is asked for, as far as it came. */
interface Asked<T> {
  readonly data: T | undefined;
  readonly error: unknown;
}

/**
 * What is made of what was asked for, once it came; or that it is on its way,
 * or why it did not come. What came before stays while it is asked for again.
 */
export function Loaded<T>({
  asked: {data, error},
  children,
}: {
  asked: Asked<T>;
  children: (data: T) => ReactNode;
}): ReactNode {
  if (data === undefined && error === null) {
    return <p className="note">Loading…</p>;
  }
  return (
    <>
      <ErrorNote error={error} />
      {data !== undefined && children(data)}
    </>
  );
}
