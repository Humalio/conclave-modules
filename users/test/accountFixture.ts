import type { Db } from './moduleTestApi.js';

export interface AccountFixture {
  collection: string;
  grant(db: Db, user: string, project: string, components: string[], folders: string[]): void;
  removeGrant(db: Db, user: string, project: string): void;
  makeTeammate(db: Db, user: string): void;
  invitePc(db: Db, team: string, pc: string): void;
}

export const accountFixture: AccountFixture = {
  collection: '/api/users',
  grant(db, user, project, components, folders) {
    db.prepare('INSERT INTO user_project_grants(user_id,project_id,components,vault_folders,granted_at) VALUES (?,?,?,?,1)').run(user, project, JSON.stringify(components), JSON.stringify(folders));
  },
  removeGrant(db, user, project) { db.prepare('DELETE FROM user_project_grants WHERE user_id=? AND project_id=?').run(user, project); },
  makeTeammate(db, user) { db.prepare("UPDATE user_project_grants SET collab='teammate' WHERE user_id=?").run(user); },
  invitePc(db, team, pc) {
    db.prepare("INSERT INTO onboarding_invites(id,team_id,role,team_role,owner_user_id,created_at,expires_at,status,machine_id,redeemed_at) VALUES ('inv_pack',?,'dev','worker','usr_packowner',1,2,'redeemed',?,1)").run(team, pc);
  },
};
