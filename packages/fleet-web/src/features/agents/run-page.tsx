import {toJson} from '@bufbuild/protobuf';
import {type Value, ValueSchema} from '@bufbuild/protobuf/wkt';
import {useQuery} from '@tanstack/react-query';
import type {ReactNode} from 'react';
import {useParams} from 'react-router';
import {useApi} from '../../api/context.ts';
import {Facts} from '../../ui/facts.tsx';
import {Loaded} from '../../ui/loaded.tsx';
import {Page, Section} from '../../ui/page.tsx';
import {RunState} from './run-state.tsx';

/** How often a run that has not ended is asked for again. */
const REFRESH_MS = 3000;

/** How much of an event its line shows before it is opened. */
const SUMMARY_LENGTH = 140;

/** A run, and what its agent did so far. */
export function RunPage(): ReactNode {
  const {run: id = ''} = useParams();
  const {runs} = useApi();
  const status = useQuery({
    queryKey: ['runs', id],
    queryFn: () => runs.status({id}),
    refetchInterval: REFRESH_MS,
  });
  const isRunning = status.data?.state?.state.case === 'running';
  const trace = useQuery({
    queryKey: ['runs', id, 'trace', {isRunning}],
    queryFn: () => runs.trace({id}),
    refetchInterval: isRunning && REFRESH_MS,
  });
  return (
    <Page title={id}>
      <Loaded asked={status}>
        {({state}) => <Facts facts={{State: <RunState of={state} />}} />}
      </Loaded>
      <Section title="What its agent did">
        <Loaded asked={trace}>
          {({format, events}) => (
            <>
              <p className="quiet">
                {events.length} events, as {format}
              </p>
              <ol className="events">
                {events.map((event, index) => (
                  // A trace only grows, so an event's place is its own.
                  <li key={index}>
                    <Event of={event} />
                  </li>
                ))}
              </ol>
            </>
          )}
        </Loaded>
      </Section>
    </Page>
  );
}

/** An event, which its backend alone knows the shape of, as JSON. */
function Event({of}: {of: Value}): ReactNode {
  const json = toJson(ValueSchema, of);
  return (
    <details>
      <summary>
        <code>{JSON.stringify(json).slice(0, SUMMARY_LENGTH)}</code>
      </summary>
      <pre>{JSON.stringify(json, null, 2)}</pre>
    </details>
  );
}
