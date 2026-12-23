# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

### Added

- Every OliveTin action shown on a dashboard (or the ids you list, hidden
  actions included) becomes a Gladys device: status, success, running, exit
  code, start time and duration of its last execution.
- Scene action "Run an OliveTin action", with argument values (the defaults of
  the action fill the rest), that can wait up to 90 s for the result and its
  output. Running is off until you allow it in the configuration.
- Scene triggers "An OliveTin action succeeds" and "An OliveTin action fails"
  (exit code, timeout, run refused), with the end of the output.
- Dashboard widget with the last result of each action and confirmed Run
  buttons.
- Optional API key of an OliveTin local user, for an OliveTin that requires a
  login.
- English, French, German and Spanish.
