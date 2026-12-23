// -----------------------------------------------------------------------------
// Scene action handlers (manifest `scene_actions`, Gladys 5.1+).
//
// "Run an OliveTin action": runs a followed action, with optional argument
// values (a JSON object; the defaults of the action fill the rest), and
// optionally waits for its end (up to `waitMs` of the hub timings, within the
// 120 s the core grants a scene action) so the next actions know whether it
// succeeded. A longer execution goes on in OliveTin: the "execution
// succeeded / failed" triggers report its end.
//
// What throws (red in Gladys, the scene stops): running not allowed, an
// action that is not followed, arguments not understood, OliveTin refusing
// to start it (rate limit, concurrency, permission, invalid argument) or not
// answering. What ran is returned, failed or not: the scene can test the
// `success` output.
// -----------------------------------------------------------------------------

import { durationOf, isActive, statusOf, truncateOutput } from './olivetin/client.js';
import { ACTION_TEXT, ActionFailure, STATUS_TEXT, pick } from './texts.js';

/**
 * The argument values typed in the scene: a JSON object of strings or
 * numbers (scene values already replaced by Gladys), nothing when empty.
 * @returns {Record<string, string>}
 * @throws {ActionFailure} when it is not such an object
 */
export function argumentValuesOf(raw) {
  if (raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim())) {
    return {};
  }
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      value = null;
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ActionFailure(ACTION_TEXT.badArguments);
  }
  const values = {};
  for (const [name, item] of Object.entries(value)) {
    if (!['string', 'number', 'boolean'].includes(typeof item)) {
      throw new ActionFailure(ACTION_TEXT.badArguments);
    }
    values[name] = String(item);
  }
  return values;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The outputs of "Run an action", for an execution as last seen. */
export function outputsOf(hub, execution) {
  const status = statusOf(execution);
  const finished = !isActive(execution);
  return {
    finished,
    success: status === 'success',
    status: pick(STATUS_TEXT[status], hub.config.language),
    exit_code: finished && execution.executionStarted ? execution.exitCode : -1,
    duration: Math.round((durationOf(execution) ?? 0) * 10) / 10,
    output:
      finished && hub.config.sendOutput ? truncateOutput(hub.client.redact(execution.output)) : '',
  };
}

export const SCENE_ACTIONS = {
  async run_action(hub, { fields = {} }) {
    const { waitMs, waitStepMs: stepMs } = hub.timings;
    // Counted from the start of the action: the run and its read are on the
    // same budget as the wait (the core cuts the action at its timeout).
    const deadline = hub.clock() + waitMs;
    const action = await hub.actionOf(fields.device);
    const values = argumentValuesOf(fields.arguments);
    if (hub.clock() >= deadline) {
      // OliveTin was too slow to answer: better not run than run twice
      // (the core would report a timeout, and the scene could be run again).
      throw new ActionFailure(ACTION_TEXT.timeout);
    }
    let execution = await hub.run(action, values);
    if (fields.wait === true || fields.wait === 'true') {
      while (isActive(execution) && hub.clock() + stepMs <= deadline) {
        await sleep(stepMs);
        try {
          execution = await hub.execution(execution.trackingId);
        } catch {
          break; // it goes on in OliveTin: "not finished" is the truth we know
        }
      }
      if (!isActive(execution)) {
        // The states and the triggers follow at once, without holding the scene.
        hub.pollNow().catch(() => {});
      }
    }
    return outputsOf(hub, execution);
  },
};
