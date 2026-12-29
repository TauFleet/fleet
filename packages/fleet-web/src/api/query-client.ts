/**
 * How what the gateway says is kept while the UI shows it. Anything done may
 * change anything shown, as a box removed drops its caps, so once something is
 * done, everything shown is asked for again.
 */

import {Code, ConnectError} from '@connectrpc/connect';
import {MutationCache, QueryCache, QueryClient} from '@tanstack/react-query';
import {ME} from './me.ts';

/** How many times a question the gateway did not answer is asked again. */
const RETRIES = 2;

/** A client with nothing kept. */
export function newQueryClient(): QueryClient {
  // A session that ended shows in whatever is asked next.
  const onError = (error: Error): void => {
    if (codeOf(error) !== Code.Unauthenticated) return;
    void client.invalidateQueries({queryKey: ME});
  };
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({onError}),
    mutationCache: new MutationCache({
      onError,
      onSettled: async () => {
        await client.invalidateQueries();
      },
    }),
    defaultOptions: {
      queries: {
        retry: (failures, error) =>
          failures < RETRIES && codeOf(error) === Code.Unavailable,
      },
    },
  });
  return client;
}

function codeOf(error: Error): Code | undefined {
  return error instanceof ConnectError ? error.code : undefined;
}
