import {screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {expect, test} from 'vitest';
import {open, unauthenticated} from '../testing/render.tsx';

test('one who is not signed in signs in, and is shown the page it asked for', async () => {
  let signedIn = false;
  const user = open('/images', {
    sessions: {
      whoAmI: () => {
        if (!signedIn) throw unauthenticated();
        return {user: 'ann'};
      },
      signIn: ({with: said}) => {
        expect(said.case === 'password' && said.value).toMatchObject({
          user: 'ann',
          password: 'correct horse',
        });
        signedIn = true;
        return {user: 'ann'};
      },
    },
    images: {list: () => ({images: [{name: 'default'}]})},
  });
  await user.type(await screen.findByLabelText('User'), 'ann');
  await user.type(screen.getByLabelText('Password'), 'correct horse');
  await user.click(screen.getByRole('button', {name: 'Sign in'}));
  expect(await screen.findByRole('cell', {name: 'default'})).toBeTruthy();
});

test('one whose session ends is asked to sign in again', async () => {
  let signedIn = true;
  const user = open('/images', {
    sessions: {
      whoAmI: () => {
        if (!signedIn) throw unauthenticated();
        return {user: 'ann'};
      },
    },
    images: {list: () => ({images: []})},
    services: {
      list: () => {
        throw unauthenticated();
      },
    },
  });
  await screen.findByText('No image is admitted.');
  signedIn = false;
  await user.click(screen.getByRole('link', {name: 'Services'}));
  await screen.findByRole('heading', {name: 'Sign in'});
});

test("another user's sign-in, as from another tab, shows it nothing of the one before", async () => {
  let user = 'ann';
  open('/account', {
    sessions: {whoAmI: () => ({user, hasPassword: true})},
    users: {
      listTokens: () => ({tokens: [{name: `of ${user}`}]}),
      createToken: () => ({token: 'fleet_secret'}),
    },
  });
  await screen.findByRole('cell', {name: 'of ann'});
  await userEvent.type(screen.getByLabelText('Name'), 'laptop');
  await userEvent.click(screen.getByRole('button', {name: 'Make a token'}));
  await screen.findByText('fleet_secret');

  user = 'bob';
  // The tab is looked at again.
  window.dispatchEvent(new Event('visibilitychange'));
  await screen.findByRole('cell', {name: 'of bob'});
  expect(screen.queryByText('fleet_secret')).toBeNull();
  expect(screen.queryByRole('cell', {name: 'of ann'})).toBeNull();
});
