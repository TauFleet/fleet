import {useMutation} from '@tanstack/react-query';
import {type ReactNode, useState} from 'react';
import {useApi} from '../../api/context.ts';
import {useMe} from '../../api/me.ts';
import {Form, TextField} from '../../ui/form.tsx';
import {Page, Section} from '../../ui/page.tsx';

/** The user signed in, and, below its password, what `children` shows of it. */
export function AccountPage({
  children,
}: {
  children: (user: string) => ReactNode;
}): ReactNode {
  const {data: me} = useMe();
  if (me === undefined || me === null) return null;
  return (
    <Page title={me.user}>
      <PasswordSection user={me.user} hasPassword={me.hasPassword} />
      {children(me.user)}
    </Page>
  );
}

function PasswordSection({
  user,
  hasPassword,
}: {
  user: string;
  hasPassword: boolean;
}): ReactNode {
  const {sessions} = useApi();
  const [isSet, setIsSet] = useState(false);
  return (
    <Section title="Password">
      {!hasPassword && (
        <p className="note">
          You have no password yet. Set one to sign in with it next time.
        </p>
      )}
      <Form
        submit={hasPassword ? 'Change the password' : 'Set the password'}
        action={async ({password = '', again}) => {
          setIsSet(false);
          if (password !== again) throw new Error('The two are not the same.');
          await sessions.setPassword({password});
          setIsSet(true);
        }}
      >
        {/* For a password manager, which keeps the two together. */}
        <input
          type="hidden"
          name="username"
          autoComplete="username"
          value={user}
        />
        <TextField
          label="New password"
          name="password"
          type="password"
          autoComplete="new-password"
          hint="At least 8 characters."
        />
        <TextField
          label="Again"
          name="again"
          type="password"
          autoComplete="new-password"
        />
      </Form>
      {isSet && (
        <p className="note" role="status">
          The password is set. You are signed out everywhere else.
        </p>
      )}
    </Section>
  );
}

/** What signs out. */
export function SignOut(): ReactNode {
  const {sessions} = useApi();
  const {mutate, isPending} = useMutation({
    mutationFn: () => sessions.signOut({}),
  });
  return (
    <button
      type="button"
      className="link"
      disabled={isPending}
      onClick={() => {
        mutate();
      }}
    >
      Sign out
    </button>
  );
}
