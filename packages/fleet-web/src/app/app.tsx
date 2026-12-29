import {QueryClientProvider} from '@tanstack/react-query';
import {type ReactNode, useState} from 'react';
import type {Api} from '../api/clients.ts';
import {ApiContext} from '../api/context.ts';
import {newQueryClient} from '../api/query-client.ts';
import {Gate} from './gate.tsx';
import {Pages} from './pages.tsx';

/** The UI, over `api`, within a router. */
export function App({api}: {api: Api}): ReactNode {
  const [client] = useState(newQueryClient);
  return (
    <ApiContext value={api}>
      <QueryClientProvider client={client}>
        <Gate>
          <Pages />
        </Gate>
      </QueryClientProvider>
    </ApiContext>
  );
}
