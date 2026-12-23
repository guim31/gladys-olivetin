import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG, normalizeConfig, parseActionIds, parseServerUrl } from '../src/config.js';

test('the address: bare host with port 1337, copied browser URLs, sub-paths', () => {
  assert.equal(parseServerUrl('192.0.2.10'), 'http://192.0.2.10:1337');
  assert.equal(parseServerUrl('192.0.2.10:8080'), 'http://192.0.2.10:8080');
  assert.equal(parseServerUrl('https://ot.example.com/dashboards/Ops'), 'https://ot.example.com');
  assert.equal(parseServerUrl('http://192.0.2.10:1337/logs'), 'http://192.0.2.10:1337');
  assert.equal(parseServerUrl('https://example.com/olivetin/api/'), 'https://example.com/olivetin');
  assert.equal(parseServerUrl('ftp://nas'), null);
  assert.equal(parseServerUrl('http://user:pass@nas'), null, 'no credentials in the address');
  assert.equal(parseServerUrl('  '), null);
});

test('the list of action ids', () => {
  assert.deepEqual(parseActionIds('backup_ok, restart-web; a.b  c/d'), {
    ids: ['backup_ok', 'restart-web', 'a.b', 'c/d'],
    invalid: [],
  });
  assert.deepEqual(parseActionIds('ok, $$, ok'), { ids: ['ok'], invalid: ['$$'] });
  assert.equal(
    parseActionIds(Array.from({ length: 60 }, (_, i) => `a${i}`).join(',')).ids.length,
    50,
  );
});

test('defaults: nothing runs, the output is sent, French names', () => {
  const config = normalizeConfig({});
  assert.equal(config.url, null);
  assert.equal(config.allowRun, false);
  assert.equal(config.sendOutput, true);
  assert.equal(config.language, 'fr');
  assert.equal(config.pollIntervalMs, 60_000);
  assert.deepEqual(config.actions, []);
  assert.equal(DEFAULT_CONFIG.allow_run, false);
  const set = normalizeConfig({ allow_run: 'true', send_output: false, api_key: 'Bearer abc \n' });
  assert.equal(set.allowRun, true);
  assert.equal(set.sendOutput, false);
  assert.equal(set.apiKey, 'abc');
});
