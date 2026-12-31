import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import AxeBuilder from '@axe-core/playwright';
import {expect, opened, test} from './gateway.ts';

test('every page is accessible, in light and in dark, and runs within its policy', async ({
  admin,
  browser,
  gateway,
}) => {
  const {id: volume} = await gateway.fleet.volumes.create({});
  const {id} = await gateway.fleet.create({
    labels: {who: 'me'},
    mounts: [{volume, path: '/data'}],
  });
  const troubles: string[] = [];
  admin.on('pageerror', error => troubles.push(String(error)));
  admin.on('console', message => {
    if (message.type() === 'error') troubles.push(message.text());
  });
  const signIn = await opened(browser, gateway);
  await expect(signIn.getByLabel('User')).toBeVisible();
  expect((await new AxeBuilder({page: signIn}).analyze()).violations).toEqual(
    [],
  );
  const paths = [
    'boxes',
    'boxes/new',
    `boxes/${id}`,
    'volumes',
    'agents',
    'services',
    'images',
    'models',
    'usage',
    'users',
    'users/admin',
    'account',
    'nowhere',
  ];
  for (const path of paths) {
    await admin.goto(`/ui/${path}`);
    await expect(admin.getByRole('heading', {level: 1})).toBeVisible();
    await expect(admin.getByText('Loading…')).toHaveCount(0);
    for (const colorScheme of ['light', 'dark'] as const) {
      await admin.emulateMedia({colorScheme});
      const {violations} = await new AxeBuilder({page: admin}).analyze();
      expect(violations, `${path}, ${colorScheme}`).toEqual([]);
    }
  }
  expect(troubles).toEqual([]);
});

test("a page of another port's cannot use the session, though a browser takes it for the same site", async ({
  admin,
  gateway,
}) => {
  const other = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html').end('<p>another page</p>');
  });
  await new Promise<void>(resolve => {
    other.listen(0, '127.0.0.1', resolve);
  });
  const {port} = other.address() as AddressInfo;
  await admin.goto(`http://127.0.0.1:${port}/`);
  const url = `${gateway.tcp}/fleet.gateway.v1.Users/CreateToken`;
  const answered = admin.waitForResponse(url);
  await admin.evaluate(async at => {
    const init = {method: 'POST', mode: 'no-cors', credentials: 'include'};
    await fetch(at, {...init, body: '{}'} as RequestInit).catch(() => {});
  }, url);
  const response = await answered;
  // Not 401, as without the cookie: it went along, and the gateway refused it.
  expect(response.status()).toBe(403);
  other.close();
});

test('a part of the UI that is gone, as after an upgrade, says so, and the rest goes on', async ({
  admin,
  gateway,
}) => {
  const {id} = await gateway.fleet.create();
  await admin.route('**/terminal-page*.js', route => route.abort());
  await admin.goto(`/ui/boxes/${id}/terminal`);
  await expect(
    admin.getByRole('heading', {name: 'This page could not be shown'}),
  ).toBeVisible();
  await admin.getByRole('link', {name: 'Images'}).click();
  await expect(admin.getByRole('table', {name: 'Images'})).toBeVisible();
});
