/**
 * Users migration 0002 adopts what core migration 0234 parked for it (core docs/modules.md, "Module data parked by core"):
 * each value whose row, and the person it names, still exist; the count of the rest goes into the audit log.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { buildApp, type App, testConfig } from './moduleTestApi.js';

const TABLES = ['user_accounts', 'user_agent_owners', 'user_checkout_delegates', 'user_shared_boards', 'user_member_events', 'user_folder_owners', 'user_reader_owners'];

it('adopts the parked values whose rows still exist and counts the rest in the audit log', async () => {
  const root = mkdtempSync(join(tmpdir(), 'account-columns-'));
  const config = testConfig(root);
  mkdirSync(config.vaultDir);
  let app: App | undefined;
  try {
    app = await buildApp(config);
    const db = app.db;
    const project = app.blueprint.createProject({ key: 'ORCH', name: 'Orchard' }, { kind: 'system', id: null });
    db.exec(`INSERT INTO admin_users (id, username, password_hash, created_at) VALUES ('usr_m', 'orchard-member', '', 1);
      INSERT INTO agents (id, label, created_at) VALUES ('agent-a', 'Scribe', 1);
      INSERT INTO vault_folder_flags (path, set_at) VALUES ('/Projects/Orchard/', 1);
      INSERT INTO audit_events (id, actor_kind, actor_id, action, created_at) VALUES (900, 'admin', 'usr_m', 'user.login', 1);`);
    // As a hub that ran core 0234 before this module's 0002: the module's tables not there yet, the values parked.
    db.exec(`PRAGMA foreign_keys=OFF; ${TABLES.map((t) => `DROP TABLE ${t};`).join(' ')} PRAGMA foreign_keys=ON;`);
    db.prepare("DELETE FROM schema_migrations WHERE module='users' AND version=2").run();
    const park = db.prepare("INSERT INTO module_parking VALUES ('users', ?, ?, ?, ?)");
    park.run('admin_users', 'usr_m', 'role', 'member');
    park.run('admin_users', 'usr_m', 'org', 'Orchard');
    park.run('agents', 'agent-a', 'owner_user_id', 'usr_m');
    park.run('agents', 'agent-gone', 'owner_user_id', 'usr_m');
    park.run('projects', project.id, 'member_board', 1);
    park.run('audit_events', '900', 'actor_role', 'member');
    park.run('vault_folder_flags', '/Projects/Orchard/', 'owner_user_id', 'usr_gone');
    db.prepare("INSERT INTO module_parking VALUES ('ideas', 'tasks', 'tsk_1', 'idea_id', 'idea_1')").run();
    await app.close();
    app = undefined;

    app = await buildApp({ ...config, withoutModules: ['ideas'] });
    const all = (sql: string) => app!.db.prepare(sql).all();
    expect(all("SELECT user_id, role, external, org, expires_at FROM user_accounts WHERE user_id='usr_m'"))
      .toEqual([{ user_id: 'usr_m', role: 'member', external: 0, org: 'Orchard', expires_at: null }]);
    expect(all('SELECT agent_id, user_id FROM user_agent_owners')).toEqual([{ agent_id: 'agent-a', user_id: 'usr_m' }]);
    expect(all('SELECT project_id FROM user_shared_boards')).toEqual([{ project_id: project.id }]);
    expect(all('SELECT event_id FROM user_member_events')).toEqual([{ event_id: 900 }]);
    // A folder owner names no account by foreign key, as before: kept even though the person is gone.
    expect(all('SELECT path, user_id FROM user_folder_owners')).toEqual([{ path: '/Projects/Orchard/', user_id: 'usr_gone' }]);
    expect(all("SELECT actor_kind, action, target_id, details FROM audit_events WHERE action='module.parked_dropped'"))
      .toEqual([{ actor_kind: 'system', action: 'module.parked_dropped', target_id: 'users', details: '{"rows":1}' }]);
    // Another module's parked values stay for it.
    expect(all('SELECT module, row_key FROM module_parking')).toEqual([{ module: 'ideas', row_key: 'tsk_1' }]);
    expect(app.users.agentOwner('agent-a')).toBe('usr_m');
    expect(app.users.facts('usr_m')).toMatchObject({ role: 'member', org: 'Orchard' });
    expect(all('PRAGMA foreign_key_check')).toEqual([]);
  } finally {
    await app?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it.each([false, true])('adopts parked task owners with prior Users migration 0002 applied: %s', async (prior0002) => {
  const root = mkdtempSync(join(tmpdir(), 'task-origins-'));
  const config = testConfig(root);
  mkdirSync(config.vaultDir);
  let app: App | undefined;
  try {
    app = await buildApp(config);
    const db = app.db;
    db.exec(`INSERT INTO admin_users (id, username, password_hash, created_at) VALUES ('usr_m', 'orchard-member', '', 1);
      INSERT INTO teams (id, name, goal, created_at, updated_at) VALUES ('team_orchard', 'Orchard', 'Keep the trees', 1, 1);
      INSERT INTO tasks (id, team_id, title, created_at, updated_at) VALUES ('task_prune', 'team_orchard', 'Prune the orchard', 1, 1);`);
    // As a hub that ran core 0238 before this module's 0003: the table not there yet, the owners parked.
    db.exec('DROP TABLE user_task_origins;');
    db.prepare("DELETE FROM schema_migrations WHERE module='users' AND version IN (0,3)").run();
    if (!prior0002) {
      db.exec(TABLES.map((table) => `DROP TABLE ${table};`).join(' '));
      db.prepare("DELETE FROM schema_migrations WHERE module='users' AND version=2").run();
    }
    const park = db.prepare("INSERT INTO module_parking VALUES ('users', 'tasks', ?, 'origin_owner_id', ?)");
    park.run('task_prune', 'usr_m');
    park.run('task_gone', 'usr_m');
    park.run('task_prune_too', 'usr_gone');
    await app.close();
    app = undefined;

    app = await buildApp(config);
    const all = (sql: string) => app!.db.prepare(sql).all();
    expect(all('SELECT task_id, user_id FROM user_task_origins')).toEqual([{ task_id: 'task_prune', user_id: 'usr_m' }]);
    expect(all("SELECT details FROM audit_events WHERE action='module.parked_dropped'")).toEqual([{ details: '{"rows":2}' }]);
    expect(all('SELECT module FROM module_parking')).toEqual([]);
    expect(app.users.taskOrigin('task_prune')).toBe('usr_m');
    expect(all('PRAGMA foreign_key_check')).toEqual([]);
  } finally {
    await app?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

// Core reads "no user_accounts row" as an administrator, so an account this module creates without a row would be an
// administrator. Every account it creates gets its row, and only the one creation path inserts accounts.
it('gives every account it creates a row of its own', async () => {
  const root = mkdtempSync(join(tmpdir(), 'account-rows-'));
  const config = testConfig(root);
  mkdirSync(config.vaultDir);
  let app: App | undefined;
  try {
    app = await buildApp(config);
    const actor = { kind: 'system' as const, id: null };
    const member = app.users.create({ username: 'orchard-member', role: 'member', external: true, org: 'Orchard' }, actor) as { user: { id: string } };
    const admin = app.users.create({ username: 'orchard-admin', role: 'admin' }, actor) as { user: { id: string } };
    const row = (id: string) => app!.db.prepare('SELECT role, external, org FROM user_accounts WHERE user_id=?').get(id);
    expect(row(member.user.id)).toEqual({ role: 'member', external: 1, org: 'Orchard' });
    expect(row(admin.user.id)).toEqual({ role: 'admin', external: 0, org: null });
    expect(app.db.prepare("SELECT COUNT(*) n FROM admin_users a WHERE a.id<>(SELECT id FROM admin_users ORDER BY created_at LIMIT 1) AND NOT EXISTS (SELECT 1 FROM user_accounts u WHERE u.user_id=a.id)").get()).toEqual({ n: 0 });
  } finally {
    await app?.close();
    rmSync(root, { recursive: true, force: true });
  }
  const dir = join(import.meta.dirname, '../src/users'); // where the test runner puts this module, as users-retention imports it
  const inserts = readdirSync(dir).filter((f) => f.endsWith('.ts')).filter((f) => /INSERT\s+(OR\s+\w+\s+)?INTO\s+admin_users/i.test(readFileSync(join(dir, f), 'utf8')));
  expect(inserts).toEqual(['accounts.ts']);
  expect(readFileSync(join(dir, 'accounts.ts'), 'utf8').match(/INSERT\s+(OR\s+\w+\s+)?INTO\s+admin_users/gi)).toHaveLength(1);
});
