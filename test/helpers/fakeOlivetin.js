// -----------------------------------------------------------------------------
// An in-memory OliveTin, behind the `request` seam of src/olivetin/client.js:
// the Connect JSON API as OliveTin 3000.24.3 answers it (test/fixtures/olivetin
// hold the real answers this mimics: 200 with a refused execution for a run
// that cannot start, 404 `not_found` for an unknown action or execution, 403
// `permission_denied` "login is required" without a valid key when a login is
// required, a wrong key working as the guest otherwise, local dates without a
// zone, "0001-01-01 00:00:00" while running).
// -----------------------------------------------------------------------------

export const BASE = 'http://192.0.2.10:1337';
export const KEY = 'olivetin-test-key-0123456789';

const json = (status, value) => ({ status, body: JSON.stringify(value) });
const connectError = (status, code, message) => json(status, { code, message });
const pad = (n) => String(n).padStart(2, '0');

/**
 * A date as OliveTin writes it: local to its server (`offsetMs` from UTC; the
 * official image runs in UTC), no zone.
 */
export function oliveDate(time, offsetMs = 0) {
  if (time === null) {
    return '0001-01-01 00:00:00';
  }
  const d = new Date(time + offsetMs);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

let counter = 0;
const uuid = () => {
  counter += 1;
  return `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`;
};

export class FakeOliveTin {
  constructor() {
    this.actions = [];
    this.executions = []; // newest last
    this.requests = [];
    this.down = null; // an error code: every request fails
    this.status = null; // an HTTP status (with a body): every request answers it
    this.requireLogin = false;
    this.keys = new Map(); // key → { user, exec }
    // Real time of the fake (UTC epoch), and the zone of its dates.
    this.time = Date.UTC(2026, 11, 20, 9, 0, 0);
    this.offsetMs = 0;
    // What the next run of an action does: { exitCode, output, durationMs, running }.
    this.outcomes = new Map();
    // Permissions of the user (403 permission_denied, as OliveTin answers):
    // actions it may not see, actions whose logs it may not read.
    this.invisible = new Set();
    this.noLogs = new Set();
    // GetLogs pages larger than this answer more than the client accepts.
    this.maxPage = Infinity;
    // The next reads of one execution by tracking id fail (timeout).
    this.failExecutionReads = 0;
    this.request = this.request.bind(this);
  }

  addAction(id, title, { args = [], dashboard = 'Actions', hidden = false, exec = true } = {}) {
    this.actions.push({ id, title, args, dashboard, hidden, exec });
  }

  action(id) {
    return this.actions.find((action) => action.id === id);
  }

  /** An execution, as OliveTin logs it. */
  addExecution(id, { exitCode = 0, output = '', durationMs = 2000, running = false } = {}) {
    const action = this.action(id);
    this.time += 60_000;
    const started = this.time;
    const execution = {
      trackingId: uuid(),
      actionId: id,
      title: action?.title ?? id,
      user: 'guest',
      started,
      finished: running ? null : started + durationMs,
      executionStarted: exitCode !== -1337,
      executionFinished: !running,
      blocked: false,
      timedOut: exitCode === -1 && /timeout/.test(output),
      exitCode: running ? -1337 : exitCode,
      output,
      arguments: [],
    };
    this.executions.push(execution);
    return execution;
  }

  /** End a running execution. */
  finish(execution, { exitCode = 0, output = '', durationMs = 3000 } = {}) {
    execution.executionFinished = true;
    execution.finished = execution.started + durationMs;
    execution.exitCode = exitCode;
    execution.output = output;
  }

  last(id) {
    return [...this.executions].reverse().find((execution) => execution.actionId === id);
  }

  entry(execution) {
    return {
      datetimeStarted: oliveDate(execution.started, this.offsetMs),
      actionTitle: execution.title,
      output: execution.output,
      timedOut: execution.timedOut,
      exitCode: execution.exitCode,
      user: execution.user,
      userClass: '',
      actionIcon: 'hugeicons:CommandLineIcon',
      tags: [],
      executionTrackingId: execution.trackingId,
      datetimeFinished: oliveDate(execution.finished, this.offsetMs),
      executionStarted: execution.executionStarted,
      executionFinished: execution.executionFinished,
      blocked: execution.blocked,
      datetimeIndex: String(this.executions.indexOf(execution)),
      canKill: !execution.executionFinished,
      datetimeRateLimitExpires: '',
      bindingId: execution.actionId,
      queued: false,
      queuedForGroup: '',
      justification: '',
      arguments: execution.arguments,
    };
  }

  actionJson(action, user) {
    return {
      bindingId: action.id,
      title: action.title,
      icon: 'hugeicons:CommandLineIcon',
      canExec: action.exec && (user?.exec ?? true),
      arguments: action.args.map((arg) => ({
        name: arg.name,
        title: arg.title ?? arg.name,
        type: arg.type ?? '',
        defaultValue: arg.default ?? '',
        choices: (arg.choices ?? []).map((value) => ({ value, title: value })),
        description: '',
        suggestions: {},
        suggestionsBrowserKey: '',
      })),
      popupOnStart: 'nothing',
      order: 0,
      timeout: 3,
      datetimeRateLimitExpires: '',
      execOnStartup: false,
      execOnCron: [],
      execOnFileCreatedInDir: [],
      execOnFileChangedInDir: [],
      execOnCalendarFile: '',
      execOnWebhooks: [],
      justification: '',
      hasRunningInstance: false,
      hasQueuedInstance: false,
      groups: [],
    };
  }

  dashboards() {
    const titles = [];
    for (const action of this.actions) {
      if (!action.hidden && !titles.includes(action.dashboard)) {
        titles.push(action.dashboard);
      }
    }
    return titles.includes('Actions')
      ? ['Actions', ...titles.filter((t) => t !== 'Actions')]
      : titles;
  }

  /** Run an action as StartAction does: an execution, refused or not. */
  start(action, args, user) {
    this.time += 1000;
    const outcome = this.outcomes.get(action.id) ?? {};
    const execution = {
      trackingId: uuid(),
      actionId: action.id,
      title: action.title,
      user: user?.user ?? 'guest',
      started: this.time,
      finished: null,
      executionStarted: true,
      executionFinished: false,
      blocked: false,
      timedOut: false,
      exitCode: -1337,
      output: '',
      arguments: args,
    };
    const refuse = (output, blocked = false) => {
      execution.executionStarted = false;
      execution.executionFinished = true;
      execution.finished = this.time;
      execution.blocked = blocked;
      execution.output = output;
    };
    const missing = action.args.find((arg) => !args.some((given) => given.name === arg.name));
    if (!(action.exec && (user?.exec ?? true))) {
      refuse('ACL check failed. Blocked from executing.', true);
    } else if (missing) {
      refuse(`required arg not provided: ${missing.name}`);
    } else if (outcome.refuse) {
      refuse(outcome.refuse, true);
    } else if (!outcome.running) {
      execution.executionFinished = true;
      execution.finished = this.time + (outcome.durationMs ?? 1000);
      execution.exitCode = outcome.exitCode ?? 0;
      execution.output = outcome.output ?? 'done\n';
    }
    this.executions.push(execution);
    return execution;
  }

  async request(url, { method, headers = {}, body } = {}) {
    this.requests.push({ url, method, headers, body });
    if (this.down) {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: this.down } });
    }
    if (this.status) {
      return { status: this.status, body: this.statusBody ?? '' };
    }
    const { pathname } = new URL(url);
    const match = /^\/api\/(\w+)$/.exec(pathname);
    if (method !== 'POST' || !match) {
      return { status: 404, body: '' };
    }
    const auth = headers.authorization ?? '';
    const key = auth.startsWith('Bearer ') ? auth.slice(7) : null;
    const user = key && this.keys.has(key) ? this.keys.get(key) : null;
    if (this.requireLogin && !user) {
      return connectError(403, 'permission_denied', 'login is required');
    }
    const input = body ? JSON.parse(body) : {};
    const denied = () => connectError(403, 'permission_denied', 'permission denied');
    switch (match[1]) {
      case 'WhoAmI':
        return json(200, {
          authenticatedUser: user?.user ?? 'guest',
          usergroup: user ? 'automation' : 'guest',
          provider: user ? 'local' : 'system',
          acls: [],
          sessionFingerprint: '',
        });
      case 'Init':
        return json(200, { currentVersion: '3000.24.3', rootDashboards: this.dashboards() });
      case 'GetDashboard': {
        const title = input.title || 'Actions';
        const shown = this.actions.filter((a) => !a.hidden && a.dashboard === title);
        if (shown.length === 0) {
          return json(200, { title: '', dashboard: null });
        }
        return json(200, {
          title: '',
          dashboard: {
            title,
            contents: [
              {
                title,
                type: 'fieldset',
                contents: shown.map((action) => ({
                  title: action.title,
                  type: 'link',
                  contents: [],
                  action: this.actionJson(action, user),
                })),
                action: null,
              },
            ],
          },
        });
      }
      case 'GetActionBinding': {
        if (this.invisible.has(input.bindingId)) {
          return denied();
        }
        const action = this.action(input.bindingId);
        return action
          ? json(200, { action: this.actionJson(action, user), backToDashboards: [] })
          : connectError(404, 'not_found', `action with ID ${input.bindingId} not found`);
      }
      case 'GetLogs': {
        const size = input.pageSize || 10;
        if (size > this.maxPage) {
          // What readCapped throws for an answer beyond MAX_BODY_BYTES.
          throw Object.assign(new Error('Response too large'), { code: 'TOO_LARGE' });
        }
        const logs = [...this.executions]
          .filter((execution) => !this.noLogs.has(execution.actionId))
          .reverse()
          .slice(0, size);
        return json(200, {
          logs: logs.map((execution) => this.entry(execution)),
          countRemaining: String(Math.max(0, this.executions.length - size)),
          pageSize: String(size),
          totalCount: String(this.executions.length),
          startOffset: '0',
        });
      }
      case 'ExecutionStatus': {
        if (input.actionId && this.noLogs.has(input.actionId)) {
          return denied();
        }
        if (input.executionTrackingId && this.failExecutionReads > 0) {
          this.failExecutionReads -= 1;
          throw Object.assign(new Error('The operation was aborted due to timeout'), {
            name: 'TimeoutError',
          });
        }
        const execution = input.executionTrackingId
          ? this.executions.find((e) => e.trackingId === input.executionTrackingId)
          : this.last(input.actionId);
        return execution
          ? json(200, { logEntry: this.entry(execution), backToDashboards: [] })
          : connectError(
              404,
              'not_found',
              `execution not found for tracking ID ${input.executionTrackingId ?? ''} or action ID ${input.actionId ?? ''}`,
            );
      }
      case 'StartAction': {
        const action = this.action(input.bindingId);
        if (!action) {
          return connectError(404, 'not_found', `action with ID ${input.bindingId} not found`);
        }
        const execution = this.start(action, input.arguments ?? [], user);
        return json(200, { executionTrackingId: execution.trackingId });
      }
      default:
        return { status: 404, body: '' };
    }
  }
}

/**
 * The OliveTin of most tests: the actions of the real test configuration
 * (test/fixtures/olivetin), each with a past execution or none.
 */
export function sampleOliveTin() {
  const olivetin = new FakeOliveTin();
  olivetin.addAction('backup_ok', 'Backup ok', { dashboard: 'Ops' });
  olivetin.addAction('always_fails', 'Always fails');
  olivetin.addAction('ping_host', 'Ping host', {
    args: [
      { name: 'host', title: 'Host', type: 'ascii_identifier', default: 'example' },
      { name: 'count', title: 'Count', type: 'int', default: '1' },
    ],
  });
  olivetin.addAction('pick_mode', 'Pick mode', {
    args: [{ name: 'mode', choices: ['eco', 'boost'] }],
  });
  olivetin.addAction('secret_op', 'Secret op', { hidden: true });
  olivetin.addExecution('backup_ok', { output: 'backup done\n2 files\n', durationMs: 4000 });
  olivetin.addExecution('always_fails', {
    exitCode: 3,
    output: 'exit status 3\n\nstarting\ndisk full\n',
    durationMs: 1000,
  });
  return olivetin;
}
