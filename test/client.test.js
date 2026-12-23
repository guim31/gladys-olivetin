// The client on the real answers of OliveTin 3000.24.3 (test/fixtures/olivetin).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  ERROR_KINDS,
  OliveTinClient,
  actionsOfDashboard,
  argumentsFor,
  durationOf,
  normalizeAction,
  normalizeExecution,
  parseDate,
  statusOf,
  truncateOutput,
} from '../src/olivetin/client.js';

const fixture = async (name) =>
  readFile(new URL(`./fixtures/olivetin/${name}.json`, import.meta.url), 'utf8');
const BASE = 'http://192.0.2.10:1337';

/** A client whose every request answers `status` / `body`, requests kept. */
function clientOf(status, body, options = {}) {
  const requests = [];
  const client = new OliveTinClient({
    url: BASE,
    ...options,
    request: async (url, init) => {
      requests.push({ url, ...init });
      return { status, body };
    },
  });
  return { client, requests };
}

test('every kind of execution of the real logs gets its status', async () => {
  const { logs } = JSON.parse(await fixture('logs'));
  const seen = logs.map(normalizeExecution).map((e) => [e.actionId, statusOf(e), e.exitCode]);
  assert.deepEqual(seen, [
    ['slow_job', 'refused', -1337], // concurrency limit
    ['slow_job', 'success', 0],
    ['pick_mode', 'refused', -1337], // required argument missing
    ['ping_host', 'refused', -1337],
    ['ping_host', 'refused', -1337],
    ['rate_limited', 'refused', -1337], // rate limit
    ['rate_limited', 'success', 0],
    ['slow_job', 'success', 0],
    ['too_slow', 'timed_out', -1],
    ['pick_mode', 'refused', -1337], // not one of the choices
    ['ping_host', 'refused', -1337], // invalid argument
    ['ping_host', 'success', 0],
    ['always_fails', 'failed', 3],
    ['backup_ok', 'success', 0],
  ]);
  const failed = normalizeExecution(logs[12]);
  assert.equal(failed.output, 'starting\ndisk full', 'the "exit status" line is dropped');
  const running = normalizeExecution(JSON.parse(await fixture('logs-running')).logs[0]);
  assert.equal(statusOf(running), 'running');
  assert.equal(running.finished, null, '"0001-01-01 00:00:00" is no date');
  assert.equal(durationOf(running), null);
  assert.equal(durationOf(normalizeExecution(logs[1])), 20);
});

test('dates are local to OliveTin, without a zone: read as naive UTC', () => {
  assert.equal(parseDate('2026-12-23 14:46:21'), Date.UTC(2026, 11, 23, 14, 46, 21));
  assert.equal(parseDate('0001-01-01 00:00:00'), null);
  assert.equal(parseDate(''), null);
  assert.equal(parseDate(undefined), null);
});

test('the actions of nested dashboards, with their arguments', async () => {
  const ops = actionsOfDashboard(JSON.parse(await fixture('dashboard-ops')).dashboard);
  assert.deepEqual(
    ops.map((action) => action.id),
    ['backup_ok', 'slow_job'],
  );
  const all = actionsOfDashboard(JSON.parse(await fixture('dashboard-default')).dashboard);
  assert.deepEqual(
    all.map((action) => action.id),
    ['always_fails', 'ping_host', 'pick_mode', 'too_slow', 'rate_limited', 'restricted'],
  );
  const ping = normalizeAction(JSON.parse(await fixture('binding-ping_host')).action);
  assert.deepEqual(ping.arguments[0], {
    name: 'host',
    title: 'Host',
    type: 'ascii_identifier',
    default: 'example',
    choices: [],
  });
  const mode = all.find((action) => action.id === 'pick_mode');
  assert.deepEqual(mode.arguments[0].choices, ['eco', 'boost']);
});

test('the arguments of a run: the defaults sent, unknown, missing and bad choices found', async () => {
  const ping = normalizeAction(JSON.parse(await fixture('binding-ping_host')).action);
  assert.deepEqual(argumentsFor(ping, { count: '3' }), {
    args: [
      { name: 'host', value: 'example' },
      { name: 'count', value: '3' },
    ],
    unknown: [],
    missing: [],
    badChoice: [],
  });
  assert.deepEqual(argumentsFor(ping, { hots: 'x' }).unknown, ['hots']);
  const mode = actionsOfDashboard(JSON.parse(await fixture('dashboard-default')).dashboard).find(
    (action) => action.id === 'pick_mode',
  );
  assert.deepEqual(argumentsFor(mode, {}).missing, ['mode']);
  assert.deepEqual(argumentsFor(mode, { mode: 'turbo' }).badChoice, ['mode']);
  assert.deepEqual(argumentsFor(mode, { mode: 'eco' }).args, [{ name: 'mode', value: 'eco' }]);
});

test('requests: POST JSON under /api, the key as a Bearer token only when set', async () => {
  const { client, requests } = clientOf(200, await fixture('start-action'), { apiKey: 'k3y' });
  const id = await client.start('backup_ok', [{ name: 'a', value: '1' }]);
  assert.match(id, /^[0-9a-f-]{36}$/);
  assert.equal(requests[0].url, `${BASE}/api/StartAction`);
  assert.equal(requests[0].method, 'POST');
  assert.equal(requests[0].headers.authorization, 'Bearer k3y');
  assert.deepEqual(JSON.parse(requests[0].body), {
    bindingId: 'backup_ok',
    arguments: [{ name: 'a', value: '1' }],
  });
  const open = clientOf(200, await fixture('whoami-guest'));
  assert.deepEqual(await open.client.whoAmI(), { user: 'guest', group: 'guest' });
  assert.equal(open.requests[0].headers.authorization, undefined);
});

test('errors by kind, from the real answers', async () => {
  const kind = async (status, body, call, options) => {
    const { client } = clientOf(status, body, options);
    try {
      await call(client);
    } catch (err) {
      return err.kind;
    }
    return 'none';
  };
  const login = await fixture('login-required');
  assert.equal(await kind(403, login, (c) => c.logs()), ERROR_KINDS.LOGIN);
  const guest = await fixture('whoami-guest');
  assert.equal(await kind(200, guest, (c) => c.whoAmI(), { apiKey: 'x' }), ERROR_KINDS.KEY_REFUSED);
  const key = await fixture('whoami-api-key');
  assert.equal(await kind(200, key, (c) => c.whoAmI(), { apiKey: 'x' }), 'none');
  const unknown = await fixture('binding-unknown');
  assert.equal(await kind(404, unknown, (c) => c.start('nope')), ERROR_KINDS.NOT_FOUND);
  const { client } = clientOf(404, unknown);
  assert.equal(await client.action('nope'), null);
  const never = await fixture('status-never-run');
  assert.equal(await clientOf(404, never).client.lastExecution('restricted'), null);
  assert.equal(await kind(404, '', (c) => c.logs()), ERROR_KINDS.NOT_OLIVETIN);
  assert.equal(await kind(200, '<!DOCTYPE html>', (c) => c.logs()), ERROR_KINDS.NOT_OLIVETIN);
  assert.equal(await kind(302, '', (c) => c.logs()), ERROR_KINDS.REDIRECT);
  assert.equal(await kind(502, 'Bad gateway', (c) => c.logs()), ERROR_KINDS.HTTP);
  const network = new OliveTinClient({
    url: BASE,
    request: async () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    },
  });
  await assert.rejects(network.logs(), { kind: ERROR_KINDS.UNREACHABLE });
});

test('the output sent to a scene is the end, 500 characters at most', () => {
  assert.equal(truncateOutput('short'), 'short');
  const long = truncateOutput(`${'a'.repeat(600)}END`);
  assert.equal(long.length, 500);
  assert.ok(long.startsWith('…') && long.endsWith('END'));
});
