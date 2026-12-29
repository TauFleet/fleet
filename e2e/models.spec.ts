import {ADMIN} from '@sleepymug/fleet-gateway/testing';
import {confirm, expect, test} from './gateway.ts';

test('a provider is logged in to with a key, its models then usable, and out of', async ({
  admin,
}) => {
  await admin.getByRole('link', {name: 'Models'}).click();
  await expect(admin.getByText('None: log in to a provider')).toBeVisible();
  const providers = admin.getByRole('table', {name: 'Providers'});
  const row = providers.getByRole('row', {name: /^local/u});
  await row.getByRole('button').first().click();
  const dialog = admin.getByRole('dialog');
  await dialog.getByRole('textbox').fill('sk-1');
  await dialog.getByRole('button', {name: 'Continue'}).click();
  await expect(dialog.getByRole('status')).toHaveText('You are logged in.');
  await dialog.getByRole('button', {name: 'Done'}).click();
  const models = admin.getByRole('table', {name: 'Models'});
  await expect(models).toContainText('local/m1');
  await expect(row).toContainText('yours');
  await confirm(admin, 'Log out local');
  await expect(row).toContainText('none');
});

test('what was used is summed by day, for the user, and for every user', async ({
  admin,
  gateway,
}) => {
  await gateway.client('bob');
  const {usage} = gateway.gateway.models;
  for (const [user, cost] of [
    [ADMIN, 1.25],
    [ADMIN, 0.25],
    ['bob', 2],
  ] as const) {
    usage.add({
      at: new Date().toISOString(),
      user,
      provider: 'local',
      model: 'm1',
      attempt: 1,
      ended: 'stop',
      usage: {
        input: 1000,
        output: 5,
        cacheRead: 0,
        cacheWrite: 0,
        cost: {total: cost},
      },
    });
  }
  await usage.settled();
  await admin.getByRole('link', {name: 'Usage'}).click();
  await expect(admin.locator('strong', {hasText: '$1.50'})).toBeVisible();
  await expect(admin.getByRole('row', {name: /m1/u})).toContainText('2,000');
  await admin.getByLabel('Every user’s').check();
  await expect(admin.locator('strong', {hasText: '$3.50'})).toBeVisible();
  await expect(admin.getByRole('row', {name: /bob/u})).toBeVisible();
});
