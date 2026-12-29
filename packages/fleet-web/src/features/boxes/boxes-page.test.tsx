import {Code, ConnectError} from '@connectrpc/connect';
import {BoxState} from '@sleepymug/fleet-protocol/gateway';
import {screen, waitFor, within} from '@testing-library/react';
import {expect, test} from 'vitest';
import {open} from '../../testing/render.tsx';

const MINE = {id: 'box-1', owner: 'ann', state: BoxState.STARTED};
const BOBS = {id: 'box-2', owner: 'bob', state: BoxState.STARTED};

test("who may see every user's boxes stops and removes another's, and is not led into it", async () => {
  const user = open(
    '/boxes',
    {boxes: {list: ({all}) => ({boxes: all ? [MINE, BOBS] : [MINE]})}},
    ['fleet:boxes.admin'],
  );
  await screen.findByRole('link', {name: 'box-1'});
  expect(screen.queryByText('box-2')).toBeNull();

  await user.click(await screen.findByLabelText('Every user’s'));
  const row = (await screen.findByText('box-2')).closest('tr');
  const bobs = within(row as HTMLElement);
  expect(bobs.getByText('bob')).toBeTruthy();
  expect(bobs.queryByRole('link')).toBeNull();
  expect(
    bobs.getAllByRole('button').map(({textContent}) => textContent),
  ).toEqual(['Stop', 'Remove']);
});

test('a box is removed once that is confirmed, and why it is not is said', async () => {
  let boxes = [MINE];
  let isBusy = true;
  const user = open('/boxes', {
    boxes: {
      list: () => ({boxes}),
      remove: () => {
        if (isBusy) throw new ConnectError('fleet: it is busy', Code.Aborted);
        boxes = [];
        return {};
      },
    },
  });
  await user.click(await screen.findByRole('button', {name: 'Remove box-1'}));
  const dialog = within(screen.getByRole('dialog', {name: 'Remove box-1'}));
  expect(boxes).toEqual([MINE]);
  await user.click(dialog.getByRole('button', {name: 'Remove'}));
  expect((await dialog.findByRole('alert')).textContent).toBe('It is busy');

  isBusy = false;
  await user.click(dialog.getByRole('button', {name: 'Remove'}));
  await screen.findByText('There are no boxes.');
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
