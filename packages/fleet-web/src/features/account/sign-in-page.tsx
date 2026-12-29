import {type ReactNode, useState} from 'react';
import {useApi} from '../../api/context.ts';
import {Form, TextField} from '../../ui/form.tsx';
import {Page} from '../../ui/page.tsx';

/** Where a person signs in: with a password, or, before it has one, a token. */
export function SignInPage(): ReactNode {
  const {sessions} = useApi();
  const [withToken, setWithToken] = useState(false);
  return (
    <Page title="Sign in">
      {withToken ? (
        <Form
          key="token"
          submit="Sign in"
          action={({token = ''}) =>
            sessions.signIn({with: {case: 'token', value: token}})
          }
        >
          <TextField
            label="Token"
            name="token"
            type="password"
            hint="The one you were given, or any of yours. Set a password once you are in."
          />
        </Form>
      ) : (
        <Form
          key="password"
          submit="Sign in"
          action={({user = '', password = ''}) =>
            sessions.signIn({
              with: {case: 'password', value: {user, password}},
            })
          }
        >
          <TextField label="User" name="user" autoComplete="username" />
          <TextField
            label="Password"
            name="password"
            type="password"
            autoComplete="current-password"
          />
        </Form>
      )}
      <p>
        <button
          type="button"
          className="link"
          onClick={() => {
            setWithToken(!withToken);
          }}
        >
          {withToken
            ? 'Sign in with a password'
            : 'No password yet, or forgot it? Sign in with a token'}
        </button>
      </p>
    </Page>
  );
}
