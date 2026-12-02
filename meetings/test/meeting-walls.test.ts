import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { buildApp, type App, testConfig, ADMIN_PASSWORD } from './moduleTestApi.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Users } from '../src/users/accounts.js';

// A meeting between a Blueprint-only member and an Independent person whose walled workspace holds
// Blueprint items, a task and a Vault note. The board shows only what the owner put in the Blueprint;
// the task appears only once every participant has the Tasks grant, and the Vault note never appears.
const system = { kind: 'system' as const, id: null };
const VAULT_WORD = 'quincewhisper';
let root: string, app: App, base: string, appAuth: string, coordAuth: string;
let project: string, orchard: string, robin: string, casey: string, owner: string, meeting: string;
let admin: { cookie: string; 'x-csrf-token': string }, member: typeof admin;
const path = (suffix = '') => '/api/projects/' + project + '/meeting-brief' + suffix;

async function signIn(username: string, password: string) {
  const response = await app.fastify.inject({ method: 'POST', url: '/api/login', payload: { username, password } });
  expect(response.statusCode).toBe(200);
  return { cookie: response.cookies.map(({ name, value }) => name + '=' + value).join('; '), 'x-csrf-token': response.json().csrf };
}

async function coordinatorCall(name: string, args: Record<string, unknown>) {
  const client = new Client({ name: 'meeting-walls-test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp'), { requestInit: { headers: { Authorization: 'Bearer ' + appAuth } } }));
  try {
    const session_token = (await client.callTool({ name: 'session_login', arguments: { session_key: coordAuth } })).structuredContent?.session_token;
    return await client.callTool({ name, arguments: { session_token, ...args } });
  } finally { await client.close(); }
}

const board = async () => {
  const response = await app.fastify.inject({ url: path('/' + meeting), headers: member });
  expect(response.statusCode).toBe(200);
  return response.json() as { items: { id: string; kind: string; owner_id: string | null }[]; people: { id: string; name: string }[] };
};

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'meeting-walls-'));
  mkdirSync(join(root, 'vault', 'Orchard'), { recursive: true });
  writeFileSync(join(root, 'vault', 'Orchard', 'Private notes.md'), '# Private notes\n\nThe ' + VAULT_WORD + ' result is not shared yet.\n');
  app = await buildApp(testConfig(root));
  await app.fastify.listen({ host: '127.0.0.1', port: 0 });
  base = 'http://127.0.0.1:' + (app.fastify.server.address() as { port: number }).port;
  admin = await signIn('admin', ADMIN_PASSWORD);
  owner = (app.db.prepare("SELECT id FROM admin_users WHERE username='admin'").get() as { id: string }).id;
  const users = app.users as Users;
  const caseyInvite = users.create({ username: 'casey', display_name: 'Casey', role: 'member' }, { kind: 'admin', id: owner });
  const robinInvite = users.create({ username: 'robin', display_name: 'Robin', role: 'member' }, { kind: 'admin', id: owner });
  casey = caseyInvite.user.id; robin = robinInvite.user.id;
  const coordinator = app.keys.createAgent('Project coordinator', null, system).id;
  const login = app.keys.createSessionKey({ agentId: coordinator, label: 'Project coordinator' }, system);
  coordAuth = login.secret;
  const machine = app.keys.createMachine('meeting-walls-pc', null, system);
  app.db.prepare('UPDATE credentials SET bound_machine_id=? WHERE id=?').run(machine.id, login.credential.id);
  appAuth = app.keys.createAppKey({ machineId: machine.id, appName: 'claude-code' }, system).secret;
  const lead = app.teams.create({ name: 'Evidence group', goal: 'Compare observations', members: [{ agent_id: coordinator, role: 'coordinator', credential_id: login.credential.id }] }, system).id;
  app.teams.start(lead, system);
  project = app.blueprint.ensureTeamProject(lead).id;
  orchard = app.teams.create({ name: 'Orchard', goal: 'Robin’s own workspace', members: [], project_id: project }, system).id;
  expect((await app.fastify.inject({ method: 'POST', url: '/api/modules/meetings', headers: admin, payload: { on: true, password: ADMIN_PASSWORD } })).statusCode).toBe(200);

  const grant = app.db.prepare('INSERT INTO user_project_grants(user_id,project_id,components,vault_folders,granted_at,collab,contribute) VALUES (?,?,?,?,?,?,?)');
  grant.run(robin, project, JSON.stringify(['blueprint', 'tasks', 'vault']), JSON.stringify(['Orchard']), Date.now(), 'independent', JSON.stringify({ teams: [orchard] }));
  grant.run(casey, project, JSON.stringify(['blueprint']), '[]', Date.now(), 'viewer', '{}');
  app.db.prepare('UPDATE projects SET walls=? WHERE id=?').run(JSON.stringify([orchard]), project);
  member = await signIn('casey', caseyInvite.password);

  const now = Date.now();
  const item = app.db.prepare("INSERT INTO bp_items(id,project_id,kind,key,title,body,team_id,created_by_kind,created_by_id,created_at,updated_by_kind,updated_at,deleted_at) VALUES (?,?,?,?,?,?,?,'member',?,?,'member',?,?)");
  item.run('item_shared', project, 'finding', 'F-ORCH', 'Orchard shared finding', 'Grafting kept the yield.', orchard, robin, now, now, null);
  item.run('item_withdrawn', project, 'finding', 'F-GONE', 'Orchard withdrawn finding', 'No longer shared.', orchard, robin, now, now, now);
  item.run('item_casey', project, 'finding', 'F-CASEY', 'Casey finding', 'Pruning changed the yield.', lead, casey, now, now, null);
  app.db.prepare("INSERT INTO tasks(id,team_id,title,status,created_at,updated_at) VALUES ('task_orchard',?,'Orchard task','open',?,?)").run(orchard, now, now);
  app.users.setTaskOrigin('task_orchard', robin);

  const created = await app.fastify.inject({ method: 'POST', url: path(), headers: admin, payload: { people: [owner, casey, robin], meeting_at: now + 3_600_000 } });
  expect(created.statusCode).toBe(201);
  meeting = created.json().id;
});
afterAll(async () => {
  await app?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

describe('Meeting brief with a walled workspace', () => {
  it('keeps the Independent person’s workspace walled', () => {
    expect(JSON.parse((app.db.prepare('SELECT walls FROM projects WHERE id=?').get(project) as { walls: string }).walls)).toEqual([orchard]);
  });

  it('shows the walled workspace’s Blueprint items, owned by their author, and nothing withdrawn', async () => {
    const view = await board();
    const robinId = view.people.find(({ name }) => name === 'Robin')!.id;
    expect(view.items.map(({ id }) => id).sort()).toEqual(['item_casey', 'item_shared']);
    expect(view.items.find(({ id }) => id === 'item_shared')).toMatchObject({ kind: 'finding', owner_id: robinId });
  });

  it('keeps the workspace’s Vault note out of the board and out of the coordinator’s reads', async () => {
    const asMember = JSON.stringify(await board());
    const asOperator = JSON.stringify((await app.fastify.inject({ url: path('/' + meeting), headers: admin })).json());
    for (const text of [asMember, asOperator]) {
      expect(text).not.toContain(VAULT_WORD);
      expect(text).not.toContain('Private notes');
    }
    const search = await coordinatorCall('meeting_read', { meeting_id: meeting, search: VAULT_WORD });
    expect(search.structuredContent).toMatchObject({ items: [] });
    for (const source of ['Orchard/Private notes.md', 'Orchard/Private notes']) {
      expect((await coordinatorCall('meeting_read', { meeting_id: meeting, source })).isError).toBe(true);
    }
  });

  it('shows the workspace’s task only when every participant has the Tasks grant', async () => {
    expect((await board()).items.map(({ id }) => id)).not.toContain('task_orchard');
    expect((await coordinatorCall('meeting_read', { meeting_id: meeting, source: 'task_orchard' })).isError).toBe(true);
    const setComponents = app.db.prepare('UPDATE user_project_grants SET components=? WHERE user_id=? AND project_id=?');
    setComponents.run(JSON.stringify(['blueprint', 'tasks']), casey, project);
    try {
      expect((await board()).items).toContainEqual(expect.objectContaining({ id: 'task_orchard', kind: 'task' }));
    } finally {
      setComponents.run(JSON.stringify(['blueprint']), casey, project);
    }
    expect((await board()).items.map(({ id }) => id)).not.toContain('task_orchard');
  });
});
