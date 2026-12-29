import {Code, ConnectError} from '@connectrpc/connect';
import {
  AuthMethod,
  CredentialSource,
  PromptKind,
} from '@sleepymug/fleet-protocol/gateway';
import {screen, within} from '@testing-library/react';
import {expect, test} from 'vitest';
import {open} from '../../testing/render.tsx';

const PROVIDER = {
  name: 'acme',
  title: 'Acme',
  credential: CredentialSource.NONE,
  auth: [
    {
      method: AuthMethod.OAUTH,
      name: 'Acme',
      loginLabel: 'Sign in',
      login: true,
    },
  ],
};

test('a login shows what it tells and asks, drops a question it no longer waits on, and ends', async () => {
  const answered = Promise.withResolvers<unknown>();
  const user = open('/models', {
    models: {
      list: () => ({models: []}),
      providers: () => ({providers: [PROVIDER]}),
      login: async function* () {
        yield {step: {case: 'login', value: 'login-7'}};
        yield {
          step: {
            case: 'event',
            value: {
              event: {case: 'authUrl', value: {url: 'https://acme.test/in'}},
            },
          },
        };
        yield {
          step: {
            case: 'prompt',
            value: {id: 1, kind: PromptKind.MANUAL_CODE, message: 'Paste it'},
          },
        };
        yield {
          step: {
            case: 'prompt',
            value: {
              id: 2,
              kind: PromptKind.SELECT,
              message: 'Which plan?',
              options: [
                {id: 'a', label: 'Free'},
                {id: 'b', label: 'Paid'},
              ],
            },
          },
        };
        await answered.promise;
        yield {step: {case: 'withdrawn', value: 1}};
        yield {step: {case: 'done', value: {provider: 'acme'}}};
      },
      answer: ({login, prompt, value}) => {
        answered.resolve({login, prompt, value});
        return {};
      },
    },
  });
  await user.click(await screen.findByRole('button', {name: 'Sign in: Acme'}));
  const dialog = within(screen.getByRole('dialog'));
  const link = await dialog.findByRole('link', {name: 'Sign in there'});
  expect(link.getAttribute('href')).toBe('https://acme.test/in');
  await dialog.findByLabelText('Paste it');
  const plan = await dialog.findByLabelText('Which plan?');
  await user.selectOptions(plan, 'Paid');
  const form = within(plan.closest('form') as HTMLElement);
  await user.click(form.getByRole('button', {name: 'Continue'}));

  expect((await dialog.findByRole('status')).textContent).toBe(
    'You are logged in.',
  );
  expect(dialog.queryByLabelText('Paste it')).toBeNull();
  expect(await answered.promise).toEqual({
    login: 'login-7',
    prompt: 2,
    value: 'b',
  });
});

test('a login that fails says why', async () => {
  const user = open('/models', {
    models: {
      list: () => ({models: []}),
      providers: () => ({providers: [PROVIDER]}),
      // eslint-disable-next-line require-yield
      login: async function* () {
        throw new ConnectError('the code expired', Code.Unknown);
      },
    },
  });
  await user.click(await screen.findByRole('button', {name: 'Sign in: Acme'}));
  expect((await screen.findByRole('alert')).textContent).toBe(
    'The code expired',
  );
});
