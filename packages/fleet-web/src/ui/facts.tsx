import type {ReactNode} from 'react';

/** Things known of one thing, each by its name; one unknown is left out. */
export function Facts({
  facts,
}: {
  facts: Readonly<Record<string, ReactNode>>;
}): ReactNode {
  const known = Object.entries(facts).filter(
    ([, value]) => value !== undefined && value !== '',
  );
  return (
    <dl className="facts">
      {known.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Names and values, as labels and environments are, each on a line. */
export function Pairs({of}: {of: Readonly<Record<string, string>>}): ReactNode {
  const pairs = Object.entries(of).sort(([a], [b]) => a.localeCompare(b));
  if (pairs.length === 0) return undefined;
  return (
    <ul className="pairs">
      {pairs.map(([name, value]) => (
        <li key={name}>
          <code>
            {name}={value}
          </code>
        </li>
      ))}
    </ul>
  );
}
