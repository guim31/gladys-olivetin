# OliveTin

[OliveTin](https://www.olivetin.app/) gives safe and simple access to
predefined shell commands from a web interface: each "action" of its
`config.yaml` becomes a button. This integration brings these actions into
Gladys: each one becomes a device with the result of its last execution, a
scene can **run an action** (with arguments, and wait for its end), scenes can
react when an execution **succeeds** or **fails** (with the end of its output),
and a dashboard widget shows their last result with a **Run** button.

Tested against a real OliveTin 3000.24 (Docker, guest access and local users
with API keys); not against a real Gladys instance yet: feedback welcome on
[the issues](https://github.com/guim31/gladys-olivetin/issues).

## What you need

- Gladys Assistant 5.1.0 or later.
- OliveTin 3000 (3k) or later, reachable from the Gladys machine. OliveTin 2k
  (the older API) is not supported.
- If OliveTin requires a login: a local user with an `apiKey` for Gladys.

**Security.** OliveTin runs shell commands on its server. That is why Gladys
runs nothing until you tick **Allow Gladys to run the actions**, why no device
of this integration can be switched (no voice assistant nor misplaced tap can
start a command), and why every button of the widget asks for a confirmation.
The real guard stays the permissions OliveTin gives the user of the key: give
Gladys a user that may run only what it should.

At each refresh (one minute by default) the integration reads the last 100
executions (one request), and every 10 minutes the actions themselves; every 5
seconds while an action runs. OliveTin sets no rate limit on its API.

## Getting started

### 1. Prepare OliveTin

Give an `id:` to the actions you want in Gladys (`id: backup_nas`): the id
names the device and keeps its history when you rename the action. An action
without an id gets one from its title and command, which changes with them.

If OliveTin requires a login (`authRequireGuestsToLogin`), create a local user
for Gladys with an API key, and an access control list that lets it see
(`view`), run (`exec`) and read the logs (`logs`) of the actions concerned:

```yaml
authLocalUsers:
  enabled: true
  users:
    - username: gladys
      usergroup: automation
      apiKey: '{{ .Env.OLIVETIN_GLADYS_KEY }}'
accessControlLists:
  - name: automation
    matchUsergroups: [automation]
    permissions: { view: true, exec: true, logs: true }
```

Without a login, Gladys acts as the guest of OliveTin, with its permissions.
OAuth2, trusted headers and JWT are for browsers: use an API key for Gladys.

### 2. Configure the integration

In Gladys, open the integration → **Configuration**:

- **OliveTin address**: the address you open OliveTin with
  (`http://192.168.1.2:1337`); port 1337 is added to a bare IP address. A
  sub-path behind a reverse proxy works.
- **API key (optional)**: the `apiKey` of the user, if any.
- **Followed actions (ids)**: empty to follow every action shown on a
  dashboard (50 at most), or the ids to follow, separated by commas. Hidden
  actions (`hidden: true`) are followed only when listed.
- **Allow Gladys to run the actions**: off by default; tick it to use the
  scene action and the widget buttons.

Click **Test the connection**: it tells who Gladys acts as, and lists the
actions of the dashboards with their id, the followed ones marked.

### 3. Add the devices

In the **Discover** tab, one device per followed action: add the ones you want.
The triggers and the scene action work for the added devices.

## The devices

Each action becomes a device (model "OliveTin action") with:

| Feature                  | Content                                                               |
| ------------------------ | --------------------------------------------------------------------- |
| Last execution           | Succeeded, Failed, Timed out, Not started, Running, Queued, Never run |
| Last execution succeeded | 1 when the last execution that ran exited with code 0                 |
| Running                  | 1 while an execution runs or waits in a queue                         |
| Exit code                | exit code of the last execution that ran                              |
| Last run                 | start of the last execution (day/month hh:mm)                         |
| Last execution duration  | in seconds                                                            |

"Not started" is a run OliveTin refused: rate limit, concurrency limit, missing
permission or invalid argument. It does not hide the result of the last
execution that ran. The names follow **Language of the names**, set when a
device is added.

## Dashboard

The **OliveTin actions** widget lists the followed actions (or the ones chosen
in its settings), the failing ones first, with the result of their last
execution, its time and its duration. When running is allowed, a **Run** button
(with confirmation) for the first three actions that can run without a value to
type (every argument has a default), and a **Refresh** button. The settings
hide the Run buttons or the Refresh button.

## Scenes

### Triggers

- **An OliveTin action succeeds**: an execution of a followed action ends with
  exit code 0, whoever started it (Gladys, the web interface, a cron of
  OliveTin…).
- **An OliveTin action fails**: an execution fails (exit code, timeout) or is
  not started (rate limit, permission, argument).

Both can be limited to some actions, and give the action name, the status, the
exit code, the duration, the end of the output (500 characters) and who
started it. Turn off **Send the output to the scenes** if your commands print
secrets.

### Actions

**Run an OliveTin action** runs a followed action. **Arguments (JSON)**: values
for the arguments of the action, e.g. `{"host": "web1"}`; the defaults of the
action fill the rest (OliveTin itself does not apply them through its API).
With **Wait for the end**, the scene waits up to 90 seconds and gets the
result: finished, succeeded, status, exit code, duration, output. A failed
command is not an error of the scene: test the **Succeeded** output. A run
refused (not allowed, unknown argument, rate limit, OliveTin not answering)
stops the scene with the reason.

### Scene ideas

- Every night, run `backup_nas`, wait for the end, and send a message with the
  output when it does not succeed.
- When an OliveTin action fails, send its name and the end of its output to
  Telegram.
- When the alarm is armed, run the action that shuts down the media server.

## Troubleshooting

- **"OliveTin requires a login"**: paste the API key of a local user; check
  that the user exists and that the key is loaded (Diagnostics page of
  OliveTin).
- **"API key not recognized"**: OliveTin answers as the guest; the key does not
  match any `apiKey`.
- **"no OliveTin 3k API at this address"**: wrong address, or OliveTin 2k.
- **An action is missing**: it must be on a dashboard, or listed by id (hidden
  actions); the user of the key needs `view` on it.
- **Times off by some hours**: OliveTin gives its dates without a time zone,
  in the zone of its server (UTC in its Docker image unless `TZ` is set). The
  integration learns it from the first execution it sees start; until then it
  assumes the zone of Gladys.

## Limits

- The last 100 executions of OliveTin are read at each refresh: if other
  actions run more than 100 times in between, the end of a followed one may be
  missed by the triggers.
- No stop button: an execution can be stopped from OliveTin only.
- Actions generated from entities are followed when shown on a dashboard;
  50 actions at most.
- The scene action waits 90 seconds at most; a longer execution is reported
  by the triggers.
- Not affiliated with OliveTin or its authors.
