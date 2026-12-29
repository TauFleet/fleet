import {Fragment, type ReactNode} from 'react';
import {useMe} from '../api/me.ts';
import {SignInPage} from '../features/account/sign-in-page.tsx';
import {Loaded} from '../ui/loaded.tsx';

/**
 * The UI for who is signed in, and where to sign in for anyone else. Another
 * user, as one that signed in from another tab, is given a UI of its own.
 */
export function Gate({children}: {children: ReactNode}): ReactNode {
  const me = useMe();
  return (
    <Loaded asked={me}>
      {who =>
        who === null ? (
          <SignInPage />
        ) : (
          <Fragment key={who.user}>{children}</Fragment>
        )
      }
    </Loaded>
  );
}
