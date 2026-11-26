/**
 * The helper's process, each box's command: it serves the box (./helper.ts)
 * until the box stops, whose SIGTERM ends what it started, then exits. The
 * gateway gives it, in its environment, the gateway's socket and the box's
 * token; outside a container, a root the box's layout is under. In the
 * compatibility check, it says what it runs as, and exits.
 * @module @sleepymug/fleet-box/helper/main
 */

import {
  boxLayout,
  GATEWAY_VARIABLE,
  HELPER_CHECK_MARK,
  HELPER_CHECK_VARIABLE,
  ROOT_VARIABLE,
  TOKEN_VARIABLE,
  type HelperCheckReport,
} from '@sleepymug/fleet-protocol/layout';
import {startHelper} from './helper.ts';

function log(message: string): void {
  process.stderr.write(`fleet-helper: ${message}\n`);
}
const gateway = process.env[GATEWAY_VARIABLE];
const token = process.env[TOKEN_VARIABLE];
if (process.env[HELPER_CHECK_VARIABLE] !== undefined) {
  const report: HelperCheckReport = {
    uid: process.getuid?.() ?? -1,
    gateway: gateway !== undefined,
    token: token !== undefined,
  };
  process.stdout.write(`${HELPER_CHECK_MARK} ${JSON.stringify(report)}\n`);
} else if (gateway === undefined || token === undefined) {
  log(
    `$${GATEWAY_VARIABLE} and $${TOKEN_VARIABLE} say which gateway to dial, and the box's token`,
  );
  process.exit(2);
} else {
  const helper = await startHelper({
    gateway,
    token,
    layout: boxLayout(process.env[ROOT_VARIABLE] ?? '/'),
    log,
  });
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      void helper.close().finally(() => {
        process.exit(0);
      });
    });
  }
}
