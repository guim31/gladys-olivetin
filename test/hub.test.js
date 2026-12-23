import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { TRIGGERS } from '../src/hub.js';
import { CONFIG, KEY, createDevices, createWorld, idsOf, sampleOliveTin } from './helpers/world.js';

const events = (world, key) => world.fake.sceneEvents.filter((event) => event.key === key);
const methods = (world) => world.olivetin.requests.map((r) => new URL(r.url).pathname.slice(5));

async function captureLogs(t, level, fn) {
  const lines = [];
  const write = (chunk) => {
    lines.push(...String(chunk).split('\n').filter(Boolean));
    return true;
  };
  const before = process.env.LOG_LEVEL;
  process.env.LOG_LEVEL = level;
  const stdout = t.mock.method(process.stdout, 'write', write);
  const stderr = t.mock.method(process.stderr, 'write', write);
  try {
    await fn();
  } finally {
    stdout.mock.restore();
    stderr.mock.restore();
    process.env.LOG_LEVEL = before;
  }
  return lines;
}

test('one device per action of the dashboards, hidden ones aside, nothing polled by Gladys', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  const devices = world.fake.discoveredDevices;
  assert.deepEqual(
    devices.map((device) => device.name),
    ['Always fails', 'Ping host', 'Pick mode', 'Backup ok'],
  );
  assert.ok(devices.every((device) => device.should_poll === false));
  assert.equal(devices[0].external_id, idsOf(world, 'always_fails').device);
  assert.deepEqual(devices[0].params, [{ name: 'ACTION_ID', value: 'always_fails' }]);
  // No command: a shell command is never a switch.
  assert.ok(devices.every((device) => device.features.every((f) => f.read_only === true)));
  assert.equal(world.fake.connectionStatus.connected, true);
});

test('the states of an added device: status, success, running, exit code, last run, duration', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  await createDevices(world);
  const ok = idsOf(world, 'backup_ok');
  const failed = idsOf(world, 'always_fails');
  const never = idsOf(world, 'ping_host');
  assert.equal(world.fake.lastState(ok.feature('status')), 'Succeeded');
  assert.equal(world.fake.lastState(ok.feature('succeeded')), 1);
  assert.equal(world.fake.lastState(ok.feature('running')), 0);
  assert.equal(world.fake.lastState(ok.feature('exit_code')), '0');
  assert.equal(world.fake.lastState(ok.feature('duration')), 4);
  assert.equal(world.fake.lastState(ok.feature('last_run')), '20/12, 09:01');
  assert.equal(world.fake.lastState(failed.feature('status')), 'Failed');
  assert.equal(world.fake.lastState(failed.feature('succeeded')), 0);
  assert.equal(world.fake.lastState(failed.feature('exit_code')), '3');
  assert.equal(world.fake.lastState(never.feature('status')), 'Never run');
  assert.equal(world.fake.lastState(never.feature('succeeded')), undefined);
});

test('the feature names follow the language of the configuration', async (t) => {
  const world = await createWorld({ config: { ...CONFIG, language: 'fr' } });
  t.after(() => world.app.stop());
  const names = world.fake.discoveredDevices[0].features.map((feature) => feature.name);
  assert.deepEqual(names, [
    'Dernière exécution',
    'Dernière exécution réussie',
    'En cours',
    'Code retour',
    'Dernier lancement',
    'Durée de la dernière exécution',
  ]);
  await createDevices(world);
  assert.equal(world.fake.lastState(idsOf(world, 'always_fails').feature('status')), 'En échec');
});

test('a list of ids follows those actions only, hidden ones too, and reports the missing', async (t) => {
  const world = await createWorld({ config: { ...CONFIG, actions: 'secret_op, nope, $$' } });
  t.after(() => world.app.stop());
  assert.deepEqual(
    world.fake.discoveredDevices.map((device) => device.name),
    ['Secret op'],
  );
  assert.ok(!methods(world).includes('GetDashboard'), 'no dashboard read for a list');
  const ack = await world.fake.action('test_connection', {});
  assert.equal(ack.success, true, JSON.stringify(ack.error));
  const report = ack.data?.message ?? ack.data;
  const en = typeof report === 'string' ? report : report.en;
  assert.match(en, /^Connected \(192\.0\.2\.10:1337\) as guest/);
  assert.match(en, /backup_ok: Backup ok/);
  assert.match(en, /Listed but not found or not visible: nope/);
  assert.match(en, /Not understood in the list: \$\$/);
});

test('the end of an execution fires its trigger once, with its output, never on the first read', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  assert.equal(world.fake.sceneEvents.length, 0, 'the past is not announced');
  world.olivetin.addExecution('backup_ok', { output: 'backup done\n', durationMs: 12_000 });
  world.olivetin.addExecution('always_fails', {
    exitCode: 3,
    output: `exit status 3\n\n${'x'.repeat(800)}\ndisk full\n`,
  });
  await world.hub.pollNow();
  await world.hub.pollNow();
  const [ok] = events(world, TRIGGERS.SUCCEEDED);
  assert.deepEqual(ok.data, {
    device: idsOf(world, 'backup_ok').device,
    action: 'Backup ok',
    status: 'Succeeded',
    exit_code: 0,
    duration: 12,
    output: 'backup done',
    user: 'guest',
  });
  const [failed] = events(world, TRIGGERS.FAILED);
  assert.equal(failed.data.exit_code, 3);
  assert.equal(failed.data.status, 'Failed');
  assert.equal(failed.data.output.length, 500);
  assert.match(failed.data.output, /^…x+\ndisk full$/);
  assert.equal(world.fake.sceneEvents.length, 2);
});

test('an execution refused or timed out is a failure; the output can be kept out', async (t) => {
  const world = await createWorld({ config: { ...CONFIG, send_output: false } });
  t.after(() => world.app.stop());
  world.olivetin.addExecution('backup_ok', {
    exitCode: -1337,
    output: 'Blocked from executing due to rate limit',
  });
  world.olivetin.addExecution('always_fails', {
    exitCode: -1,
    output: 'signal: killed\n\nOliveTin::timeout - this action timed out after 3 seconds.',
  });
  await world.hub.pollNow();
  const failed = events(world, TRIGGERS.FAILED).map((event) => event.data);
  assert.deepEqual(
    failed.map((data) => [data.action, data.status, data.exit_code, data.output]),
    [
      ['Backup ok', 'Not started', -1, ''],
      ['Always fails', 'Timed out', -1, ''],
    ],
  );
  // A refused run does not hide the result of the last one that ran.
  await createDevices(world);
  const ok = idsOf(world, 'backup_ok');
  assert.equal(world.fake.lastState(ok.feature('status')), 'Not started');
  assert.equal(world.fake.lastState(ok.feature('succeeded')), 1);
});

test('a restart neither announces an execution twice nor misses one', async (t) => {
  const first = await createWorld();
  first.olivetin.addExecution('backup_ok');
  await first.hub.pollNow();
  assert.equal(events(first, TRIGGERS.SUCCEEDED).length, 1);
  await first.app.stop();
  // Gone while the integration was stopped.
  first.olivetin.addExecution('always_fails', { exitCode: 2 });
  const second = await createWorld({ olivetin: first.olivetin, dataDir: first.dataDir });
  t.after(() => second.app.stop());
  assert.equal(events(second, TRIGGERS.SUCCEEDED).length, 0);
  assert.equal(events(second, TRIGGERS.FAILED).length, 1);
  const saved = JSON.parse(await readFile(`${first.dataDir}/olivetin-state.json`, 'utf8'));
  assert.ok(!JSON.stringify(saved).includes('disk full'), 'no output in /data');
});

test('a running execution is followed every 5 s by the container timer, without onPoll', async (t) => {
  const olivetin = sampleOliveTin();
  const running = olivetin.addExecution('backup_ok', { running: true });
  const world = await createWorld({
    olivetin,
    timers: true,
    timings: { fastMs: 20, waitStepMs: 5, commandReadMs: 50 },
  });
  t.after(() => world.app.stop());
  await createDevices(world);
  const ids = idsOf(world, 'backup_ok');
  assert.equal(world.fake.lastState(ids.feature('running')), 1);
  assert.equal(world.fake.lastState(ids.feature('status')), 'Running');
  olivetin.finish(running, { exitCode: 0, durationMs: 7000 });
  for (let i = 0; i < 100 && events(world, TRIGGERS.SUCCEEDED).length === 0; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(events(world, TRIGGERS.SUCCEEDED).length, 1);
  assert.equal(world.fake.lastState(ids.feature('running')), 0);
  assert.equal(world.fake.lastState(ids.feature('duration')), 7);
});

test('an execution pushed out of the page of logs while running is still announced', async (t) => {
  const olivetin = sampleOliveTin();
  const running = olivetin.addExecution('backup_ok', { running: true });
  const world = await createWorld({ olivetin });
  t.after(() => world.app.stop());
  for (let i = 0; i < 100; i += 1) {
    olivetin.addExecution('always_fails', { exitCode: 3 });
  }
  olivetin.finish(running, { exitCode: 0 });
  await world.hub.pollNow();
  assert.equal(events(world, TRIGGERS.SUCCEEDED).length, 1);
});

test('OliveTin asking for a login: the key is sent, a missing or wrong key is explained', async (t) => {
  const olivetin = sampleOliveTin();
  olivetin.requireLogin = true;
  olivetin.keys.set(KEY, { user: 'gladys', exec: true });
  const without = await createWorld({ olivetin });
  t.after(() => without.app.stop());
  assert.equal(without.fake.connectionStatus.connected, false);
  assert.match(without.fake.connectionStatus.message.fr, /exige une connexion/);
  assert.deepEqual(without.fake.discoveredDevices, []);

  const withKey = await createWorld({
    olivetin,
    config: { ...CONFIG, api_key: ` Bearer ${KEY} ` },
  });
  t.after(() => withKey.app.stop());
  assert.equal(withKey.fake.connectionStatus.connected, true);
  assert.equal(withKey.fake.discoveredDevices.length, 4);
  const sent = olivetin.requests.at(-1).headers.authorization;
  assert.equal(sent, `Bearer ${KEY}`);

  const open = sampleOliveTin();
  const wrong = await createWorld({ olivetin: open, config: { ...CONFIG, api_key: 'nope' } });
  t.after(() => wrong.app.stop());
  assert.equal(wrong.fake.connectionStatus.connected, false);
  assert.match(wrong.fake.connectionStatus.message.en, /API key not recognized/);
});

test('OliveTin down: unreachable badge, one log line, back when it answers', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  await createDevices(world);
  const device = idsOf(world, 'backup_ok').device;
  const lines = await captureLogs(t, 'info', async () => {
    world.olivetin.down = 'ECONNREFUSED';
    await world.hub.pollNow();
    await world.hub.pollNow();
    world.olivetin.down = null;
    await world.hub.pollNow();
  });
  assert.equal(lines.filter((line) => /ECONNREFUSED/.test(line)).length, 1);
  assert.ok(lines.some((line) => /answers again/.test(line)));
  const transports = world.fake.transports.filter((entry) => entry.device_external_id === device);
  assert.deepEqual(
    transports.map((entry) => entry.transport),
    ['local', 'unreachable', 'local'],
  );
  assert.equal(world.fake.connectionStatus.connected, true);
});

test('an address that is not OliveTin, a redirect, an address not understood', async (t) => {
  const olivetin = sampleOliveTin();
  olivetin.status = 404;
  const world = await createWorld({ olivetin });
  t.after(() => world.app.stop());
  assert.match(world.fake.connectionStatus.message.en, /no OliveTin 3k API/);
  olivetin.status = 301;
  await world.hub.pollNow();
  assert.match(world.fake.connectionStatus.message.en, /redirects/);
  const bad = await createWorld({ config: { ...CONFIG, url: 'ftp://nas' } });
  t.after(() => bad.app.stop());
  assert.match(bad.fake.connectionStatus.message.en, /Address not understood/);
});

test('"Test the connection" fails in red when OliveTin does not answer', async (t) => {
  const olivetin = sampleOliveTin();
  olivetin.down = 'EHOSTUNREACH';
  const world = await createWorld({ olivetin });
  t.after(() => world.app.stop());
  const ack = await world.fake.action('test_connection', {});
  assert.equal(ack.success, false);
  assert.equal(ack.error.fr, 'OliveTin ne répond pas');
});

test('a normal reading cycle writes nothing at the info level', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  await createDevices(world);
  const lines = await captureLogs(t, 'info', async () => {
    await world.hub.pollNow();
    await world.hub.pollNow({ catalog: true });
  });
  assert.deepEqual(lines, []);
});

test('the output never reaches the logs, the key is masked in an output', async (t) => {
  const olivetin = sampleOliveTin();
  olivetin.keys.set('super-secret-key', { user: 'gladys', exec: true });
  const world = await createWorld({ olivetin, config: { ...CONFIG, api_key: 'super-secret-key' } });
  t.after(() => world.app.stop());
  world.olivetin.addExecution('always_fails', {
    exitCode: 1,
    output: 'token super-secret-key leaked\n',
  });
  const lines = await captureLogs(t, 'debug', () => world.hub.pollNow());
  assert.ok(!lines.some((line) => /super-secret-key|leaked/.test(line)), lines.join('\n'));
  assert.equal(events(world, TRIGGERS.FAILED)[0].data.output, 'token *** leaked');
});

test('the dates of OliveTin: its zone is learnt from an execution that just started', async (t) => {
  // OliveTin in New York, Gladys in Paris: 6 hours apart.
  const olivetin = sampleOliveTin();
  olivetin.offsetMs = -5 * 3600_000;
  const world = await createWorld({ olivetin });
  t.after(() => world.app.stop());
  await createDevices(world);
  const ok = idsOf(world, 'backup_ok');
  // Not learnt yet: the date is shown as OliveTin writes it.
  assert.equal(world.fake.lastState(ok.feature('last_run')), '20/12, 04:01');
  // A new execution, seen by the next read a moment later.
  olivetin.time = world.clock.now() + 20_000;
  olivetin.addExecution('always_fails', { exitCode: 3 });
  world.clock.advance(60_000);
  await world.hub.pollNow();
  assert.equal(world.fake.lastState(ok.feature('last_run')), '20/12, 10:01');
  const saved = JSON.parse(await readFile(`${world.dataDir}/olivetin-state.json`, 'utf8'));
  assert.equal(saved.offsetMs, -5 * 3600_000);
});

test('a run started from Gladys teaches the zone too', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  await createDevices(world);
  const ack = await world.fake.sceneAction('run_action', {
    device: idsOf(world, 'backup_ok').device,
  });
  assert.equal(ack.success, true, JSON.stringify(ack.error));
  await world.hub.pollNow();
  // OliveTin in UTC: 09:02 there is 10:02 in Paris.
  assert.equal(world.fake.lastState(idsOf(world, 'backup_ok').feature('last_run')), '20/12, 10:02');
  assert.equal(
    world.fake.lastState(idsOf(world, 'always_fails').feature('last_run')),
    '20/12, 10:02',
  );
});

test('an execution still running while a newer run was refused (concurrency)', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  await createDevices(world);
  world.olivetin.addExecution('backup_ok', { running: true });
  world.olivetin.addExecution('backup_ok', {
    exitCode: -1337,
    output: 'Blocked from executing due to concurrency limit',
  });
  await world.hub.pollNow();
  const ids = idsOf(world, 'backup_ok');
  assert.equal(world.fake.lastState(ids.feature('running')), 1);
  assert.equal(world.fake.lastState(ids.feature('status')), 'Running');
  assert.equal(world.hub.busy(), true);
});

test('pages of logs too large (huge outputs): smaller reads, nothing missed', async (t) => {
  const olivetin = sampleOliveTin();
  olivetin.maxPage = 5;
  const world = await createWorld({ olivetin });
  t.after(() => world.app.stop());
  assert.equal(world.fake.connectionStatus.connected, true);
  await createDevices(world);
  assert.equal(world.fake.lastState(idsOf(world, 'always_fails').feature('exit_code')), '3');
  for (let i = 0; i < 12; i += 1) {
    olivetin.addExecution('ping_host');
  }
  olivetin.addExecution('backup_ok', { exitCode: 4 });
  await world.hub.pollNow();
  assert.equal(events(world, TRIGGERS.FAILED).length, 1, 'the end of backup_ok, out of the page');
  olivetin.maxPage = 0;
  await world.hub.pollNow();
  assert.equal(world.fake.connectionStatus.connected, true, 'one execution per action then');
});

test('an action out of reach of the user does not stop the others', async (t) => {
  const olivetin = sampleOliveTin();
  olivetin.invisible.add('secret_op');
  const listed = await createWorld({
    olivetin,
    config: { ...CONFIG, actions: 'backup_ok, secret_op' },
  });
  t.after(() => listed.app.stop());
  assert.equal(listed.fake.connectionStatus.connected, true);
  assert.deepEqual(
    listed.fake.discoveredDevices.map((device) => device.name),
    ['Backup ok'],
  );
  assert.deepEqual(listed.hub.missing, ['secret_op']);

  const noLogs = sampleOliveTin();
  noLogs.noLogs.add('ping_host');
  const world = await createWorld({ olivetin: noLogs });
  t.after(() => world.app.stop());
  assert.equal(world.fake.connectionStatus.connected, true);
  assert.equal(world.fake.discoveredDevices.length, 4);
});

test('a run started but not read back is not an error (it would be started twice)', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  world.olivetin.outcomes.set('backup_ok', { running: true });
  world.olivetin.failExecutionReads = 1;
  const ack = await world.fake.sceneAction('run_action', {
    device: idsOf(world, 'backup_ok').device,
  });
  assert.equal(ack.success, true, JSON.stringify(ack.error));
  assert.equal(ack.data.outputs.finished, false);
});

test('an execution ending writes nothing at the info level (an OliveTin cron)', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  const lines = await captureLogs(t, 'info', async () => {
    world.olivetin.addExecution('backup_ok');
    await world.hub.pollNow();
  });
  assert.equal(events(world, TRIGGERS.SUCCEEDED).length, 1);
  assert.deepEqual(lines, []);
});

test('old executions that become visible do not teach a wrong zone', async (t) => {
  const olivetin = sampleOliveTin();
  olivetin.noLogs.add('backup_ok');
  const world = await createWorld({ olivetin, config: { ...CONFIG, actions: 'always_fails' } });
  t.after(() => world.app.stop());
  world.clock.advance(2 * 3600_000);
  await world.hub.pollNow();
  // The logs of backup_ok (two hours old) become readable, a minute later:
  // within the window, but not new executions.
  olivetin.noLogs.clear();
  world.clock.advance(60_000);
  await world.hub.pollNow();
  assert.equal(world.hub.saved.offsetMs, null);
});

test('no page of logs at all (too large, or none visible) teaches nothing either', async (t) => {
  const olivetin = sampleOliveTin();
  olivetin.maxPage = 0;
  const world = await createWorld({ olivetin });
  t.after(() => world.app.stop());
  world.clock.advance(2 * 3600_000);
  await world.hub.pollNow();
  olivetin.maxPage = Infinity;
  world.clock.advance(11 * 60_000);
  await world.hub.pollNow({ catalog: true });
  world.clock.advance(60_000);
  await world.hub.pollNow();
  assert.equal(world.hub.saved.offsetMs, null);
});

test('pages too large write one warning while it lasts, and read small pages only', async (t) => {
  const olivetin = sampleOliveTin();
  olivetin.maxPage = 0;
  const world = await createWorld({ olivetin });
  t.after(() => world.app.stop());
  const lines = await captureLogs(t, 'info', async () => {
    for (let i = 0; i < 3; i += 1) {
      await world.hub.pollNow();
    }
  });
  assert.equal(lines.filter((line) => /too large/.test(line)).length, 0, 'already reported');
  const sizes = olivetin.requests
    .slice(-6)
    .filter((r) => r.url.endsWith('/api/GetLogs'))
    .map((r) => JSON.parse(r.body).pageSize);
  assert.ok(
    sizes.every((size) => size === 10),
    sizes.join(),
  );
});

test('allowing or forbidding runs refreshes the widget at once', async (t) => {
  const world = await createWorld();
  t.after(() => world.app.stop());
  const before = world.fake.widgetRefreshes.length;
  await world.fake.configUpdated({ ...CONFIG, allow_run: false });
  assert.equal(world.hub.config.allowRun, false);
  assert.ok(world.fake.widgetRefreshes.length > before);
});
