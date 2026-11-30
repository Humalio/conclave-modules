/**
 * Inviting someone to a project in one step (docs/onboarding.md#inviting-someone-to-a-project): the account if new, the
 * grant, an Independent person's workspace team and the agent invite, in one transaction, made by the services that make
 * each of them on its own. The hub sends nothing. This is about people, so it stays in its own files and moves with them
 * when they become a module.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/db.js';
import { tx } from '../db/db.js';
import type { Audit, Actor } from '../audit/audit.js';
import { KeyError } from '../keys/keys.js';
import type { Teams } from '../teams/teams.js';
import type { Users } from './accounts.js';
import type { GrantView, Collab } from '../admin/operatorAccounts.js';
import { agentTeams } from './switchEffects.js';
import type { Blueprint, ProjectRow } from '../blueprint/blueprint.js';
import type { Onboarding } from '../onboarding/onboarding.js';
import { randomToken } from '../util/crypto.js';

const DAY = 24 * 3600_000;
/** An external partner's account ends after this long unless the operator sets another date. */
export const EXTERNAL_DAYS = 90;
/** What a new grant shows, by preset. A person who works in a team, and their agent, need its tasks and its chat. */
const PRESET_PARTS: Record<Collab, string[]> = { viewer: ['blueprint'], teammate: ['blueprint', 'tasks', 'messages'], independent: ['blueprint', 'tasks', 'messages'] };
const TEAM_ROLES = ['coordinator', 'worker', 'reviewer', 'stakeholder', 'curator'] as const;
type TeamRole = (typeof TEAM_ROLES)[number];
const KEY = 'project_invite:';

const err = (code: string, msg: string) => new KeyError(code, msg);

/** What the invite made, so Withdraw offers to undo only that. Kept as one settings row per invite (no table of its own). */
interface InviteRecord {
  id: string; project_id: string; user_id: string; how: Collab;
  /** The agent invite, when the person brings an agent. */
  invite_id: string | null;
  created: { user: boolean; grant: boolean; team: string | null };
  created_by: string | null; created_at: number; expires_at: number; withdrawn_at: number | null;
}
interface Person { id: string; username: string; display_name: string | null; role: string; status: string; external: number; expires_at: number | null; last_login_at: number | null }

export type InviteState = 'invited' | 'signed_in' | 'pc_connected' | 'agent_ready';
export type Cleanup = 'account' | 'grant' | 'team';
export interface ProjectInviteView {
  id: string; user: { id: string; name: string; username: string }; how: Collab; created_at: number; expires_at: number;
  agent: { invite_id: string; team: { id: string; name: string; status: string }; team_role: string } | null;
  state: InviteState;
  /** Why the invite can go no further, or null while it can. */
  ended: 'expired' | 'withdrawn' | 'cancelled' | null;
  can_withdraw: boolean;
  /** What Withdraw can undo besides ending the code, each with whether it starts ticked (nobody has used it). */
  cleanup: { what: Cleanup; name: string; ticked: boolean }[];
}
export interface CreateInvite {
  user_id?: string;
  person?: { username: string; display_name?: string | null; external?: boolean; expires_at?: number | null; totp_required?: boolean };
  /** The preset, for a person with no grant on the project; one who has a grant keeps it. */
  how?: Collab;
  agent?: boolean;
  /** Teammate: the project team. A person with a grant: the team their agent joins. */
  team_id?: string;
  team_role?: string;
  role?: string | null;
  external_ok?: boolean;
  days?: number;
}

export interface ProjectInviteDeps { db: Db; audit: Audit; users: Users; teams: Teams; blueprint: Blueprint; onboarding: Onboarding; hubUrl: string }

/**
 * May this PC redeem the invite (module request `accept_enrollment`)? The PC the invite's own code paired, or one the same
 * person already paired with this hub through an invite of theirs. A PC added with the operator's code is nobody's.
 */
export function pcMayRedeem(db: Db, machineId: string, invite: { id: string; machine_id: string | null; owner_user_id: string }): boolean {
  if (invite.machine_id === machineId) return true;
  return !!db.prepare(`SELECT 1 x FROM onboarding_invites i WHERE i.machine_id=? AND i.owner_user_id=? AND i.id<>?
    AND EXISTS (SELECT 1 FROM enrolment_codes c WHERE c.machine_id=i.machine_id AND c.status='confirmed')`).get(machineId, invite.owner_user_id, invite.id);
}

export class ProjectInvites {
  constructor(private d: ProjectInviteDeps) {}

  private project(id: string): ProjectRow {
    const p = this.d.blueprint.project(id);
    if (!p) throw err('not_found', 'No such project.');
    return p;
  }
  private person(id: string): Person | undefined {
    return this.d.db.prepare('SELECT id, username, display_name, role, status, external, expires_at, last_login_at FROM admin_users WHERE id=?').get(id) as unknown as Person | undefined;
  }
  private projectName(id: string): string { return this.d.blueprint.project(id)?.name ?? id; }
  private liveTeams(projectId: string): { id: string; name: string; status: string }[] {
    return this.d.db.prepare("SELECT id, name, status FROM teams WHERE project_id=? AND status NOT IN ('stopped','done') ORDER BY created_at, id").all(projectId) as { id: string; name: string; status: string }[];
  }
  private rolesOf(teamId: string): TeamRole[] {
    const have = new Set((this.d.db.prepare('SELECT role FROM team_roles WHERE team_id=?').all(teamId) as { role: string }[]).map((r) => r.role));
    return TEAM_ROLES.filter((r) => have.has(r));
  }
  /** The role a further agent takes in a team: its coordinator while it has none (joined or invited), else a worker. */
  private defaultRole(teamId: string): TeamRole {
    const taken = this.d.db.prepare(`SELECT 1 x FROM team_members WHERE team_id=? AND role='coordinator' AND removed_at IS NULL
      UNION ALL SELECT 1 FROM onboarding_invites WHERE team_id=? AND team_role='coordinator' AND status='open' AND expires_at>?
      UNION ALL SELECT 1 FROM onboarding_slots s JOIN onboarding_requests q ON q.id=s.request_id WHERE q.team_id=? AND s.team_role='coordinator' AND s.status<>'closed' AND q.state='approved'`)
      .get(teamId, teamId, Date.now(), teamId);
    return taken ? 'worker' : 'coordinator';
  }
  /** Why no new team can be made in the project (the grant editor's rule, docs/multi-user.md §1.2b), or null. */
  private noWorkspace(p: ProjectRow): 'closed' | 'ecosystem' | 'single_team' | null {
    if (p.status === 'closed') return 'closed';
    if (this.d.blueprint.isEcosystem(p.id)) return 'ecosystem';
    return p.single_team && this.d.blueprint.contributingTeams(p.id).length ? 'single_team' : null;
  }
  /** The teams a grant lets the person's agents be in, and whether an agent can do team work there as the grant stands. */
  private grantTeams(g: GrantView): { id: string; name: string; status: string; works: boolean; roles: TeamRole[]; default_role: TeamRole }[] {
    const may = agentTeams(g);
    return this.liveTeams(g.project_id).filter((t) => may.has(t.id)).map((t) => ({ ...t, works: !!g.delegation.teams?.includes(t.id) && g.components.includes('tasks'),
      roles: this.rolesOf(t.id), default_role: this.defaultRole(t.id) }));
  }
  /** The projects where the person is Independent: their agents join only those workspaces. */
  private independentIn(grants: GrantView[]): { project_id: string; name: string; teams: string[] }[] {
    return grants.filter((g) => g.collab === 'independent').map((g) => ({ project_id: g.project_id, name: g.project_name ?? g.project_id, teams: g.contribute.teams }));
  }

  /** What the Invite someone sheet offers (GET /api/projects/:id/invite-options). */
  options(projectId: string) {
    const p = this.project(projectId), now = Date.now();
    const people = (this.d.db.prepare("SELECT id FROM admin_users WHERE role='member' AND status='active' AND (expires_at IS NULL OR expires_at>?) ORDER BY lower(COALESCE(display_name, username))").all(now) as { id: string }[])
      .map(({ id }) => {
        const u = this.person(id)!, grants = this.d.users.grants(id), g = grants.find((x) => x.project_id === p.id);
        return { id, name: u.display_name || u.username, username: u.username, external: !!u.external,
          grant: g ? { collab: g.collab, tuned: g.collab_tuned, teams: this.grantTeams(g) } : null,
          independent_in: this.independentIn(grants).filter((x) => x.project_id !== p.id) };
      });
    return { project: { id: p.id, key: p.key, name: p.name, status: p.status }, hub_url: this.d.hubUrl, no_workspace: this.noWorkspace(p),
      teams: this.liveTeams(p.id).map((t) => ({ ...t, roles: this.rolesOf(t.id), default_role: this.defaultRole(t.id) })), people };
  }

  /** A free team name for a person's workspace. */
  private workspaceName(person: string, projectKey: string): string {
    const taken = new Set((this.d.db.prepare('SELECT name FROM teams').all() as { name: string }[]).map((t) => t.name.trim().toLowerCase()));
    const fit = (tail: string) => `${`${person}'s workspace`.slice(0, 80 - tail.length).trimEnd()}${tail}`;
    let n = fit('');
    if (taken.has(n.toLowerCase())) n = fit(` (${projectKey})`);
    for (let i = 2; taken.has(n.toLowerCase()); i++) n = fit(` (${projectKey} ${i})`);
    return n;
  }
  /** An Independent person's workspace: a new empty team inside the project, running at once, whose coordinator gets only the default rights. */
  private makeWorkspace(p: ProjectRow, person: string, actor: Actor): string {
    const team = this.d.teams.create({ name: this.workspaceName(person, p.key), goal: `The work of ${person} in ${p.name}.`, members: [], project_id: p.id }, actor);
    this.d.blueprint.openTeamPart(team.id, { kind: 'operator', id: actor.id });
    // A hub's default way of working may switch these on for a new team; this one belongs to the person, who decides.
    this.d.teams.update(team.id, { coordinator_decides_blueprint: false, coordinator_records_done: false, recruiting: 'off' }, actor);
    // Their agent writes here as soon as it joins, with nobody to press Start.
    this.d.teams.start(team.id, actor);
    return team.id;
  }

  /**
   * POST /api/projects/:id/invites: everything or nothing. A new person's generated password is returned once, here, and
   * is neither stored in clear nor audited. A person who already has a grant on the project keeps it unchanged.
   */
  create(projectId: string, a: CreateInvite, actor: Actor) {
    const p = this.project(projectId);
    if (!!a.user_id === !!a.person) throw err('invalid_argument', 'Say who: someone already on this hub, or a new person.');
    const days = a.days ?? 7;
    if (!Number.isInteger(days) || days < 1 || days > 90) throw err('invalid_argument', 'The invite stays open from 1 to 90 days.');
    const out = tx(this.d.db, () => {
      const now = Date.now();
      let password: string | null = null, userId = a.user_id ?? '';
      if (a.person) {
        const external = !!a.person.external;
        const made = this.d.users.create({ username: a.person.username, display_name: a.person.display_name, role: 'member', external,
          expires_at: a.person.expires_at === undefined ? (external ? now + EXTERNAL_DAYS * DAY : null) : a.person.expires_at, totp_required: a.person.totp_required }, actor);
        password = made.password; userId = made.user.id;
      }
      const u = this.person(userId);
      if (!u) throw err('not_found', 'No such person.');
      if (u.role !== 'member') throw err('invalid_argument', 'Admins already see every project, so there is nobody to invite.');
      if (u.status !== 'active' || (u.expires_at !== null && u.expires_at <= now)) throw err('invalid_state', "This person's access to the hub has ended. Enable the account first.");
      const name = u.display_name || u.username, grants = this.d.users.grants(userId), kept = grants.find((g) => g.project_id === p.id), agent = !!a.agent;
      let how: Collab, teamId: string | null = null, teamRole: string | null = null, madeTeam: string | null = null;

      if (kept) {
        how = kept.collab;
        if (a.how && a.how !== kept.collab) throw err('invalid_argument', `${name} already has access to ${p.name}, and an invite keeps it as it is. Change it on their access screen.`);
        if (!agent) throw err('invalid_argument', `${name} already has access to ${p.name}, so there is only their agent to add.`);
        const teams = this.grantTeams(kept);
        const team = a.team_id ? teams.find((t) => t.id === a.team_id) : teams.length === 1 ? teams[0] : undefined;
        if (!team) throw err('invalid_state', teams.length ? `Choose the team ${name}'s agent joins: one their access here names.` : `${name}'s access to ${p.name} names no running team for their agents. Add one on their access screen first.`);
        teamId = team.id;
        teamRole = a.team_role ?? team.default_role;
      } else {
        how = a.how ?? (agent ? 'independent' : 'viewer');
        if (how === 'viewer' && agent) throw err('invalid_argument', 'A Viewer writes nothing, so they bring no agent. Choose Teammate or Independent.');
        if (how !== 'viewer' && u.external && !a.external_ok) throw err('invalid_argument', `${name} is an external partner. Tick that they may write here, or choose Viewer.`);
        if (how === 'independent') {
          const why = this.noWorkspace(p);
          if (why) throw err('invalid_state', why === 'single_team' ? `This project takes one team. Allow more teams in its settings to make one for ${name}.`
            : why === 'closed' ? `${p.name} is closed, so no new team can be made in it. Reopen it first.` : `${p.name} is an ecosystem: it groups projects and has no teams of its own.`);
          teamId = madeTeam = this.makeWorkspace(p, name, actor);
          if (agent) teamRole = 'coordinator';
        } else if (how === 'teammate') {
          const team = this.liveTeams(p.id).find((t) => t.id === a.team_id);
          if (!team) throw err('invalid_argument', `Choose the team of ${p.name} that ${name} works in.`);
          teamId = team.id;
          if (agent) teamRole = a.team_role ?? this.defaultRole(team.id);
        }
        this.d.users.addGrant(userId, { project_id: p.id, collab: how, components: PRESET_PARTS[how], may_export: how === 'teammate' && !u.external,
          ...(how === 'teammate' ? { collab_role: 'contributor' as const } : {}), ...(teamId ? { contribute: { teams: [teamId], external_ok: !!u.external } } : {}),
          delegation: { teams: agent && teamId ? [teamId] : [] } }, actor);
        // An Independent person's workspace is walled (docs/blueprint.md §3.1), as saving the grant by hand walls it.
        if (how === 'independent') this.d.blueprint.setWalls(p.id, [...this.d.blueprint.wallsOf(p.id), teamId!], { kind: 'operator', id: actor.id });
      }

      let inviteId: string | null = null;
      if (agent) {
        const elsewhere = this.independentIn(this.d.users.grants(userId));
        if (elsewhere.length && !elsewhere.some((x) => x.teams.includes(teamId!))) throw err('invalid_state', `${name}'s agents can't join this team while ${name} is Independent in ${elsewhere.map((x) => x.name).join(' and ')}: they work only in those workspaces.`);
        inviteId = this.d.onboarding.createInvite({ team_id: teamId!, team_role: teamRole!, role: a.role || null, owner_id: userId, days }, actor).id;
      }
      const rec: InviteRecord = { id: `pin_${randomToken(10)}`, project_id: p.id, user_id: userId, how, invite_id: inviteId,
        created: { user: !!a.person, grant: !kept, team: madeTeam }, created_by: actor.id, created_at: now, expires_at: now + days * DAY, withdrawn_at: null };
      this.save(rec);
      this.d.audit.event(actor, 'onboarding.project_invite_created', { kind: 'project', id: p.id },
        { project_invite: rec.id, user: userId, how, new_user: !!a.person, grant: kept ? null : p.id, team: madeTeam, invite: inviteId, days });
      return { rec, password, username: u.username };
    });
    return { invite: this.view(out.rec), welcome: out.password === null ? null : { hub_url: this.d.hubUrl, username: out.username, password: out.password } };
  }

  private save(r: InviteRecord): void {
    this.d.db.prepare('INSERT INTO system_settings(key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at').run(KEY + r.id, JSON.stringify(r), Date.now());
  }
  private allRecords(): InviteRecord[] {
    return (this.d.db.prepare('SELECT value FROM system_settings WHERE substr(key,1,?)=?').all(KEY.length, KEY) as { value: string }[])
      .map((r) => JSON.parse(r.value) as InviteRecord);
  }
  private records(projectId: string): InviteRecord[] {
    return this.allRecords().filter((r) => r.project_id === projectId).sort((a, b) => b.created_at - a.created_at);
  }

  /**
   * Does another invite of the same person still need their account, or (given its project) their access there? One still
   * on its way does, and so does one already taken up: its agent is in, or the person signed in to an invite with no agent.
   */
  private reliedOn(r: InviteRecord, projectId: string | null): boolean {
    const now = Date.now(), inProject = projectId ?? '';
    // Agent invites, made here or with Add → A collaborator's agent.
    if (this.d.db.prepare(`SELECT 1 x FROM onboarding_invites i JOIN teams t ON t.id=i.team_id WHERE i.owner_user_id=? AND i.id<>? AND (?='' OR t.project_id=?)
      AND ((i.status='open' AND i.expires_at>?) OR (i.status='redeemed' AND EXISTS (SELECT 1 FROM agents a WHERE a.id=i.agent_id AND a.status<>'archived')))`)
      .get(r.user_id, r.invite_id ?? '', inProject, inProject, now)) return true;
    const signedIn = !!this.person(r.user_id)?.last_login_at;
    return this.allRecords().some((x) => x.id !== r.id && x.user_id === r.user_id && x.invite_id === null && x.withdrawn_at === null
      && (projectId === null || x.project_id === projectId) && (signedIn || x.expires_at > now));
  }

  /** Nothing was ever put in the workspace the invite made: no member, task, Blueprint item of its own, or other way in. */
  private empty(teamId: string, ownInvite: string | null): boolean {
    return !this.d.db.prepare(`SELECT 1 x FROM team_members WHERE team_id=? AND removed_at IS NULL
      UNION ALL SELECT 1 FROM tasks WHERE team_id=?
      UNION ALL SELECT 1 FROM bp_items WHERE deleted_at IS NULL AND ((team_id=? AND kind NOT IN ('module','line')) OR parent_key IN (SELECT key FROM bp_items p WHERE p.project_id=bp_items.project_id AND p.team_id=? AND p.kind IN ('module','line') AND p.deleted_at IS NULL))
      UNION ALL SELECT 1 FROM onboarding_invites WHERE team_id=? AND status='open' AND expires_at>? AND id<>?
      UNION ALL SELECT 1 FROM onboarding_requests q WHERE q.team_id=? AND q.state IN ('waiting','changes_requested','approved') AND NOT EXISTS (SELECT 1 FROM onboarding_invites i WHERE i.request_id=q.id AND i.id=?)`)
      .get(teamId, teamId, teamId, teamId, teamId, Date.now(), ownInvite ?? '', teamId, ownInvite ?? '');
  }

  /** One invite as the project's People card shows it, every state read from what the hub knows. */
  private view(r: InviteRecord): ProjectInviteView {
    const now = Date.now(), u = this.person(r.user_id), name = u?.display_name || u?.username || r.user_id;
    const i = r.invite_id ? this.d.db.prepare('SELECT * FROM onboarding_invites WHERE id=?').get(r.invite_id) as { id: string; team_id: string; team_role: string; status: string; expires_at: number; machine_id: string | null; request_id: string | null } | undefined : undefined;
    const request = i?.request_id ? (this.d.db.prepare('SELECT state FROM onboarding_requests WHERE id=?').get(i.request_id) as { state: string } | undefined)?.state : undefined;
    const connected = !!i && (i.status === 'redeemed' || (!!i.machine_id && !!this.d.db.prepare("SELECT 1 x FROM enrolment_codes WHERE machine_id=? AND status='confirmed'").get(i.machine_id)));
    const state: InviteState = request === 'collected' ? 'agent_ready' : connected ? 'pc_connected' : u?.last_login_at ? 'signed_in' : 'invited';
    // With no agent, signing in is all there is to wait for.
    const done = i ? state === 'agent_ready' : state !== 'invited';
    const expires = i?.expires_at ?? r.expires_at;
    const ended: ProjectInviteView['ended'] = done ? null
      : i?.status === 'revoked' ? 'withdrawn'
        : i?.status === 'redeemed' ? (request && ['cancelled', 'denied', 'withdrawn'].includes(request) ? 'cancelled' : null)
          : i?.status === 'expired' || expires <= now ? 'expired' : null;
    const cleanup: ProjectInviteView['cleanup'] = [];
    if (!done) {
      const used = !!u?.last_login_at && u.last_login_at >= r.created_at;
      if (r.created.user && u?.status === 'active' && !this.reliedOn(r, null)) cleanup.push({ what: 'account', name, ticked: !u.last_login_at });
      if (r.created.grant && this.d.users.grants(r.user_id).some((g) => g.project_id === r.project_id) && !this.reliedOn(r, r.project_id)) cleanup.push({ what: 'grant', name: this.projectName(r.project_id), ticked: !used });
      const w = r.created.team ? this.d.teams.team(r.created.team) : null;
      // Ticked with the access: a workspace archived while the person keeps their access would leave it naming a stopped team.
      if (w && w.status !== 'stopped' && w.status !== 'done' && this.empty(w.id, r.invite_id)) cleanup.push({ what: 'team', name: w.name, ticked: !used });
    }
    const team = i ? this.d.teams.team(i.team_id) : null;
    return { id: r.id, user: { id: r.user_id, name, username: u?.username ?? r.user_id }, how: r.how, created_at: r.created_at, expires_at: expires,
      agent: i ? { invite_id: i.id, team: { id: i.team_id, name: team?.name ?? i.team_id, status: team?.status ?? 'stopped' }, team_role: i.team_role } : null,
      state, ended, can_withdraw: !done, cleanup };
  }

  peopleWithAccess(projectId: string) {
    return this.d.db.prepare(`SELECT u.id, COALESCE(NULLIF(u.display_name,''),u.username) AS name, g.collab
      FROM user_project_grants g JOIN admin_users u ON u.id=g.user_id
      WHERE g.project_id=? AND u.status='active' AND u.expired_at IS NULL AND (u.expires_at IS NULL OR u.expires_at>?)
      ORDER BY name COLLATE NOCASE,u.id`).all(projectId,Date.now());
  }

  /** GET /api/projects/:id/invites: the invites still worth showing. A finished one leaves once its open days are over. */
  list(projectId: string): ProjectInviteView[] {
    this.project(projectId);
    const now = Date.now();
    return this.records(projectId).filter((r) => r.withdrawn_at === null).map((r) => this.view(r)).filter((v) => v.can_withdraw || v.expires_at > now);
  }

  /**
   * Withdraw, before the agent is ready: the code ends (and a setup the PC has not picked up is cancelled). Everything
   * else stays unless the operator ticks it, and only what this invite made is on offer.
   */
  withdraw(projectId: string, id: string, undo: Partial<Record<Cleanup, boolean>>, actor: Actor) {
    const r = this.records(projectId).find((x) => x.id === id);
    if (!r) throw err('not_found', 'No such invite.');
    if (r.withdrawn_at !== null) throw err('invalid_state', 'This invite is already withdrawn.');
    const v = this.view(r);
    if (!v.can_withdraw) throw err('invalid_state', v.agent ? 'The agent is ready, so there is no invite left to withdraw. Change their access, or remove the agent, instead.' : `${v.user.name} has signed in, so there is no invite left to withdraw. Change their access instead.`);
    const chosen = (['grant', 'account', 'team'] as const).filter((k) => undo[k]);
    for (const k of chosen) {
      if (v.cleanup.some((c) => c.what === k)) continue;
      if (k === 'team') throw err('invalid_state', 'The workspace team is no longer empty, so it stays.');
      const thing = k === 'account' ? 'account' : 'access';
      if ((k === 'account' ? r.created.user : r.created.grant) && this.reliedOn(r, k === 'account' ? null : r.project_id)) throw err('invalid_state', `Another invite of theirs still needs that ${thing}, so it stays.`);
      throw err('invalid_state', `This invite did not ${k === 'account' ? 'make' : 'add'} that ${thing}, so it stays.`);
    }
    tx(this.d.db, () => {
      if (r.invite_id) {
        const i = this.d.db.prepare('SELECT status, expires_at, request_id FROM onboarding_invites WHERE id=?').get(r.invite_id) as { status: string; expires_at: number; request_id: string | null } | undefined;
        if (i?.status === 'open' && i.expires_at > Date.now()) this.d.onboarding.revokeInvite(r.invite_id, actor);
        else if (i?.status === 'redeemed' && i.request_id && this.d.db.prepare("SELECT 1 x FROM onboarding_requests WHERE id=? AND state='approved'").get(i.request_id)) this.d.onboarding.cancel(i.request_id, 'The project invite was withdrawn.', actor);
      }
      if (chosen.includes('grant')) this.d.users.removeGrant(r.user_id, r.project_id, actor);
      if (chosen.includes('account')) this.d.users.setStatus(r.user_id, 'disabled', actor);
      if (chosen.includes('team')) {
        const team = r.created.team!, walls = this.d.blueprint.wallsOf(r.project_id);
        if (walls.includes(team)) this.d.blueprint.setWalls(r.project_id, walls.filter((t) => t !== team), { kind: 'operator', id: actor.id });
        this.d.teams.stop(team, actor);
      }
      this.save({ ...r, withdrawn_at: Date.now() });
      this.d.audit.event(actor, 'onboarding.project_invite_withdrawn', { kind: 'project', id: r.project_id },
        { project_invite: r.id, user: r.user_id, invite: r.invite_id, removed: chosen });
    });
    return { removed: chosen };
  }
}

/** The routes, all for the admin, behind the same sign-in and two-factor rule as every other change of access. */
export function registerProjectInviteApi(api: FastifyInstance, invites: ProjectInvites, actor: (req: FastifyRequest) => Actor): void {
  const param = (req: FastifyRequest, k: 'id' | 'invite') => (req.params as Record<string, string>)[k]!;
  const text = z.string().min(1).max(100);
  const person = z.object({ username: z.string().min(1).max(64), display_name: z.string().max(120).nullable().optional(), external: z.boolean().optional(),
    expires_at: z.number().int().nullable().optional(), totp_required: z.boolean().optional() }).strict();
  const createIn = z.object({ user_id: text.optional(), person: person.optional(), how: z.enum(['viewer', 'teammate', 'independent']).optional(), agent: z.boolean().optional(),
    team_id: text.optional(), team_role: z.enum(TEAM_ROLES).optional(), role: z.string().max(30).nullable().optional(), external_ok: z.boolean().optional(), days: z.number().int().optional() }).strict();
  const withdrawIn = z.object({ account: z.boolean().optional(), grant: z.boolean().optional(), team: z.boolean().optional() }).strict();
  api.get('/api/projects/:id/invite-options', async (req) => invites.options(param(req, 'id')));
  api.get('/api/projects/:id/invites', async (req) => ({ invites: invites.list(param(req, 'id')), people: invites.peopleWithAccess(param(req, 'id')) }));
  api.post('/api/projects/:id/invites', async (req) => invites.create(param(req, 'id'), createIn.parse(req.body ?? {}), actor(req)));
  api.post('/api/projects/:id/invites/:invite/withdraw', async (req) => invites.withdraw(param(req, 'id'), param(req, 'invite'), withdrawIn.parse(req.body ?? {}), actor(req)));
}
