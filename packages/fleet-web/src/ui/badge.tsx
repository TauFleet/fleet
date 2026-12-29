import type {ReactNode} from 'react';

/** How a state is: as it should be, on its way, at rest, or wrong. */
export type Tone = 'good' | 'busy' | 'quiet' | 'bad';

/** A state, in a word. */
export function Badge({
  tone,
  children,
}: {
  tone: Tone;
  children: string;
}): ReactNode {
  return <span className={`badge ${tone}`}>{children}</span>;
}
