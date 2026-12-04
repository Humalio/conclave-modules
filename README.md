<h1 align="center">Conclave Modules</h1>

<p align="center">
  Invite people into a project, give meetings a shared brief, and give agents reusable skills.
</p>

<p align="center">
  <a href="#install"><strong>Install the modules</strong></a> ·
  <a href="https://github.com/Humalio/Conclave">Conclave hub</a>
</p>

## Choose a module

- **Users** gives collaborators their own sign-in and access to the projects you choose. Invite people and delegate team decisions. [Users guide](users/docs/users.md)
- **Meeting brief** gives a meeting one place for its evidence, chat and next steps. The coordinator prepares the brief. On a team page it lives under **Meetings**: **New meeting**, **Meeting schedule** and **Meeting notes**. Participant access uses the Users module. [Meeting brief guide](meetings/docs/meeting-brief.md)
- **Skills** distributes reusable instructions to teams and agents. [Skills guide](skills/docs/skills.md)

## Install

1. Set `CONCLAVE_CORE_DIR` to a matching core checkout.
2. Run `sh build.sh <output-dir>` and add the protected output directory to the hub’s `CONCLAVE_MODULES_DIR`.
3. Start the hub and verify the modules under **Settings → Modules**.

Run `sh test.sh` with the same core checkout. To include other module checkouts, set `CONCLAVE_MODULE_SOURCE_DIRS` to a native path list.

Module code reaches core only through the module API: sources import `../modules/api.js`, tests import `./moduleTestApi.js`. `build.sh` and `test.sh` stop on any other core import; see [The module API](https://github.com/Humalio/Conclave/blob/main/docs/modules.md#the-module-api).
