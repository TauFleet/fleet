/**
 * The UI rendered for a test, over a gateway of the test's own in memory: the
 * calls it answers are the API's, encoded as over the network, and any other
 * fails as unimplemented.
 */

import {
  Code,
  ConnectError,
  type ConnectRouter,
  createRouterTransport,
  type ServiceImpl,
} from '@connectrpc/connect';
import {
  Boxes,
  Caps,
  Images,
  Models,
  Services,
  Sessions,
  Users,
  Volumes,
} from '@sleepymug/fleet-protocol/gateway';
import {Agents, Runs} from '@sleepymug/tau/rpc/schema';
import {render} from '@testing-library/react';
import userEvent, {type UserEvent} from '@testing-library/user-event';
import {MemoryRouter} from 'react-router';
import {apiOver} from '../api/clients.ts';
import {App} from '../app/app.tsx';

/** What a test's gateway answers, a part of each of its services. */
export interface Answers {
  boxes?: Partial<ServiceImpl<typeof Boxes>>;
  caps?: Partial<ServiceImpl<typeof Caps>>;
  images?: Partial<ServiceImpl<typeof Images>>;
  models?: Partial<ServiceImpl<typeof Models>>;
  services?: Partial<ServiceImpl<typeof Services>>;
  sessions?: Partial<ServiceImpl<typeof Sessions>>;
  users?: Partial<ServiceImpl<typeof Users>>;
  volumes?: Partial<ServiceImpl<typeof Volumes>>;
  agents?: Partial<ServiceImpl<typeof Agents>>;
  runs?: Partial<ServiceImpl<typeof Runs>>;
}

/** The page at `path`, as ann sees it, holding `caps`. */
export function open(
  path: string,
  answers: Answers,
  caps: readonly string[] = [],
): UserEvent {
  const signedIn: Answers = {
    sessions: {whoAmI: () => ({user: 'ann', hasPassword: true})},
    caps: {
      list: () => ({caps: caps.map(cap => ({cap, registered: true}))}),
    },
  };
  const of = {...signedIn, ...answers};
  const gateway = createRouterTransport((router: ConnectRouter) => {
    router.service(Boxes, of.boxes ?? {});
    router.service(Caps, of.caps ?? {});
    router.service(Images, of.images ?? {});
    router.service(Models, of.models ?? {});
    router.service(Services, of.services ?? {});
    router.service(Sessions, of.sessions ?? {});
    router.service(Users, of.users ?? {});
    router.service(Volumes, of.volumes ?? {});
  });
  const tau = createRouterTransport((router: ConnectRouter) => {
    router.service(Agents, of.agents ?? {});
    router.service(Runs, of.runs ?? {});
  });
  render(
    <MemoryRouter initialEntries={[path]}>
      <App api={apiOver(gateway, tau)} />
    </MemoryRouter>,
  );
  return userEvent.setup();
}

/** What a gateway answers a call with no session. */
export function unauthenticated(): ConnectError {
  return new ConnectError('fleet: no session', Code.Unauthenticated);
}
