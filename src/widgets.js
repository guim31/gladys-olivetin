// -----------------------------------------------------------------------------
// Dashboard widget (manifest `widgets`, Gladys 5.1+): `olivetin`.
//
// The use case: from the wall tablet, see whether the last runs went well (a
// backup, an update, a restart) and start one of the actions without opening
// OliveTin. So the widget shows one row per followed action, the failing ones
// first, then the running ones, with the status of its last execution, when
// it started and how long it took; then a "Run" button for the first three
// actions that can run without a value to type (every argument has a default)
// when the configuration allows running. Every such button asks for a
// confirmation first (`confirm`): a tap runs a shell command.
//
// Every followed action by default, or the ones chosen in the widget settings
// (devices added to Gladys), under the name given in Gladys. The buttons and
// the Refresh button can be hidden (settings). The figures are sent as
// values, not bound to device features: the widget works before the devices
// are added.
//
// Budget (8 components, 2 texts): one text when OliveTin does not answer,
// one status list, three run buttons, a Refresh button (the core keeps four
// buttons at most).
// -----------------------------------------------------------------------------

import { WIDGET_COLORS } from '@gladysassistant/integration-sdk';
import { durationOf, runsWithoutValues, statusOf } from './olivetin/client.js';
import { WIDGET_KEY } from './hub.js';
import {
  ACTION_TEXT,
  ActionFailure,
  ERROR_TEXT,
  STATUS_TEXT,
  formatDuration,
  formatTime,
  pick,
} from './texts.js';

export const ACTIONS = Object.freeze({ REFRESH: 'refresh', RUN: 'run' });

export const MAX_ROWS = 10;
// The core keeps 4 buttons per widget: three actions and Refresh.
export const MAX_BUTTONS = 3;

export const TEXT = {
  empty: {
    en: 'No OliveTin action followed yet: check the configuration of the integration.',
    fr: "Aucune action OliveTin suivie pour l'instant : vérifiez la configuration de l'intégration.",
    de: 'Noch keine OliveTin-Aktion verfolgt: Prüfe die Konfiguration der Integration.',
    es: 'Ninguna acción de OliveTin seguida por ahora: compruebe la configuración de la integración.',
  },
  run: { en: 'Run', fr: 'Lancer', de: 'Starten', es: 'Lanzar' },
  more: { en: 'Others', fr: 'Autres', de: 'Weitere', es: 'Otras' },
  refresh: { en: 'Refresh', fr: 'Actualiser', de: 'Aktualisieren', es: 'Actualizar' },
  refreshed: {
    en: 'OliveTin read again.',
    fr: 'OliveTin relu.',
    de: 'OliveTin neu gelesen.',
    es: 'OliveTin leído de nuevo.',
  },
};

// Row order: what needs attention first.
const rank = (action) => {
  if (action.running) {
    return 1;
  }
  return ['failed', 'timed_out', 'refused'].includes(statusOf(action.last)) ? 0 : 2;
};

const ROW_STYLE = {
  success: { icon: 'check-circle', color: WIDGET_COLORS.SUCCESS },
  failed: { icon: 'x-circle', color: WIDGET_COLORS.DANGER },
  timed_out: { icon: 'clock', color: WIDGET_COLORS.DANGER },
  refused: { icon: 'slash', color: WIDGET_COLORS.WARNING },
  never: { icon: 'circle', color: WIDGET_COLORS.NEUTRAL },
};
const RUNNING_STYLE = { icon: 'play-circle', color: WIDGET_COLORS.INFO };

const fit = (text, max) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

const truthy = (value) => value === true || value === 'true';

function message(text, language) {
  return {
    ttl_seconds: 300,
    components: [{ type: 'text', variant: 'body', text: pick(text, language) }],
  };
}

/** The actions the widget shows: the chosen devices, or every followed one. */
export function selectActions(hub, settings) {
  const chosen = [settings?.actions ?? []].flat().filter((id) => typeof id === 'string' && id);
  const all = [...hub.actions.values()];
  if (chosen.length === 0) {
    return all;
  }
  const ids = new Set(chosen);
  return all.filter((action) => ids.has(hub.externalIdOf(action)));
}

export function sortActions(hub, actions) {
  return [...actions].sort(
    (a, b) => rank(a) - rank(b) || hub.nameOf(a).localeCompare(hub.nameOf(b)),
  );
}

function rowValue(hub, action, language) {
  const last = action.running ?? action.last;
  const status = statusOf(last);
  const parts = [pick(STATUS_TEXT[status], language)];
  if (status === 'failed') {
    parts[0] = `${parts[0]} (${last.exitCode})`;
  }
  if (last?.started) {
    parts.push(formatTime(hub.realTime(last.started), language));
  }
  const duration = durationOf(last);
  if (duration !== null) {
    parts.push(formatDuration(duration));
  }
  return parts.join(' · ');
}

async function get(hub, { settings = {}, language = 'en' }) {
  const status = hub.connectionStatus();
  if (!hub.client) {
    return message(status.message, language);
  }
  if (hub.error) {
    return message(ERROR_TEXT[hub.error.kind] ?? ERROR_TEXT.http, language);
  }
  const actions = sortActions(hub, selectActions(hub, settings));
  if (actions.length === 0) {
    return message(TEXT.empty, language);
  }
  const components = [];
  const shown = actions.length > MAX_ROWS ? actions.slice(0, MAX_ROWS - 1) : actions;
  const items = shown.map((action) => ({
    label: fit(hub.nameOf(action), 40),
    value: fit(rowValue(hub, action, language), 40),
    ...(action.running ? RUNNING_STYLE : ROW_STYLE[statusOf(action.last)]),
  }));
  if (actions.length > shown.length) {
    items.push({
      label: pick(TEXT.more, language),
      value: `+${actions.length - shown.length}`,
      icon: 'more-horizontal',
      color: WIDGET_COLORS.NEUTRAL,
    });
  }
  components.push({ type: 'status', items });

  // One Run button per action that can run as it is (the first three). The
  // action id travels in the params; the key is unique (the core drops a
  // button whose key is taken).
  if (hub.config.allowRun && !truthy(settings.hide_buttons)) {
    const runnable = actions.filter(
      (action) => action.canExec && !action.running && runsWithoutValues(action),
    );
    runnable.slice(0, MAX_BUTTONS).forEach((action, index) => {
      components.push({
        type: 'button',
        label: fit(`${pick(TEXT.run, language)} ${hub.nameOf(action)}`, 24),
        icon: 'play',
        style: 'secondary',
        action: {
          key: `${ACTIONS.RUN}_${index + 1}`,
          params: { action: action.id },
          confirm: true,
        },
      });
    });
  }

  if (!truthy(settings.hide_refresh)) {
    components.push({
      type: 'button',
      label: pick(TEXT.refresh, language),
      icon: 'refresh-cw',
      style: 'secondary',
      action: { key: ACTIONS.REFRESH },
    });
  }

  // An execution running moves: refresh sooner.
  const moving = actions.some((action) => action.running);
  return { ttl_seconds: moving ? 10 : 60, components };
}

async function action(hub, { actionKey, params = {} }) {
  if (actionKey === ACTIONS.REFRESH) {
    await hub.pollNow();
    if (hub.error) {
      throw new ActionFailure(ERROR_TEXT[hub.error.kind] ?? ERROR_TEXT.http);
    }
    return { message: TEXT.refreshed };
  }
  if (!/^run_\d{1,2}$/.test(actionKey ?? '') || typeof params.action !== 'string') {
    throw new ActionFailure(ACTION_TEXT.notFollowed);
  }
  // Everything is checked again here: the content may predate a change.
  const followed = await hub.actionOf(params.action);
  await hub.run(followed);
  return { message: ACTION_TEXT.started };
}

export const WIDGETS = {
  [WIDGET_KEY]: { get, action },
};
