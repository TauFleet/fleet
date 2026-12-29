import type {Service} from '@sleepymug/fleet-protocol/gateway';
import {useQuery} from '@tanstack/react-query';
import type {ReactNode} from 'react';
import {useApi} from '../../api/context.ts';
import {useHolds} from '../../api/me.ts';
import {ActionButton} from '../../ui/action-button.tsx';
import {Badge} from '../../ui/badge.tsx';
import {Loaded} from '../../ui/loaded.tsx';
import {Page} from '../../ui/page.tsx';
import {type Column, Table} from '../../ui/table.tsx';

/** How often the services are asked for again, which come and go. */
const REFRESH_MS = 5000;

const COLUMNS: ReadonlyArray<Column<Service>> = [
  {header: 'Service', cell: ({name}) => name},
  {
    header: 'State',
    cell: ({away}) => (
      <Badge tone={away ? 'quiet' : 'good'}>
        {away ? 'away' : 'registered'}
      </Badge>
    ),
  },
  {header: 'Mode', cell: modeOf},
  {header: 'What it is', cell: ({description}) => description},
  {
    header: 'Commands',
    cell: ({commands}) => commands.map(({name}) => name).join(', '),
  },
];

/** The services plugged into the gateway, and those that were. */
export function ServicesPage(): ReactNode {
  const {services} = useApi();
  const mayForgetPublic = useHolds('fleet:services.public');
  const listed = useQuery({
    queryKey: ['services'],
    queryFn: () => services.list({away: true}),
    refetchInterval: REFRESH_MS,
  });
  const actions: Column<Service> = {
    header: 'Actions',
    cell: ({name, away, public: isPublic}) =>
      away &&
      (!isPublic || mayForgetPublic) && (
        <ActionButton
          label="Forget"
          of={name}
          action={() => services.forget({name})}
          confirm="For a service that will not be back: every cap of it that anyone holds is dropped."
        />
      ),
  };
  return (
    <Page title="Services">
      <Loaded asked={listed}>
        {({services: rows}) => (
          <Table
            label="Services"
            columns={[...COLUMNS, actions]}
            rows={rows}
            keyOf={service => `${modeOf(service)} ${service.name}`}
            empty="No service is registered."
          />
        )}
      </Loaded>
    </Page>
  );
}

function modeOf({public: isPublic}: Service): string {
  return isPublic ? 'public' : 'private';
}
