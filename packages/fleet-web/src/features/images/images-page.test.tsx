import {create} from '@bufbuild/protobuf';
import {Code, ConnectError} from '@connectrpc/connect';
import {
  CheckImageResponseSchema,
  type CheckImageResponse,
} from '@sleepymug/fleet-protocol/gateway';
import {screen, within} from '@testing-library/react';
import {expect, test} from 'vitest';
import {open} from '../../testing/render.tsx';

test('an image that fails the check is not admitted, and what it lacks is shown', async () => {
  const report: CheckImageResponse = create(CheckImageResponseSchema, {
    requirements: [
      {name: 'sh', met: true, needs: '/bin/sh', found: '/bin/sh'},
      {name: 'node', met: false, needs: 'node 22.18 or later', found: 'none'},
    ],
  });
  const refusal = new ConnectError(
    'fleet: alpine is not compatible',
    Code.FailedPrecondition,
    undefined,
    [{desc: CheckImageResponseSchema, value: report}],
  );
  const user = open(
    '/images',
    {
      images: {
        list: () => ({images: []}),
        admit: () => {
          throw refusal;
        },
      },
    },
    ['fleet:images.admin'],
  );
  await user.type(await screen.findByLabelText('Image'), 'alpine');
  await user.type(screen.getByLabelText('Name'), 'small');
  await user.click(screen.getByRole('button', {name: 'Check and admit'}));
  const table = within(
    await screen.findByRole('table', {name: 'Compatibility check'}),
  );
  const unmet = table.getByRole('row', {name: /node/u});
  expect(unmet.textContent).toBe('nonodenode 22.18 or laternone');
  expect(screen.getByRole('alert').textContent).toBe(
    'Alpine is not compatible',
  );
});
