// -----------------------------------------------------------------------------
// A complete test world: the SDK's fake Gladys, a fake OliveTin, a temporary
// /data and a manual clock, with the integration wired on top through
// registerHandlers. No timer runs unless asked: the tests read OliveTin with
// `world.hub.pollNow()`. (From guim31/gladys-semaphore.)
// -----------------------------------------------------------------------------

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { registerHandlers } from '../../src/app.js';
import { actionIds } from '../../src/devices.js';
import { Store } from '../../src/store.js';
import { BASE, FakeOliveTin, KEY, sampleOliveTin } from './fakeOlivetin.js';

// The integration logs every change; keep the test output readable.
process.env.LOG_LEVEL ??= 'silent';
// Gladys in Paris, the fake OliveTin in UTC (its official image): the dates
// shown must not depend on the machine running the tests.
process.env.TZ = 'Europe/Paris';

/** A manual clock, shared by the hub and the tests. */
export function createClock(start = Date.UTC(2026, 11, 20, 9, 0, 0)) {
  const clock = {
    time: start,
    now: () => clock.time,
    advance(ms) {
      clock.time += ms;
    },
  };
  return clock;
}

export const CONFIG = { url: BASE, api_key: '', actions: '', allow_run: true, language: 'en' };

export async function createWorld({
  clock = createClock(),
  olivetin = sampleOliveTin(),
  config = CONFIG,
  devices = [],
  connect = true,
  dataDir = mkdtempSync(join(tmpdir(), 'gladys-olivetin-')),
  timings = { waitStepMs: 5, commandReadMs: 50 },
  timers = false,
} = {}) {
  const gladys = createFakeGladys({ config, devices });
  const app = registerHandlers(gladys, {
    store: new Store(dataDir),
    request: olivetin.request,
    timers,
    timings,
    now: clock.now,
  });
  if (connect) {
    await gladys.connect();
    await app.ready;
  }
  return { gladys, fake: gladys.fake, olivetin, app, hub: app.hub, clock, dataDir };
}

/** External ids of the device of an action, by id. */
export const idsOf = (world, id) => actionIds(world.gladys, id);

/** Add discovered devices in Gladys, as the user would (all by default). */
export async function createDevices(world, filter = () => true) {
  for (const device of world.fake.discoveredDevices.filter(filter)) {
    await world.fake.deviceCreated(device);
  }
}

export { BASE, FakeOliveTin, KEY, sampleOliveTin };
