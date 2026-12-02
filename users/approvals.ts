/**
 * Team deciders (docs/users.md, "Team deciders"): this module's answer to core's TeamApprovals hook. It owns who
 * decides for a team, the per-team ceiling for access requests, the `via` a routed act is recorded with, and escalation
 * to the operator. Core asks it through the hook (modules/people.ts) and never names deciders itself.
 *
 * In a team with no deciders the operator decides and nothing extra is recorded. With deciders set, the team's active
 * deciders may start it while it is a draft, and get its questions, task approvals, unblocks, dismissals, review switches
 * (per_task projects only), plan and status requests, and the access requests inside its ceiling; the operator can
 * always act too.
 */
import {
  type Db, tx, type Audit, type Actor, KeyError, StatusError, resourceWithin, type RequestRow, parseResource, CEILING_ACTIONS, unknownActions,
  normFolder, ONE_OPERATOR, type ApprovalRequest, type ApprovalsKit, type PersonScope, type TeamApprovals,
} from '../modules/api.js';
import type { Users } from './accounts.js';

/** What an audit row records about a routed act. Stored values: they never change. */
export type Via = 'decider' | 'admin_fallback' | 'admin_override';
/** Read and write, no rename, delete or anything outside the vault (D1's default). */
export const CEILING_DEFAULT_ACTIONS = ['fs.list', 'fs.read', 'fs.search', 'fs.history', 'fs.create', 'fs.update'];
export const CEILING_MAX_S = 7 * 24 * 3600;
export const ESCALATE_MS = 24 * 3600_000;
export interface Ceiling { actions: string[]; folders: string[] | null; max_s: number }
export interface CeilingInput { actions?: string[]; folders?: string[] | null; max_hours?: number }

export class Approvals implements TeamApprovals {
  /** The word the console and the docs use for them. */
  readonly noun = 'decider';
  private readonly audit: Audit;
  private readonly alias: string;
  private readonly enabled: () => boolean;
  constructor(private readonly db: Db, private readonly users: Users, kit: ApprovalsKit) {
    this.audit = kit.audit; this.alias = kit.alias; this.enabled = kit.enabled;
  }

  private team(id: string) {
    const t = this.db.prepare('SELECT id, name, project_id, request_ceiling FROM teams WHERE id=?').get(id) as { id: string; name: string; project_id: string | null; request_ceiling: string | null } | undefined;
    if (!t) throw new KeyError('not_found', 'team not found');
    return t;
  }
  /** Members named as deciders of a team, whether or not they can act now. */
  approversFor(teamId: string): string[] {
    if (!this.enabled()) return [];
    return this.users.teamDeciders(teamId);
  }
  /**
   * Deciders who can act now: members (an admin acts as the admin), active, set up, 2FA enrolled when required, not
   * expired, and still granted the team's project.
   */
  activeApprovers(teamId: string): string[] {
    if (!this.enabled()) return [];
    return this.users.activeTeamDeciders(teamId);
  }
  isApprover(userId: string, teamId: string): boolean { return this.activeApprovers(teamId).includes(userId); }
  /** Teams this user decides for right now. */
  approverTeams(userId: string): string[] { return this.users.deciderTeams(userId).filter((t) => this.isApprover(userId, t)); }

  /**
   * The actor for a routed act on a team's item. A member must be an active decider of that team: an item they can see
   * answers 403 not_decider, any other answers not_found like an unknown id. An admin's act is recorded as
   * `admin_override` when the team has an active decider, `admin_fallback` when it has deciders but none can act, and
   * plainly when it has none.
   */
  act(actor: Actor, member: PersonScope | undefined, teamId: string | null, notFound = 'not found'): Actor {
    if (member) {
      if (teamId && this.isApprover(member.userId, teamId)) return { ...actor, via: { via: 'decider', team: teamId } };
      if (teamId && member.team(teamId, 'tasks')) throw this.refusal('Only a decider of this team can do this.');
      throw new KeyError('not_found', notFound);
    }
    if (!teamId || !this.approversFor(teamId).length) return actor;
    return { ...actor, via: { via: this.activeApprovers(teamId).length ? 'admin_override' : 'admin_fallback', team: teamId } };
  }

  /** A member who may see a team's item but not decide it: 403 not_decider (a stored, documented code). */
  refusal(message: string): KeyError { return new StatusError('not_decider', message, 403); }

  /** What the console's own-account answer (GET /api/me) adds for a member: their decider teams, and the drafts they may start. */
  personView(userId: string): Record<string, unknown> {
    const decides = this.approverTeams(userId);
    // The teams they decide for that nobody has started: their console offers Start team (docs/users.md, "Team deciders").
    const draft = this.db.prepare("SELECT id, name, project_id FROM teams WHERE id=? AND status='draft'");
    const draft_teams = decides.map((id) => draft.get(id) as { id: string; name: string; project_id: string | null } | undefined).filter((t) => !!t);
    // role_label: what the person's own Account page calls their role (core's member console names no role of its own).
    return { role_label: 'Collaborator', decider_teams: this.users.deciderTeams(userId), deciding_now: decides, draft_teams };
  }

  /** Replace a team's deciders and, when given, its request ceiling (admin, audited team.deciders_set). */
  setDeciders(teamId: string, userIds: string[], ceiling: CeilingInput | null | undefined, actor: Actor) {
    if (!this.enabled()) throw new KeyError('denied', ONE_OPERATOR);
    const t = this.team(teamId);
    const ids = [...new Set(userIds)];
    if (ids.length && !t.project_id) throw new KeyError('invalid_argument', 'The team has no project, so it cannot have deciders.');
    for (const id of ids) {
      const u = this.users.row(id);
      if (!u) throw new KeyError('not_found', `user ${id} not found`);
      if (u.role !== 'member') throw new KeyError('invalid_argument', `${id} is an admin: admins decide for every team already.`);
      if (!this.users.hasProjectGrant(id, t.project_id!)) throw new KeyError('invalid_argument', `${id} holds no grant on the team's project.`);
    }
    const next = ceiling === undefined ? t.request_ceiling : ceiling === null ? null : JSON.stringify(this.checkCeiling(t.project_id, ceiling));
    const before = { deciders: this.approversFor(teamId), ceiling: t.request_ceiling ? JSON.parse(t.request_ceiling) : null };
    const now = Date.now();
    tx(this.db, () => {
      this.users.replaceTeamDeciders(teamId, ids, actor, now);
      this.db.prepare('UPDATE teams SET request_ceiling=? WHERE id=?').run(next, teamId);
    });
    this.audit.event(actor, 'team.deciders_set', { kind: 'team', id: teamId }, { before, after: { deciders: ids, ceiling: next ? JSON.parse(next) : null } });
    return this.view(teamId);
  }
  view(teamId: string) {
    const t = this.team(teamId);
    return { deciders: this.approversFor(teamId), active_deciders: this.activeApprovers(teamId), ceiling: this.ceiling(teamId), ceiling_is_default: !t.request_ceiling };
  }

  private checkCeiling(projectId: string | null, c: CeilingInput): Ceiling {
    const actions = c.actions ?? CEILING_DEFAULT_ACTIONS;
    const bad = actions.find((a) => !CEILING_ACTIONS.includes(a));
    if (bad) throw new KeyError('invalid_argument', `A ceiling holds vault actions only (${CEILING_ACTIONS.join(', ')}); not ${bad}.`);
    let folders: string[] | null = null;
    if (c.folders) {
      if (!projectId) throw new KeyError('invalid_argument', 'The team has no project.');
      const roots = this.users.vaultRoots(projectId);
      folders = [...new Set(c.folders.map(normFolder))];
      for (const f of folders) {
        if (!roots.some((r) => f.startsWith(r))) throw new KeyError('invalid_argument', `${f} is outside the project's vault roots (${roots.join(', ')}).`);
        const r = this.users.restrictedAt(f);
        if (r) throw new KeyError('invalid_argument', `${f} is in the restricted folder ${r}: a ceiling never covers one.`);
      }
    }
    const hours = c.max_hours ?? CEILING_MAX_S / 3600;
    if (!Number.isInteger(hours) || hours < 1 || hours > CEILING_MAX_S / 3600) throw new KeyError('invalid_argument', `max_hours is 1 to ${CEILING_MAX_S / 3600}.`);
    return { actions: [...new Set(actions)], folders, max_s: hours * 3600 };
  }
  ceiling(teamId: string): Ceiling {
    const t = this.team(teamId);
    return t.request_ceiling ? JSON.parse(t.request_ceiling) as Ceiling : { actions: CEILING_DEFAULT_ACTIONS, folders: null, max_s: CEILING_MAX_S };
  }

  /**
   * Whether a request (and the grant an approval would create, `seconds` long) lies inside its team's ceiling: every
   * action allowed by the ceiling, a vault path inside the ceiling's folders (default: the project's vault roots), no
   * overlap with any restricted folder, and no longer than the ceiling allows. A ceiling never overrides a deny: the
   * grant it creates is checked by the policy engine like any other.
   */
  withinCeiling(r: ApprovalRequest, seconds?: number): boolean { return this.ceilingTest()(r, seconds); }
  /** The ceiling check for many requests at once: each team's ceiling and folders, and the restricted folders, are read once. */
  private ceilingTest(): (r: ApprovalRequest, seconds?: number) => boolean {
    let restricted: string[] | null = null;
    const teams = new Map<string, { c: Ceiling; folders: string[] } | null>();
    const of = (teamId: string) => {
      if (!teams.has(teamId)) {
        const t = this.db.prepare('SELECT project_id, request_ceiling FROM teams WHERE id=?').get(teamId) as { project_id: string | null; request_ceiling: string | null } | undefined;
        const c: Ceiling | null = t?.project_id ? (t.request_ceiling ? JSON.parse(t.request_ceiling) as Ceiling : { actions: CEILING_DEFAULT_ACTIONS, folders: null, max_s: CEILING_MAX_S }) : null;
        teams.set(teamId, c ? { c, folders: c.folders ?? this.users.vaultRoots(t!.project_id!) } : null);
      }
      return teams.get(teamId)!;
    };
    return (r, seconds) => {
      const t = r.team_id ? of(r.team_id) : null;
      if (!t) return false;
      if (!r.actions.every((a) => t.c.actions.includes(a))) return false;
      let res: { kind: string; pattern: string };
      try { res = parseResource(r.resource); } catch { return false; }
      if (res.kind !== 'path') return false;
      if (!t.folders.some((f) => resourceWithin(r.resource, `path:/${this.alias}${f}**`))) return false;
      // The pattern's fixed part (the folders before any glob): a restricted folder above or below it overlaps.
      const segs = res.pattern.split('/').filter(Boolean), glob = segs.findIndex((x) => /[*?[\]{}]/.test(x));
      const prefix = `/${(glob < 0 ? segs : segs.slice(0, glob)).join('/')}/`;
      restricted ??= (this.db.prepare('SELECT path FROM vault_folder_flags WHERE restricted=1').all() as { path: string }[]).map((x) => `/${this.alias}${normFolder(x.path)}`);
      if (restricted.some((x) => x.startsWith(prefix) || prefix.startsWith(x))) return false;
      return (seconds ?? r.requested_duration_s ?? 0) <= t.c.max_s;
    };
  }
  /** Whether this member may decide this request: an active decider of its team, and the request inside the team's ceiling. */
  mayApproveRequest(userId: string, r: ApprovalRequest, seconds?: number): boolean {
    return !!r.team_id && this.isApprover(userId, r.team_id) && this.withinCeiling(r, seconds);
  }
  /**
   * The requests a member may decide, newest first, at most `limit`: rows of the teams they decide for, read in SQL, then
   * the ceiling check, stopping at the limit.
   */
  requestsFor(userId: string, status: string | undefined, limit = 200): RequestRow[] {
    const teams = this.approverTeams(userId);
    if (!teams.length) return [];
    const ph = teams.map(() => '?').join(',');
    const rows = this.db.prepare(`SELECT * FROM access_requests WHERE team_id IN (${ph})${status ? ' AND status=?' : ''} ORDER BY created_at DESC`).iterate(...teams, ...(status ? [status] : [])) as Iterable<Omit<RequestRow, 'actions' | 'unknown_actions'> & { actions: string }>;
    const ok = this.ceilingTest(), out: RequestRow[] = [];
    for (const raw of rows) {
      const actions = JSON.parse(raw.actions) as string[], r = { ...raw, actions, unknown_actions: unknownActions(actions) };
      if (ok(r)) out.push(r);
      if (out.length >= limit) break;
    }
    return out;
  }

  /** Audit where a new question went (only for teams with deciders). */
  routed(decisionId: string, teamId: string): void {
    if (!this.approversFor(teamId).length) return;
    const to = this.activeApprovers(teamId);
    this.audit.event({ kind: 'system', id: null }, 'decision.routed', { kind: 'decision', id: decisionId }, to.length ? { team: teamId, to } : { team: teamId, to: 'admin', reason: 'no_active_decider' });
  }
  /**
   * Open questions routed to deciders that passed needed_by, or 24 h with no answer, become admin attention items, once
   * each (audited decision.escalated). Run by this module's upkeep job, so it runs only while the module is on.
   */
  escalate(now = Date.now()): number {
    if (!this.enabled()) return 0;
    const teams = this.users.teamsWithDeciders();
    if (!teams.length) return 0;
    const rows = this.db.prepare(`SELECT id, team_id, needed_by FROM decisions WHERE status IN ('open','needs_info') AND escalated_at IS NULL
      AND ((needed_by IS NOT NULL AND needed_by<=?) OR created_at<=?) AND team_id IN (SELECT value FROM json_each(?))`)
      .all(now, now - ESCALATE_MS, JSON.stringify(teams)) as { id: string; team_id: string; needed_by: number | null }[];
    for (const d of rows) {
      this.db.prepare('UPDATE decisions SET escalated_at=? WHERE id=? AND escalated_at IS NULL').run(now, d.id);
      this.audit.event({ kind: 'system', id: null }, 'decision.escalated', { kind: 'decision', id: d.id }, { team: d.team_id, reason: d.needed_by !== null && d.needed_by <= now ? 'needed_by' : 'no_answer_24h' });
    }
    return rows.length;
  }
}
