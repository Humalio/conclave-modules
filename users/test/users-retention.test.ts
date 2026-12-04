import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { buildApp, type App, BUILTIN_MODULES, ModuleRegistry, testConfig } from './moduleTestApi.js';
import users from '../src/users/module.js';

it('keeps existing account rows with the provider removed and recreates its ledger on return', async () => {
  const root = mkdtempSync(join(tmpdir(), 'account-retention-'));
  const config = testConfig(root);
  mkdirSync(config.vaultDir);
  const core = new ModuleRegistry(BUILTIN_MODULES.filter((module) => !module.accounts && !module.dependsOn.includes(users.id)));
  const snapshot = (app: App) => users.tables.map((table) => [
    table, app.db.prepare(`SELECT * FROM "${table}" ORDER BY rowid`).all(),
  ] as const);
  let app: App | undefined;
  try {
    app = await buildApp(config);
    const db = app.db;
    const now = Date.now();
    const pc = app.keys.createMachine('fixture-invite', null, { kind: 'system', id: null });
    db.exec(`INSERT INTO admin_users (id, username, password_hash, created_at)
      VALUES ('member_fixture', 'fixture-member', '', 1);
      INSERT INTO user_accounts (user_id, role) VALUES ('member_fixture', 'member');
      INSERT INTO teams (id, name, goal, created_at, updated_at) VALUES ('team_fixture', 'Fixture', 'Verify rows', 1, 1);`);
    const project = app.blueprint.createProject({ key: 'VERIFY', name: 'Retention fixture' }, { kind: 'system', id: null });
    db.exec(`INSERT INTO user_setup_links (token_hash, user_id, created_at, expires_at) VALUES ('fixture', 'member_fixture', 1, 2);
      INSERT INTO user_folder_grants (user_id, path, granted_at) VALUES ('member_fixture', '/Fixture/', 1);
      INSERT INTO team_deciders (team_id, user_id, added_at) VALUES ('team_fixture', 'member_fixture', 1);
      INSERT INTO user_team_text (user_id, team_id, set_at) VALUES ('member_fixture', 'team_fixture', 1);`);
    db.prepare(`INSERT INTO onboarding_invites (id, team_id, role, team_role, owner_user_id, created_at, expires_at, status, machine_id)
        VALUES ('invite_fixture', 'team_fixture', 'worker', 'worker', 'member_fixture', 1, 2, 'expired', ?)`).run(pc.id);
    db.prepare("INSERT INTO user_project_grants (user_id, project_id, granted_at) VALUES ('member_fixture', ?, 1)").run(project.id);
    db.prepare("INSERT INTO bp_member_writes (user_id, project_id, at) VALUES ('member_fixture', ?, ?)").run(project.id, now);
    db.exec(`INSERT INTO agents (id, label, created_at) VALUES ('agent_fixture', 'Fixture agent', 1);
      INSERT INTO user_agent_owners (agent_id, user_id) VALUES ('agent_fixture', 'member_fixture');
      INSERT INTO user_member_events (event_id) SELECT MAX(id) FROM audit_events;
      INSERT INTO tasks (id, team_id, title, created_at, updated_at) VALUES ('task_fixture', 'team_fixture', 'Fixture task', 1, 1);
      INSERT INTO user_task_origins (task_id, user_id) VALUES ('task_fixture', 'member_fixture');`);
    db.prepare('INSERT INTO user_shared_boards (project_id) VALUES (?)').run(project.id);
    const before = snapshot(app);
    // Checkout delegates, vault folder owners and vault reader owners stay empty here.
    const empty = ['user_checkout_delegates', 'user_folder_owners', 'user_reader_owners'];
    expect(before.map(([table, rows]) => [table, rows.length])).toEqual(users.tables.map((table) => [table, empty.includes(table) ? 0 : 1]));
    db.prepare("DELETE FROM schema_migrations WHERE module='users'").run();
    await app.close();
    app = undefined;
    await expect(buildApp(config, { modules: core })).rejects.toThrow('The database holds data of module users');
    app = await buildApp({ ...config, withoutModules: ['users'] }, { modules: core });
    expect(snapshot(app)).toEqual(before);
    expect(app.onboarding.retainedLinkPc(pc.id)).toBe(true);
    expect((await app.fastify.inject({ url: '/api/users' })).statusCode).toBe(404);
    await app.close();
    app = undefined;
    app = await buildApp(config);
    expect(snapshot(app)).toEqual(before);
    expect(app.onboarding.retainedLinkPc(pc.id)).toBe(false);
    expect(app.db.prepare("SELECT version FROM schema_migrations WHERE module='users' ORDER BY version").all())
      .toEqual([{ version: 0 }, { version: 1 }, { version: 2 }, { version: 3 }]);
  } finally {
    await app?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it('declares all historical optional tables', () => {
  expect(users.tables).toEqual(expect.arrayContaining(['user_setup_links', 'user_project_grants', 'user_folder_grants', 'team_deciders', 'onboarding_invites', 'user_team_text', 'bp_member_writes']));
});
