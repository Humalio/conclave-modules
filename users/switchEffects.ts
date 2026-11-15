/**
 * What a switch of collaboration preset stops (docs/multi-user.md §1.2b, "What stops on a switch"): his open requests are withdrawn, a Decider seat
 * the old label gave goes, his agents leave the teams the new label does not give them, and the open tasks of those agents go to the team's coordinator
 * (blocked with a reason when none can take them). `stops` is the preview and `apply` the save: the same list, so the preview never promises more or
 * less than the save does. `apply` runs inside the grant save's transaction.
 */
import type { Db } from '../db/db.js';
import type { Teams } from '../teams/teams.js';
import type { Actor } from '../audit/audit.js';
import type { GrantView } from '../admin/operatorAccounts.js';

/** What a switch compares: the parts of a grant that decide what he may do in a team. */
export type SwitchGrant = Pick<GrantView, 'project_id' | 'collab' | 'collab_role' | 'contribute' | 'delegation'>;

export interface SwitchStops {
  project_id: string;
  /** Open requests of his that are withdrawn. */
  proposals: string[];
  /** Teams where his Decider seat is removed. */
  decider_of: { id: string; name: string }[];
  /** His agents that leave a team, with the work they hold there. */
  agents: { agent_id: string; label: string; team_id: string; team: string; tasks: { id: string; title: string; status: string }[]; reviews: { id: string; title: string }[] }[];
}

const ACTIVE = "('assigned','in_progress','changes_requested','blocked')";
/** The teams a grant lets his agents work in: an Independent person's workspace only; otherwise his teams and the delegated ones. */
export function agentTeams(g: SwitchGrant | undefined): Set<string> {
  if (!g) return new Set();
  if (g.collab === 'independent') return new Set(g.contribute.teams);
  return new Set([...(g.delegation.teams ?? []), ...(g.collab === 'viewer' ? [] : g.contribute.teams)]);
}
const same = (a: SwitchGrant, b: SwitchGrant) => a.collab === b.collab && a.collab_role === b.collab_role && [...a.contribute.teams].sort().join() === [...b.contribute.teams].sort().join();

export class SwitchEffects {
  constructor(private readonly db: Db, private readonly teams: Teams) {}

  /** What the switch from `before` to `after` stops, per project whose label, role or teams changed. */
  stops(userId: string, before: SwitchGrant[], after: SwitchGrant[]): SwitchStops[] {
    const out: SwitchStops[] = [];
    for (const b of before) {
      const n = after.find((x) => x.project_id === b.project_id);
      if (!n || same(b, n)) continue;
      const proposals = b.collab === 'viewer' ? [] : (this.db.prepare("SELECT id FROM bp_proposals WHERE project_id=? AND member_user_id=? AND status='open' ORDER BY created_at").all(b.project_id, userId) as { id: string }[]).map((r) => r.id);
      const was = b.collab !== 'viewer' && b.collab_role === 'decider' ? b.contribute.teams : [], will = n.collab !== 'viewer' && n.collab_role === 'decider' ? n.contribute.teams : [];
      const decider_of = was.filter((t) => !will.includes(t)).map((id) => ({ id, name: this.teamName(id) }));
      const lose = [...agentTeams(b)].filter((t) => !agentTeams(n).has(t));
      const agents: SwitchStops['agents'] = [];
      for (const t of lose) {
        if (!this.db.prepare('SELECT 1 x FROM teams WHERE id=? AND project_id=?').get(t, b.project_id)) continue;
        for (const m of this.db.prepare('SELECT m.agent_id, a.label FROM team_members m JOIN agents a ON a.id=m.agent_id WHERE m.team_id=? AND m.removed_at IS NULL AND a.owner_user_id=?').all(t, userId) as { agent_id: string; label: string }[]) {
          agents.push({ agent_id: m.agent_id, label: m.label, team_id: t, team: this.teamName(t),
            tasks: this.db.prepare(`SELECT id, title, status FROM tasks WHERE team_id=? AND assignee_agent_id=? AND status IN ${ACTIVE} ORDER BY created_at`).all(t, m.agent_id) as SwitchStops['agents'][number]['tasks'],
            reviews: this.db.prepare("SELECT id, title FROM tasks WHERE team_id=? AND reviewer_agent_id=? AND status NOT IN ('approved','done','cancelled','discarded','backlog') ORDER BY created_at").all(t, m.agent_id) as { id: string; title: string }[] });
        }
      }
      if (proposals.length || decider_of.length || agents.length) out.push({ project_id: b.project_id, proposals, decider_of, agents });
    }
    return out;
  }

  /** Make the agents leave and move their open tasks. The requests and the seat are handled by the grant save itself, in the same transaction. */
  apply(stops: SwitchStops[], actor: Actor): { moved: { task: string; to: string | null; blocked?: string }[]; failed: string[] } {
    const moved: { task: string; to: string | null; blocked?: string }[] = [], failed: string[] = [];
    for (const s of stops) for (const a of s.agents) {
      const coordinator = this.teams.members(a.team_id).find((m) => m.role === 'coordinator' && m.agent_id !== a.agent_id)?.agent_id ?? null;
      try { this.teams.removeMember(a.team_id, a.agent_id, actor); } catch (e) { failed.push(`${a.label} in ${a.team}: ${(e as Error).message}`); continue; }
      for (const t of a.tasks) {
        try {
          if (!coordinator) throw new Error('the team has no other coordinator');
          this.teams.adminReassign(a.team_id, t.id, coordinator, actor);
          moved.push({ task: t.id, to: coordinator });
        } catch (e) {
          const why = `Its holder (${a.label}) left the team when its owner's access changed, and no coordinator could take it (${(e as Error).message}). Place it with someone.`;
          this.db.prepare("UPDATE tasks SET status='blocked', blocked_reason=?, blocked_from='open', assignee_agent_id=NULL, lease_expires_at=NULL, progress_until=NULL, overdue_at=NULL, version=version+1, updated_at=? WHERE id=? AND status IN ('open','assigned')").run(why, Date.now(), t.id);
          moved.push({ task: t.id, to: null, blocked: why });
        }
      }
    }
    return { moved, failed };
  }
  private teamName(id: string): string { return (this.db.prepare('SELECT name FROM teams WHERE id=?').get(id) as { name: string } | undefined)?.name ?? id; }
}
