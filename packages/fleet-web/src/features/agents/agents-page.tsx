import type {Agent, Run} from '@sleepymug/tau/rpc/schema';
import {useQuery} from '@tanstack/react-query';
import type {ReactNode} from 'react';
import {Link} from 'react-router';
import {useApi} from '../../api/context.ts';
import {ActionButton} from '../../ui/action-button.tsx';
import {Loaded} from '../../ui/loaded.tsx';
import {Page, Section} from '../../ui/page.tsx';
import {type Column, Table} from '../../ui/table.tsx';
import {RunState} from './run-state.tsx';

/** How often the runs are asked for again, which end on their own. */
const REFRESH_MS = 3000;

const RUNS: ReadonlyArray<Column<Run>> = [
  {
    header: 'Run',
    cell: ({id}) => <Link to={`/runs/${encodeURIComponent(id)}`}>{id}</Link>,
  },
  {header: 'Agent', cell: ({agent}) => agent},
  {header: 'State', cell: ({state}) => <RunState of={state} />},
];

const AGENTS: ReadonlyArray<Column<Agent>> = [
  {header: 'Agent', cell: ({name}) => name},
  {header: 'What it does', cell: ({description}) => description},
  {
    header: 'Files',
    cell: ({files}) => files.map(({name}) => name).join(', '),
  },
];

/** The agents the user can call, and their runs. */
export function AgentsPage(): ReactNode {
  return (
    <Page title="Agents">
      <Section title="Runs">
        <Runs />
      </Section>
      <Section title="Agents to call">
        <Agents />
      </Section>
    </Page>
  );
}

function Runs(): ReactNode {
  const {runs} = useApi();
  const listed = useQuery({
    queryKey: ['runs'],
    queryFn: () => runs.list({}),
    refetchInterval: REFRESH_MS,
  });
  const actions: Column<Run> = {
    header: 'Actions',
    cell: ({id}) => (
      <ActionButton
        label="Release"
        of={id}
        action={() => runs.release({id})}
        confirm="The run is stopped, if it has not ended, and its result is dropped."
      />
    ),
  };
  return (
    <Loaded asked={listed}>
      {({runs: rows, missing}) => (
        <>
          <Missing of={missing} />
          <Table
            label="Runs"
            columns={[...RUNS, actions]}
            rows={rows}
            keyOf={({id}) => id}
            empty="There are no runs."
          />
        </>
      )}
    </Loaded>
  );
}

function Agents(): ReactNode {
  const {agents} = useApi();
  const listed = useQuery({
    queryKey: ['agents'],
    queryFn: () => agents.list({}),
  });
  return (
    <Loaded asked={listed}>
      {({agents: rows, missing}) => (
        <>
          <Missing of={missing} />
          <Table
            label="Agents"
            columns={AGENTS}
            rows={rows}
            keyOf={({name}) => name}
            empty="There are no agents."
          />
        </>
      )}
    </Loaded>
  );
}

/** What a list is without, as a backend that is away. */
function Missing({of}: {of: readonly string[]}): ReactNode {
  return of.map(what => (
    <p key={what} className="note">
      Not listed: {what}
    </p>
  ));
}
