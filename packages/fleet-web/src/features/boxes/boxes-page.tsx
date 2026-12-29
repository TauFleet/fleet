import {timestampDate} from '@bufbuild/protobuf/wkt';
import type {Box} from '@sleepymug/fleet-protocol/gateway';
import {useQuery} from '@tanstack/react-query';
import {type ReactNode, useState} from 'react';
import {Link} from 'react-router';
import {useApi} from '../../api/context.ts';
import {useHolds, useUser} from '../../api/me.ts';
import {Check} from '../../ui/check.tsx';
import {Pairs} from '../../ui/facts.tsx';
import {Loaded} from '../../ui/loaded.tsx';
import {Page} from '../../ui/page.tsx';
import {type Column, Table} from '../../ui/table.tsx';
import {Time} from '../../ui/time.tsx';
import {BoxActions} from './actions.tsx';
import {State} from './state.tsx';

/** How often the boxes are asked for again, which change on their own. */
const REFRESH_MS = 3000;

/** The boxes: the user's own, or, for who may see them, every user's. */
export function BoxesPage(): ReactNode {
  const {boxes} = useApi();
  const user = useUser();
  const maySeeAll = useHolds('fleet:boxes.admin');
  const [asksAll, setAsksAll] = useState(false);
  const all = maySeeAll && asksAll;
  const listed = useQuery({
    queryKey: ['boxes', {all}],
    queryFn: () => boxes.list({all}),
    refetchInterval: REFRESH_MS,
  });
  return (
    <Page
      title="Boxes"
      actions={
        <>
          {maySeeAll && (
            <Check
              label="Every user’s"
              checked={asksAll}
              onChange={setAsksAll}
            />
          )}
          <Link className="button" to="/boxes/new">
            New box
          </Link>
        </>
      }
    >
      <Loaded asked={listed}>
        {({boxes: rows}) => (
          <Table
            label="Boxes"
            columns={columnsFor(user, all)}
            // The latest first.
            rows={[...rows].reverse()}
            keyOf={({id}) => id}
            empty="There are no boxes."
          />
        )}
      </Loaded>
    </Page>
  );
}

/** The columns of the boxes, as `user` sees them, with owners if `all`. */
function columnsFor(user: string, all: boolean): Array<Column<Box>> {
  const columns: Array<Column<Box>> = [
    {
      header: 'Box',
      cell: ({id, owner}) =>
        owner === user ? <Link to={`/boxes/${id}`}>{id}</Link> : id,
    },
    {header: 'State', cell: ({state}) => <State of={state} />},
    {header: 'Image', cell: ({image}) => image},
    {header: 'Labels', cell: ({labels}) => <Pairs of={labels} />},
    {
      header: 'Made',
      cell: ({createdAt}) => (
        <Time
          at={createdAt === undefined ? undefined : timestampDate(createdAt)}
        />
      ),
    },
    {
      header: 'Actions',
      cell: box => <BoxActions box={box} isOwn={box.owner === user} />,
    },
  ];
  if (all) columns.splice(1, 0, {header: 'Owner', cell: ({owner}) => owner});
  return columns;
}
