import {confirm, expect, test} from './gateway.ts';
import {agentService} from './agents.ts';

test("a service's agents and runs are shown while it is there; away, it is forgotten", async ({
  admin,
  gateway,
}) => {
  const released: string[] = [];
  const service = await gateway.fleet.serve(agentService(released));
  await admin.getByRole('link', {name: 'Agents'}).click();
  const runs = admin.getByRole('table', {name: 'Runs'});
  await expect(runs).toContainText('out of ink');
  await expect(admin.getByRole('table', {name: 'Agents'})).toContainText(
    'Writes a poem.',
  );
  await runs.getByRole('link', {name: 'poets/run-1'}).click();
  await expect(admin.getByText('1 events, as poem-trace')).toBeVisible();
  await admin.getByText('{"said":"a line"}').click();
  await expect(admin.locator('pre')).toContainText('"said": "a line"');
  await admin.goBack();
  await confirm(admin, 'Release poets/run-1');
  await expect.poll(() => released).toEqual(['run-1']);

  await admin.getByRole('link', {name: 'Services'}).click();
  const row = admin.getByRole('row', {name: /^poets/u});
  await expect(row).toContainText('registered');
  service.close();
  // The page asks again every five seconds.
  await expect(row).toContainText('away', {timeout: 10_000});
  await confirm(admin, 'Forget poets');
  await expect(row).toHaveCount(0);
});
