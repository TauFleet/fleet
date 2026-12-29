/**
 * What the browser tests share: a gateway of each test's own, served on a TCP
 * port with the web UI, its boxes folders on this machine; and people signed in
 * to it.
 */

import {test as base, type Browser, expect, type Page} from '@playwright/test';
import {ADMIN, TestGateway} from '@sleepymug/fleet-gateway/testing';

/** The password each person of a test's has. */
export const PASSWORD = 'correct horse';

/** What a test is given. */
interface Given {
  /** Its gateway, with a provider of models, `local`, with no key. */
  gateway: TestGateway;
  /** A page of the admin's, signed in, at the boxes. */
  admin: Page;
}

/** A test, with a gateway, and its admin signed in. */
export const test = base.extend<Given>({
  // Playwright reads what a fixture needs from the pattern.
  // eslint-disable-next-line no-empty-pattern
  gateway: async ({}, use) => {
    const gateway = await TestGateway.open({
      tcp: true,
      models: {
        providers: {
          local: {
            api: 'openai-completions',
            baseUrl: 'http://127.0.0.1:1/v1',
            models: [{id: 'm1'}],
          },
        },
      },
    });
    await use(gateway);
    await gateway.close();
  },
  admin: async ({gateway, browser}, use) => {
    const page = await signedIn(browser, gateway, ADMIN);
    await use(page);
    await page.context().close();
  },
});

/** A page of `user`'s, in a browser of its own, signed in by its password. */
export async function signedIn(
  browser: Browser,
  gateway: TestGateway,
  user: string,
): Promise<Page> {
  await gateway.gateway.sessions.setPassword(user, PASSWORD);
  const page = await opened(browser, gateway);
  await page.getByLabel('User').fill(user);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', {name: 'Sign in', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'Boxes'})).toBeVisible();
  return page;
}

/** The UI as it first opens, in a browser of its own. */
export async function opened(
  browser: Browser,
  gateway: TestGateway,
): Promise<Page> {
  const context = await browser.newContext({baseURL: gateway.tcp});
  const page = await context.newPage();
  await page.goto('/');
  return page;
}

/** Do what `button` does, once it has asked whether to. */
export async function confirm(page: Page, button: string): Promise<void> {
  await page.getByRole('button', {name: button, exact: true}).click();
  const [verb = ''] = button.split(' ');
  await page.getByRole('dialog').getByRole('button', {name: verb}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

export {expect} from '@playwright/test';
