import {confirm, expect, opened, PASSWORD, signedIn, test} from './gateway.ts';

test('the admin adds a user, who signs in with its first token, sets a password, and signs in with that', async ({
  admin,
  browser,
  gateway,
}) => {
  await admin.getByRole('link', {name: 'Users'}).click();
  await admin.getByLabel('User', {exact: true}).fill('bob');
  await admin.getByRole('button', {name: 'Add the user'}).click();
  const given = admin.getByRole('status');
  await expect(given).toContainText('Give bob its first token');
  const token = await given.locator('code').innerText();

  const bob = await opened(browser, gateway);
  await bob.getByRole('button', {name: /Sign in with a token/u}).click();
  await bob.getByLabel('Token').fill(token);
  await bob.getByRole('button', {name: 'Sign in', exact: true}).click();
  await expect(bob.getByRole('heading', {name: 'Boxes'})).toBeVisible();
  await expect(bob.getByRole('link', {name: 'Users'})).toHaveCount(0);

  await bob.getByRole('link', {name: 'bob'}).click();
  await expect(bob.getByText('You have no password yet')).toBeVisible();
  await bob.getByLabel('New password').fill(PASSWORD);
  await bob.getByLabel('Again').fill('something else');
  await bob.getByRole('button', {name: 'Set the password'}).click();
  await expect(bob.getByRole('alert')).toHaveText('The two are not the same.');
  await bob.getByLabel('Again').fill(PASSWORD);
  await bob.getByRole('button', {name: 'Set the password'}).click();
  await expect(bob.getByRole('status')).toContainText('The password is set');

  await bob.getByRole('button', {name: 'Sign out'}).click();
  await bob.getByLabel('User').fill('bob');
  await bob.getByLabel('Password').fill('a wrong guess');
  await bob.getByRole('button', {name: 'Sign in', exact: true}).click();
  await expect(bob.getByRole('alert')).toHaveText(
    'No user has that id and password',
  );
  await bob.getByLabel('Password').fill(PASSWORD);
  await bob.getByRole('button', {name: 'Sign in', exact: true}).click();
  await expect(bob.getByRole('link', {name: 'bob'})).toBeVisible();
});

test("the admin removes a user's box, then the user", async ({
  admin,
  gateway,
}) => {
  const bob = await gateway.client('bob');
  const {id} = await bob.create();

  await admin.goto('/ui/users/bob');
  await admin.getByRole('button', {name: 'Remove bob'}).click();
  const dialog = admin.getByRole('dialog');
  await dialog.getByRole('button', {name: 'Remove'}).click();
  await expect(dialog.getByRole('alert')).toContainText(`Bob owns ${id}`);
  await dialog.getByRole('button', {name: 'Cancel'}).click();

  await admin.getByRole('link', {name: 'Boxes'}).click();
  await expect(admin.getByText('There are no boxes.')).toBeVisible();
  await admin.getByLabel('Every user’s').check();
  await confirm(admin, `Remove ${id}`);
  await admin.goto('/ui/users/bob');
  await confirm(admin, 'Remove bob');
  const row = admin.getByRole('row', {name: /bob/u});
  await expect(row).toContainText('removed');
});

test('a cap granted to a user shows it what it may do with it', async ({
  admin,
  browser,
  gateway,
}) => {
  await gateway.client('bob');
  const bob = await signedIn(browser, gateway, 'bob');
  await bob.getByRole('link', {name: 'Images'}).click();
  await expect(bob.getByRole('table', {name: 'Images'})).toBeVisible();
  const admit = bob.getByRole('heading', {name: 'Admit an image'});
  await expect(admit).toHaveCount(0);

  await admin.goto('/ui/users/bob');
  await admin.getByLabel('Cap to grant').selectOption('fleet:images.admin');
  await admin.getByRole('button', {name: 'Grant'}).click();
  const caps = admin.getByRole('table', {name: 'Caps'});
  await expect(caps).toContainText('fleet:images.admin');
  await bob.reload();
  await expect(admit).toBeVisible();
});

test('a token is made, shown once, and removed', async ({admin}) => {
  await admin.goto('/ui/account');
  await admin.getByLabel('Name').fill('laptop');
  await admin.getByRole('button', {name: 'Make a token'}).click();
  await expect(admin.getByRole('status')).toContainText('fleet_');
  const row = admin.getByRole('row', {name: /^laptop/u});
  await expect(row).toBeVisible();
  await confirm(admin, 'Remove laptop');
  await expect(row).toHaveCount(0);
});
