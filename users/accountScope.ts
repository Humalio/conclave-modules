import type { Db } from '../db/db.js';
import { MemberScope, type ScopeOverride } from '../admin/memberScope.js';

/** Load current account grants. A caller can supply unsaved edits to compute their effective scope. */
export function loadAccountScope(db: Db, userId: string, external: boolean, override: ScopeOverride = {}): MemberScope {
  const grants = override.grants ?? (db.prepare('SELECT * FROM user_project_grants WHERE user_id=?').all(userId) as { project_id: string; components: string; vault_folders: string; may_export: number; contribute: string; collab: 'viewer' | 'teammate' | 'independent'; collab_role: 'contributor' | 'decider' | null }[])
    .map((g) => ({ project_id: g.project_id, components: JSON.parse(g.components) as string[], vault_folders: JSON.parse(g.vault_folders) as string[], may_export: !!g.may_export, collab: g.collab, collab_role: g.collab_role, contribute: { teams: (JSON.parse(g.contribute || '{}') as { teams?: string[] }).teams ?? [] } }));
  const folderGrants = override.folderGrants ?? (db.prepare('SELECT path, mode, may_export, delegation FROM user_folder_grants WHERE user_id=? ORDER BY path').all(userId) as { path: string; mode: 'read' | 'contribute'; may_export: number; delegation: string }[])
    .map((g) => ({ path: g.path, mode: g.mode, may_export: !!g.may_export, delegation: JSON.parse(g.delegation || '{}') }));
  return new MemberScope(db, userId, external, { grants, folderGrants }, () => loadAccountScope(db, userId, external));
}
