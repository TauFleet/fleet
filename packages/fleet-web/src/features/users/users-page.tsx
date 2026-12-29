import {timestampDate} from '@bufbuild/protobuf/wkt';
import type {User} from '@sleepymug/fleet-protocol/gateway';
import {useQuery} from '@tanstack/react-query';
import {type ReactNode, useState} from 'react';
import {Link} from 'react-router';
import {useApi} from '../../api/context.ts';
import {Form, TextField} from '../../ui/form.tsx';
import {Loaded} from '../../ui/loaded.tsx';
import {Page, Section} from '../../ui/page.tsx';
import {Secret} from '../../ui/secret.tsx';
import {type Column, Table} from '../../ui/table.tsx';
import {Time} from '../../ui/time.tsx';
import {Standing} from './standing.tsx';

/** The name of the token a user is added with, as `fleet user add` has it. */
const FIRST_TOKEN = 'first';

const COLUMNS: ReadonlyArray<Column<User>> = [
  {
    header: 'User',
    cell: ({id, removedAt}) =>
      removedAt === undefined ? <Link to={`/users/${id}`}>{id}</Link> : id,
  },
  {header: 'Standing', cell: user => <Standing of={user} />},
  {
    header: 'Added',
    cell: ({createdAt}) => <Time at={createdAt && timestampDate(createdAt)} />,
  },
];

/** The gateway's users, for its admin. */
export function UsersPage(): ReactNode {
  const {users} = useApi();
  const [added, setAdded] = useState<{id: string; token: string}>();
  const listed = useQuery({
    queryKey: ['users'],
    queryFn: () => users.list({}),
  });
  return (
    <Page title="Users">
      <Loaded asked={listed}>
        {({users: rows}) => (
          <Table
            label="Users"
            columns={COLUMNS}
            rows={rows}
            keyOf={({id}) => id}
            empty="There are no users."
          />
        )}
      </Loaded>
      <Section title="Add a user">
        {added !== undefined && (
          <Secret
            title={`Give ${added.id} its first token, to sign in with and set its password.`}
          >
            {added.token}
          </Secret>
        )}
        <Form
          submit="Add the user"
          action={async ({id = ''}) => {
            await users.add({user: id});
            const made = await users.createToken({user: id, name: FIRST_TOKEN});
            setAdded({id, token: made.token});
          }}
        >
          <TextField
            label="User"
            name="id"
            hint="Lowercase letters, digits, ., _ and -. A removed user’s is not taken again."
          />
        </Form>
      </Section>
    </Page>
  );
}
