import { defineModule, MODULE_API } from '../modules/registry.js';
import { Users } from './accounts.js';
import { registerPeopleRoutes } from './admin.js';
import { accountContributions } from './contribution.js';

export default defineModule({
  moduleApi: MODULE_API, id: 'users', name: 'Users', version: '1',
  summary: 'People, project access, invitations and team deciders.',
  dependsOn: [], settings: {},
  accounts: ({ db, audit }) => new Users(db, audit),
  pcStorage: { followsRemoval: ['onboarding_invites'] },
  projectStorage: { beforeDelete: (db, project) => { db.prepare('DELETE FROM bp_member_writes WHERE project_id=?').run(project); } },
  tables: ['user_setup_links', 'user_project_grants', 'user_folder_grants', 'team_deciders', 'onboarding_invites', 'user_team_text', 'bp_member_writes'],
  tools: [],
  routes: {
    admin: (kit) => registerPeopleRoutes(kit, kit.d.users as Users),
  },
  placements: { sidebar: true },
  console: { nav: [{ id: 'users', label: 'Users' }], screens: ['users', 'user', 'useracc'] },
  instructions: [],
  migrations: ['0001_users.sql'],
  legacyMigrations: { first: '0116_folder_grants.sql', last: '0192_member_collab.sql' },
  migrationDirectory: new URL('./migrations/', import.meta.url),
  jobs: [],
  contributes: { ...accountContributions, onboardingRequests: {
    accept_enrollment: (client, record, ip, onboarding) => onboarding.redeemInvite(client, record, ip),
  } },
});
