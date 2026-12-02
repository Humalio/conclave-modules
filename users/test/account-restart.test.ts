import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { buildApp, BUILTIN_MODULES, ModuleRegistry, ADMIN_PASSWORD, ADMIN_USERNAME, testConfig } from './moduleTestApi.js';

it('disables additional accounts while the provider is absent and retains them for a restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'accounts-restart-'));
  const config = testConfig(directory);
  const core = BUILTIN_MODULES.filter(({ id }) => !['users','meetings'].includes(id));
  const tables = BUILTIN_MODULES.find(({ id }) => id === 'users')!.tables;
  const actor = { kind: 'system' as const, id: null };
  mkdirSync(config.vaultDir);
  let app = await buildApp(config);
  try {
    const login = (username: string, password: string) => app.fastify.inject({
      method: 'POST', url: '/api/login', payload: { username, password },
    });
    const project = app.blueprint.createProject({ key: 'DATA', name: 'Existing project' }, actor);
    const { user, password } = app.users.create({ username: 'legacy-reader', role: 'member' }, actor) as {
      user: { id: string }; password: string;
    };
    const team = 'team_existing';
    app.db.prepare("INSERT INTO teams(id,project_id,name,goal,created_at,updated_at) VALUES(?,?,'Existing team','Test restart',1,1)").run(team, project.id);
    app.db.prepare("INSERT INTO user_setup_links(token_hash,user_id,created_at,expires_at) VALUES('synthetic',?,1,2)").run(user.id);
    app.db.prepare('INSERT INTO user_project_grants(user_id,project_id,granted_at) VALUES(?,?,?)').run(user.id, project.id, 1);
    app.db.prepare("INSERT INTO user_folder_grants(user_id,path,granted_at) VALUES(?,'/Sample/',1)").run(user.id);
    app.db.prepare('INSERT INTO team_deciders(team_id,user_id,added_at) VALUES(?,?,1)').run(team, user.id);
    app.db.prepare("INSERT INTO onboarding_invites(id,team_id,role,team_role,owner_user_id,created_at,expires_at) VALUES('invite_synthetic',?,'reviewer','reviewer',?,1,?)")
      .run(team, user.id, Date.now() + 86_400_000);
    app.db.prepare('INSERT INTO user_team_text(user_id,team_id,set_at) VALUES(?,?,1)').run(user.id, team);
    app.db.prepare('INSERT INTO bp_member_writes(user_id,project_id,at) VALUES(?,?,1)').run(user.id, project.id);
    app.db.prepare("INSERT INTO agents(id,label,created_at) VALUES('agent_owned','Owned agent',1)").run();
    app.db.prepare("INSERT INTO user_agent_owners(agent_id,user_id) VALUES('agent_owned',?)").run(user.id);
    app.db.prepare('INSERT INTO user_shared_boards(project_id) VALUES(?)').run(project.id);
    app.db.prepare('INSERT INTO user_member_events(event_id) SELECT MAX(id) FROM audit_events').run();
    app.db.prepare("INSERT INTO tasks(id,team_id,title,created_at,updated_at) VALUES('task_owned',?,'Owned task',1,1)").run(team);
    app.db.prepare("INSERT INTO user_task_origins(task_id,user_id) VALUES('task_owned',?)").run(user.id);
    const snapshot = () => Object.fromEntries(tables.map((table) => [table, app.db.prepare(`SELECT * FROM "${table}" ORDER BY rowid`).all()]));
    const before = snapshot();
    // Checkout delegates, vault folder owners and vault reader owners stay empty here.
    const empty = ['user_checkout_delegates', 'user_folder_owners', 'user_reader_owners'];
    expect(Object.values(before).map((rows) => rows.length)).toEqual(tables.map((table) => empty.includes(table) ? 0 : 1));
    expect((await login('legacy-reader', password)).statusCode).toBe(200);
    await app.close();
    const modules = new ModuleRegistry(core);
    await expect(buildApp(config, { modules })).rejects.toThrow('The database holds data of module users');
    app = await buildApp({ ...config, withoutModules: ['users'] }, { modules });
    expect((await login(ADMIN_USERNAME, ADMIN_PASSWORD)).statusCode).toBe(200);
    expect((await login('legacy-reader', password)).statusCode).toBe(401);
    expect(snapshot()).toEqual(before);
    await app.close();
    app = await buildApp(config);
    expect((await login('legacy-reader', password)).statusCode).toBe(200);
    expect(snapshot()).toEqual(before);
  } finally {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
