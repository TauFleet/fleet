/** Where each part of the UI has the gateway's API from. */

import {type Context, createContext, useContext} from 'react';
import type {Api} from './clients.ts';

/** The API, given by whoever renders the UI. */
export const ApiContext: Context<Api | undefined> = createContext<
  Api | undefined
>(undefined);

/** The gateway's API. */
export function useApi(): Api {
  const api = useContext(ApiContext);
  if (api === undefined) throw new Error('rendered without the API');
  return api;
}
