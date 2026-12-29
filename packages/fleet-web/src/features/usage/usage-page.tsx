import {timestampFromDate} from '@bufbuild/protobuf/wkt';
import type {DayUsage} from '@sleepymug/fleet-protocol/gateway';
import {useQuery} from '@tanstack/react-query';
import {type ReactNode, useState} from 'react';
import {useApi} from '../../api/context.ts';
import {useHolds} from '../../api/me.ts';
import {Check} from '../../ui/check.tsx';
import {Loaded} from '../../ui/loaded.tsx';
import {Page} from '../../ui/page.tsx';
import {type Column, Table} from '../../ui/table.tsx';

const DAY_MS = 24 * 60 * 60 * 1000;
const PERIODS = [7, 30, 90];

const COUNT = new Intl.NumberFormat();
const DOLLARS = new Intl.NumberFormat(undefined, {
  style: 'currency',
  currency: 'USD',
});

/** What the models were used for: by the user, or by every user. */
export function UsagePage(): ReactNode {
  const {models} = useApi();
  const maySeeAll = useHolds('fleet:users.admin');
  const [all, setAll] = useState(false);
  const [days, setDays] = useState(30);
  const used = useQuery({
    queryKey: ['usage', {days, all}],
    queryFn: () => {
      const since = timestampFromDate(new Date(Date.now() - days * DAY_MS));
      return models.usage({since, all});
    },
  });
  return (
    <Page
      title="Usage"
      actions={
        <>
          {maySeeAll && (
            <Check label="Every user’s" checked={all} onChange={setAll} />
          )}
          <Period days={days} onChange={setDays} />
        </>
      }
    >
      <Loaded asked={used}>
        {({days: rows}) => (
          <>
            <p>
              <strong>{DOLLARS.format(costOf(rows))}</strong> at the providers’
              list prices.
            </p>
            <Table
              label="Usage"
              columns={columnsFor(all)}
              rows={rows}
              keyOf={({day, user, model}) => `${day} ${user} ${model}`}
              empty="Nothing was used."
            />
          </>
        )}
      </Loaded>
    </Page>
  );
}

/** How far back the usage goes. */
function Period({
  days,
  onChange,
}: {
  days: number;
  onChange: (days: number) => void;
}): ReactNode {
  return (
    <label>
      Last{' '}
      <select
        value={days}
        onChange={event => {
          onChange(Number(event.target.value));
        }}
      >
        {PERIODS.map(period => (
          <option key={period} value={period}>
            {period} days
          </option>
        ))}
      </select>
    </label>
  );
}

function costOf(rows: readonly DayUsage[]): number {
  return rows.reduce((total, {cost}) => total + cost, 0);
}

function columnsFor(all: boolean): Array<Column<DayUsage>> {
  const columns: Array<Column<DayUsage>> = [
    {header: 'Day (UTC)', cell: ({day}) => day},
    {header: 'Model', cell: ({model}) => model},
    numbers('Calls', ({attempts}) => attempts),
    numbers('Failed', ({failed}) => failed),
    numbers('Tokens in', ({inputTokens}) => inputTokens),
    numbers('From cache', ({cacheReadTokens}) => cacheReadTokens),
    numbers('Tokens out', ({outputTokens}) => outputTokens),
    {
      header: 'Cost',
      cell: ({cost}) => DOLLARS.format(cost),
      numeric: true,
    },
  ];
  if (all) columns.splice(1, 0, {header: 'User', cell: ({user}) => user});
  return columns;
}

/** A column of counts. */
function numbers(
  header: string,
  of: (row: DayUsage) => number | bigint,
): Column<DayUsage> {
  return {header, cell: row => COUNT.format(of(row)), numeric: true};
}
