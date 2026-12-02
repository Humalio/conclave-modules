import type { Db } from '../modules/api.js';

/** A collaborator invite (core migration 0171, the Users module's table since). */
export interface InviteRow { id: string; team_id: string; role: string; team_role: string; owner_user_id: string; folders: string; template_id: string | null; bound: number; relay_id: string | null; created_by: string | null; created_at: number; expires_at: number; status: 'open' | 'redeemed' | 'revoked' | 'expired'; machine_id: string | null; code_opened_at: number | null; request_id: string | null; agent_id: string | null; redeemed_at: number | null; ended_at: number | null; ended_by: string | null }
export interface InviteRecords {
  get(id: string): InviteRow | undefined;
  byMachine(pc: string, status?: 'open' | 'redeemed', except?: string): InviteRow | undefined;
  list(owner?: string): InviteRow[];
  insert(row: Pick<InviteRow, 'id' | 'team_id' | 'role' | 'team_role' | 'owner_user_id' | 'folders' | 'template_id' | 'bound' | 'relay_id' | 'created_by' | 'created_at' | 'expires_at'>): void;
  end(id: string, status: 'expired' | 'revoked', at: number, actor?: string | null): void;
  assignPc(id: string, pc: string): void;
  codeOpened(id: string, at: number): void;
  redeem(id: string, request: string, agent: string, at: number): void;
}

export function accountInviteRecords(db: Db): InviteRecords {
  return {
    get: (id) => db.prepare('SELECT * FROM onboarding_invites WHERE id=?').get(id) as unknown as InviteRow | undefined,
    byMachine: (pc, status, except) => db.prepare(`SELECT * FROM onboarding_invites WHERE machine_id=?
      AND (?2 IS NULL OR status=?2) AND (?3 IS NULL OR id<>?3)
      ORDER BY ${status === 'redeemed' ? 'redeemed_at' : 'created_at'} DESC LIMIT 1`)
      .get(pc, status ?? null, except ?? null) as unknown as InviteRow | undefined,
    list: (owner) => (owner === undefined
      ? db.prepare('SELECT * FROM onboarding_invites ORDER BY created_at DESC LIMIT 200').all()
      : db.prepare("SELECT * FROM onboarding_invites WHERE owner_user_id=? AND status='open' ORDER BY created_at DESC").all(owner)) as unknown as InviteRow[],
    insert: (row) => {
      db.prepare('INSERT INTO onboarding_invites(id,team_id,role,team_role,owner_user_id,folders,template_id,bound,relay_id,created_by,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(row.id, row.team_id, row.role, row.team_role, row.owner_user_id, row.folders, row.template_id, row.bound, row.relay_id, row.created_by, row.created_at, row.expires_at);
    },
    end: (id, status, at, actor) => {
      if (actor === undefined) db.prepare("UPDATE onboarding_invites SET status=?, ended_at=? WHERE id=? AND status='open'").run(status, at, id);
      else db.prepare("UPDATE onboarding_invites SET status=?, ended_at=?, ended_by=? WHERE id=? AND status='open'").run(status, at, actor, id);
    },
    assignPc: (id, pc) => { db.prepare('UPDATE onboarding_invites SET machine_id=? WHERE id=?').run(pc, id); },
    codeOpened: (id, at) => { db.prepare('UPDATE onboarding_invites SET code_opened_at=? WHERE id=?').run(at, id); },
    redeem: (id, request, agent, at) => {
      db.prepare("UPDATE onboarding_invites SET status='redeemed', request_id=?, agent_id=?, redeemed_at=? WHERE id=? AND status='open'").run(request, agent, at, id);
    },
  };
}
