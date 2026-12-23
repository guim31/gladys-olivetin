// -----------------------------------------------------------------------------
// Conformity with the Gladys core, on every device discovered from the real
// answers of OliveTin 3000.24.3 (test/fixtures/olivetin: two dashboards, nine
// actions whose last executions succeeded, failed, timed out, were refused,
// never ran, or run now), in every feature-name language.
//
// The table (test/fixtures/gladys-feature-table.json) is extracted from the
// core code: a category/type couple missing there shows as "undefined" or
// without icon in Gladys, a poll frequency outside its list is a 400 on
// discovery, a feature without min/max is a 422 on "Add to Gladys".
// Do not loosen this test to make it pass: fix the integration.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { registerHandlers } from '../src/app.js';
import { Store } from '../src/store.js';

process.env.LOG_LEVEL ??= 'silent';

const table = JSON.parse(
  await readFile(new URL('./fixtures/gladys-feature-table.json', import.meta.url), 'utf8'),
);

const fixture = (name) =>
  readFile(new URL(`./fixtures/olivetin/${name}.json`, import.meta.url), 'utf8');
const bodies = {
  init: await fixture('init'),
  whoami: await fixture('whoami-guest'),
  actions: await fixture('dashboard-default'),
  ops: await fixture('dashboard-ops'),
  logs: await fixture('logs'),
  running: await fixture('logs-running'),
  never: await fixture('status-never-run'),
};

/** The recorded answers of OliveTin, by request. */
function recorded(logs) {
  return async (url, { body }) => {
    const method = new URL(url).pathname.split('/').pop();
    const input = JSON.parse(body);
    switch (method) {
      case 'WhoAmI':
        return { status: 200, body: bodies.whoami };
      case 'Init':
        return { status: 200, body: bodies.init };
      case 'GetDashboard':
        return { status: 200, body: input.title === 'Ops' ? bodies.ops : bodies.actions };
      case 'GetLogs':
        return { status: 200, body: logs };
      default:
        // ExecutionStatus of an action absent from the page: never run.
        return { status: 404, body: bodies.never };
    }
  };
}

async function discover(language, logs) {
  const gladys = createFakeGladys({
    config: { url: 'http://192.0.2.10:1337', language },
  });
  const app = registerHandlers(gladys, {
    store: new Store(mkdtempSync(join(tmpdir(), 'gladys-olivetin-rules-'))),
    timers: false,
    request: recorded(logs),
  });
  await gladys.connect();
  await app.ready;
  // The states, too: added devices, every value checked by the fake Gladys.
  for (const device of gladys.fake.discoveredDevices) {
    await gladys.fake.deviceCreated(device);
  }
  await app.stop();
  return gladys.fake;
}

const scenarios = [
  { label: 'English names, executions over', language: 'en', logs: bodies.logs },
  { label: 'French names, an execution running', language: 'fr', logs: bodies.running },
  { label: 'German names, executions over', language: 'de', logs: bodies.logs },
  { label: 'Spanish names, an execution running', language: 'es', logs: bodies.running },
];

for (const scenario of scenarios) {
  test(`every discovered device follows the Gladys rules (${scenario.label})`, async () => {
    const fake = await discover(scenario.language, scenario.logs);
    const devices = fake.discoveredDevices;
    assert.equal(devices.length, 8, 'the eight actions of the dashboards');
    assert.ok(fake.states.length >= 16, 'states accepted by the fake Gladys');
    assert.equal(
      new Set(devices.map((device) => device.external_id)).size,
      devices.length,
      'unique device external ids',
    );

    for (const device of devices) {
      const where = device.name;

      // should_poll: true if and only if poll_frequency is provided, in ms.
      if (device.poll_frequency === undefined) {
        assert.notEqual(device.should_poll, true, `${where}: should_poll without poll_frequency`);
      } else {
        assert.equal(device.should_poll, true, `${where}: poll_frequency without should_poll`);
        assert.ok(
          table.poll_frequencies_ms.includes(device.poll_frequency),
          `${where}: poll_frequency ${device.poll_frequency} is not one of ${table.poll_frequencies_ms}`,
        );
      }

      assert.ok(device.features.length > 0, `${where}: no feature`);
      const externalIds = new Set();
      const names = new Set();
      for (const feature of device.features) {
        const at = `${where} / ${feature.name}`;
        const pair = table.pairs[`${feature.category}/${feature.type}`];
        assert.ok(pair, `${at}: ${feature.category}/${feature.type} is not a couple Gladys knows`);
        assert.ok(
          pair.label_en && pair.label_fr && pair.icon,
          `${at}: couple without label or icon`,
        );

        assert.equal(typeof feature.min, 'number', `${at}: min must be a number`);
        assert.equal(typeof feature.max, 'number', `${at}: max must be a number`);
        assert.ok(
          Number.isFinite(feature.min) && Number.isFinite(feature.max),
          `${at}: finite min/max`,
        );
        assert.ok(feature.min <= feature.max, `${at}: min > max`);
        assert.equal(typeof feature.read_only, 'boolean', `${at}: read_only must be a boolean`);
        assert.equal(
          typeof feature.has_feedback,
          'boolean',
          `${at}: has_feedback must be a boolean`,
        );
        if (feature.unit !== undefined) {
          assert.ok(table.units.includes(feature.unit), `${at}: unknown unit ${feature.unit}`);
        }

        assert.ok(!externalIds.has(feature.external_id), `${at}: duplicate external_id`);
        externalIds.add(feature.external_id);
        assert.ok(!names.has(feature.name), `${at}: duplicate feature name on the device`);
        names.add(feature.name);
      }
    }
  });
}
