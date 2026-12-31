import {timestampDate} from '@bufbuild/protobuf/wkt';
import {
  type Box,
  BoxState,
  type Mount,
  Reason,
} from '@sleepymug/fleet-protocol/gateway';
import {useQuery} from '@tanstack/react-query';
import type {ReactNode} from 'react';
import {Link, useParams} from 'react-router';
import {useApi} from '../../api/context.ts';
import {reasonOf} from '../../api/reason.ts';
import {Facts, Pairs} from '../../ui/facts.tsx';
import {Loaded} from '../../ui/loaded.tsx';
import {Page} from '../../ui/page.tsx';
import {Time} from '../../ui/time.tsx';
import {BoxActions} from './actions.tsx';
import {State} from './state.tsx';

/** How often the box is asked for again, which changes on its own. */
const REFRESH_MS = 2000;

/** A box of the user's own, and, below it, what `children` shows of it. */
export function BoxPage({
  children,
}: {
  children: (id: string) => ReactNode;
}): ReactNode {
  const {box: id = ''} = useParams();
  const {boxes} = useApi();
  const asked = useQuery({
    queryKey: ['boxes', id],
    queryFn: () => boxes.get({box: id}),
    refetchInterval: REFRESH_MS,
  });
  if (reasonOf(asked.error) === Reason.NO_BOX) {
    return (
      <Page title={id}>
        <p className="note">
          There is no such box. <Link to="/boxes">See those there are.</Link>
        </p>
      </Page>
    );
  }
  const {data} = asked;
  return (
    <Page title={id} actions={data && <Actions box={data} />}>
      <Loaded asked={asked}>{box => <BoxFacts box={box} />}</Loaded>
      {data !== undefined && children(id)}
    </Page>
  );
}

function Actions({box}: {box: Box}): ReactNode {
  return (
    <>
      {box.state === BoxState.STARTED && (
        <Link className="button" to={`/boxes/${box.id}/terminal`}>
          Terminal
        </Link>
      )}
      <BoxActions box={box} isOwn />
    </>
  );
}

function BoxFacts({box}: {box: Box}): ReactNode {
  const {parent, createdAt} = box;
  return (
    <Facts
      facts={{
        State: <State of={box.state} />,
        Image: box.image,
        Made: <Time at={createdAt && timestampDate(createdAt)} />,
        'Made for': parent && <Link to={`/boxes/${parent}`}>{parent}</Link>,
        Services: box.services.join(', '),
        Labels: Pairs({of: box.labels}),
        Environment: Pairs({of: box.env}),
        Volumes: Mounts({of: box.mounts}),
      }}
    />
  );
}

/** The volumes a box mounts, each at its path, on a line. */
function Mounts({of}: {of: readonly Mount[]}): ReactNode {
  if (of.length === 0) return undefined;
  return (
    <ul className="pairs">
      {of.map(({volume, path, readOnly}) => (
        <li key={path}>
          <code>{path}</code>: {volume}
          {readOnly && ', to read alone'}
        </li>
      ))}
    </ul>
  );
}
