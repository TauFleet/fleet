/** A login to a provider, which the gateway runs, as it goes. */

import type {
  AuthEvent,
  AuthMethod,
  AuthPrompt,
  LoginResponse,
} from '@sleepymug/fleet-protocol/gateway';
import {useQueryClient} from '@tanstack/react-query';
import {useEffect, useState} from 'react';
import {useApi} from '../../api/context.ts';

/** What to log in to. */
export interface LoginAsked {
  readonly provider: string;
  readonly method: AuthMethod;
  readonly public: boolean;
}

/** How far a login is. */
export interface LoginState {
  /** Its id, which its answers name. */
  readonly id: string;
  /** What it told. */
  readonly events: readonly AuthEvent[];
  /** What it asks and has no answer to. */
  readonly prompts: readonly AuthPrompt[];
  readonly isDone: boolean;
  readonly error: unknown;
}

const BEGUN: LoginState = {
  id: '',
  events: [],
  prompts: [],
  isDone: false,
  error: null,
};

/** A login after its next step. */
export function after(
  state: LoginState,
  step: LoginResponse['step'],
): LoginState {
  switch (step.case) {
    case 'login':
      return {...state, id: step.value};
    case 'event':
      return {...state, events: [...state.events, step.value]};
    case 'prompt':
      return {...state, prompts: [...state.prompts, step.value]};
    case 'withdrawn':
      return without(state, step.value);
    case 'done':
      return {...state, prompts: [], isDone: true};
    default:
      return state;
  }
}

/** A login that no longer waits for an answer to `prompt`. */
function without(state: LoginState, prompt: number): LoginState {
  const prompts = state.prompts.filter(({id}) => id !== prompt);
  return {...state, prompts};
}

/** Log in, for as long as whoever renders this is there. */
export function useLogin({provider, method, public: isPublic}: LoginAsked): {
  state: LoginState;
  answer: (prompt: number, value: string) => Promise<void>;
} {
  const {models} = useApi();
  const client = useQueryClient();
  const [state, setState] = useState(BEGUN);
  useEffect(() => {
    const call = new AbortController();
    const {signal} = call;
    const run = async (): Promise<void> => {
      const request = {provider, method, public: isPublic};
      try {
        for await (const {step} of models.login(request, {signal})) {
          setState(before => after(before, step));
        }
        await client.invalidateQueries();
      } catch (error) {
        if (!signal.aborted) setState(before => ({...before, error}));
      }
    };
    setState(BEGUN);
    void run();
    return () => {
      call.abort();
    };
  }, [models, client, provider, method, isPublic]);
  const answer = async (prompt: number, value: string): Promise<void> => {
    await models.answer({login: state.id, prompt, value});
    setState(before => without(before, prompt));
  };
  return {state, answer};
}
