// -----------------------------------------------------------------------------
// The OliveTin hub: the followed actions read on a timer of the container,
// their states published when they change, the scene events fired when one
// of their executions ends, and the runs asked by the scene action and the
// widget.
//
// One reading: the last 100 executions (GetLogs, newest first), and every
// `catalogMs` (10 min), on "Search" and on "Test the connection" the actions
// themselves (their title, arguments and whether this user may run them):
// every action of the dashboards, or the ids listed in the configuration
// (hidden actions included). The interval is the one of the configuration
// (60 s by default); while an execution of a followed action runs, every
// `fastMs` (5 s), so its end is seen at once.
//
// Gladys never polls these devices (should_poll: false): the interval goes up
// to 5 minutes, beyond the fixed list of the core scheduler, and an execution
// ending must fire its trigger for an action added to Gladys or not.
//
// What was seen is kept in /data (src/store.js): the executions already
// announced and the last execution of each action, so an execution that ended
// while the integration or Gladys restarted is still announced, once, and
// never twice.
//
// Never logged: the output of an execution (it goes to the scene triggers
// only, truncated, and can be turned off), the arguments of a run.
// -----------------------------------------------------------------------------

import { DEVICE_TRANSPORTS, createLogger } from '@gladysassistant/integration-sdk';
import { actionIds, actionValues, buildActionDevice } from './devices.js';
import {
  ERROR_KINDS,
  OliveTinClient,
  OliveTinError,
  argumentsFor,
  durationOf,
  isActive,
  statusOf,
  truncateOutput,
} from './olivetin/client.js';
import { MAX_ACTIONS, hostOf, normalizeConfig } from './config.js';
import { ProblemLog } from './problems.js';
import {
  ACTION_TEXT,
  ActionFailure,
  CONNECTION_TEXT,
  ERROR_TEXT,
  REPORT_TEXT,
  STATUS_TEXT,
  each,
  labelled,
  pick,
} from './texts.js';

const logger = createLogger({ name: 'olivetin-hub' });

export const WIDGET_KEY = 'olivetin';

// Scene trigger keys (manifest `scene_triggers`): permanent once published.
export const TRIGGERS = Object.freeze({
  SUCCEEDED: 'execution_succeeded',
  FAILED: 'execution_failed',
});

export const HUB_TIMINGS = {
  // Reading interval while an execution of a followed action runs.
  fastMs: 5_000,
  // The actions themselves are read again this often (titles, arguments).
  catalogMs: 10 * 60_000,
  // An unchanged value is sent again this often: Gladys shows "no recent
  // value" after 48 hours.
  heartbeatMs: 12 * 3600_000,
  // A command reads OliveTin again when the last read is older.
  freshMs: 10_000,
  // A command waits that long, at most, for the read that follows it.
  commandReadMs: 8_000,
  // "Run an action" waits that long, at most, from its start, for the end of
  // the execution: below the 120 s timeout of the scene action (manifest),
  // with room for the last read (10 s at most). Read every waitStepMs.
  waitMs: 90_000,
  waitStepMs: 2_000,
};

// Executions read per poll (GetLogs page), and when that page is too large.
export const LOGS_PAGE = 100;
export const SMALL_LOGS_PAGE = 10;
// Executions remembered as already announced.
const MAX_SEEN = 300;
const MAX_TRANSPORTS_PER_REQUEST = 100;
// Lines of the "Test the connection" report, at most.
const MAX_REPORT_LINES = 30;

const summary = (execution) =>
  execution
    ? {
        trackingId: execution.trackingId,
        actionId: execution.actionId,
        title: execution.title,
        user: execution.user,
        started: execution.started,
        finished: execution.finished,
        executionStarted: execution.executionStarted,
        executionFinished: execution.executionFinished,
        queued: execution.queued,
        blocked: execution.blocked,
        timedOut: execution.timedOut,
        exitCode: execution.exitCode,
        // The output is never written to /data.
        output: '',
      }
    : null;

const ranOf = (execution) =>
  execution?.executionStarted && execution.executionFinished ? execution : null;

// The newest of executions (page order on a tie: the page is newest first).
const newest = (list) =>
  list.reduce(
    (best, execution) =>
      !best || (execution.started ?? 0) > (best.started ?? 0) ? execution : best,
    null,
  );

const QUARTER_HOUR = 15 * 60_000;
// A new execution of the page started since the previous read, if that read
// is that recent: its start tells the time zone of OliveTin.
const CALIBRATION_WINDOW = 6 * 60_000;

export class OliveTinHub {
  /**
   * @param {object} options
   * @param {object} options.gladys GladysIntegration (or the SDK's fake Gladys)
   * @param {object} options.store persistence (src/store.js)
   * @param {Function} [options.request] HTTP seam (src/olivetin/client.js)
   * @param {boolean} [options.timers] the reading timer (off in tests)
   * @param {object} [options.timings] HUB_TIMINGS overrides
   * @param {() => number} [options.now]
   * @param {() => number} [options.clock] for the waits of the scene action
   */
  constructor({ gladys, store, request, timers = true, timings, now, clock }) {
    this.gladys = gladys;
    this.store = store;
    this.request = request;
    this.timersEnabled = timers;
    this.timings = { ...HUB_TIMINGS, ...timings };
    // `now`: the clock of the dates; `clock`: the one of the waits (both
    // injectable, a test never depends on the time of day).
    this.now = now ?? (() => Date.now());
    this.clock = clock ?? (() => Date.now());
    // Defaults until start(): a handler reached after a failed start still
    // answers with a readable message.
    this.config = normalizeConfig({});
    this.client = null;
    this.signature = null;
    /** @type {Map<string, object>} followed actions, by action id */
    this.actions = new Map();
    this.catalogAt = 0;
    this.missing = [];
    this.user = null;
    this.readAt = 0;
    this.error = null;
    this.polling = null;
    this.transports = new Map();
    this.connection = null;
    this.discovered = null;
    this.saved = this.emptySaved();
    // Highest log index of the previous page of logs, and when it was read.
    this.pageIndex = null;
    this.pageAt = 0;
    // The page of 100 executions was too large (huge outputs).
    this.largeLogs = false;
    this.pollTimer = null;
    this.stopped = false;
    this.problems = new ProblemLog(logger);
  }

  emptySaved() {
    // actions: action id → { last, ran } (execution summaries, null: none);
    // seen: tracking ids of the finished executions already handled;
    // initialized: a first read was done; offsetMs: the UTC offset of the
    // dates of OliveTin, once learnt (null: assumed to be the one of Gladys).
    return { actions: {}, seen: [], initialized: false, url: null, offsetMs: null };
  }

  // --- Lifecycle -------------------------------------------------------------

  async start(config) {
    const saved = await this.store.load();
    this.saved = {
      actions:
        saved.actions && typeof saved.actions === 'object' && !Array.isArray(saved.actions)
          ? saved.actions
          : {},
      seen: Array.isArray(saved.seen) ? saved.seen.filter((id) => typeof id === 'string') : [],
      initialized: saved.initialized === true,
      url: typeof saved.url === 'string' ? saved.url : null,
      offsetMs: Number.isInteger(saved.offsetMs) ? saved.offsetMs : null,
    };
    await this.reconfigure(config);
  }

  /** Gladys reconnected (it restarted): send everything again. */
  async resync(config) {
    this.gladys.forgetPublishedStates?.();
    this.transports.clear();
    this.connection = null;
    this.discovered = null;
    await this.reconfigure(config);
  }

  async reconfigure(config) {
    const previous = this.config;
    this.config = config;
    if (previous.allowRun !== config.allowRun) {
      // The Run buttons come or go.
      this.gladys.requestWidgetRefresh(WIDGET_KEY);
    }
    if (previous.language !== config.language) {
      // New names for the Discovery tab, texts in the new language.
      this.discovered = null;
      this.gladys.forgetPublishedStates?.();
    }
    if (config.invalidActions.length > 0) {
      logger.warn(`Followed actions: not understood: ${config.invalidActions.join(' ')}`);
    }
    // A read under way was made for the previous settings: read again after it.
    await this.polling?.catch(() => {});
    const signature = JSON.stringify([config.url, config.apiKey]);
    if (signature !== this.signature) {
      this.signature = signature;
      this.client = config.url
        ? new OliveTinClient({ url: config.url, apiKey: config.apiKey, request: this.request })
        : null;
      this.actions = new Map();
      this.readAt = 0;
      this.error = null;
      this.user = null;
      this.pageIndex = null;
      // Another instance: what was learnt about the previous one is worthless.
      if (config.url && this.saved.url && this.saved.url !== config.url) {
        this.saved = this.emptySaved();
      }
      if (config.url) {
        this.saved.url = config.url;
      }
    }
    // The list of actions may have changed: read them again.
    this.catalogAt = 0;
    try {
      if (this.client) {
        await this.pollNow({ publish: true });
      } else {
        await this.afterChanges(true, { publish: true });
      }
    } finally {
      this.schedulePoll();
    }
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.pollTimer);
    await this.store.flush();
  }

  /** Whether an execution of a followed action runs: the timer reads faster. */
  busy() {
    if (this.error) {
      return false; // OliveTin does not answer: no reason to insist
    }
    return [...this.actions.values()].some((action) => action.running);
  }

  schedulePoll() {
    clearTimeout(this.pollTimer);
    if (!this.timersEnabled || this.stopped || !this.client) {
      return;
    }
    const delay = this.busy() ? this.timings.fastMs : this.config.pollIntervalMs;
    this.pollTimer = setTimeout(async () => {
      try {
        await this.pollNow();
        this.problems.recover('poll', 'Reading OliveTin works again');
      } catch (err) {
        this.problems.fail('poll', `Poll failed: ${err.message}`, 'error');
      }
      this.schedulePoll();
    }, delay);
  }

  // --- Reading OliveTin --------------------------------------------------------

  /** Read OliveTin now and publish what changed. */
  async pollNow({ publish = false, catalog = false } = {}) {
    if (catalog) {
      await this.polling?.catch(() => {});
      this.catalogAt = 0;
    }
    const changed = await this.poll();
    await this.afterChanges(changed, { publish });
  }

  /**
   * Read after a command, so the states and the widget show it. Waited for
   * `commandReadMs` at most: a slow OliveTin does not turn a command that
   * succeeded into a scene action that timed out. The timer reads faster from
   * then on (an execution runs).
   */
  async pollAfterCommand() {
    const read = (async () => {
      await this.polling?.catch(() => {});
      await this.pollNow();
      this.schedulePoll();
    })().catch((err) => logger.debug(`Read after a command failed: ${err.message}`));
    let timer;
    const late = new Promise((resolve) => {
      timer = setTimeout(resolve, this.timings.commandReadMs);
    });
    await Promise.race([read, late]);
    clearTimeout(timer);
  }

  /** Read again when the last read is older than `freshMs`. */
  async refreshIfStale({ catalog = false } = {}) {
    if (this.client && (catalog || this.now() - this.readAt >= this.timings.freshMs)) {
      await this.pollNow({ catalog });
    }
  }

  /**
   * Read OliveTin and apply what changed. Concurrent calls share the read.
   * @returns {Promise<boolean>} whether the widget shows something new
   */
  poll() {
    if (!this.client) {
      return Promise.resolve(false);
    }
    if (!this.polling) {
      const polling = this.read(this.client).finally(() => {
        // A read of a previous client must not drop the promise of the current one.
        if (this.polling === polling) {
          this.polling = null;
        }
      });
      this.polling = polling;
    }
    return this.polling;
  }

  async read(client) {
    let result;
    try {
      result = await this.fetchAll(client);
    } catch (err) {
      if (!(err instanceof OliveTinError)) {
        throw err;
      }
      return client === this.client && this.applyFailure(err);
    }
    return client === this.client && this.applySuccess(result);
  }

  /** The followed actions: every action of the dashboards, or the listed ids. */
  async fetchCatalog(client) {
    const who = await client.whoAmI();
    if (this.config.actions.length === 0) {
      const all = await client.listActions();
      if (all.length > MAX_ACTIONS) {
        logger.debug(`${all.length} actions on the dashboards, the first ${MAX_ACTIONS} followed`);
      }
      return { who, actions: all.slice(0, MAX_ACTIONS), missing: [] };
    }
    const actions = [];
    const missing = [];
    for (const id of this.config.actions) {
      const action = await client.action(id);
      if (action) {
        actions.push(action);
      } else {
        missing.push(id);
      }
    }
    return { who, actions, missing };
  }

  async fetchAll(client) {
    let catalog = null;
    if (this.catalogAt === 0 || this.now() - this.catalogAt >= this.timings.catalogMs) {
      catalog = await this.fetchCatalog(client);
    }
    const followed = catalog ? catalog.actions : [...this.actions.values()];
    // Huge outputs (OliveTin keeps 1 MB per execution) can make a page too
    // large: a smaller one, then the last execution of each action.
    let logs = null;
    let complete = true;
    // Once too large, the small page is kept until the next catalog read:
    // no 8 MB downloaded again every 5 s while an action runs.
    const sizes = this.largeLogs && !catalog ? [SMALL_LOGS_PAGE] : [LOGS_PAGE, SMALL_LOGS_PAGE];
    for (const size of sizes) {
      try {
        logs = await client.logs(size);
        break;
      } catch (err) {
        if (err.kind !== ERROR_KINDS.TOO_LARGE) {
          throw err;
        }
        complete = false;
      }
    }
    if (sizes.length === 1 || !complete) {
      complete = false;
      this.largeLogs = true;
      // One constant message: one line while it lasts.
      this.problems.fail('large', 'Pages of executions too large (huge outputs): smaller reads');
    } else {
      this.largeLogs = false;
      this.problems.recover('large', 'Pages of executions back to their usual size');
    }
    const pageRead = logs !== null;
    logs ??= [];
    const inPage = new Set(logs.map((execution) => execution.actionId));
    const idsInPage = new Set(logs.map((execution) => execution.trackingId));
    const extra = [];
    for (const action of followed) {
      const saved = this.saved.actions[action.id];
      if (saved?.running && !idsInPage.has(saved.running.trackingId)) {
        // Seen running, pushed out of the page since: its end, once.
        try {
          extra.push(await client.execution(saved.running.trackingId));
        } catch (err) {
          logger.debug(`Execution of ${action.id} unreadable: ${err.message}`);
        }
      }
      if ((!saved || !complete) && !inPage.has(action.id)) {
        // Never seen (or a short page): its last execution, beyond the page.
        try {
          const last = await client.lastExecution(action.id);
          if (last) {
            extra.push(last);
          }
        } catch (err) {
          if (err.kind !== ERROR_KINDS.TOO_LARGE) {
            throw err;
          }
          logger.debug(`Last execution of ${action.id} too large`);
        }
      }
    }
    return { catalog, logs, extra, pageRead };
  }

  async applySuccess({ catalog, logs, extra, pageRead = true }) {
    let widgetChanged = this.error !== null || this.readAt === 0;
    if (this.error) {
      logger.info('OliveTin answers again');
    }
    this.error = null;
    this.readAt = this.now();

    let followed;
    if (catalog) {
      this.catalogAt = this.now();
      if (this.user !== catalog.who.user) {
        logger.info(`Connected to OliveTin as ${catalog.who.user}`);
      }
      this.user = catalog.who.user;
      this.missing = catalog.missing;
      if (catalog.missing.length > 0) {
        this.problems.fail(
          'missing',
          `Followed action(s) not found in OliveTin: ${catalog.missing.join(', ')}`,
        );
      } else {
        this.problems.recover('missing', 'Every followed action is found');
      }
      followed = catalog.actions;
    } else {
      followed = [...this.actions.values()];
    }

    // No page read (too large): nothing to learn, the previous one stays.
    let dirty = pageRead && this.learnOffset(logs);
    // Actions whose new executions are announced: known before this read.
    const announced = new Map();
    const seen = new Set(this.saved.seen);
    const all = [...logs, ...extra];
    const next = new Map();
    const followedIds = new Set(followed.map((action) => action.id));
    // Oldest first, so the scene events come in the order of the executions.
    const finishedNow = all
      .filter((execution) => execution.executionFinished && followedIds.has(execution.actionId))
      .reverse();
    for (const action of followed) {
      const known = action.id in this.saved.actions;
      const saved = this.saved.actions[action.id] ?? { last: null, ran: null, running: null };
      const mine = all.filter((execution) => execution.actionId === action.id);
      const last = newest(mine) ?? saved.last;
      const ran = newest(mine.filter((execution) => ranOf(execution))) ?? saved.ran ?? null;
      // An execution may run while a newer one was refused (concurrency).
      const running = newest(mine.filter((execution) => isActive(execution)));
      if (known && this.saved.initialized) {
        announced.set(action.id, action);
      }
      const entry = { last: summary(last), ran: summary(ran), running: summary(running) };
      if (!known || JSON.stringify(entry) !== JSON.stringify(saved)) {
        this.saved.actions[action.id] = entry;
        dirty = true;
      }
      const previous = this.actions.get(action.id);
      if (
        !previous ||
        previous.title !== action.title ||
        previous.canExec !== action.canExec ||
        previous.last?.trackingId !== last?.trackingId ||
        statusOf(previous.last) !== statusOf(last) ||
        previous.running?.trackingId !== running?.trackingId
      ) {
        widgetChanged = true;
      }
      next.set(action.id, { ...action, last, ran, running });
    }
    const events = finishedNow
      .filter((execution) => announced.has(execution.actionId) && !seen.has(execution.trackingId))
      .map((execution) => ({ action: announced.get(execution.actionId), execution }));
    if (next.size !== this.actions.size) {
      widgetChanged = true;
    }
    this.actions = next;
    // Actions no longer followed (or removed) are forgotten.
    for (const id of Object.keys(this.saved.actions)) {
      if (!next.has(id)) {
        delete this.saved.actions[id];
        dirty = true;
      }
    }
    // Every finished execution of the page is now handled (announced, or of
    // the past); the oldest ids beyond MAX_SEEN are dropped.
    const before = this.saved.seen.length;
    for (const execution of all) {
      if (execution.executionFinished && !seen.has(execution.trackingId)) {
        seen.add(execution.trackingId);
      }
    }
    if (seen.size !== before) {
      this.saved.seen = [...seen].slice(-MAX_SEEN);
      dirty = true;
    }
    if (!this.saved.initialized) {
      // The first read only sets what is known: no event for the past.
      this.saved.initialized = true;
      dirty = true;
    }
    // Written only when something changed: no wear of the SD card at every read.
    // Saved before the events: a crash in between never announces one twice.
    if (dirty) {
      await this.store.save(this.saved);
    }
    await this.publishStates();
    for (const event of events) {
      await this.announce(event);
    }
    return widgetChanged;
  }

  /**
   * The dates of OliveTin are local to its server, without a zone (its
   * Docker image runs in UTC unless TZ is set). The offset is learnt from an
   * execution that started a moment ago: one Gladys started, or one new in
   * the page since a recent read. Until then, the time zone of Gladys.
   * @returns {boolean} whether the offset changed (to be saved)
   */
  learnOffset(logs) {
    let changed = false;
    // New: a log index above the previous page's (OliveTin's counter grows
    // with every execution), not an old entry that became visible.
    const highest = logs.reduce((max, execution) => Math.max(max, execution.index), -1);
    if (
      this.pageIndex !== null &&
      this.pageIndex >= 0 &&
      this.now() - this.pageAt <= CALIBRATION_WINDOW
    ) {
      const fresh = logs.find((e) => e.index > this.pageIndex && e.started !== null);
      if (fresh) {
        changed = this.calibrate(fresh.started);
      }
    }
    // A lower counter: OliveTin restarted, its new entries are new.
    this.pageIndex = highest;
    this.pageAt = this.now();
    return changed;
  }

  /** Learn the offset from the start of an execution that started just now. */
  calibrate(started) {
    const offset = Math.round((started - this.now()) / QUARTER_HOUR) * QUARTER_HOUR;
    if (Math.abs(offset) > 14 * 3600_000 || offset === this.saved.offsetMs) {
      return false;
    }
    logger.debug(`Dates of OliveTin: UTC${offset >= 0 ? '+' : ''}${offset / 3600_000} h`);
    this.saved.offsetMs = offset;
    return true;
  }

  /** The real time of a date of OliveTin (see learnOffset). */
  realTime(naive) {
    const offset = this.saved.offsetMs ?? -new Date(naive).getTimezoneOffset() * 60_000;
    return naive - offset;
  }

  /** Fire "an execution succeeded" or "an execution failed". */
  async announce({ action, execution }) {
    const status = statusOf(execution);
    const key = status === 'success' ? TRIGGERS.SUCCEEDED : TRIGGERS.FAILED;
    // Debug only: an OliveTin cron would write a line every minute.
    logger.debug(`${action.title}: execution ${status}`);
    const output =
      this.config.sendOutput && this.client
        ? truncateOutput(this.client.redact(execution.output))
        : '';
    await this.fire(key, {
      device: actionIds(this.gladys, action.id).device,
      action: action.title,
      status: pick(STATUS_TEXT[status], this.config.language),
      exit_code: execution.executionStarted ? execution.exitCode : -1,
      duration: Math.round((durationOf(execution) ?? 0) * 10) / 10,
      output,
      user: execution.user,
    });
  }

  async applyFailure(err) {
    const wasError = this.error?.kind;
    this.error = { kind: err.kind, message: err.message };
    this.readAt = this.now();
    if (wasError !== err.kind) {
      logger.warn(`OliveTin: ${err.message}`);
    }
    return wasError !== err.kind;
  }

  async fire(key, data) {
    try {
      await this.gladys.publishSceneEvent(key, data);
    } catch (err) {
      logger.warn(`Scene event ${key} refused: ${err.message}`);
    }
  }

  // --- Publishing to Gladys ----------------------------------------------------

  externalIdOf(action) {
    return actionIds(this.gladys, action.id).device;
  }

  isCreated(externalId) {
    return (this.gladys.devices ?? []).some((device) => device.external_id === externalId);
  }

  /** The name of an action: the one given in Gladys once added, else OliveTin's. */
  nameOf(action) {
    const externalId = this.externalIdOf(action);
    const device = (this.gladys.devices ?? []).find((d) => d.external_id === externalId);
    return (typeof device?.name === 'string' && device.name.trim()) || action.title;
  }

  discoveredDevices() {
    if (!this.client || this.readAt === 0 || this.error) {
      return null; // nothing read: keep the list Gladys has
    }
    return [...this.actions.values()].map((action) =>
      buildActionDevice(this.gladys, action, this.config.language),
    );
  }

  /** Publish the Discovery list when it changed (an action added, renamed…). */
  async publishDevices({ force = false } = {}) {
    const devices = this.discoveredDevices() ?? (this.client ? null : []);
    if (devices === null) {
      return;
    }
    const key = JSON.stringify(devices);
    if (!force && key === this.discovered) {
      return;
    }
    try {
      await this.gladys.publishDiscoveredDevices(devices);
      this.discovered = key;
      this.problems.recover('discovered', 'Discovered devices accepted again');
    } catch (err) {
      this.problems.fail('discovered', `Discovered devices refused: ${err.message}`);
    }
  }

  /** "Search" in the Discovery tab: read OliveTin and its actions again. */
  async rediscover() {
    await this.pollNow({ publish: true, catalog: true });
  }

  /**
   * The user added (or updated) a device: its states sent before were dropped
   * by Gladys (the SDK forgets them: they go again).
   */
  async onDeviceCreated(device) {
    this.transports.delete(device.external_id);
    await this.publishStates();
    await this.publishTransports();
    this.gladys.requestWidgetRefresh(WIDGET_KEY);
  }

  /** A device renamed or deleted: the widget shows the names of Gladys. */
  async onDeviceChanged(device) {
    if (device?.external_id) {
      this.transports.delete(device.external_id);
    }
    this.gladys.requestWidgetRefresh(WIDGET_KEY);
  }

  /** Gladys asks for a refresh (onPoll, only if it polls anyway). */
  async pollDevice() {
    await this.pollNow();
  }

  /**
   * The states of the added devices. The SDK skips the values Gladys already
   * has (and sends an unchanged one again after `heartbeatMs`).
   */
  async publishStates() {
    if (this.readAt === 0 || this.error) {
      return;
    }
    const states = [];
    for (const action of this.actions.values()) {
      if (this.isCreated(this.externalIdOf(action))) {
        states.push(
          ...actionValues(this.gladys, action, this.config.language, (naive) =>
            this.realTime(naive),
          ),
        );
      }
    }
    if (states.length === 0) {
      return;
    }
    try {
      await this.gladys.publishChangedStates(states, { heartbeat: this.timings.heartbeatMs });
      this.problems.recover('states', 'States accepted again');
    } catch (err) {
      this.problems.fail('states', `States refused: ${err.message}`);
    }
  }

  async afterChanges(widgetChanged, { publish = false } = {}) {
    await this.publishDevices({ force: publish });
    await this.publishTransports();
    await this.publishConnectionStatus();
    if (widgetChanged) {
      this.gladys.requestWidgetRefresh(WIDGET_KEY);
    }
  }

  /** The badge of the added devices: local, or unreachable. */
  async publishTransports() {
    if (!this.client || this.readAt === 0) {
      return;
    }
    const transport = this.error ? DEVICE_TRANSPORTS.UNREACHABLE : DEVICE_TRANSPORTS.LOCAL;
    const entries = [];
    for (const action of this.actions.values()) {
      const externalId = this.externalIdOf(action);
      if (this.isCreated(externalId) && this.transports.get(externalId) !== transport) {
        entries.push({ external_id: externalId, transport });
      }
    }
    for (let at = 0; at < entries.length; at += MAX_TRANSPORTS_PER_REQUEST) {
      const batch = entries.slice(at, at + MAX_TRANSPORTS_PER_REQUEST);
      try {
        await this.gladys.publishTransports(batch);
        for (const entry of batch) {
          this.transports.set(entry.external_id, entry.transport);
        }
        this.problems.recover('transports', 'Transports accepted again');
      } catch (err) {
        this.problems.fail('transports', `Transports refused: ${err.message}`);
      }
    }
  }

  /** The status under the integration name. */
  connectionStatus() {
    if (!this.config.urlTyped) {
      return { connected: false, message: CONNECTION_TEXT.noUrl };
    }
    if (!this.config.url) {
      return { connected: false, message: CONNECTION_TEXT.invalidUrl };
    }
    if (this.error) {
      return { connected: false, message: ERROR_TEXT[this.error.kind] ?? ERROR_TEXT.http };
    }
    return { connected: true };
  }

  async publishConnectionStatus() {
    const status = this.connectionStatus();
    const key = JSON.stringify(status);
    if (key === this.connection) {
      return;
    }
    try {
      await this.gladys.setConnectionStatus(status.connected, status.message);
      this.connection = key;
      this.problems.recover('connection', 'Connection status accepted again');
    } catch (err) {
      this.problems.fail('connection', `Connection status refused: ${err.message}`);
    }
  }

  // --- Commands (scene action, widget, report) ---------------------------------

  /** Throws the reason OliveTin cannot answer, if any. */
  assertReadable() {
    const status = this.connectionStatus();
    if (!status.connected) {
      throw new ActionFailure(status.message);
    }
  }

  /** An error of a command, as an ActionFailure in the four languages. */
  commandError(err) {
    if (err instanceof ActionFailure) {
      return err;
    }
    if (err instanceof OliveTinError) {
      const text = ERROR_TEXT[err.kind] ?? ERROR_TEXT.http;
      return new ActionFailure(
        err.reason ? each((language) => `${text[language]} (${err.reason})`) : text,
      );
    }
    return err;
  }

  /**
   * The followed action of an action id or a device external id: a device
   * that is not a followed action is refused, whatever asks for it.
   */
  async actionOf(idOrExternalId) {
    const find = () =>
      this.actions.get(idOrExternalId) ??
      [...this.actions.values()].find((action) => this.externalIdOf(action) === idOrExternalId);
    if (typeof idOrExternalId !== 'string' || !idOrExternalId) {
      throw new ActionFailure(ACTION_TEXT.notFollowed);
    }
    this.assertReadable();
    if (!find()) {
      await this.refreshIfStale();
      this.assertReadable();
    }
    const action = find();
    if (!action) {
      throw new ActionFailure(ACTION_TEXT.notFollowed);
    }
    return action;
  }

  /**
   * Run a followed action, its arguments completed by their defaults. The
   * arguments go to OliveTin only, never to the logs.
   * @param {object} action followed (actionOf)
   * @param {Record<string, string>} [values] argument values by name
   * @returns {Promise<object>} the execution as first read
   */
  async run(action, values = {}) {
    if (!this.config.allowRun) {
      throw new ActionFailure(ACTION_TEXT.runOff);
    }
    if (!action.canExec) {
      throw new ActionFailure(ACTION_TEXT.noExec);
    }
    const { args, unknown, missing, badChoice } = argumentsFor(action, values);
    if (unknown.length > 0) {
      const expected = action.arguments.map((arg) => arg.name).join(', ');
      throw new ActionFailure(
        each((language) =>
          ACTION_TEXT.unknownArguments[language](
            unknown.join(', '),
            expected || ACTION_TEXT.noArguments[language],
          ),
        ),
      );
    }
    if (missing.length > 0) {
      throw new ActionFailure(
        each((language) => ACTION_TEXT.missingArguments[language](missing.join(', '))),
      );
    }
    if (badChoice.length > 0) {
      throw new ActionFailure(
        each((language) => ACTION_TEXT.badChoice[language](badChoice.join(', '))),
      );
    }
    let trackingId;
    try {
      trackingId = await this.client.start(action.id, args);
    } catch (err) {
      if (err instanceof OliveTinError && err.kind === ERROR_KINDS.NOT_FOUND) {
        throw new ActionFailure(ACTION_TEXT.notFound);
      }
      throw this.commandError(err);
    }
    logger.info(`${action.title}: started from Gladys`);
    let execution;
    try {
      execution = await this.client.execution(trackingId);
    } catch (err) {
      // Started: never an error now (the scene could start it twice). Its
      // end is read later, and reported by the triggers.
      logger.debug(`Execution of ${action.id} not read after its start: ${err.message}`);
      execution = {
        trackingId,
        actionId: action.id,
        title: action.title,
        user: '',
        started: null,
        finished: null,
        executionStarted: true,
        executionFinished: false,
        queued: false,
        blocked: false,
        timedOut: false,
        exitCode: -1337,
        index: -1,
        output: '',
      };
    }
    if (execution.started !== null && this.calibrate(execution.started)) {
      this.store.save(this.saved);
    }
    // Seen at once by the widget and the next read.
    const current = this.actions.get(action.id);
    if (current) {
      current.last = execution;
      current.running = isActive(execution) ? execution : current.running;
    }
    if (statusOf(execution) === 'refused') {
      // Never started: rate limit, concurrency, permission, invalid argument.
      this.pollNow().catch(() => {});
      const reason = truncateOutput(this.client.redact(execution.output), 150) || '?';
      throw new ActionFailure(each((language) => ACTION_TEXT.refused[language](reason)));
    }
    await this.pollAfterCommand();
    return execution;
  }

  /** One execution, read now (scene action waiting for the end). */
  async execution(trackingId) {
    try {
      return await this.client.execution(trackingId);
    } catch (err) {
      throw this.commandError(err);
    }
  }

  /**
   * "Test the connection": who the key acts as, every action of the
   * dashboards with its id, the followed ones marked: the ids to copy into
   * the list.
   */
  async testConnection() {
    await this.pollNow({ publish: true, catalog: true });
    const status = this.connectionStatus();
    if (!status.connected) {
      throw new ActionFailure(status.message);
    }
    let visible;
    try {
      visible = await this.client.listActions();
    } catch (err) {
      throw this.commandError(err);
    }
    return each((language) => {
      const text = REPORT_TEXT[language];
      const lines = [`${text.ok} (${hostOf(this.config.url)}) ${text.as(this.user ?? 'guest')}`];
      if (visible.length === 0) {
        lines.push(text.none);
      } else {
        lines.push(text.visible);
        for (const action of visible.slice(0, MAX_REPORT_LINES)) {
          const marks = [];
          if (this.actions.has(action.id)) {
            marks.push(`✓ ${text.followed}`);
          }
          if (!action.canExec) {
            marks.push(text.noExec);
          }
          const line = labelled(action.id, action.title, language);
          lines.push(marks.length ? `${line} (${marks.join(', ')})` : line);
        }
        if (visible.length > MAX_REPORT_LINES) {
          lines.push(`… +${visible.length - MAX_REPORT_LINES}`);
        }
      }
      if (this.missing.length > 0) {
        lines.push(text.missing(this.missing.join(', ')));
      }
      if (this.config.invalidActions.length > 0) {
        lines.push(text.invalid(this.config.invalidActions.join(' ')));
      }
      if (!this.config.allowRun) {
        lines.push(text.runOff);
      }
      return lines.join('\n');
    });
  }
}
