import {lazy, type ReactNode, Suspense} from 'react';
import {Link, Navigate, Route, Routes} from 'react-router';
import {AccountPage} from '../features/account/account-page.tsx';
import {AgentsPage} from '../features/agents/agents-page.tsx';
import {RunPage} from '../features/agents/run-page.tsx';
import {BoxPage} from '../features/boxes/box-page.tsx';
import {BoxesPage} from '../features/boxes/boxes-page.tsx';
import {NewBoxPage} from '../features/boxes/new-box-page.tsx';
import {CapsPanel} from '../features/caps/caps-panel.tsx';
import {ImagesPage} from '../features/images/images-page.tsx';
import {ModelsPage} from '../features/models/models-page.tsx';
import {ServicesPage} from '../features/services/services-page.tsx';
import {TokensPanel} from '../features/tokens/tokens-panel.tsx';
import {UsagePage} from '../features/usage/usage-page.tsx';
import {UserPage} from '../features/users/user-page.tsx';
import {UsersPage} from '../features/users/users-page.tsx';
import {VolumesPage} from '../features/volumes/volumes-page.tsx';
import {Page} from '../ui/page.tsx';
import {Layout} from './layout.tsx';

/** Loaded as it is first opened: xterm is most of what the UI weighs. */
const TerminalPage = lazy(async () => {
  const module = await import('../features/terminal/terminal-page.tsx');
  return {default: module.TerminalPage};
});

/**
 * Which page is at which address. A page that shows what is another feature's,
 * as a box its caps, is given it here, so that no feature knows another.
 */
export function Pages(): ReactNode {
  return (
    <Suspense fallback={<p className="note">Loading…</p>}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Navigate to="/boxes" replace />} />
          <Route path="boxes" element={<BoxesPage />} />
          <Route path="boxes/new" element={<NewBoxPage />} />
          <Route
            path="boxes/:box"
            element={<BoxPage>{box => <CapsPanel holder={{box}} />}</BoxPage>}
          />
          <Route path="boxes/:box/terminal" element={<TerminalPage />} />
          <Route path="volumes" element={<VolumesPage />} />
          <Route path="agents" element={<AgentsPage />} />
          <Route path="runs/:run" element={<RunPage />} />
          <Route path="services" element={<ServicesPage />} />
          <Route path="images" element={<ImagesPage />} />
          <Route path="models" element={<ModelsPage />} />
          <Route path="usage" element={<UsagePage />} />
          <Route path="users" element={<UsersPage />} />
          <Route
            path="users/:user"
            element={
              <UserPage>
                {({id, admin}) => (
                  <>
                    <TokensPanel user={id} />
                    <CapsPanel holder={{user: id}} isFixed={admin} />
                  </>
                )}
              </UserPage>
            }
          />
          <Route
            path="account"
            element={
              <AccountPage>
                {user => (
                  <>
                    <TokensPanel user={user} />
                    <CapsPanel holder={{user}} isFixed />
                  </>
                )}
              </AccountPage>
            }
          />
          <Route path="*" element={<NothingHere />} />
        </Route>
      </Routes>
    </Suspense>
  );
}

function NothingHere(): ReactNode {
  return (
    <Page title="Nothing here">
      <p className="note">
        No page is at this address. <Link to="/boxes">Go to the boxes.</Link>
      </p>
    </Page>
  );
}
