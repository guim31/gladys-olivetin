import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';
import { WIDGET_KEY } from '../src/hub.js';
import { argumentValuesOf } from '../src/scenes.js';
import { CONFIG, createDevices, createWorld, idsOf, sampleOliveTin } from './helpers/world.js';

const run = (world, fields) => world.fake.sceneAction('run_action', fields);
const started = (world) =>
  world.olivetin.requests
    .filter((r) => r.url.endsWith('/api/StartAction'))
    .map((r) => JSON.parse(r.body));

async function widget(world, settings = {}, language = 'en') {
  const ack = await world.fake.widgetGet(WIDGET_KEY, { settings, language });
  assert.equal(ack.success, true, JSON.stringify(ack.error));
  validateWidgetContent(ack.data.content);
  return ack.data.content;
}

test('argument values: a JSON object of plain values, nothing when empty', () => {
  assert.deepEqual(argumentValuesOf(''), {});
  assert.deepEqual(argumentValuesOf(undefined), {});
  assert.deepEqual(argumentValuesOf('{"host": "web1", "count": 2}'), { host: 'web1', count: '2' });
  for (const bad of ['host=web1', '[1]', '{"a": {"b": 1}}', 'null']) {
    assert.throws(
      () => argumentValuesOf(bad),
      (err) => /JSON/.test(err.message.en),
    );
  }
});

test('"Run an OliveTin action" waits for the end and returns the result', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  world.olivetin.outcomes.set('always_fails', {
    exitCode: 3,
    output: 'exit status 3\n\nstarting\ndisk full\n',
    durationMs: 2000,
  });
  const failed = await run(world, { device: idsOf(world, 'always_fails').device, wait: true });
  // It ran: not an error of the scene action, the scene tests `success`.
  assert.equal(failed.success, true, JSON.stringify(failed.error));
  assert.deepEqual(failed.data.outputs, {
    finished: true,
    success: false,
    status: 'Failed',
    exit_code: 3,
    duration: 2,
    output: 'starting\ndisk full',
  });
  const ok = await run(world, { device: idsOf(world, 'backup_ok').device, wait: 'true' });
  assert.equal(ok.data.outputs.success, true);
  assert.equal(ok.data.outputs.exit_code, 0);
});

test('a long execution: the scene goes on, the trigger reports the end', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  world.olivetin.outcomes.set('backup_ok', { running: true });
  const ack = await run(world, { device: idsOf(world, 'backup_ok').device, wait: false });
  assert.equal(ack.success, true, JSON.stringify(ack.error));
  assert.deepEqual(ack.data.outputs, {
    finished: false,
    success: false,
    status: 'Running',
    exit_code: -1,
    duration: 0,
    output: '',
  });
  assert.equal(world.hub.busy(), true, 'the timer reads faster');
});

test('arguments: the defaults fill the rest, unknown and missing ones are refused', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  const ping = idsOf(world, 'ping_host').device;
  const ok = await run(world, { device: ping, arguments: '{"host": "router1"}', wait: true });
  assert.equal(ok.success, true, JSON.stringify(ok.error));
  assert.deepEqual(started(world).at(-1), {
    bindingId: 'ping_host',
    arguments: [
      { name: 'host', value: 'router1' },
      { name: 'count', value: '1' },
    ],
  });
  const unknown = await run(world, { device: ping, arguments: '{"hots": "x"}' });
  assert.equal(unknown.success, false);
  assert.equal(
    unknown.error.fr,
    'Argument(s) inconnu(s) : hots. Cette action prend : host, count.',
  );
  const mode = idsOf(world, 'pick_mode').device;
  const missing = await run(world, { device: mode });
  assert.equal(missing.success, false);
  assert.match(missing.error.en, /without a value nor a default: mode/);
  const choice = await run(world, { device: mode, arguments: '{"mode": "turbo"}' });
  assert.equal(choice.success, false);
  assert.match(choice.error.de, /Auswahlmöglichkeiten.*mode/);
  const bad = await run(world, { device: ping, arguments: 'host=web1' });
  assert.equal(bad.success, false);
  assert.match(bad.error.es, /objeto JSON/);
  assert.equal(started(world).length, 1, 'nothing started for a refused argument');
});

test('OliveTin refusing to start (rate limit, ACL) is an error of the scene action', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  world.olivetin.outcomes.set('backup_ok', { refuse: 'Blocked from executing due to rate limit' });
  const ack = await run(world, { device: idsOf(world, 'backup_ok').device, wait: true });
  assert.equal(ack.success, false);
  assert.equal(
    ack.error.fr,
    "OliveTin n'a pas lancé l'action : Blocked from executing due to rate limit",
  );
});

test('nothing runs while running is not allowed, nor outside the followed actions', async (t) => {
  const world = await createWorld({ config: { ...CONFIG, allow_run: false } });
  t.after(() => world.app.stop());
  const off = await run(world, { device: idsOf(world, 'backup_ok').device });
  assert.equal(off.success, false);
  assert.match(off.error.fr, /n'a pas le droit de lancer/);
  const content = await widget(world);
  assert.ok(!content.components.some((c) => c.type === 'button' && c.action.key !== 'refresh'));
  const direct = await world.fake.widgetAction(WIDGET_KEY, 'run_1', { action: 'backup_ok' });
  assert.equal(direct.success, false);

  const listed = await createWorld({ config: { ...CONFIG, actions: 'backup_ok' } });
  t.after(() => listed.app.stop());
  const other = await run(listed, { device: idsOf(listed, 'always_fails').device });
  assert.equal(other.success, false);
  assert.equal(other.error.en, 'This device is not an action followed by the integration.');
  assert.equal(started(world).length + started(listed).length, 0);
});

test('a user OliveTin does not let run the action: refused before and by OliveTin', async (t) => {
  const olivetin = sampleOliveTin();
  olivetin.action('backup_ok').exec = false;
  const world = await createWorld({ olivetin });
  t.after(() => world.app.stop());
  const ack = await run(world, { device: idsOf(world, 'backup_ok').device });
  assert.equal(ack.success, false);
  assert.match(ack.error.en, /exec permission/);
});

test('OliveTin down: the scene action fails in red', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  world.olivetin.down = 'ECONNREFUSED';
  await world.hub.pollNow();
  const ack = await run(world, { device: idsOf(world, 'backup_ok').device });
  assert.equal(ack.success, false);
  assert.equal(ack.error.fr, 'OliveTin ne répond pas');
});

test('the widget: failing first, names of Gladys, Run buttons for what runs as it is', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  await createDevices(world);
  await world.fake.deviceUpdated({
    ...world.fake.discoveredDevices.find((d) => d.name === 'Backup ok'),
    name: 'Sauvegarde NAS',
  });
  const content = await widget(world, {}, 'fr');
  const [list, ...buttons] = content.components;
  assert.equal(list.type, 'status');
  assert.equal(list.items[0].label, 'Always fails');
  assert.match(list.items[0].value, /^En échec \(3\) · 20\/12 09:02 · 1 s$/);
  const labels = list.items.map((item) => item.label);
  assert.ok(labels.includes('Sauvegarde NAS'), labels.join());
  // pick_mode has no default: no button. ping_host has defaults: a button.
  assert.deepEqual(
    buttons.map((button) => [
      button.action.key,
      button.action.params?.action,
      button.action.confirm,
    ]),
    [
      ['run_1', 'always_fails', true],
      ['run_2', 'ping_host', true],
      ['run_3', 'backup_ok', true],
      ['refresh', undefined, undefined],
    ],
  );
  const hidden = await widget(world, { hide_buttons: true, hide_refresh: true });
  assert.deepEqual(
    hidden.components.map((c) => c.type),
    ['status'],
  );
  const chosen = await widget(world, { actions: [idsOf(world, 'ping_host').device] });
  assert.equal(chosen.components[0].items.length, 1);
});

test('the widget buttons run the action, the params are checked again', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  const ack = await world.fake.widgetAction(WIDGET_KEY, 'run_2', { action: 'backup_ok' });
  assert.equal(ack.success, true, JSON.stringify(ack.error));
  assert.equal(started(world).at(-1).bindingId, 'backup_ok');
  const unknown = await world.fake.widgetAction(WIDGET_KEY, 'run_1', { action: 'secret_op' });
  assert.equal(unknown.success, false);
  assert.match(unknown.error.fr, /pas une action suivie/);
  const refresh = await world.fake.widgetAction(WIDGET_KEY, 'refresh', {});
  assert.equal(refresh.success, true);
  world.olivetin.down = 'ECONNREFUSED';
  const down = await world.fake.widgetAction(WIDGET_KEY, 'refresh', {});
  assert.equal(down.success, false);
  const message = await widget(world);
  assert.equal(message.components[0].text, 'OliveTin does not answer');
});
