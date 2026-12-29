import {timestampDate} from '@bufbuild/protobuf/wkt';
import type {Image} from '@sleepymug/fleet-protocol/gateway';
import {useQuery} from '@tanstack/react-query';
import type {ReactNode} from 'react';
import {useApi} from '../../api/context.ts';
import {useHolds} from '../../api/me.ts';
import {ActionButton} from '../../ui/action-button.tsx';
import {Loaded} from '../../ui/loaded.tsx';
import {Page} from '../../ui/page.tsx';
import {type Column, Table} from '../../ui/table.tsx';
import {Time} from '../../ui/time.tsx';
import {AdmitImage} from './admit-image.tsx';

/** The gateway's own image's name, which its config says, not the UI. */
const DEFAULT = 'default';

const COLUMNS: ReadonlyArray<Column<Image>> = [
  {header: 'Name', cell: ({name}) => name},
  {header: 'Image', cell: ({ref}) => <code>{ref}</code>},
  {header: 'Node', cell: ({nodeVersion}) => nodeVersion},
  {header: 'What it has', cell: ({description}) => description},
  {
    header: 'Admitted',
    cell: ({admittedAt}) => (
      <Time at={admittedAt && timestampDate(admittedAt)} />
    ),
  },
];

/** The images a box is made with. */
export function ImagesPage(): ReactNode {
  const {images} = useApi();
  const mayAdmit = useHolds('fleet:images.admin');
  const listed = useQuery({
    queryKey: ['images'],
    queryFn: () => images.list({}),
  });
  const actions: Column<Image> = {
    header: 'Actions',
    cell: ({name}) =>
      name !== DEFAULT && (
        <ActionButton
          label="Forget"
          of={name}
          action={() => images.remove({name})}
          confirm="No box is made with it from then on. Those made with it stay."
        />
      ),
  };
  return (
    <Page title="Images">
      <Loaded asked={listed}>
        {({images: rows}) => (
          <Table
            label="Images"
            columns={mayAdmit ? [...COLUMNS, actions] : COLUMNS}
            rows={rows}
            keyOf={({name}) => name}
            empty="No image is admitted."
          />
        )}
      </Loaded>
      {mayAdmit && <AdmitImage />}
    </Page>
  );
}
