import {timestampDate} from '@bufbuild/protobuf/wkt';
import type {Token} from '@sleepymug/fleet-protocol/gateway';
import {useQuery} from '@tanstack/react-query';
import {type ReactNode, useState} from 'react';
import type {Api} from '../../api/clients.ts';
import {useApi} from '../../api/context.ts';
import {ActionButton} from '../../ui/action-button.tsx';
import {Form, TextField} from '../../ui/form.tsx';
import {Loaded} from '../../ui/loaded.tsx';
import {Section} from '../../ui/page.tsx';
import {Secret} from '../../ui/secret.tsx';
import {type Column, Table} from '../../ui/table.tsx';
import {Time} from '../../ui/time.tsx';

/** The tokens of a user's, which its programs say: made, and removed. */
export function TokensPanel({user}: {user: string}): ReactNode {
  const {users} = useApi();
  const [made, setMade] = useState<{name: string; token: string}>();
  const listed = useQuery({
    queryKey: ['tokens', user],
    queryFn: () => users.listTokens({user}),
  });
  return (
    <Section title="Tokens">
      <p className="quiet">What programs say to call as the user.</p>
      <Loaded asked={listed}>
        {({tokens}) => (
          <Table
            label="Tokens"
            columns={columnsFor(user, users)}
            rows={tokens}
            keyOf={({name}) => name}
            empty="There are no tokens."
          />
        )}
      </Loaded>
      {made !== undefined && (
        <Secret title={`The token ${made.name}.`}>{made.token}</Secret>
      )}
      <Form
        submit="Make a token"
        action={async ({name = ''}) => {
          const {token} = await users.createToken({user, name});
          setMade({name, token});
        }}
      >
        <TextField
          label="Name"
          name="name"
          hint="Which program says it, such as laptop."
        />
      </Form>
    </Section>
  );
}

/** The columns of the tokens of `user`'s, removed through `users`. */
function columnsFor(
  user: string,
  users: Api['users'],
): ReadonlyArray<Column<Token>> {
  return [
    {header: 'Name', cell: ({name}) => name},
    {
      header: 'Made',
      cell: ({createdAt}) => (
        <Time at={createdAt && timestampDate(createdAt)} />
      ),
    },
    {header: 'By', cell: ({createdBy}) => createdBy},
    {
      header: 'Actions',
      cell: ({name}) => (
        <ActionButton
          label="Remove"
          of={name}
          action={() => users.removeToken({user, name})}
          confirm="Whatever says it is refused from then on, and the services served with it go."
        />
      ),
    },
  ];
}
