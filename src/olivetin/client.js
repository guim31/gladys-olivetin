// -----------------------------------------------------------------------------
// OliveTin client: the Connect RPC API of OliveTin 3k, called as plain JSON
// (`POST <base>/api/<Method>`, lowerCamelCase field names), optionally
// authenticated by the API key of a local user (`Authorization: Bearer`).
//
//   Init                {}                       rootDashboards (titles)
//   GetDashboard        { title }                the actions shown, nested in
//                                                fieldsets
//   GetActionBinding    { bindingId }            one action, hidden ones too
//   GetLogs             { pageSize }             executions, newest first
//   ExecutionStatus     { executionTrackingId }  one execution
//                       { actionId }             the last one of an action
//   StartAction         { bindingId, arguments } → executionTrackingId
//   WhoAmI              {}                       the user the key acts as
//
// Checked on OliveTin 3000.24.3 (test/fixtures/olivetin hold its answers).
// What it taught:
// - The API does NOT apply the argument defaults: an argument left out is
//   "required arg not provided", unknown names are ignored. The client sends
//   the defaults itself (see `argumentsFor`).
// - StartAction answers 200 even when the run is refused (rate limit,
//   concurrency, ACL, invalid argument): the refusal is an execution that
//   never started (`executionStarted: false`, `exitCode: -1337`, the reason in
//   `output`).
// - A wrong API key is a guest: on an open OliveTin it works as the guest
//   (WhoAmI tells), on one that requires a login it is 403 "login is
//   required", exactly like no key at all.
// - Dates are local to the OliveTin server, without a zone
//   ("2026-12-23 14:46:21"; "0001-01-01 00:00:00" while running), and the
//   official image runs in UTC unless TZ is set (see hub.learnOffset).
// Redirects are not followed: the key would be sent to wherever the address
// points (an http:// address redirected to https:// is reported instead).
// -----------------------------------------------------------------------------

export const ERROR_KINDS = Object.freeze({
  UNREACHABLE: 'unreachable', // no answer: down, wrong address, firewall
  TIMEOUT: 'timeout', // no answer in time
  TLS: 'tls', // the certificate does not verify
  LOGIN: 'login', // OliveTin requires a login: no key, or a key it refuses
  KEY_REFUSED: 'key_refused', // a key was sent, OliveTin answers as a guest
  FORBIDDEN: 'forbidden', // the user lacks a permission
  NOT_OLIVETIN: 'not_olivetin', // something answers, not the OliveTin API
  REDIRECT: 'redirect', // the address redirects (usually HTTP to HTTPS)
  NOT_FOUND: 'not_found', // the action or the execution does not exist
  TOO_LARGE: 'too_large', // an answer beyond MAX_BODY_BYTES (huge outputs)
  HTTP: 'http', // any other HTTP error
});

export class OliveTinError extends Error {
  /**
   * @param {string} kind one of ERROR_KINDS
   * @param {string} message English, for the logs (never contains a secret)
   * @param {object} [extra] { status, reason }
   */
  constructor(kind, message, extra = {}) {
    super(message);
    this.name = 'OliveTinError';
    this.kind = kind;
    Object.assign(this, extra);
  }
}

const TLS_CODES = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_HAS_EXPIRED',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

// OliveTin keeps up to 1 MB of output per execution, and GetLogs returns it
// for every entry of the page: a page of 100 can exceed this. The hub then
// reads a smaller page, then one execution per action (see hub.fetchAll).
// Well below the 256 MB of the sandbox.
export const MAX_BODY_BYTES = 8 * 1024 * 1024;

async function readCapped(response, max) {
  const length = Number(response.headers.get('content-length') ?? 0);
  if (length > max) {
    await response.body?.cancel();
    throw Object.assign(new Error('Response too large'), { code: 'TOO_LARGE' });
  }
  if (!response.body) {
    return '';
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > max) {
      throw Object.assign(new Error('Response too large'), { code: 'TOO_LARGE' });
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * The one function that talks to the network (fetch). The client takes it as
 * a parameter: the tests replace it with an in-memory OliveTin
 * (test/helpers/fakeOlivetin.js).
 * @returns {Promise<{ status: number, body: string }>}
 */
export async function httpRequest(
  url,
  { method = 'POST', headers = {}, body, timeoutMs = 10_000, maxBytes = MAX_BODY_BYTES } = {},
) {
  const response = await fetch(url, {
    method,
    headers,
    body,
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });
  return { status: response.status, body: await readCapped(response, maxBytes) };
}

// Characters of the output kept in memory per execution: the end, where the
// errors are (what reaches a scene is shorter still, see OUTPUT_MAX).
const OUTPUT_KEEP = 4000;
// Characters of the output sent to a scene (trigger variable, action output).
export const OUTPUT_MAX = 500;

const NOT_STARTED_EXIT = -1337;

/**
 * A date of OliveTin ("2026-12-23 14:46:21"), local to the OliveTin server
 * whose zone the API does not give: read as if it were UTC ("naive" time).
 * Durations are differences of naive times; the hub turns one into a real
 * time (hub.realTime) once it knows the offset of OliveTin.
 * @returns {number|null} naive epoch ms, null for "0001-01-01 00:00:00"
 */
export function parseDate(value) {
  const match =
    typeof value === 'string' &&
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(value.trim());
  if (!match) {
    return null;
  }
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  if (year < 2000) {
    return null;
  }
  const time = Date.UTC(year, month - 1, day, hour, minute, second);
  return Number.isFinite(time) ? time : null;
}

const str = (value, max = 255) => (typeof value === 'string' ? value.slice(0, max) : '');

/** The useful end of an output, without the status line OliveTin puts first. */
export function cleanOutput(raw) {
  const text = typeof raw === 'string' ? raw : '';
  const tail = text.length > OUTPUT_KEEP ? text.slice(-OUTPUT_KEEP) : text;
  return tail.replace(/^(exit status -?\d+|signal: [\w ]+)\n\n/, '').trim();
}

/** The last `max` characters of an output, "…" when cut. */
export function truncateOutput(text, max = OUTPUT_MAX) {
  if (text.length <= max) {
    return text;
  }
  return `…${text.slice(-(max - 1)).trimStart()}`;
}

/** One execution, normalized: what the integration shows, never the arguments. */
export function normalizeExecution(raw) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const trackingId = str(raw.executionTrackingId, 64);
  const actionId = str(raw.bindingId, 300);
  if (!trackingId || !actionId) {
    return null;
  }
  const exitCode = Number.isInteger(raw.exitCode) ? raw.exitCode : NOT_STARTED_EXIT;
  return {
    trackingId,
    actionId,
    title: str(raw.actionTitle) || actionId,
    user: str(raw.user, 64),
    started: parseDate(raw.datetimeStarted),
    finished: raw.executionFinished === true ? parseDate(raw.datetimeFinished) : null,
    executionStarted: raw.executionStarted === true,
    executionFinished: raw.executionFinished === true,
    queued: raw.queued === true,
    blocked: raw.blocked === true,
    timedOut: raw.timedOut === true,
    exitCode,
    // OliveTin's monotonic log counter (a string in JSON): tells a new entry.
    index: Number.isSafeInteger(Number(raw.datetimeIndex)) ? Number(raw.datetimeIndex) : -1,
    output: cleanOutput(raw.output),
  };
}

/**
 * The status of an execution: queued, running, refused (never started: rate
 * limit, concurrency, permission, invalid argument), timed_out, success,
 * failed.
 */
export function statusOf(execution) {
  if (!execution) {
    return 'never';
  }
  if (!execution.executionFinished) {
    return execution.queued || !execution.executionStarted ? 'queued' : 'running';
  }
  if (!execution.executionStarted) {
    return 'refused';
  }
  if (execution.timedOut) {
    return 'timed_out';
  }
  return execution.exitCode === 0 ? 'success' : 'failed';
}

export const isActive = (execution) =>
  Boolean(execution) && ['queued', 'running'].includes(statusOf(execution));

/** Duration of a finished execution in seconds, null when unknown. */
export function durationOf(execution) {
  if (!execution?.executionFinished || !execution.executionStarted) {
    return null;
  }
  if (execution.started === null || execution.finished === null) {
    return null;
  }
  const seconds = (execution.finished - execution.started) / 1000;
  return seconds >= 0 ? seconds : null;
}

/** One action (a button of OliveTin), normalized. */
export function normalizeAction(raw) {
  const id = str(raw?.bindingId, 300);
  if (!id) {
    return null;
  }
  const args = Array.isArray(raw.arguments) ? raw.arguments : [];
  return {
    id,
    title: str(raw.title).trim() || id,
    canExec: raw.canExec === true,
    timeout: Number.isInteger(raw.timeout) && raw.timeout > 0 ? raw.timeout : null,
    arguments: args
      .filter((arg) => typeof arg?.name === 'string' && arg.name)
      .map((arg) => ({
        name: arg.name.slice(0, 64),
        title: str(arg.title, 64) || arg.name.slice(0, 64),
        type: str(arg.type, 64),
        default: typeof arg.defaultValue === 'string' ? arg.defaultValue : '',
        choices: (Array.isArray(arg.choices) ? arg.choices : [])
          .map((choice) => (typeof choice?.value === 'string' ? choice.value : null))
          .filter((value) => value !== null),
      })),
  };
}

/** Every action of a dashboard, in its order, nested fieldsets included. */
export function actionsOfDashboard(dashboard) {
  const found = [];
  const walk = (components, depth) => {
    if (!Array.isArray(components) || depth > 8) {
      return;
    }
    for (const component of components) {
      const action = component?.action ? normalizeAction(component.action) : null;
      if (action) {
        found.push(action);
      }
      walk(component?.contents, depth + 1);
    }
  };
  walk(dashboard?.contents, 0);
  return found;
}

/**
 * Argument types whose empty value OliveTin accepts: an action whose
 * arguments are all optional or have a default can run without any.
 */
const EMPTY_OK_TYPES = new Set(['', 'raw_string_multiline', 'very_dangerous_raw_string']);

/**
 * The arguments sent for a run: the defaults of the action, overridden by the
 * values given. Never a name the action does not declare.
 * @param {object} action normalized
 * @param {Record<string, string>} values
 * @returns {{ args: {name: string, value: string}[], unknown: string[], missing: string[], badChoice: string[] }}
 */
export function argumentsFor(action, values = {}) {
  const names = new Set(action.arguments.map((arg) => arg.name));
  const unknown = Object.keys(values).filter((name) => !names.has(name));
  const missing = [];
  const badChoice = [];
  const args = [];
  for (const arg of action.arguments) {
    const given = Object.hasOwn(values, arg.name) ? String(values[arg.name]) : null;
    const value = given ?? arg.default;
    if (arg.choices.length > 0 && !arg.choices.includes(value)) {
      (given === null ? missing : badChoice).push(arg.name);
      continue;
    }
    if (value === '' && arg.choices.length === 0 && !EMPTY_OK_TYPES.has(arg.type)) {
      missing.push(arg.name);
      continue;
    }
    args.push({ name: arg.name, value });
  }
  return { args, unknown, missing, badChoice };
}

/** Whether an action can run without any value given (widget button). */
export const runsWithoutValues = (action) => {
  const { missing } = argumentsFor(action, {});
  return missing.length === 0;
};

const parse = (body) => {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
};

/** The Connect error of an answer: `{ code, message }`, or nulls. */
function connectError(body) {
  const data = parse(body);
  return {
    code: typeof data?.code === 'string' ? data.code : null,
    message: typeof data?.message === 'string' ? data.message.split('\n')[0].slice(0, 150) : '',
  };
}

const isMissing = (err) =>
  err instanceof OliveTinError &&
  (err.kind === ERROR_KINDS.NOT_FOUND || err.kind === ERROR_KINDS.FORBIDDEN);

export class OliveTinClient {
  /**
   * @param {object} options
   * @param {string} options.url base URL, `http(s)://host[:port][/path]`
   * @param {string} [options.apiKey] API key of a local user, '' for none
   * @param {typeof httpRequest} [options.request] test seam
   * @param {number} [options.timeoutMs]
   */
  constructor({ url, apiKey = '', request = httpRequest, timeoutMs = 10_000 }) {
    this.url = url;
    this.apiKey = apiKey;
    this.request = request;
    this.timeoutMs = timeoutMs;
  }

  /** A text from OliveTin without the key, should a command have printed it. */
  redact(text) {
    return this.apiKey && this.apiKey.length >= 4 ? text.split(this.apiKey).join('***') : text;
  }

  async call(method, body = {}) {
    const headers = { 'content-type': 'application/json', accept: 'application/json' };
    if (this.apiKey) {
      headers.authorization = `Bearer ${this.apiKey}`;
    }
    let response;
    try {
      response = await this.request(`${this.url}/api/${method}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        timeoutMs: this.timeoutMs,
      });
    } catch (err) {
      const code = err.cause?.code ?? err.code;
      if (code === 'TOO_LARGE') {
        throw new OliveTinError(ERROR_KINDS.TOO_LARGE, `Answer too large (${method})`);
      }
      if (TLS_CODES.has(code)) {
        throw new OliveTinError(ERROR_KINDS.TLS, `Certificate refused (${code})`);
      }
      if (err.name === 'TimeoutError' || code === 23) {
        throw new OliveTinError(ERROR_KINDS.TIMEOUT, 'No answer in time');
      }
      throw new OliveTinError(ERROR_KINDS.UNREACHABLE, String(code ?? err.name ?? err.message));
    }
    const { status } = response;
    if (status >= 200 && status < 300) {
      const data = parse(response.body);
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new OliveTinError(ERROR_KINDS.NOT_OLIVETIN, `No OliveTin API here (${method})`);
      }
      return data;
    }
    if (status >= 300 && status < 400) {
      throw new OliveTinError(ERROR_KINDS.REDIRECT, `Redirected (HTTP ${status})`, { status });
    }
    const { code, message } = connectError(response.body);
    if (!code) {
      // Not a Connect error: a web server, a proxy, an OliveTin 2k.
      throw new OliveTinError(
        status === 404 ? ERROR_KINDS.NOT_OLIVETIN : ERROR_KINDS.HTTP,
        `Unexpected answer to ${method} (HTTP ${status})`,
        { status },
      );
    }
    if (code === 'unauthenticated' || (code === 'permission_denied' && /login/i.test(message))) {
      throw new OliveTinError(ERROR_KINDS.LOGIN, `Login required (${method})`, { status });
    }
    if (code === 'permission_denied') {
      throw new OliveTinError(ERROR_KINDS.FORBIDDEN, `Permission denied (${method})`, {
        status,
        reason: this.redact(message),
      });
    }
    if (code === 'not_found') {
      throw new OliveTinError(ERROR_KINDS.NOT_FOUND, `Not found (${method})`, { status });
    }
    throw new OliveTinError(ERROR_KINDS.HTTP, `${method}: ${code} (HTTP ${status})`, {
      status,
      reason: this.redact(message),
    });
  }

  /** The user the key acts as; a key OliveTin does not know is refused here. */
  async whoAmI() {
    const data = await this.call('WhoAmI');
    const user = str(data.authenticatedUser, 64) || 'guest';
    if (this.apiKey && (user === 'guest' || data.provider === 'system')) {
      throw new OliveTinError(ERROR_KINDS.KEY_REFUSED, 'API key not recognized (guest)');
    }
    return { user, group: str(data.usergroup, 64) };
  }

  /** The titles of the dashboards of the navigation, the default one first. */
  async dashboards() {
    const data = await this.call('Init');
    const titles = Array.isArray(data.rootDashboards) ? data.rootDashboards : [];
    return titles.filter((title) => typeof title === 'string' && title).slice(0, 50);
  }

  /** Every action shown on the dashboards, each once (hidden ones are not). */
  async listActions() {
    const actions = new Map();
    for (const title of await this.dashboards()) {
      const data = await this.call('GetDashboard', { title });
      for (const action of actionsOfDashboard(data.dashboard)) {
        if (!actions.has(action.id)) {
          actions.set(action.id, action);
        }
      }
    }
    return [...actions.values()];
  }

  /**
   * One action by id, hidden ones included; null when OliveTin has none, or
   * does not let this user see it (403): one action out of reach must not
   * stop the others.
   */
  async action(id) {
    try {
      const data = await this.call('GetActionBinding', { bindingId: id });
      return normalizeAction(data.action);
    } catch (err) {
      if (isMissing(err)) {
        return null;
      }
      throw err;
    }
  }

  /** The last executions, newest first (TOO_LARGE when outputs are huge). */
  async logs(pageSize = 100) {
    const data = await this.call('GetLogs', { pageSize });
    const logs = Array.isArray(data.logs) ? data.logs : [];
    return logs.map(normalizeExecution).filter(Boolean);
  }

  /**
   * The last execution of an action, null when it never ran, or when the user
   * may not read its logs (403: the `logs` permission is not `view`).
   */
  async lastExecution(actionId) {
    try {
      const data = await this.call('ExecutionStatus', { actionId });
      return normalizeExecution(data.logEntry);
    } catch (err) {
      if (isMissing(err)) {
        return null;
      }
      throw err;
    }
  }

  async execution(trackingId) {
    const data = await this.call('ExecutionStatus', { executionTrackingId: trackingId });
    const execution = normalizeExecution(data.logEntry);
    if (!execution) {
      throw new OliveTinError(ERROR_KINDS.NOT_OLIVETIN, 'The answer is not an execution');
    }
    return execution;
  }

  /**
   * Start an action.
   * @param {string} actionId the binding id
   * @param {{name: string, value: string}[]} args complete (see argumentsFor)
   * @returns {Promise<string>} the execution tracking id
   */
  async start(actionId, args = []) {
    const data = await this.call('StartAction', { bindingId: actionId, arguments: args });
    const id = str(data.executionTrackingId, 64);
    if (!id) {
      throw new OliveTinError(ERROR_KINDS.NOT_OLIVETIN, 'No execution tracking id');
    }
    return id;
  }
}
