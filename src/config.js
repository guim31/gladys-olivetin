// -----------------------------------------------------------------------------
// Integration configuration: defaults (they mirror the `default` values of the
// manifest `config_schema`, see test/manifest.test.js) and normalization, so
// the rest of the code never deals with strings, blanks or `undefined`.
//
// One OliveTin instance: its address, an optional API key (the `apiKey` of a
// local user of OliveTin), the actions to follow (every action shown on a
// dashboard by default, or a list of ids) and whether Gladys may run them
// (no by default).
// -----------------------------------------------------------------------------

export const LANGUAGES = ['en', 'fr', 'de', 'es'];

// Refresh intervals offered in the configuration, in seconds.
export const POLL_INTERVALS = ['30', '60', '120', '300'];

// The port OliveTin listens on by default: added to a bare host typed without one.
export const DEFAULT_PORT = 1337;

// Actions followed, at most (one device each).
export const MAX_ACTIONS = 50;

export const DEFAULT_CONFIG = {
  url: '',
  api_key: '',
  actions: '',
  allow_run: false,
  send_output: true,
  poll_interval: '60',
  language: 'fr',
};

// Pages of the web interface and the API root: a URL copied from the browser
// points at one of them, OliveTin lives at the root (or under a sub-path
// behind a reverse proxy).
const INTERFACE_PATH =
  /\/(api|dashboards?|logs|login|diagnostics|entities|entity|action|actions|executions?)(\/.*)?$/i;

/**
 * Parse the address typed by the user into a base URL: a bare host or IP
 * (`192.0.2.10`, port 1337 added), `host:port`, or a URL copied from the
 * browser (`https://olivetin.example.com/dashboards/Ops`). HTTP by default for
 * a bare host. A sub-path (reverse proxy) is kept.
 * @param {unknown} raw
 * @returns {string|null} `http(s)://host[:port][/path]`, null when unusable
 */
export function parseServerUrl(raw) {
  if (typeof raw !== 'string') {
    return null;
  }
  const text = raw.trim();
  if (!text) {
    return null;
  }
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  let url;
  try {
    url = new URL(hasScheme ? text : `http://${text}`);
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) {
    return null;
  }
  // Credentials in the address would end up in the logs.
  if (url.username || url.password) {
    return null;
  }
  if (!hasScheme && !url.port) {
    url.port = String(DEFAULT_PORT);
  }
  const path = url.pathname.replace(INTERFACE_PATH, '').replace(/\/+$/, '');
  return `${url.origin}${path}`;
}

/** Host part shown to the user (no scheme). */
export const hostOf = (url) => url.replace(/^https?:\/\//, '');

// An OliveTin action id (or binding id): what `id:` holds in config.yaml.
const ACTION_ID = /^[\w.@:/-]{1,128}$/u;

/**
 * The list typed by the user: action ids separated by commas, spaces or
 * semicolons (`backup_ok, restart_web`). Anything else is reported, never
 * guessed.
 * @returns {{ ids: string[], invalid: string[] }}
 */
export function parseActionIds(raw) {
  const ids = [];
  const invalid = [];
  const text = typeof raw === 'string' ? raw : '';
  for (const part of text.split(/[\s,;]+/)) {
    if (!part) {
      continue;
    }
    if (ACTION_ID.test(part)) {
      if (!ids.includes(part)) {
        ids.push(part);
      }
    } else {
      invalid.push(part.slice(0, 20));
    }
  }
  return { ids: ids.slice(0, MAX_ACTIONS), invalid };
}

const bool = (value, fallback) => {
  if (value === true || value === 'true') {
    return true;
  }
  if (value === false || value === 'false') {
    return false;
  }
  return fallback;
};

/**
 * @param {Record<string, unknown>} raw the configuration returned by the SDK
 */
export function normalizeConfig(raw = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const text = (key) => (typeof source[key] === 'string' ? source[key].trim() : '');
  const pollInterval = POLL_INTERVALS.includes(String(source.poll_interval))
    ? String(source.poll_interval)
    : DEFAULT_CONFIG.poll_interval;
  const typed = text('url');
  const actions = parseActionIds(source.actions);
  // A pasted key often carries a "Bearer " prefix, a trailing space or new line.
  const key = text('api_key').replace(/^bearer\s+/i, '');
  return {
    // null: nothing typed, or not understood (see hub.connectionStatus).
    url: typed ? parseServerUrl(typed) : null,
    urlTyped: Boolean(typed),
    apiKey: key,
    // Empty: every action shown on a dashboard of OliveTin.
    actions: actions.ids,
    invalidActions: actions.invalid,
    allowRun: bool(source.allow_run, DEFAULT_CONFIG.allow_run),
    sendOutput: bool(source.send_output, DEFAULT_CONFIG.send_output),
    pollIntervalMs: Number(pollInterval) * 1000,
    language: LANGUAGES.includes(source.language) ? source.language : DEFAULT_CONFIG.language,
  };
}
