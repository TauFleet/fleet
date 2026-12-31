import {timestampDate} from '@bufbuild/protobuf/wkt';
import type {Volume} from '@sleepymug/fleet-protocol/gateway';
import {useQuery} from '@tanstack/react-query';
import {type ReactNode, useState} from 'react';
import {Link} from 'react-router';
import {useApi} from '../../api/context.ts';
import {useHolds, useUser} from '../../api/me.ts';
import {ActionButton} from '../../ui/action-button.tsx';
import {Check} from '../../ui/check.tsx';
import {Pairs} from '../../ui/facts.tsx';
import {Form, LinesField} from '../../ui/form.tsx';
import {Loaded} from '../../ui/loaded.tsx';
import {Page} from '../../ui/page.tsx';
import {pairsIn} from '../../ui/pairs.ts';
import {type Column, Table} from '../../ui/table.tsx';
import {Time} from '../../ui/time.tsx';

/** How often the volumes are asked for again, which boxes come to mount. */
const REFRESH_MS = 3000;

/** The volumes: the user's own, or, for who may see them, every user's. */
export function VolumesPage(): ReactNode {
  const {volumes} = useApi();
  const user = useUser();
  const maySeeAll = useHolds('fleet:volumes.admin');
  const [asksAll, setAsksAll] = useState(false);
  const all = maySeeAll && asksAll;
  const listed = useQuery({
    queryKey: ['volumes', {all}],
    queryFn: () => volumes.list({all}),
    refetchInterval: REFRESH_MS,
  });
  return (
    <Page
      title="Volumes"
      actions={
        maySeeAll && (
          <Check label="Every user’s" checked={asksAll} onChange={setAsksAll} />
        )
      }
    >
      <Loaded asked={listed}>
        {({volumes: rows}) => (
          <Table
            label="Volumes"
            columns={columnsFor(user, all)}
            // The latest first.
            rows={[...rows].reverse()}
            keyOf={({id}) => id}
            empty="There are no volumes."
          />
        )}
      </Loaded>
      <h2>New volume</h2>
      <Form
        submit="Make a volume"
        action={({labels = ''}) => volumes.create({labels: pairsIn(labels)})}
      >
        <LinesField
          label="Labels"
          name="labels"
          hint="One on a line, as name=value."
          optional
        />
      </Form>
    </Page>
  );
}

/** The columns of the volumes, as `user` sees them, with owners if `all`. */
function columnsFor(user: string, all: boolean): Array<Column<Volume>> {
  const columns: Array<Column<Volume>> = [
    {header: 'Volume', cell: ({id}) => id},
    {
      header: 'Mounted by',
      cell: volume => (
        <MountedBy volume={volume} isOwn={volume.owner === user} />
      ),
    },
    {header: 'Labels', cell: ({labels}) => <Pairs of={labels} />},
    {
      header: 'Made',
      cell: ({createdAt}) => (
        <Time at={createdAt && timestampDate(createdAt)} />
      ),
    },
    {header: 'Actions', cell: volume => <Remove volume={volume} />},
  ];
  if (all) columns.splice(1, 0, {header: 'Owner', cell: ({owner}) => owner});
  return columns;
}

/** The boxes that mount a volume, each led to if it is the user's own. */
function MountedBy({
  volume: {boxes},
  isOwn,
}: {
  volume: Volume;
  isOwn: boolean;
}): ReactNode {
  return boxes.map(id => (
    <div key={id}>{isOwn ? <Link to={`/boxes/${id}`}>{id}</Link> : id}</div>
  ));
}

/** Removes a volume, once no box mounts it. */
function Remove({volume: {id, boxes}}: {volume: Volume}): ReactNode {
  const {volumes} = useApi();
  if (boxes.length > 0) return null;
  return (
    <ActionButton
      label="Remove"
      of={id}
      action={() => volumes.remove({volume: id})}
      confirm="What is in the volume goes with it."
    />
  );
}
