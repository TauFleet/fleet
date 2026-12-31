import {screen, within} from '@testing-library/react';
import {expect, test} from 'vitest';
import {open} from '../../testing/render.tsx';

test('a volume is made with its labels, and removed once no box mounts it', async () => {
  const mounted = {id: 'vol-1', owner: 'ann', boxes: ['box-1']};
  let volumes: Array<{
    id: string;
    owner: string;
    boxes?: string[];
    labels?: Record<string, string>;
  }> = [mounted];
  const user = open('/volumes', {
    volumes: {
      list: () => ({volumes}),
      create: ({labels}) => {
        const made = {id: 'vol-2', owner: 'ann', labels};
        volumes = [...volumes, made];
        return made;
      },
      remove: ({volume}) => {
        volumes = volumes.filter(({id}) => id !== volume);
        return {};
      },
    },
  });
  await screen.findByRole('link', {name: 'box-1'});
  expect(screen.queryByRole('button', {name: 'Remove vol-1'})).toBeNull();

  await user.type(screen.getByLabelText(/^Labels/u), 'of=data');
  await user.click(screen.getByRole('button', {name: 'Make a volume'}));
  await screen.findByText('of=data');
  await user.click(screen.getByRole('button', {name: 'Remove vol-2'}));
  const dialog = within(screen.getByRole('dialog', {name: 'Remove vol-2'}));
  await user.click(dialog.getByRole('button', {name: 'Remove'}));
  await expect.poll(() => screen.queryByText('vol-2')).toBeNull();
  expect(volumes).toEqual([mounted]);
});
