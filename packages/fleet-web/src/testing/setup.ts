/** What the component tests need of a browser that jsdom has not. */

import {cleanup} from '@testing-library/react';
import {afterEach} from 'vitest';

afterEach(cleanup);

// jsdom has dialogs, but opens none over the page.
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};
