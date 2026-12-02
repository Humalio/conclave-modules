/**
 * Collaborator invites (docs/onboarding.md#an-invite-for-a-collaborator), the Users module's agent links (docs/modules.md,
 * "Agent links"): the operator invites a collaborator to one team and role, the collaborator opens the pairing code in
 * their own console, and the PC that pairs with it, or another PC of theirs, joins that team and role and asks nothing.
 * Core asks through the AgentLinks hook and files the join with the kit it hands over (`fileJoin`).
 */
import {
  type Actor, type AgentLinks, type AgentLinksKit, type Credential, type Db, type FolderIn, KeyError, type Machine, StatusError,
  TEAM_ROLES, type TeamRole, randomToken, tx,
} from '../modules/api.js';
import type { Users } from './accounts.js';
import { accountInviteRecords, type InviteRecords, type InviteRow } from './inviteRecords.js';

const DAY = 24 * 3600_000;
const ROLE_RE = /^[a-z][a-z0-9_]{0,29}$/;
const sys: Actor = { kind: 'system', id: null };
const fail = (code: string, msg: string) => new KeyError(code, msg);
const notFound = () => fail('not_found', 'Not allowed, or does not exist.');
const parse = <T>(s: string | null, d: T): T => { if (s === null) return d; try { return JSON.parse(s) as T; } catch { return d; } };

export interface InviteView { id: string; team: { id: string; name: string }; project: string | null; role: string; team_role: TeamRole; owner: { id: string; name: string }; folders: FolderIn[]; template_id: string | null; bound: boolean; relay_id: string | null;
  status: InviteRow['status']; created_at: number; expires_at: number; pc: { id: string; name: string } | null; code_opened_at: number | null; paired: boolean; request_id: string | null; agent_id: string | null; redeemed_at: number | null }

/**
 * May this PC redeem the invite (module request `accept_enrollment`)? The PC the invite's own code paired, or one the same
 * person already paired with this hub through an invite of theirs. A PC added with the operator's code is nobody's.
 */
export function pcMayRedeem(db: Db, machineId: string, invite: { id: string; machine_id: string | null; owner_user_id: string }): boolean {
  if (invite.machine_id === machineId) return true;
  return !!db.prepare(`SELECT 1 x FROM onboarding_invites i WHERE i.machine_id=? AND i.owner_user_id=? AND i.id<>?
    AND EXISTS (SELECT 1 FROM enrolment_codes c WHERE c.machine_id=i.machine_id AND c.status='confirmed')`).get(machineId, invite.owner_user_id, invite.id);
}

export class InviteLinks implements AgentLinks {
  private readonly db: Db;
  private readonly rec: InviteRecords;
  constructor(private readonly users: Users, private readonly k: AgentLinksKit) { this.db = k.db; this.rec = accountInviteRecords(k.db); }

  /** The invite records, while the module is on; off, every invite is out of reach. */
  private get records(): InviteRecords {
    if (!this.k.enabled()) throw notFound();
    return this.rec;
  }

  // ── The hook core asks ──
  paired(pcId: string) {
    const inv = this.k.enabled() ? this.rec.byMachine(pcId, 'open') : undefined;
    if (!inv) return null;
    const v = this.view(inv);
    return { code_kind: 'invite', invite: { id: v.id, project: v.project, team: v.team, role: v.role } };
  }
  choices(app: Credential) {
    const inv = this.inviteOf(app);
    if (!inv) return null;
    const v = this.view(this.live(inv));
    return { kind: 'invite', invite: { id: v.id, project: v.project, team: v.team, role: v.role, status: v.status } };
  }
  requestRefusal(app: Credential): string | null {
    return this.inviteOf(app) ? 'This PC was paired with an invite: it joins the invited team and role, and files no requests of its own.' : null;
  }
  /** A checkout moves the agent of a PC that joined on an invite for its invited person. */
  pcOwner(pcId: string): string | null {
    return this.k.enabled() ? this.rec.byMachine(pcId, 'redeemed')?.owner_user_id ?? null : null;
  }

  // ── Invites ──
  private row(id: string): InviteRow {
    const v = typeof id === 'string' ? this.records.get(id) : undefined;
    if (!v) throw fail('not_found', 'Invite not found');
    return v;
  }
  /** The invite a PC was paired for, or null for a PC the operator added (an operator code). */
  private inviteOf(app: Credential): InviteRow | null {
    if (!this.k.enabled() || !app.machine_id) return null;
    return this.rec.byMachine(app.machine_id) ?? null;
  }
  /** An open invite past its end becomes expired the first time anyone looks at it. */
  private live(v: InviteRow): InviteRow {
    if (v.status === 'open' && v.expires_at <= Date.now()) {
      this.rec.end(v.id, 'expired', Date.now());
      return { ...v, status: 'expired' };
    }
    return v;
  }
  view(v: InviteRow): InviteView {
    const team = this.k.teams.team(v.team_id), u = this.db.prepare('SELECT username, display_name FROM admin_users WHERE id=?').get(v.owner_user_id) as { username: string; display_name: string | null } | undefined;
    const pc = v.machine_id ? this.k.keys.machine(v.machine_id) : null;
    return { id: v.id, team: { id: v.team_id, name: team?.name ?? v.team_id }, project: team ? this.k.teams.projectName(team) : null, role: v.role, team_role: v.team_role as TeamRole,
      owner: { id: v.owner_user_id, name: u?.display_name || u?.username || v.owner_user_id }, folders: parse<FolderIn[]>(v.folders, []), template_id: v.template_id, bound: !!v.bound, relay_id: v.relay_id ?? null,
      status: v.status, created_at: v.created_at, expires_at: v.expires_at, pc: pc ? { id: pc.id, name: pc.name } : null, code_opened_at: v.code_opened_at,
      paired: v.machine_id ? this.k.codePaired(v.machine_id) : false,
      request_id: v.request_id, agent_id: v.agent_id, redeemed_at: v.redeemed_at };
  }
  /**
   * Everything an invite needs to stay valid, checked when it is made and again, inside the transaction, when it is used:
   * the team is live, the role exists in it, the owner is an active collaborator whose grants still hold the folders, the
   * ceiling's template still exists and no checkout holds the team. Returns the refusal in plain words, or null.
   */
  private problem(v: { team_id: string; team_role: string; owner_user_id: string; folders: FolderIn[]; template_id: string | null }): string | null {
    const team = this.k.teams.team(v.team_id);
    if (!team) return 'The team no longer exists.';
    if (team.status === 'done' || team.status === 'stopped') return `The team has ${team.status === 'done' ? 'ended' : 'stopped'}.`;
    if (!this.db.prepare('SELECT 1 x FROM team_roles WHERE team_id=? AND role=?').get(v.team_id, v.team_role)) return `The team has no ${v.team_role} role any more.`;
    const u = this.users.row(v.owner_user_id);
    if (!u || u.role !== 'member') return 'The invited person is not a collaborator on this hub.';
    if (u.status !== 'active' || (u.expires_at !== null && u.expires_at <= Date.now())) return "The invited person's access has ended.";
    const f = this.k.ownerFolders(v.owner_user_id, v.folders);
    if (f.problems.length) return `The invited person's shared folders no longer cover the invite: ${f.problems.join('; ')}.`;
    if (v.template_id && !this.k.keys.templates().some((t) => t.id === v.template_id)) return 'The permission template of the invite was removed.';
    if (this.k.teamCheckedOut(v.team_id)) return 'The team is being checked out, so no agent can join it now.';
    return null;
  }
  /**
   * The operator invites a collaborator to one team and role. Creating it is the approval: the folders
   * and the ceiling are checked here as an approval checks them, and nothing the PC sends later can widen them.
   */
  create(a: { team_id: string; role?: string | null; team_role: string; owner_id: string; folders?: FolderIn[]; template_id?: string | null; bound?: boolean; days?: number; relay_id?: string | null }, actor: Actor): InviteView {
    if (!(TEAM_ROLES as readonly string[]).includes(a.team_role)) throw fail('invalid_argument', `team_role: one of ${TEAM_ROLES.join(', ')}`);
    const role = (a.role ?? a.team_role).trim();
    if (!ROLE_RE.test(role)) throw fail('invalid_argument', 'role: lowercase letters, digits and _, at most 30 characters, starting with a letter');
    const problems: string[] = [];
    const folders = this.k.foldersIn(a.folders ?? [], 'folders', (field, rule) => problems.push(`${field}: ${rule}`));
    if (problems.length) throw fail('invalid_argument', problems.join('; '));
    const days = a.days ?? 7;
    if (!Number.isInteger(days) || days < 1 || days > 90) throw fail('invalid_argument', 'days: a whole number from 1 to 90');
    const records = this.records;
    const v = { team_id: a.team_id, team_role: a.team_role, owner_user_id: a.owner_id, folders, template_id: a.template_id ?? null };
    const why = this.problem(v);
    if (why) throw fail('invalid_state', why);
    this.k.ceiling(folders, v.template_id);
    const id = `inv_${randomToken(10)}`, now = Date.now();
    records.insert({ id, team_id: a.team_id, role, team_role: a.team_role, owner_user_id: a.owner_id,
      folders: JSON.stringify(folders), template_id: v.template_id, bound: a.bound === false ? 0 : 1,
      relay_id: a.relay_id ?? null, created_by: actor.id, created_at: now, expires_at: now + days * DAY });
    this.k.audit.event(actor, 'onboarding.invite_created', { kind: 'team', id: a.team_id }, { invite: id, role, team_role: a.team_role, owner: a.owner_id, folders: folders.length, template: v.template_id, days, relay: a.relay_id ?? null });
    return this.view(this.row(id));
  }
  /** The operator's list: newest first, including those that ended. */
  list(): InviteView[] {
    return this.records.list().map((v) => this.view(this.live(v)));
  }
  /** A collaborator's own invites (GET /api/me/invites): only theirs, and only the ones still open. */
  mine(userId: string): InviteView[] {
    return this.records.list(userId)
      .map((v) => this.live(v)).filter((v) => v.status === 'open').map((v) => this.view(v));
  }
  /**
   * The operator withdraws an invite: its unused code is void and its PC record's key revoked, unless the agent already
   * joined. A PC that has taken another invite on that key keeps it.
   */
  revoke(id: string, actor: Actor): InviteView {
    const v = this.live(this.row(id));
    if (v.status !== 'open') throw fail('invalid_state', `The invite is already ${v.status}.`);
    tx(this.db, () => {
      this.rec.end(v.id, 'revoked', Date.now(), actor.id);
      if (v.machine_id) {
        this.k.revokeCodes(v.machine_id, ['unused']);
        const taken = this.rec.byMachine(v.machine_id, 'redeemed', v.id);
        const key = taken ? null : this.k.pcKey(v.machine_id);
        if (key && key.status !== 'revoked') this.k.keys.setStatus(key.id, 'revoked', 'invite_revoked', actor);
      }
    });
    this.k.audit.event(actor, 'onboarding.invite_revoked', { kind: 'team', id: v.team_id }, { invite: v.id, owner: v.owner_user_id });
    return this.view(this.row(v.id));
  }
  /**
   * The collaborator opens the pairing code (POST /api/me/invites/:id/code), in their own console behind sign-in, and
   * behind two-factor when their account asks for it. The first opening makes the invite's PC record and its onboarding
   * key; each opening makes a new code that works for 30 minutes from now, and voids the one before. Once the PC has
   * paired, no code is shown again.
   */
  openCode(id: string, userId: string): { invite: InviteView; pc: Machine; code: string } {
    const v = this.live(this.row(id));
    if (v.owner_user_id !== userId) throw fail('not_found', 'Invite not found');
    if (v.status !== 'open') throw fail('invalid_state', `This invite is ${v.status}. Ask the operator for a new one.`);
    const u = this.db.prepare('SELECT totp_required, totp_secret FROM admin_users WHERE id=?').get(userId) as { totp_required: number; totp_secret: string | null } | undefined;
    if (u?.totp_required && !u.totp_secret) throw fail('totp_required', 'Set up two-factor sign-in first: your account asks for it before the pairing code is shown.');
    const why = this.problem({ ...v, folders: parse<FolderIn[]>(v.folders, []) });
    if (why) throw fail('invalid_state', why);
    const actor: Actor = { kind: 'admin', id: userId };
    const out = tx(this.db, () => {
      let pc = v.machine_id ? this.k.keys.machine(v.machine_id) : null;
      if (pc && this.k.codePaired(pc.id)) throw fail('invalid_state', 'Your PC has paired with this invite already, so there is no code to show.');
      let key = pc ? this.k.pcKey(pc.id) : null;
      if (!pc) {
        const owner = this.db.prepare('SELECT username, display_name FROM admin_users WHERE id=?').get(userId) as { username: string; display_name: string | null };
        const team = this.k.teams.team(v.team_id)!;
        // Named for the collaborator, the team and the role.
        pc = this.k.newPc(`${owner.username}-${team.name}-${v.role}`, 'invite', `Invite ${v.id} for ${owner.display_name || owner.username}: ${team.name}, ${v.role}`, actor);
        this.rec.assignPc(v.id, pc.id);
      }
      if (!key || key.status !== 'active') key = this.k.newPcKey(pc, actor);
      this.k.revokeCodes(pc.id, ['unused']);
      const code = this.k.newCode(pc.id, key.id);
      this.rec.codeOpened(v.id, this.k.now());
      return { pc, code };
    });
    this.k.audit.event(actor, 'onboarding.invite_code_opened', { kind: 'pc', id: out.pc.id }, { invite: v.id });
    return { invite: this.view(this.row(v.id)), ...out };
  }
  /**
   * The module request `accept_enrollment`: the invite's PC after pairing, or a PC its owner previously paired through an
   * invite, joins without pairing again. In one transaction the invite is checked and core files the join (the agent owned
   * by the collaborator, with the invite's role, and an approved add_agents request with one slot for this PC). The PC
   * sends nothing that could widen it: no goal, job, rules or folders. A refusal creates nothing and the console shows why.
   */
  redeem(app: Credential, id: string, source: string): unknown {
    if (!this.k.enabled()) throw notFound();
    this.k.requireCapability(app, 'joining');
    const inv = this.rec.get(id);
    if (!inv || !app.machine_id || !pcMayRedeem(this.db, app.machine_id, inv)) throw notFound();
    if (inv.status === 'redeemed' && inv.request_id && inv.machine_id === app.machine_id) return this.k.statusView(inv.request_id);
    // The refusal is audited after the transaction rolled back, so the audit row is kept.
    let refused: string | null = null;
    const refuse = (reason: string): never => { refused = reason; throw new StatusError('invite_refused', reason, 409); };
    let reqId: string;
    try { reqId = tx(this.db, () => {
      const v = this.live(this.row(inv.id));
      if (v.status !== 'open') return refuse(`The invite is ${v.status}.`);
      const folders = parse<FolderIn[]>(v.folders, []);
      const why = this.problem({ ...v, folders });
      if (why) return refuse(why);
      const team = this.k.teams.team(v.team_id)!, pc = this.k.keys.machine(app.machine_id!)!;
      const rules = this.k.ceiling(folders, v.template_id);
      // Redeemed on a PC its owner already had: a code made for this invite and not used is void, with its PC record's key.
      if (v.machine_id !== pc.id) {
        if (v.machine_id) {
          if (this.k.codePaired(v.machine_id)) return refuse("The invite's code has already paired another PC, so it is redeemed there.");
          this.k.revokeCodes(v.machine_id, ['unused', 'issued']);
          const key = this.k.pcKey(v.machine_id);
          if (key && key.status !== 'revoked') this.k.keys.setStatus(key.id, 'revoked', 'invite_redeemed_elsewhere', sys);
        }
        this.rec.assignPc(v.id, pc.id);
      }
      const joined = this.k.fileJoin(app, pc, { teamId: team.id, role: v.role, teamRole: v.team_role as TeamRole, owner: v.owner_user_id, folders, bound: v.bound,
        templateId: v.template_id, rules, job: `Invited as ${v.role} of team ${team.name}.`, prompt: `Invite ${v.id}.` });
      this.rec.redeem(v.id, joined.requestId, joined.agentId, this.k.now());
      this.k.history(joined.requestId, sys, 'invite_redeemed', { invite: v.id, agent: joined.agentId, owner: v.owner_user_id });
      return joined.requestId;
    }); } catch (e) {
      if (refused) this.k.audit.event(sys, 'onboarding.invite_refused', { kind: 'team', id: inv.team_id }, { invite: inv.id, reason: refused, source });
      throw e;
    }
    this.k.audit.event(sys, 'onboarding.invite_redeemed', { kind: 'onboarding_request', id: reqId }, { invite: inv.id, team: inv.team_id, owner: inv.owner_user_id, pc: app.machine_id, source });
    this.k.changed(reqId);
    return this.k.statusView(reqId);
  }
}

/** The hub's invites, made by the Users module at start; refused when another account provider made the links. */
export function invitesOf(onboarding: { links: AgentLinks }): InviteLinks {
  if (!(onboarding.links instanceof InviteLinks)) throw notFound();
  return onboarding.links;
}
