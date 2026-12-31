import {confirm, expect, test} from './gateway.ts';

test('a box is made, started, worked in by a terminal, stopped and removed', async ({
  admin,
}) => {
  await admin.getByRole('link', {name: 'New box'}).click();
  await admin.getByLabel('Labels').fill('who=me');
  await admin.getByLabel('Environment').fill('GREETING=hello');
  await admin.getByRole('button', {name: 'Make the box'}).click();
  const title = admin.getByRole('heading', {name: /^box-/u});
  const id = await title.innerText();
  await expect(admin.getByText('who=me')).toBeVisible();
  await expect(admin.getByText('stopped')).toBeVisible();

  await admin.getByRole('button', {name: `Start ${id}`}).click();
  await expect(admin.getByText('started', {exact: true})).toBeVisible();
  await admin.getByRole('link', {name: 'Terminal'}).click();
  const screen = admin.locator('.xterm-rows');
  await expect(screen).toContainText(/\S/u);
  await admin.keyboard.type('echo "<$GREETING>"; stty size\n');
  await expect(screen).toContainText('<hello>');
  await expect(screen).toContainText(/[1-9]\d+ [1-9]\d+/u);
  await admin.keyboard.type('exit 3\n');
  await expect(admin.getByRole('status')).toContainText('exited with 3');

  await admin.getByRole('link', {name: 'The box'}).click();
  await admin.getByRole('button', {name: `Stop ${id}`}).click();
  await expect(admin.getByText('stopped')).toBeVisible();
  await admin.getByRole('link', {name: 'Boxes'}).click();
  await confirm(admin, `Remove ${id}`);
  await expect(admin.getByText('There are no boxes.')).toBeVisible();
});

test("a box's caps are revoked and granted", async ({admin, gateway}) => {
  const {id} = await gateway.fleet.create();
  await admin.getByRole('link', {name: id}).click();
  const caps = admin.getByRole('table', {name: 'Caps'});
  await expect(caps).toContainText('tau:call');
  await admin.getByRole('button', {name: 'Revoke tau:call'}).click();
  await expect(admin.getByText('It holds none.')).toBeVisible();
  await admin.getByLabel('Cap to grant').selectOption('fleet:call');
  await admin.getByRole('button', {name: 'Grant'}).click();
  await expect(caps).toContainText('fleet:call');
});

test('a volume is made, mounted in a box made with it, and removed once the box is', async ({
  admin,
}) => {
  await admin.getByRole('link', {name: 'Volumes'}).click();
  await admin.getByLabel('Labels').fill('of=data');
  await admin.getByRole('button', {name: 'Make a volume'}).click();
  const volume = await admin.getByRole('cell', {name: /^vol-/u}).innerText();

  await admin.getByRole('link', {name: 'Boxes'}).click();
  await admin.getByRole('link', {name: 'New box'}).click();
  await admin.getByLabel('Volumes').fill(`${volume}:/data:ro`);
  await admin.getByRole('button', {name: 'Make the box'}).click();
  const box = await admin.getByRole('heading', {name: /^box-/u}).innerText();
  await expect(admin.getByText(`/data: ${volume}`)).toBeVisible();

  await admin.getByRole('link', {name: 'Volumes'}).click();
  await expect(admin.getByRole('link', {name: box})).toBeVisible();
  await admin.getByRole('link', {name: box}).click();
  await confirm(admin, `Remove ${box}`);
  await admin.getByRole('link', {name: 'Volumes'}).click();
  await confirm(admin, `Remove ${volume}`);
  await expect(admin.getByText('There are no volumes.')).toBeVisible();
});
