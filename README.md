# OliveTin for Gladys Assistant

An external integration for [Gladys Assistant](https://gladysassistant.com)
that follows the actions of a self-hosted [OliveTin](https://www.olivetin.app/)
(predefined shell commands behind web buttons) and runs them from Gladys
scenes.

- **One device per action**: every action shown on a dashboard of OliveTin, or
  the ids you list (hidden actions included). Status of the last execution
  (succeeded, failed, timed out, not started, running…), last execution
  succeeded, running, exit code, last run and duration. No command on the
  device: no voice assistant nor misplaced tap runs a shell command.
- **Scene triggers**: an OliveTin action succeeds, an OliveTin action fails
  (exit code, timeout, run refused by OliveTin), with the exit code, the
  duration, the end of the output and who started it, for executions started
  from Gladys, OliveTin, its cron or anything else.
- **Scene action**: run an action, with argument values (the defaults of the
  action fill the rest), and optionally wait for its end (90 s at most) to use
  its result and output.
- **Dashboard widget**: last result of the actions, failing ones first, with
  Run buttons confirmed before they are sent.
- **Off by default**: Gladys runs nothing until you allow it; OliveTin checks
  its own permissions (ACLs) on every run.
- Optional API key of a local user, for an OliveTin that requires a login.
- Texts in English, French, German and Spanish.

Tested against a real OliveTin 3000.24.3 (Docker): guest access, a login
required with API keys (a user allowed to run, a user only allowed to view),
actions that succeed, fail, time out, take arguments, run long, hit a rate or
concurrency limit. Not tested yet on a real Gladys instance: feedback welcome
on [the issues](https://github.com/guim31/gladys-olivetin/issues).

## Requirements

- Gladys Assistant 5.1.0 or later.
- OliveTin 3000 (3k) or later reachable from the Gladys machine. OliveTin 2k
  is not supported (another API).
- If OliveTin requires a login: a local user with an `apiKey` (see
  [API keys](https://docs.olivetin.app/security/api_keys.html)) with the
  `view`, `exec` and `logs` permissions on the actions concerned.

## Installation

In Gladys, open **Integrations → Install from GitHub** and enter
`https://github.com/guim31/gladys-olivetin`. Then open its configuration, enter
the address of OliveTin (and the API key if it requires a login), click **Test
the connection** to list the actions with their ids, tick **Allow Gladys to
run the actions** if you want to run them, and add them from the Discover tab.

The full guide: [docs/en.md](docs/en.md) (also in [French](docs/fr.md),
[German](docs/de.md) and [Spanish](docs/es.md)).

## How it works

At the chosen interval (one minute by default; every 5 seconds while a
followed action runs) the container reads the last 100 executions of OliveTin
in one request (`GetLogs`), and every 10 minutes the actions themselves
(`Init` and `GetDashboard`, or `GetActionBinding` for listed ids). It publishes
the states of the devices added to Gladys when they change and fires
"succeeds" or "fails" once per finished execution. What was seen is kept in
`/data` (never the output), so an execution that ended during a restart is
announced once. A run sends `StartAction` with the arguments completed by
their defaults (the API of OliveTin does not apply them), then reads the
execution: a run OliveTin refuses (rate limit, concurrency, ACL, invalid
argument) is reported with its reason. Redirects are not followed, so the key
never reaches another host.

OliveTin gives its dates without a time zone (UTC in its Docker image unless
`TZ` is set): the integration learns the offset from an execution it sees
start, and assumes the zone of Gladys until then.

## Limits

- One OliveTin instance per configuration; 50 actions at most.
- No stop: an execution is stopped from OliveTin.
- Actions are found on the dashboards; a hidden action is followed when its
  id is listed. Entity actions shown only inside entity pages are not found.
- More than 100 executions between two readings: the oldest ones fire no
  trigger.
- Waiting for the end of an execution lasts 90 s at most (a scene action of
  Gladys is cut at 120 s); the triggers report the end of longer ones.
- A self-signed HTTPS certificate is not accepted (use `http://` on the local
  network).

## Development

```bash
npm ci
npm run format:check && npm run lint && npm test
npx -y github:GladysAssistant/integration-store --skip-image-check .
```

See [CLAUDE.md](CLAUDE.md) for the project rules and the notes on the OliveTin
API.

## Credits

- [OliveTin](https://github.com/OliveTin/OliveTin) by James Read and
  contributors (AGPL-3.0): this integration only talks to its API; the answers
  in `test/fixtures/olivetin` come from its Docker image
  (`jamesread/olivetin`, 3000.24.3). The cover shows its logo,
  [`logo.svg`](https://github.com/OliveTin/OliveTin/blob/main/logo.svg) of its
  repository.
- Built from the official
  [Gladys integration template](https://github.com/GladysAssistant/integration-template-js)
  and on the architecture of
  [gladys-semaphore](https://github.com/guim31/gladys-semaphore).

Not affiliated with OliveTin or its authors.

## License

Apache-2.0, see [LICENSE](LICENSE).
