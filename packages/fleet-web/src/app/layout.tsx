import type {ReactNode} from 'react';
import {NavLink, Outlet, useLocation} from 'react-router';
import {useHolds, useUser} from '../api/me.ts';
import {SignOut} from '../features/account/account-page.tsx';
import {ErrorBoundary} from '../ui/error-boundary.tsx';

/** What is on every page: where to go, and who is signed in. */
export function Layout(): ReactNode {
  const user = useUser();
  const {pathname} = useLocation();
  const managesUsers = useHolds('fleet:users.admin');
  return (
    <>
      <nav aria-label="Pages">
        <strong>fleet</strong>
        <NavLink to="/boxes">Boxes</NavLink>
        <NavLink to="/volumes">Volumes</NavLink>
        <NavLink to="/agents">Agents</NavLink>
        <NavLink to="/services">Services</NavLink>
        <NavLink to="/images">Images</NavLink>
        <NavLink to="/models">Models</NavLink>
        <NavLink to="/usage">Usage</NavLink>
        {managesUsers && <NavLink to="/users">Users</NavLink>}
        <span className="who">
          <NavLink to="/account">{user}</NavLink>
          <SignOut />
        </span>
      </nav>
      {/* Another page is not the one that failed. */}
      <ErrorBoundary key={pathname}>
        <Outlet />
      </ErrorBoundary>
    </>
  );
}
