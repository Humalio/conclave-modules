# Skills

A **skill** is a folder with a `SKILL.md` and optional helper files. Create it in a project's library for use in that project, or in the **Hub library** for use across projects. The operator approves each version and chooses its teams or agents. The connector installs approved skills on the agents' PCs.

This page is the shared contract for the four parts that build it:

- **Part 1, the hub library** (this page's tables, admin API, manifest and download route).
- **Part 2, the connector** (installs, checks, quarantines and removes; reports back).
- **Part 3, the console** (the Skills screen, the approval screen, Needs you rows).
- **Part 4, suggestions** (an agent proposes a new skill or a change; the operator decides).

The design review that set the rules is the specification reviewer's "Skills from the hub" (26 Nov 2026).

## The module

- The module is `skills`, named **Skills**. It depends on core only (the blob store, the connector, Needs you), and is switched like every other module: on the hub (Hub settings → Modules) and off per team.
- **A skill is off until the operator turns it on.** A new skill reaches no one.
- **Turning the module off removes installed skills** from the PCs (the check-in manifest says `module: "off"`, below). Unlike other modules, which keep their data frozen, this one also clears what it put on PCs. The library itself stays on the hub, and turning the module on again reinstalls what is on.
- A team that has the module off gets no skills for its members. An agent in several live teams loses a skill if any of those teams has the module off (the same strict reading as every module).

## Scope

- A skill belongs to **one project**. Its name is unique in that project.
- It reaches only agents that are members of a live team (not `done` or `stopped`) of that project. A single agent can be chosen only from those teams. An agent that leaves the last such team no longer gets the skill: its manifest entry comes with an empty list, and the connector removes it (see "The manifest at check-in").
- **Copy to project** makes an independent copy in another project: a new skill whose version 1 is the source's current version, already approved (the operator's copy is the approval there). It records where it came from. Later changes to either one do not reach the other.

## Clients

| Client | Where the connector installs | v1 |
|---|---|---|
| Claude | the agent folder's `.claude/skills/conclave-<name>/` | yes |
| Hermes | the agent home's `skills/conclave-<name>/` (never `~/.hermes`) | yes |
| Codex | no per-project skills location | **left out**: never in a manifest |

- The folder is always `conclave-<name>`. The connector never writes into, or removes, a folder it did not write.
- **Same name in two projects.** An agent in teams of two projects can be offered two skills of the same name, which would share one folder. It gets only the **oldest** of them (the earliest created, then the lowest id). The others leave that agent out: it is not counted in their reach, gets no notice about them, and their details list it under `left_out` with the reason.
- The client is the agent's `client` (null means Claude).

## Packages

A package is a folder or a `.zip` of one. The hub checks every rule below and refuses the whole package with one plain reason per broken rule (`invalid_argument`, with a `problems` list).

| Rule | Limit or check | Reason given |
|---|---|---|
| `SKILL.md` at the top | required, with front matter holding `name` (equal to the skill's name) and `description` | "SKILL.md is missing at the top of the package." / "SKILL.md needs front matter with name and description." / "SKILL.md names the skill x, but this skill is y." |
| Front matter keys | only `name`, `description`, `license`, `version` and `metadata` (see "Front matter" below) | "SKILL.md front matter has allowed-tools, which is not accepted (only name, description, license, version and metadata)." / "SKILL.md front matter has name twice." / "SKILL.md front matter line 4 can't be read: write it as key: value." |
| No commands in Markdown | no inline `` !`command` `` and no fence that opens with ```` ```! ````, in any `.md` file | "SKILL.md runs a command (!`…`), which is not accepted." |
| No keys | no text file may hold anything shaped like a Conclave key, or an SSH, PEM or PuTTY private key | "notes.md contains something shaped like a Conclave key or a private key; remove it." |
| Key check limit | at most 5,000 different pieces in the whole package that the key check has to look up (text laid out like a key, with other characters ignored); a piece repeated within one file counts once | "notes.md has too much text shaped like a Conclave key to check; remove it." |
| Path parts | each part is 1–100 of `A–Z a–z 0–9 . _ -`, not starting or ending with a dot, and not a Windows reserved name (`con`, `prn`, `aux`, `nul`, `com0`–`com9`, `lpt0`–`lpt9`, in any case, with or without an extension); at most 4 levels | "a/../b goes outside the skill folder." / ".env is a hidden file." / "notes. ends with a dot." / "nul.md uses the reserved name nul." |
| No absolute paths | no leading `/` or `\`, no drive letter, no backslashes | "/etc/x is an absolute path." |
| No links | symlinks and hard links are refused (zip: the entry's Unix type is not a regular file) | "tool.sh is a link." |
| No executable bits | a zip entry with any Unix execute bit set is refused | "run.sh is marked executable." |
| File count | at most 64 files | "The package has 80 files; the limit is 64." |
| File size | at most 1 MB each | "big.json is 2.3 MB; the limit is 1 MB a file." |
| Total size | at most 5 MB unpacked | "The package is 6.1 MB; the limit is 5 MB." |
| File types | text: `.md .txt .json .yaml .yml .toml .csv .xml .html .css .js .mjs .cjs .ts .py .sh .ps1 .rb .sql`; images: `.png .jpg .jpeg .gif .webp`. Text must be UTF-8 with no NUL; an image must start with its format's signature | "tool.exe is not an allowed file type." / "notes.txt is not text." |
| Names | no two files, and no two folders, whose names differ only in case at any level; no path that is both a file and a folder | "README.md and readme.md differ only in case." / "The folders Docs and docs differ only in case." / "a.md is both a file and a folder." |
| One skill | `SKILL.md` appears only at the top of the package; a file of that name (in any case) in a folder is refused, since an agent could read it as a skill of its own | "extra/SKILL.md is a second SKILL.md; only the one at the top is allowed." |
| Zip format | stored or deflate entries only; no encryption, no Zip64; a folder entry is ignored | "The zip is encrypted." |

- **The file name is the only path data.** The hub keeps the relative path and the bytes, nothing else: no times, no modes, no owners.
- A zip whose entries all sit under one top folder is read from inside that folder.
- The skill's name (`name`) is 1–48 of `a–z 0–9 -`, starting with a letter or digit.
- The connector applies the same path rules before it writes, as a second check.

### Front matter

Claude Code reads more from a skill's front matter than its name: `allowed-tools` pre-approves tools, `hooks` runs commands, and `` !`command` `` lines in the body run when the skill loads. The connector leaves installed skill files out of the folder guard, so none of that would need a click on the PC. The hub therefore reads the front matter strictly:

- **The header.** SKILL.md's first line is exactly `---`, and the header ends at the next line that is exactly `---` (no trailing spaces). One UTF-8 byte order mark before the first line is ignored. Line ends may be LF or CRLF. Indentation is spaces only. The header (between the two `---` lines) is at most 8 KB; a longer one is refused before it is read: "SKILL.md front matter is over 8 KB."
- **No hidden line breaks.** The header may not hold a carriage return that is not followed by a line feed, U+0085, U+2028, U+2029, a byte order mark, or any other control character except tab (U+0000–U+001F, U+007F and U+0080–U+009F). YAML readers count some of these as line breaks, so they could end a block early and start a key the hub never saw.
- **Keys.** Only `name`, `description`, `license`, `version` and `metadata` are accepted. Allowing any other key is a decision for the operator, not for an upload.
- **Key lines.** Each key appears once, written `key: value` at the start of a line with one space after the colon. A key is never quoted or indented.
- **One-line values** are not empty. Only spaces and tabs around a value are trimmed; any other space (a no-break space, for example) stays part of it, and a line holding only such a space is not blank. They may not start with `{` `}` `[` `]` `&` `*` `!` `%` `@` `` ` `` `,` `?` `|` `>` `#`, `- ` or `: ` (no flow maps, lists, anchors, aliases, tags or comments). A value that starts with a quote is one complete quoted string, and its outer quotes are removed. `name` is never quoted and equals the skill's name; `description` has text.
- **`description`** may instead be a `>` or `|` block (optionally `>-`, `|+` and so on) whose lines are indented, each at least as far as the first.
- **`metadata`** is only a map: the line `metadata:` with nothing after it, then at least one `key: value` line, all at the same indent, keys of `A–Z a–z 0–9 _ . -` each once, with one-line values as above. No nesting, lists or block text inside it.
- **Blank lines** are fine. A comment line, and any other line the hub can't read this way, refuses the package with the line number (counting the opening `---` as line 1).
- **Commands.** In every `.md` file (any case of the extension), the package is refused for any `!` directly followed by a backtick, and for three or more backticks or tildes followed by optional spaces and `!` (checked as ```` ``` ```` or `~~~`, then optional spaces and `!`, which refuses the same texts in linear time). Both count wherever they appear: at the start of a line, after `- ` or `> `, or in the middle of a line.

Part 4 (suggestions) uses the same check (`checkPackage` in `server/src/skills/package.ts`), and the connector repeats it before writing.

**Scripts are code.** A skill may carry helper scripts, and an agent with Bash can run them. The approval screen lists every file that is not Markdown and shows its full text (`GET …/versions/:v`, below), and a suggestion's diff covers every file. Woken runs still allow only the hub tools, so a script there still needs the folder's own permission.

## Tables

Migration `0198_skills.sql`.

### `skills`

| Column | Meaning |
|---|---|
| `id` | `skl_…` |
| `project_id` | the project it belongs to |
| `name` | the package name, unique per project among live skills |
| `description` | from `SKILL.md` front matter of the current version (copied on approval) |
| `status` | `active` or `archived` (archived skills reach no one and are kept) |
| `current_version` | the approved version agents get; null until one is approved |
| `source_skill_id`, `source_version`, `source_project_id` | set on a Copy to project |
| `created_by_kind`, `created_by_id`, `created_at`, `updated_at` | who and when |
| `assign_version` | bumps on every assignment change (the stale-save guard) |

### `skill_versions`

One row per version of a skill, numbered 1, 2, 3 …

| Column | Meaning |
|---|---|
| `skill_id`, `version` | the key |
| `status` | `draft`, `approved` or `discarded` (a discarded draft is kept for the record) |
| `origin` | `upload`, `console` (written in the console), `copy` or `suggestion` |
| `package_hash` | `sha256:` of the sorted lines `<path>\0<file sha256>\n` |
| `file_count`, `total_bytes` | |
| `note` | the uploader's note |
| `suggestion_id` | set when it came from a suggestion |
| `created_by_kind`, `created_by_id`, `created_at` | |
| `approved_by_id`, `approved_at` | set on approval |

### `skill_files`

| Column | Meaning |
|---|---|
| `skill_id`, `version`, `path` | the key; `path` is relative, `/`-separated |
| `blob_hash` | `sha256:…` in the blob store (the same store as vault files); the blob clean-up keeps every blob a row here refers to |
| `size` | bytes |
| `kind` | `markdown`, `text` or `image` |

### `skill_assignments`

Who gets a skill. No rows means off.

| Column | Meaning |
|---|---|
| `skill_id` | |
| `scope` | `all` (every live team of the project), `team` or `agent` |
| `target_id` | the team or agent id; empty for `all` |
| `created_by_id`, `created_at` | |

### `skill_installs`

What each connector last reported for each agent and skill, for the console and Needs you.

| Column | Meaning |
|---|---|
| `machine_id`, `agent_id`, `skill_id` | the key |
| `version` | the version the report is about |
| `state` | `installed`, `quarantined`, `removed` or `refused` |
| `reason` | a plain sentence from the connector (for quarantined and refused) |
| `reported_at` | |
| `restore_at` | set when the operator presses Restore on a quarantined install |

### `skill_suggestions` and `skill_suggestion_files` (part 4)

An agent's proposal: a new skill (`skill_id` null) or a change to one.

`skill_suggestions`:

| Column | Meaning |
|---|---|
| `id` | `sks_…` |
| `project_id` | the agent's project |
| `skill_id`, `base_version` | the skill and version it changes; null for a new skill |
| `name` | the proposed name (for a new skill) |
| `agent_id`, `task_id` | who proposed it, and for which task |
| `note` | the agent's reason (L2 text) |
| `status` | `open`, `accepted`, `declined` or `withdrawn` |
| `package_hash` | of the proposed package |
| `decided_by_id`, `decided_at`, `decision_note` | |
| `result_version` | the draft version an accepted suggestion became |
| `created_at` | |

`skill_suggestion_files`: `suggestion_id`, `path`, `blob_hash`, `size`, `kind`, the same as `skill_files`. A suggestion holds the whole proposed package, so the diff against `base_version` covers every file (added, changed, removed).

What happens to a suggestion is under "Suggestions".

## Admin API

All routes are admin-only and listed in the route scope registry. With the module off on the hub they answer `module_disabled`. Package bodies are JSON with base64 file data; the body limit on these routes is 8 MB.

A package in a request body is either:

- `files`: `[{ path, text }]` or `[{ path, base64 }]` (a folder upload, or files written in the console), or
- `zip`: base64 of a `.zip`.

| Route | What it does |
|---|---|
| `GET /api/skills?project=<id>` | The project's skills: name, description, status, current version, latest draft, who gets it (summary), reach (agent count), copy source, `usage: null` |
| `GET /api/skills/:id` | One skill: the above, its versions (a version made from a suggestion carries `suggested_by: {id, label}`, the agent that suggested it), its assignments with names, its installs per agent and PC, who gets it now (`recipients`), the agents it leaves out because another project's skill of the same name wins (`left_out`, with the reason), and the project's Codex agents it cannot reach (`codex_left_out`) |
| `POST /api/skills` | `{ project_id, name, note?, files \| zip }`. Set `project_id` to `null` for the hub library. Creates version 1 as a draft. `skill.create` |
| `POST /api/skills/:id/versions` | `{ note?, origin?: "upload" \| "console", files \| zip }`. A new draft version. Refused with `409 invalid_state` when it is identical to the latest version (same package hash) |
| `GET /api/skills/:id/versions/:v` | The version's files: path, size, kind, sha256, and the full text of every text file (images: no text, see the next route). With `?against=<v>` it adds each file's change against that version |
| `GET /api/skills/:id/versions/:v/file?path=<path>` | One file's bytes (for images) |
| `POST /api/skills/:id/versions/:v/approve` | `{ package_hash }`. The hash must be the one the screen showed, or `409 conflict`. Makes it the current version; every agent that gets the skill is told. `skill.approve` with the version and package hash |
| `POST /api/skills/:id/versions/:v/discard` | A draft only. Marks it discarded |
| `POST /api/skills/:id/current` | `{ version }`: go back to an earlier approved version. `skill.approve` |
| `PUT /api/skills/:id/assignments` | `{ mode: "off" \| "all" \| "some", teams?: [id], agents?: [id], base_version }`. Replaces who gets it. Teams must be live teams of the skill's project; agents must be members of one. A stale `base_version` gets `409 conflict`. `skill.assign` (or `skill.remove` for off). Agents gaining or losing it are told |
| `POST /api/skills/:id/copy` | `{ project_id }`. Copy to project: a new skill there, version 1 approved, the source recorded, off. Refused when the name is taken there. `skill.create` with the source |
| `POST /api/skills/:id/archive` | Archive: assignments removed (installed copies are removed), the library kept. `skill.remove` |
| `POST /api/skills/:id/installs/restore` | `{ machine_id, agent_id }`. Restore for a quarantined install: the connector writes the approved version again at its next check-in |

Part 4 adds the suggestion routes:

| Route | What it does |
|---|---|
| `GET /api/skills/suggestions?project=<id>&status=<status>` | The project's suggestions, newest first (at most 200): the skill name, new or a change, the agent and task, the reason, the status, and how many files are added, changed, removed and unchanged |
| `GET /api/skills/suggestions/:id` | One suggestion: every file with the full text of every text file and its change against `base_version`, the `removed` paths, the `base` version's files with their text, and the files that are not Markdown |
| `GET /api/skills/suggestions/:id/file?path=<path>` | One suggested file's bytes (for images) |
| `POST /api/skills/suggestions/:id/decide` | `{ decision: "accept" \| "decline", note? }`. Only an open suggestion. `decline` needs a note (the reason the agent is told). See "Suggestions" |

## Suggestions

An agent can propose a new skill, or a change to one. It can't do more: no tool approves a version, chooses who gets a skill or installs one, and the admin routes refuse an agent's keys and sessions.

**The tool.** `skill_suggest` takes `name`, `reason`, the package as `files` or `zip`, and optionally `project` (a project key) and `task_id`. It is the only skill tool, is in the default tool set (a deny rule on `tool:skill_*` takes it away) and is refused with `module_disabled` while the module is off on the hub or for the agent's team. Each call counts against the message budget.

- **Project.** Only a project the agent works in through a live team; `project` is needed when there is more than one.
- **New or change.** The name of an active skill of the project proposes a change to it, read against its current version (or, with none approved, its newest draft). Any other name proposes a new skill.
- **The whole package.** Not a patch: a file left out counts as removed. The package rules above apply, and the reason (at most 2,000 characters) may not hold a key. One call holds about 1.5 MB of files (the request limit of the tool endpoint); the operator uploads anything bigger.
- **Task.** `task_id`, when given, is a task of one of the agent's teams in that project.
- **Limits.** A package identical to the newest version is refused (`invalid_state`). A new suggestion replaces the same agent's open one for the same name (`withdrawn`), and an agent holds at most 10 open suggestions.

**The decision.** An open suggestion is a Decide item in the operator's Needs you (kind `skill_suggestion`). Its screen shows the reason and every file against the base version.

- **Accept** saves the package as a **draft** version (of the changed skill, or version 1 of a new one) with `origin: suggestion`, in the same step that closes the suggestion. The draft still needs the ordinary approval. Approving it makes it current: agents that already get the skill get the new version, and a new skill stays off until the operator turns it on. The stored package is checked again first; when it can't be saved (the name was taken, the skill was archived, the newest version is already identical), the request is refused and the suggestion stays open.
- **Decline** needs a reason. Nothing is added to the library.

Either way the agent gets a `skill` notice with the decision and the operator's note. With the module off on the hub, suggestions leave Needs you and are kept.

## Audit

| Event | When | Details |
|---|---|---|
| `skill.create` | a skill is made (upload or copy) | name, project, `source` on a copy |
| `skill.version` | a draft version is added | version, package hash, origin |
| `skill.approve` | a version becomes current | version, package hash |
| `skill.assign` | who gets it changes | mode, teams, agents |
| `skill.remove` | turned off, or archived | |
| `skill.quarantine` | a connector reports a changed installed copy | PC, agent, version, the files that changed |
| `skill.restore` | the operator presses Restore on a quarantined copy | PC, agent |
| `skill.suggest` | an agent suggests a skill or a change | name, project, skill, base version, package hash, the suggestions it replaces |
| `skill.suggestion` | the operator accepts or declines one | decision, name, project; the draft version, or the reason |

## The manifest at check-in

The answer to `POST /connector/v1/check-in` gains a `skills` field. It carries names, versions and hashes, **never file content**. A hub without the module, or a connector that does not know the field, ignores it.

```json
{
  "skills": {
    "module": "on",
    "agents": [
      {
        "agent_id": "agent-…",
        "client": "claude",
        "digest": "sha256:…",
        "skills": [
          {
            "skill_id": "skl_…",
            "name": "release-notes",
            "folder": "conclave-release-notes",
            "version": 3,
            "package_hash": "sha256:…",
            "files": [{ "path": "SKILL.md", "sha256": "sha256:…", "size": 812 }],
            "restore_at": null
          }
        ]
      }
    ]
  }
}
```

- `agents` lists every agent of this PC whose client is Claude or Hermes, each with the skills it should have now. It **also** lists, with an empty `skills` list, every agent this PC reported as having a skill `installed`, `quarantined` or `refused` (a refused new version may leave an older copy on disk), even when its key was revoked, its team ended or its client changed to Codex. For those, `client` may be `"codex"` or null: remove by your own write records, not by client. Such an agent leaves the list once the connector has reported `removed` for each of its skills. For a skill it last reported `refused`, the connector reports `removed` once nothing of that skill is left for the agent, also when there was nothing to remove.
- An empty `skills` list means "remove every skill you installed for this agent". An agent the list does not name is not touched.
- `module: "off"` means the Skills module is off on the hub: the connector removes every skill it installed, for every agent. `agents` is empty then.
- `digest` is `sha256:` of the agent's skill list (`folder`, `version` and `package_hash` per skill, sorted by folder), so the connector can skip work when nothing changed.
- `restore_at` is set when the operator presses Restore on that agent's quarantined copy. **It is a token, not a time to compare:** when it is not null and differs from the last value the connector acted on for that agent and skill, the connector writes the approved version again once and reports `installed`, which clears it. The connector never compares it with its own clock.
- A locked PC gets `agents: []` with `module: "on"`, but the connector **does not remove** anything for a locked PC: it waits.
- An agent appears in the list only for its own PC (the PC that holds its key, or the PC that reported it installed).

## The download route

`GET /connector/v1/skills/:skill_id/files?version=<n>&path=<path>&agent=<agent_id>`, over the pinned connection with the PC's app key (like every connector route).

- Serves the file's bytes (`application/octet-stream`), with the header `x-conclave-sha256`.
- Only when the skill is, right now, in that agent's manifest at that version, and the agent belongs to this PC. Otherwise:
  - `403 skill_not_assigned` when the agent does not get the skill (or not on this PC, or the module is off for it);
  - `409 stale_manifest` when the version is no longer current (check in again);
  - `404 not_found` for an unknown file;
  - `423 lockdown` when the PC is locked (as every other connector route that hands out work).
- The connector checks each file's hash before writing, writes to a temporary folder, then renames it into place, and records each write in its own manifest (`record()`), so removal and uninstall touch only what it wrote.

## Reports from the connector

`POST /connector/v1/skills/report` with `{ events: [{ agent_id, skill_id, version, state, reason?, files? }] }`, at most 100 events.

- `state` is `installed`, `removed`, `quarantined` or `refused` (refused: the target folder exists and was not written by the connector, or the client has no place for skills).
- `files` lists the changed paths for `quarantined` (at most 64).
- A `quarantined` event is audited as `skill.quarantine` and shows in the operator's Needs you as a `skill_quarantine` row (tier 1, Safety and reach), with Restore as its one-click action. The row shows only while the agent still gets the skill and its key is still on that PC, and names the current approved version, which is what Restore writes. After Restore the row leaves until the connector reports again.
- An event is accepted only for an agent of this PC's manifest, and only for a skill that agent gets now or already has a record of on this PC. Others are ignored.
- A `removed` report for a skill that was installed sends the agent its "removed" notice (see "Notices"), but only when the agent is no longer offered a skill of that name anywhere. A copy last reported `refused` counts too, since an older copy may have been on disk. An agent that moved to another PC, or whose skill of that name was replaced by an older one from another project, is not told.

## On the PC (part 2, in short)

- **The guard.** Files the connector installed from an approved skill are checked against their own approved hash and left out of the folder's guard hash, so installing or updating a skill never lapses the folder's allowance. Any other file in a skills folder stays in the guard.
- **Changed installed copy.** It is not loaded and does not lock the folder: the connector moves it aside (quarantine, outside the client's skills folder), reports it, and waits for Restore.
- **Removal is exact.** Turned off, the agent leaving the team, the module off, a disconnect or an uninstall: the connector removes only files whose hash still matches what it wrote. A changed copy goes to quarantine instead.

## Notices

An agent is told at its next turn, with an ordinary notice, so a session does not keep relying on a skill that changed:

- **added**, when the operator turns a skill on for it or approves its first version;
- **changed**, when a new version becomes current;
- **removed**, when its PC reports the skill `removed`. That covers every way a skill goes: turned off, archived, the agent leaving the team, the module off for its team or the hub. When the module goes off, agents are also told by the module's own notice.
- **decided**, to the agent that suggested a skill or a change, when the operator accepts or declines it (see "Suggestions").

These notices are separate from the agent's brief. The brief lists its installed skills by name, in its "Tools you have" section; see `docs/agent-library.md` §5.1 in the core repository for how the brief is built.

## Usage

Knowing that a skill was used means reading transcripts, which the connector does only under the PC user's usage opt-in (off by default). v1 does not report usage: the API answers `usage: null`, and the console says nothing about use. A skill's line shows only what happened: its uses appear ("12 uses this week") only when there were some, and no line says "Nobody", "not reported", "Not used yet", "Use not known", "No PC yet" or "No approved version yet"; the Off chip already says that nobody gets a skill.

## Connector behavior

The hub keeps a library of approved skills and says at each check-in which ones every agent of this PC should have ([skills.md](skills.md): the `skills` field, the download route and the reports). The connector does the rest (`skills.mjs` on the disk, `skillsync.mjs` with the hub).

| Client | Where a skill goes |
|---|---|
| Claude Code | `.claude/skills/conclave-<name>/` in the agent folder |
| Hermes | `skills/conclave-<name>/` in the agent home, never in the user's `~/.hermes` |
| Codex | nowhere in this version. Codex does read skills from a project's `.agents/skills`, but how it treats a folder that is not a git repository is not documented and was not tried, so the hub lists no skills for Codex agents |

- **Install.** The check-in comes before the wake, so an agent's next turn sees what was turned on. Every file is downloaded and checked against its approved SHA-256, and the package against the limits, the path rules and the content rules below, before anything is written. It is written to a temporary folder in the connector's own folder and moved into place; an update moves the old version out first and puts it back if the new one cannot be placed. Files are never marked executable. Each skill is a manifest entry holding the hash of every file written. In a git clone, the line `.claude/skills/conclave-*/` is added to `.git/info/exclude` (unless `*` is already there), so a skill stays out of the user's commits; uninstall takes the line out.
- **No powers without a click.** An installed skill is left out of the folder guard, so the connector refuses one that would give itself powers, and does not rely on the hub for it. The `SKILL.md` header may hold only `name`, `description`, `license`, `version` and `metadata`, in the strict form of [skills.md](skills.md#front-matter): `allowed-tools`, `hooks`, any other key, a key twice, a quoted or indented key or a line that cannot be read refuses the package. The header starts and ends with a line that is exactly `---` and is at most 8 KB. A file named `SKILL.md` in a folder of the package, in any letter case, refuses it: Hermes reads such a file as a skill of its own, and its header could pass keys or packages to the agent. No `.md` file may hold `` !` ``, or three backticks or tildes followed by `!` anywhere in a line, the ways a skill runs a command when it loads, and every `.md` file must be UTF-8. The reason is reported to the console, and the same bytes are not downloaded again while the connector runs.
- **Never over someone else's folder.** A `conclave-<name>` folder the connector did not write, or a skills folder reached through a link, is left alone and reported as refused.
- **The guard.** The files of an intact installed skill are left out of the folder's guard hash, so installing, updating or removing a skill never lapses the folder's allowance. Any other file in a skills folder stays in the guard.
- **A changed copy.** A changed, added, linked or deleted file means the skill is no longer the approved one. The whole folder is moved to `quarantine/skills` in the connector's folder, where no client loads it, and reported with the changed paths; the folder is not locked. This is checked at each check-in, before each woken run and when a chat asks to work in the folder; `conclave check` only says so and moves nothing. A woken run is not started while a changed copy cannot be moved (it is in use, or a link is on the way). **A chat opened by hand loads the folder's skills before the connector looks,** so it can use a change made since the last of these checks. Files an operating system drops by itself (`.DS_Store`, `Thumbs.db`, `desktop.ini`) do not count; anything else a script leaves in its own skill folder does. **Restore** in the console writes the approved version again at the next check-in: `restore_at` is a token for one press, acted on once and never compared with the PC's clock. The moved copy is kept.
- **Removal is exact.** A skill turned off, an agent that no longer gets it, another skill taking its name, the module off, an agent switched to another client or no longer using the folder, a disconnect or an uninstall: only files whose hash still matches what was written are deleted. A changed copy is moved aside instead. The check-in lists, with no skills, an agent whose skills must all go, and the connector removes by its own records, whatever the folder's client now is. An agent the check-in does not list is left as it is, so a locked PC removes nothing. A skill whose agent folder cannot be found (deleted, or on a drive that is not plugged in) is also left as it is: its record is kept and it is not reported removed, so the hub goes on showing it as installed, and for Hermes its files stay in the agent home. A later check-in that finds the folder again carries on.
- **Reports.** `installed`, `removed`, `quarantined` and `refused` wait in `skills.json` until the hub takes them. `removed` is sent when an agent's last copy goes, also when that copy had been changed and is kept aside (the reason says so). For a skill last reported `refused`, it is sent once the agent no longer gets the skill and nothing of it is left on the PC.
- **Limits.** A folder gets skills once the connector knows its agent's hub id ([Folders](https://github.com/Humalio/Conclave/blob/main/docs/connector.md#folders)). A measure-only PC gets none.
