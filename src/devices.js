// -----------------------------------------------------------------------------
// Gladys devices, proposed in the Discovery tab: one per followed OliveTin
// action, identified by its id (the `id:` of config.yaml, or the binding id of
// an action generated from an entity).
//
//   status     text/text         status of the last execution: "Succeeded",
//                                "Failed", "Running", "Not started"…
//                                (configuration language)
//   succeeded  input/binary      1 when the last execution that ran succeeded
//                                (input/binary is green at 1)
//   running    input/binary      1 while an execution runs or waits in a queue
//   exit_code  text/text         exit code of the last execution that ran
//   last_run   text/text         start of the last execution, day/month hh:mm
//   duration   duration/decimal  of the last execution that ran, in seconds
//
// No command: a shell command is not a switch a voice assistant or a
// misplaced tap should reach. An action runs from a scene action or from the
// widget button (which asks for confirmation), and only when the
// configuration allows it.
//
// Published with should_poll: false: the integration reads OliveTin on its
// own timer (src/hub.js).
// -----------------------------------------------------------------------------

import { createHash } from 'node:crypto';
import {
  DEVICE_FEATURE_CATEGORIES,
  DEVICE_FEATURE_TYPES,
  DEVICE_FEATURE_UNITS,
} from '@gladysassistant/integration-sdk';
import { durationOf, statusOf } from './olivetin/client.js';
import { STATUS_TEXT, formatTime, pick } from './texts.js';

export const ACTION_TYPE = 'action';
export const MODEL = 'OliveTin action';

// Suffixes of the feature external ids: permanent once published.
export const FEATURE_KEYS = Object.freeze({
  STATUS: 'status',
  SUCCEEDED: 'succeeded',
  RUNNING: 'running',
  EXIT_CODE: 'exit_code',
  LAST_RUN: 'last_run',
  DURATION: 'duration',
});

// Feature names, in the language chosen in the configuration (Gladys does not
// tell a device integration the user's language). Frozen at creation in Gladys.
export const NAMES = {
  en: {
    [FEATURE_KEYS.STATUS]: 'Last execution',
    [FEATURE_KEYS.SUCCEEDED]: 'Last execution succeeded',
    [FEATURE_KEYS.RUNNING]: 'Running',
    [FEATURE_KEYS.EXIT_CODE]: 'Exit code',
    [FEATURE_KEYS.LAST_RUN]: 'Last run',
    [FEATURE_KEYS.DURATION]: 'Last execution duration',
  },
  fr: {
    [FEATURE_KEYS.STATUS]: 'Dernière exécution',
    [FEATURE_KEYS.SUCCEEDED]: 'Dernière exécution réussie',
    [FEATURE_KEYS.RUNNING]: 'En cours',
    [FEATURE_KEYS.EXIT_CODE]: 'Code retour',
    [FEATURE_KEYS.LAST_RUN]: 'Dernier lancement',
    [FEATURE_KEYS.DURATION]: 'Durée de la dernière exécution',
  },
  de: {
    [FEATURE_KEYS.STATUS]: 'Letzte Ausführung',
    [FEATURE_KEYS.SUCCEEDED]: 'Letzte Ausführung erfolgreich',
    [FEATURE_KEYS.RUNNING]: 'Läuft',
    [FEATURE_KEYS.EXIT_CODE]: 'Exit-Code',
    [FEATURE_KEYS.LAST_RUN]: 'Letzter Start',
    [FEATURE_KEYS.DURATION]: 'Dauer der letzten Ausführung',
  },
  es: {
    [FEATURE_KEYS.STATUS]: 'Última ejecución',
    [FEATURE_KEYS.SUCCEEDED]: 'Última ejecución correcta',
    [FEATURE_KEYS.RUNNING]: 'En ejecución',
    [FEATURE_KEYS.EXIT_CODE]: 'Código de salida',
    [FEATURE_KEYS.LAST_RUN]: 'Último inicio',
    [FEATURE_KEYS.DURATION]: 'Duración de la última ejecución',
  },
};

// Display bound of the duration (the core never applies it on write).
export const MAX_DURATION_S = 7 * 24 * 3600;

/**
 * The platform id of an action in its external id: the action id itself when
 * it is plain (the usual `backup_web`), a hash of it otherwise (an id with
 * spaces or colons from an entity), so the external id stays a clean string.
 */
export function platformIdOf(actionId) {
  if (/^[\w.@-]{1,100}$/.test(actionId)) {
    return actionId;
  }
  return `h-${createHash('sha256').update(actionId).digest('hex').slice(0, 20)}`;
}

export const actionIds = (gladys, actionId) =>
  gladys.externalIds(ACTION_TYPE, platformIdOf(actionId));

const sensor = (name, externalId, category, type, extra) => ({
  name,
  external_id: externalId,
  category,
  type,
  read_only: true,
  has_feedback: false,
  ...extra,
});

const text = (name, externalId) =>
  sensor(name, externalId, DEVICE_FEATURE_CATEGORIES.TEXT, DEVICE_FEATURE_TYPES.TEXT.TEXT, {
    keep_history: false,
    min: 0,
    max: 0,
  });

const binary = (name, externalId) =>
  sensor(name, externalId, DEVICE_FEATURE_CATEGORIES.INPUT, DEVICE_FEATURE_TYPES.SENSOR.BINARY, {
    keep_history: true,
    min: 0,
    max: 1,
  });

/**
 * The discovery payload of an action.
 * @param {object} action normalized (src/olivetin/client.js)
 * @param {string} [language]
 */
export function buildActionDevice(gladys, action, language = 'en') {
  const ids = actionIds(gladys, action.id);
  const names = NAMES[language] ?? NAMES.en;
  return {
    name: action.title,
    external_id: ids.device,
    model: MODEL,
    should_poll: false,
    params: [{ name: 'ACTION_ID', value: action.id.slice(0, 255) }],
    features: [
      text(names[FEATURE_KEYS.STATUS], ids.feature(FEATURE_KEYS.STATUS)),
      binary(names[FEATURE_KEYS.SUCCEEDED], ids.feature(FEATURE_KEYS.SUCCEEDED)),
      binary(names[FEATURE_KEYS.RUNNING], ids.feature(FEATURE_KEYS.RUNNING)),
      text(names[FEATURE_KEYS.EXIT_CODE], ids.feature(FEATURE_KEYS.EXIT_CODE)),
      text(names[FEATURE_KEYS.LAST_RUN], ids.feature(FEATURE_KEYS.LAST_RUN)),
      sensor(
        names[FEATURE_KEYS.DURATION],
        ids.feature(FEATURE_KEYS.DURATION),
        DEVICE_FEATURE_CATEGORIES.DURATION,
        DEVICE_FEATURE_TYPES.DURATION.DECIMAL,
        { unit: DEVICE_FEATURE_UNITS.SECONDS, keep_history: true, min: 0, max: MAX_DURATION_S },
      ),
    ],
  };
}

/**
 * The value of every feature of an action: `{ device_feature_external_id,
 * state|text }`, nothing for a value that is not known.
 * @param {object} action with `last` (the last execution, any), `ran` (the
 *   last one that started and finished: success, exit code, duration) and
 *   `running` (the one running or queued, if any)
 * @param {string} language
 * @param {(naive: number) => number} [realTime] dates of OliveTin to real time
 */
export function actionValues(gladys, action, language, realTime = (naive) => naive) {
  const ids = actionIds(gladys, action.id);
  const { ran, running } = action;
  const last = running ?? action.last;
  const values = [
    { key: FEATURE_KEYS.STATUS, text: pick(STATUS_TEXT[statusOf(last)], language) },
    { key: FEATURE_KEYS.RUNNING, state: running ? 1 : 0 },
  ];
  if (ran) {
    values.push({ key: FEATURE_KEYS.SUCCEEDED, state: statusOf(ran) === 'success' ? 1 : 0 });
    values.push({ key: FEATURE_KEYS.EXIT_CODE, text: String(ran.exitCode) });
  }
  if (last?.started) {
    values.push({
      key: FEATURE_KEYS.LAST_RUN,
      text: formatTime(realTime(last.started), language),
    });
  }
  const duration = durationOf(ran);
  if (duration !== null) {
    values.push({ key: FEATURE_KEYS.DURATION, state: Math.min(duration, MAX_DURATION_S) });
  }
  return values.map(({ key, ...value }) => ({
    device_feature_external_id: ids.feature(key),
    ...value,
  }));
}
