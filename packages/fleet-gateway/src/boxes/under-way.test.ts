import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {Reason, reasonOf} from '@sleepymug/fleet';
import {recordsOf} from '../test.util.ts';
import {ADMIN, TestGateway} from '../testing.ts';
import type {LocalDriver} from './local.ts';

/** A gateway for a test, closed after it. */
async function opened(t: TestContext): Promise<TestGateway> {
  const gateway = await TestGateway.open();
  t.after(() => gateway.close());
  return gateway;
}

/** An operation of a driver's, held. */
interface Held {
  /** Settles once the driver is asked for it. */
  readonly asked: Promise<void>;
  /** Let the driver go on, or, with an error, fail. */
  release(error?: Error): void;
}

/** Hold the driver at the next box it makes, or removes, once it is asked. */
function hold(driver: LocalDriver, what: 'create' | 'remove'): Held {
  const asked = Promise.withResolvers<void>();
  const released = Promise.withResolvers<Error | undefined>();
  const real = driver[what].bind(driver) as (given: unknown) => Promise<void>;
  driver[what] = async (given: unknown) => {
    driver[what] = real;
    asked.resolve();
    const error = await released.promise;
    if (error !== undefined) throw error;
    await real(given);
  };
  return {asked: asked.promise, release: released.resolve};
}

/** Whether an error says that no such box is known. */
function isNoBox(error: unknown): boolean {
  return reasonOf(error) === Reason.NO_BOX;
}

test('a gateway that closes waits for a removal under way, whose box is then forgotten', async t => {
  const gateway = await opened(t);
  const box = await gateway.fleet.create();
  const removal = hold(gateway.driver, 'remove');
  const removing = box.remove().catch(() => {});
  await removal.asked;
  const restarted = gateway.restart();
  removal.release();
  await Promise.all([removing, restarted]);
  assert.deepEqual(await recordsOf(gateway.gateway).boxes.list(), []);
});

test('a gateway that closes waits for a making under way, whose box is forgotten if it fails', async t => {
  const gateway = await opened(t);
  const container = hold(gateway.driver, 'create');
  const making = gateway.fleet.create().catch(() => {});
  await container.asked;
  const restarted = gateway.restart();
  container.release(new Error('no container'));
  await Promise.all([making, restarted]);
  assert.deepEqual(await recordsOf(gateway.gateway).boxes.list(), []);
});

test('a box removed takes along one that was being made for it', async t => {
  const gateway = await opened(t);
  const {boxes, caps} = gateway.gateway;
  const maker = await gateway.fleet.create();
  const container = hold(gateway.driver, 'create');
  const making = gateway.fleet.create({maker: maker.id});
  await container.asked;
  // The removal is under way once it is found to be its caller's to ask.
  const allowed = Promise.withResolvers<void>();
  const holds = caps.holds.bind(caps);
  caps.holds = async (...asked) => {
    const isHeld = await holds(...asked);
    allowed.resolve();
    return isHeld;
  };
  const removing = boxes.remove(maker.id, {user: ADMIN});
  await allowed.promise;
  container.release();
  const child = await making;
  await removing;
  assert.deepEqual(await recordsOf(gateway.gateway).boxes.list(), []);
  assert.equal(await gateway.driver.state(child.id), 'missing');
});

test('no box is made for one that is being removed, nor for a box made for it', async t => {
  const gateway = await opened(t);
  const box = await gateway.fleet.create();
  const child = await gateway.fleet.create({maker: box.id});
  const removal = hold(gateway.driver, 'remove');
  const removing = box.remove();
  await removal.asked;
  await assert.rejects(gateway.fleet.create({maker: box.id}), isNoBox);
  await assert.rejects(gateway.fleet.create({maker: child.id}), isNoBox);
  removal.release();
  await removing;
  assert.deepEqual(await gateway.fleet.list(), []);
});

test('a box is removed though its start waits for a helper that does not come', async t => {
  const gateway = await opened(t);
  const {driver} = gateway;
  const box = await gateway.fleet.create();
  const started = Promise.withResolvers<void>();
  driver.start = async () => {
    driver.state = async () => 'running';
    started.resolve();
  };
  const starting = assert.rejects(box.start(), isNoBox);
  await started.promise;
  await box.remove();
  await starting;
  assert.deepEqual(await gateway.fleet.list(), []);
});
