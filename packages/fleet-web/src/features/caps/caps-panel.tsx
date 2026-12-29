import type {HeldCap} from '@sleepymug/fleet-protocol/gateway';
import {useQuery} from '@tanstack/react-query';
import type {ReactNode} from 'react';
import {useApi} from '../../api/context.ts';
import {ActionButton} from '../../ui/action-button.tsx';
import {Badge} from '../../ui/badge.tsx';
import {Loaded} from '../../ui/loaded.tsx';
import {Section} from '../../ui/page.tsx';
import {type Column, Table} from '../../ui/table.tsx';
import {GrantCap} from './grant-cap.tsx';

/** Whose caps: a user's, or a box's. */
export type Holder = {readonly user: string} | {readonly box: string};

const COLUMNS: ReadonlyArray<Column<HeldCap>> = [
  {header: 'Cap', cell: ({cap}) => <code>{cap}</code>},
  {
    header: 'What it lets its holder do',
    cell: ({description, registered}) => (
      <>
        {!registered && <Badge tone="quiet">service away</Badge>} {description}
      </>
    ),
  },
];

/**
 * The caps a user or a box holds; and, unless `isFixed`, as for the admin,
 * whose caps go with being it, where they are granted and revoked.
 */
export function CapsPanel({
  holder,
  isFixed = false,
}: {
  holder: Holder;
  isFixed?: boolean;
}): ReactNode {
  const {caps} = useApi();
  const of = messageOf(holder);
  const listed = useQuery({
    queryKey: ['caps', holder],
    queryFn: () => caps.list({holder: {of}}),
  });
  const actions: Column<HeldCap> = {
    header: 'Actions',
    cell: ({cap}) => (
      <ActionButton
        label="Revoke"
        of={cap}
        action={() => caps.revoke({holder: {of}, cap})}
      />
    ),
  };
  return (
    <Section title="Caps">
      <Loaded asked={listed}>
        {({caps: held}) => (
          <>
            <Table
              label="Caps"
              columns={isFixed ? COLUMNS : [...COLUMNS, actions]}
              rows={held}
              keyOf={({cap}) => cap}
              empty="It holds none."
            />
            {!isFixed && (
              <GrantCap
                held={held}
                isUser={'user' in holder}
                grant={cap => caps.grant({holder: {of}, cap})}
              />
            )}
          </>
        )}
      </Loaded>
    </Section>
  );
}

/** A holder as the API has it. */
function messageOf(
  holder: Holder,
): {case: 'user'; value: string} | {case: 'box'; value: string} {
  return 'user' in holder
    ? {case: 'user', value: holder.user}
    : {case: 'box', value: holder.box};
}
