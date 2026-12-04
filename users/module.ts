import { approvalsOf, defineModule, MODULE_API, type Db } from '../modules/api.js';
import { Users } from './accounts.js';
import { registerPeopleRoutes } from './admin.js';
import { accountContributions } from './contribution.js';
import { Approvals } from './approvals.js';
import { invitesOf } from './inviteLinks.js';

export default defineModule({
  moduleApi: MODULE_API, id: 'users', name: 'Users', version: '1',
  summary: 'People, project access, invitations and team deciders.',
  dependsOn: [], settings: {},
  accounts: ({ db, audit }) => new Users(db, audit),
  pcStorage: { followsRemoval: ['onboarding_invites'] },
  projectStorage: { beforeDelete: (db, project) => { db.prepare('DELETE FROM bp_member_writes WHERE project_id=?').run(project); } },
  tables: ['user_setup_links', 'user_project_grants', 'user_folder_grants', 'team_deciders', 'onboarding_invites', 'user_team_text', 'bp_member_writes',
    'user_accounts', 'user_agent_owners', 'user_checkout_delegates', 'user_shared_boards', 'user_member_events', 'user_folder_owners', 'user_reader_owners', 'user_task_origins'],
  tools: [],
  routes: {
    admin: (kit) => registerPeopleRoutes(kit, kit.d.users as Users),
  },
  placements: { sidebar: true },
  console: { nav: [{ id: 'users', label: 'Users' }], screens: ['users', 'user', 'useracc'] },
  instructions: [],
  migrations: ['0000_preserve_task_origins.sql', '0001_users.sql', '0002_account_columns.sql', '0003_task_origins.sql'],
  legacyMigrations: { first: '0116_folder_grants.sql', last: '0192_member_collab.sql' },
  migrationDirectory: new URL('./migrations/', import.meta.url),
  jobs: [{
    id: 'escalate', title: "Hands a team's unanswered questions to the operator after 24 hours, or once they pass their needed-by time", stage: 'upkeep',
    run: (hub: { db: Db }) => { const a = approvalsOf(hub.db); if (a instanceof Approvals) a.escalate(); },
  }],
  contributes: { ...accountContributions, onboardingRequests: {
    accept_enrollment: (client, record, ip, onboarding) => invitesOf(onboarding).redeem(client, record, ip),
  } },
});
