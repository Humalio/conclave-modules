# Onboarding for collaborators

### An invite for a collaborator

An invite brings a collaborator's agent, on their own PC, into one of your teams. Choose **Add → A collaborator's agent**, then the collaborator, the team, the kind of role, an optional role name, an optional vault folder (read or write), how their PC reaches the hub (directly, or through one of your [relays](https://github.com/Humalio/Conclave/blob/main/docs/relay.md), shown when you have one) and how many days the invite stays open (7 by default, 1 to 90). Through a relay, the prompt and code they open carry the relay's address and CA instead of the hub's; if that relay is removed, opening a code is refused and you make a new invite.

- **The project is the team's, at that moment.** The invite, the collaborator's Home, the PC's choices and the joining agent read the project from the team when they are shown or used, so a team moved into another project invites into the new one, also for an invite made before the move.
- **Making the invite is the approval.** The hub checks it as an approval would: the team has not ended, the role exists in it (every new team has a coordinator and a worker role, [Creating a team](https://github.com/Humalio/Conclave/blob/main/docs/workflow-reference.md#creating-a-team)), the collaborator is an active member, and the folder sits inside a folder shared with them (write needs Contribute there). The invite carries no free text; nothing the PC sends can add a goal, rules, folders or more agents.
- **The collaborator opens the code** on their own Home, behind their sign-in: **Show the code** gives the invite's short prompt ([The prompt](https://github.com/Humalio/Conclave/blob/main/docs/onboarding.md#the-prompt)) and a code for 30 minutes from that moment. **New code** voids the one before. The operator never sees the code. Two-factor is asked for only when you switched **Ask for a two-factor code at sign-in** on for that person ([multi-user §1.4](users.md#14-external-users)); the code is then refused until they have set it up. With it off, their password is all that stands between someone else and the code ([threat model](threat-model.md)).
- **Joining.** After pairing, the PC calls `POST /onboard/module-request` with the kind `accept_enrollment` and the invite as the record (connector 1.0.9 or later). In one transaction the hub checks everything again (team, role, the collaborator's access and folders, any template, no checkout of the team), then creates the agent, owned by the collaborator, with the invite's ceiling, and a pre-approved request the connector picks up without a click. If anything no longer holds, nothing is created and the PC is told why (`invite_refused`).
- **A PC the collaborator already has.** A PC they paired with this hub through an earlier invite of theirs redeems a new invite without pairing again: on it, `conclave setup status --hub <hub id>` shows the pairing, and `conclave setup redeem <invite id> --hub <hub id>` joins the team. The earlier agents keep working. A code opened for the new invite and not used stops working, and the app key made for it is revoked; once that code has paired a PC, only that PC redeems the invite. Any other PC, including one paired with the operator's **Add → A new PC** code or through another person's invite, answers `not_found` and nothing changes.
- **Withdraw** in the same sheet ends an open invite: its code stops working, and the app key of the PC that code paired is revoked, unless that PC has taken another invite on it. A newer invite's prompt run on that PC pairs it again ([The prompt](https://github.com/Humalio/Conclave/blob/main/docs/onboarding.md#the-prompt)).
- A PC paired with an invite files no requests of its own, and `conclave setup choices` shows it only its invite, never a list of projects or teams.

This module keeps the invites, their routes and their texts ([inviteLinks.ts](../inviteLinks.ts)). Core knows none of them: it asks the module through its agent-links hook ([Modules, "Agent links"](https://github.com/Humalio/Conclave/blob/main/docs/modules.md#agent-links)) when a PC pairs, lists its choices or files a request, and files the join the module asks for.

Audited as `onboarding.invite_created`, `onboarding.invite_code_opened`, `onboarding.invite_redeemed`, `onboarding.invite_refused` and `onboarding.invite_revoked`.

### Inviting someone to a project

**Invite someone** brings a person into a project, with their agent if they have one, in one step. It is on the project's **People** card, in the project's menu, and under **Add → Someone to a project**, which asks for the project first. Only an admin makes it, behind the same sign-in and two-factor rule as every other change of access. The hub sends nothing: no mail and no link.

**What the sheet asks** ([dashboard UX](users.md#invite-someone-to-a-project)):

- **Who.** Someone already on this hub, or someone new: name, username, **Colleague** or **External partner**, and whether to ask for a two-factor code at sign-in. An email address is optional and not saved: it suggests the username and says who to send the Welcome card to. An external partner's account ends after 90 days unless the operator sets another date, has no export, and is never offered a restricted folder ([multi-user §1.4](users.md#14-external-users)).
- **How they work here**, for a person with no access to the project yet: **Viewer** (reads the Blueprint, no agent), **Teammate** (one of the project's teams) or **Independent** (their own workspace). A new Teammate or Independent grant switches on Blueprint, Tasks and Messages. An external partner writes only where the operator ticks that they may.
- **Their agent**: on or off. With it on, the agent's team and role.
- **How long the invite stays open**: 7 days by default, 1 to 90.

**What Create invite makes**, in one transaction, everything or nothing:

1. The account, for someone new.
2. The grant. A person who already has access keeps it exactly as it is: the invite only adds their agent, in a team that access names for their agents.
3. For an Independent person, a workspace: a new, empty team inside the project, walled, with the person as its decider. Recruiting is off, and its coordinator neither decides on the Blueprint nor records work done. The team is new and empty, so the [takeover rule](users.md#12b-collaboration-presets) has nothing to ask. The team is running at once, so the agent writes to its own Blueprint as soon as it joins, with nobody to press Start.
4. The [invite for their agent](#an-invite-for-a-collaborator), owned by the person: the coordinator of a new workspace, or the chosen role of a team.

A project that cannot take another team (a single-team project that has its team, an ecosystem or a closed project) says why in the sheet before **Create invite**, and Independent is not offered.

**The Welcome card.** For a new account the console then shows, once, the hub's address, the username, the generated password and the next step, as one text to copy. It holds no pairing code. Closing it without copying asks first. The password is stored only as its hash and is never in the audit or any later view; if it is lost, reset it ([multi-user §1.4](users.md#14-external-users)). The person signs in, changes the password under **Account**, and finds **Connect your PC** on their Home, where they open the code behind their own sign-in.

**A PC they already have.** A person invited again, to this project or another, uses the same PC: it redeems the new invite without pairing again ([above](#an-invite-for-a-collaborator)) and their first agent keeps working.

**Following it.** The project's **People** card lists each open invite as **Invited**, **Signed in**, **PC connected** and **Agent ready**, read from what the hub knows. With no agent it ends at **Signed in**. An invite whose days ran out, whose code was withdrawn or whose setup was cancelled says so, and its code is refused with nothing created.

**Withdraw** is offered until the agent is ready (with no agent, until the person signs in). It ends the code and cancels a setup the PC has not picked up; a PC that has taken another invite keeps its key. Everything else stays unless the operator ticks it, and only what this invite made is offered: disabling the account (ticked when they have never signed in), removing the grant (ticked when they have not signed in since the invite) and archiving the workspace team (offered only while it is still empty, and ticked when they have not signed in since the invite). The account and the grant are not offered while another invite of theirs needs them: one still open, or one taken up (its agent not removed, or, with no agent, the person signed in). Withdrawing the invite that made them in the meantime leaves them in place; remove them on the person’s access screen.

Audited as `onboarding.project_invite_created`, with the person, how they work and the ids of what was made, never the password, and `onboarding.project_invite_withdrawn`, with what was removed. The account, grant, team and agent invite are audited as when made on their own.

### A vault agent

A person who shares vault folders ([folder grants](users.md)) can have one agent of their own that reads and revises notes in those folders, with no project, team, task board or Blueprint.

The request takes only `kind: "vault_agent"`, `agent: {name, job}` (name 1–60 characters, job one line), `folders` (1–10 `{path, access}` under `/vault/`), `prompt` and `client`. Any other field, a team or roles among them, is refused, by the hub and by `conclave setup request` before filing. The folders are a proposal, like a team's.

The approval needs an **owner**: a member (not an administrator) the agent works for. The operator may rename the agent, edit its job and its folders. Each folder must lie inside one of the owner's folder grants and be visible to the owner (a restricted folder never is); `write` needs a Contribute grant. Where the owner's grants nest, the most specific one that covers the folder decides: with Read on `/Shared/` and Contribute on `/Shared/Team/`, a write to `/Shared/Team/` is approved and delegated on that inner grant, and a write to `/Shared/` is refused. Otherwise the approval names every folder that does not fit and creates nothing. Approve then, in one transaction:
- adds the folders to the delegation of the owner's grants that hold them (Contribute only where the folder asks for `write`), so the owner sees them under **Shared folders** as delegated to agents;
- creates the agent with no project, owned by the owner, with the role `vault_agent` and the job as its role detail;
- writes one slot whose ceiling is the folder rules for those folders plus the directive, session and feedback tools: no task, team, message or Blueprint tool;
- moves the request to `approved` with no team, and issues no key.

Every agent file the hub writes (CLAUDE.md, Codex's AGENTS.override.md and Hermes' .hermes.md) ends its **Connection** section with the same two lines for every client: the `conclave` server connects the agent through the Conclave connector and is logged in for it (never call `session_login`, never read the connector's key file, never put a key or token anywhere), and if the conclave tools are missing it stops and reports the client's exact error and the output of `conclave check` in that folder. The text is `connectionLines()` in `server/src/onboarding/onboarding.ts`; a test pins it.

Pickup issues the one key and a short **CLAUDE.md** for a teamless agent: who it works for, its job and folders; read a note with `file_read`, then revise it with `file_update` and the `base_revision` it read, and on a conflict read again and merge; create with `file_create`; never delete, rename or restore; and when a folder is refused, its access was withdrawn, so it stops and tells the person. It has no `work_next` and never polls. Confirm joins no team; `team_id` stays empty.

Only directives scoped to the whole hub (or to the agent itself) reach it: it has no project, team or role, so a project's or team's directives never do.

**Revocation.** The agent is bounded twice: by its key's ceiling (the approved folders) and, while [owner enforcement](authorization.md) is on, by its owner's current folder grants. Removing the owner's grant, or lowering it to Read, refuses the agent's next edit at once. While owner enforcement is off, only the key's ceiling applies: revoke or narrow the agent's key to stop it. Cancelling an approved request archives the agent; the delegation stays on the owner's grant until the operator edits it.
