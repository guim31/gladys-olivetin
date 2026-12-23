# Security policy

## Reporting a vulnerability

Please do **not** report a security problem in a public issue, pull request or
forum post.

Report it privately through GitHub instead: open the **Security** tab of this
repository, then **Report a vulnerability**.

No such button? Private reporting is not enabled yet: open an issue that only
asks the maintainers for a private contact, without any detail of the problem,
and send the report there.

Include, when you can:

- the version of the integration and of Gladys;
- what an attacker can do, and the steps to reproduce it;
- the log lines that help (remove tokens, passwords and addresses first).

The fix ships as a new version of the integration, and the advisory is
published once users can update.

## Supported versions

Only the latest release receives security fixes: update the integration from
Gladys before reporting a problem.

## Scope

In scope: the code of this repository and the Docker image it publishes.

What the integration keeps and sends:

- The configuration (OliveTin address, optional API key of a local user) is
  stored by Gladys; the key is sent only to that address, as an
  `Authorization: Bearer` header, never written to the logs. Redirects are not
  followed, so the key never leaves for another address.
- `/data/olivetin-state.json`: the tracking ids, statuses, exit codes and
  dates of the last executions of the followed actions. Never their output nor
  their arguments.
- The end of the output of an execution (500 characters) goes to the Gladys
  scenes only, and can be turned off (`send_output`); the API key is masked in
  it. Neither the output nor the arguments of a run are logged.
- Network: only the OliveTin address of the configuration, on the local
  network. Running actions is off until the user allows it, and OliveTin
  checks its own permissions on every run.

Out of scope: Gladys Assistant itself (see its
[security policy](https://github.com/GladysAssistant/Gladys/security/policy)),
OliveTin and the commands it runs (see the
[OliveTin security policy](https://github.com/OliveTin/OliveTin/security/policy)).
