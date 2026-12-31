/** Who is signed in, and what it holds, which says what the UI shows it. */

import {Code, ConnectError} from '@connectrpc/connect';
import type {WhoAmIResponse} from '@sleepymug/fleet-protocol/gateway';
import {
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import type {Api} from './clients.ts';
import {useApi} from './context.ts';

/** The key of who is signed in. */
export const ME = ['me'] as const;

/** The gateway's own caps, those the UI shows more for. */
export type OwnCap =
  | 'fleet:boxes.admin'
  | 'fleet:credentials.public'
  | 'fleet:images.admin'
  | 'fleet:services.public'
  | 'fleet:users.admin'
  | 'fleet:volumes.admin';

/** Who is signed in; null for no one. */
export function useMe(): UseQueryResult<WhoAmIResponse | null> {
  const {sessions} = useApi();
  const client = useQueryClient();
  return useQuery({
    queryKey: ME,
    queryFn: async () => {
      const me = await whoAmI(sessions);
      const before = client.getQueryData<WhoAmIResponse | null>(ME);
      // What one user was shown is not the next one's.
      if (before?.user !== me?.user) {
        client.removeQueries({predicate: ({queryKey: [of]}) => of !== ME[0]});
      }
      return me;
    },
  });
}

async function whoAmI(
  sessions: Api['sessions'],
): Promise<WhoAmIResponse | null> {
  try {
    return await sessions.whoAmI({});
  } catch (error) {
    const {code} = ConnectError.from(error);
    if (code === Code.Unauthenticated) return null;
    throw error;
  }
}

/** The id of the user signed in, for what is shown to one alone. */
export function useUser(): string {
  return useMe().data?.user ?? '';
}

/** Whether the user signed in holds `cap`; not, until that is known. */
export function useHolds(cap: OwnCap): boolean {
  const {caps} = useApi();
  const {data} = useQuery({
    queryKey: ['caps', 'mine'],
    queryFn: () => caps.list({}),
  });
  return data?.caps.some(held => held.cap === cap) ?? false;
}
