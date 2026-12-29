import {timestampDate} from '@bufbuild/protobuf/wkt';
import type {User} from '@sleepymug/fleet-protocol/gateway';
import {useQuery} from '@tanstack/react-query';
import type {ReactNode} from 'react';
import {Link, useNavigate, useParams} from 'react-router';
import {useApi} from '../../api/context.ts';
import {ActionButton} from '../../ui/action-button.tsx';
import {Facts} from '../../ui/facts.tsx';
import {Loaded} from '../../ui/loaded.tsx';
import {Page} from '../../ui/page.tsx';
import {Time} from '../../ui/time.tsx';
import {Standing} from './standing.tsx';

/** A user, for the admin, and, below it, what `children` shows of it. */
export function UserPage({
  children,
}: {
  children: (user: User) => ReactNode;
}): ReactNode {
  const {user: id = ''} = useParams();
  const {users} = useApi();
  const listed = useQuery({
    queryKey: ['users'],
    queryFn: () => users.list({}),
  });
  const user = listed.data?.users.find(each => each.id === id);
  const isThere = user !== undefined && user.removedAt === undefined;
  return (
    <Page title={id} actions={isThere && <Actions user={user} />}>
      <Loaded asked={listed}>
        {() =>
          isThere ? (
            <>
              <UserFacts user={user} />
              {children(user)}
            </>
          ) : (
            <p className="note">
              There is no such user.{' '}
              <Link to="/users">See those there are.</Link>
            </p>
          )
        }
      </Loaded>
    </Page>
  );
}

/** What is done to a user; nothing to the admin, until another is made it. */
function Actions({user: {id, admin}}: {user: User}): ReactNode {
  const {users} = useApi();
  const navigate = useNavigate();
  if (admin) return null;
  return (
    <>
      <ActionButton
        label="Make admin"
        of={id}
        action={() => users.setAdmin({user: id})}
        confirm="There is one admin. You and your boxes lose the admin’s caps, and only the new admin can give them back."
      />
      <ActionButton
        label="Remove"
        of={id}
        action={async () => {
          await users.remove({user: id});
          await navigate('/users');
        }}
        confirm="Its tokens, caps, credentials and private services go. Its boxes must be removed first. Its id is not taken again."
      />
    </>
  );
}

function UserFacts({user}: {user: User}): ReactNode {
  const {createdAt} = user;
  return (
    <Facts
      facts={{
        Standing: <Standing of={user} />,
        Added: <Time at={createdAt && timestampDate(createdAt)} />,
      }}
    />
  );
}
