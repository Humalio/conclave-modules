/**
 * Inviting someone to a project (docs/onboarding.md, "Inviting someone to a project"): one call makes the account if new,
 * the grant, an Independent person's workspace team and the agent invite, in one transaction. The People card's states
 * come from what the hub knows, Withdraw undoes only what is ticked of what the invite made, and a PC the person already
 * paired redeems a further invite without pairing again.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { buildApp, type App, type Config, testConfig, adminLogin, testCa } from './moduleTestApi.js';
// @ts-expect-error plain JS test helper
// @ts-expect-error plain JS module served to the browser, no type declarations
import { inviteBody, inviteForm } from '../src/users/console.js';
import { ACCOUNTS } from '../src/users/peopleSql.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const ORIGIN = 'https://hub.test';
const DAY = 24 * 3600_000;
type Sess = { cookie: string; csrf: string };
let app: App, base = '', admin: Sess = { cookie: '', csrf: '' }, caSha = '';
let ipSeq = 1;
const freshIp = () => `10.7.${Math.floor(ipSeq / 250)}.${(ipSeq++ % 250) + 1}`;

const call = async (who: Sess, method: string, path: string, body?: unknown) => {
  const r = await fetch(`${base}/api${path}`, { method, headers: { 'content-type': 'application/json', cookie: who.cookie, 'x-csrf-token': who.csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as any };
};
const api = (method: string, path: string, body?: unknown) => call(admin, method, path, body);
const ok = async (method: string, path: string, body?: unknown) => {
  const r = await api(method, path, body);
  expect(r.status, `${method} ${path}: ${JSON.stringify(r.body)}`).toBe(200);
  return r.body;
};
const pcCall = async (method: string, path: string, o: { key?: string; body?: unknown } = {}) => {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-forwarded-for': freshIp(), 'x-forwarded-proto': 'https' };
  if (o.key) headers.authorization = `Bearer ${o.key}`;
  const r = await fetch(`${base}${path}`, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as any };
};
const pair = (code: string) => pcCall('POST', '/connector/v1/pair', { body: { pairing_code: code, hub_origin: ORIGIN, hub_ca_sha256: caSha, platform: 'linux-x64', version: '0.9.7' } });
const row = <T = any>(sql: string, ...a: unknown[]) => app.db.prepare(sql).get(...(a as never[])) as T;
const count = (sql: string, ...a: unknown[]) => row<{ n: number }>(sql, ...a).n;
const totals = () => ({ users: count('SELECT COUNT(*) n FROM admin_users'), grants: count('SELECT COUNT(*) n FROM user_project_grants'), teams: count('SELECT COUNT(*) n FROM teams'), invites: count('SELECT COUNT(*) n FROM onboarding_invites'), agents: count('SELECT COUNT(*) n FROM agents') });
const audits = (action: string) => (app.db.prepare('SELECT details FROM audit_events WHERE action=? ORDER BY rowid').all(action) as { details: string }[]).map((r) => JSON.parse(r.details));
const grantRow = (userId: string, projectId: string) => row('SELECT * FROM user_project_grants WHERE user_id=? AND project_id=?', userId, projectId);

let seq = 0;
const project = async (extra: Record<string, unknown> = {}) => {
  const n = ++seq;
  const letters = [Math.floor(n / 26), n % 26].map((i) => String.fromCharCode(65 + i)).join('');
  return (await ok('POST', '/projects', { key: `PI${letters}`, name: `People ${n}`, ...extra })).project as { id: string; key: string; name: string };
};
const teamIn = async (projectId: string) => {
  const r = await api('POST', '/teams', { name: `Crew ${++seq}`, goal: 'Keep the notes.', members: [], project_id: projectId });
  expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
  return r.body.team as { id: string; name: string };
};
const invite = (projectId: string, body: Record<string, unknown>) => api('POST', `/projects/${projectId}/invites`, body);
const invited = async (projectId: string, body: Record<string, unknown>) => ok('POST', `/projects/${projectId}/invites`, body);
const newPerson = (extra: Record<string, unknown> = {}) => { const n = ++seq; return { username: `sam${n}`, display_name: `Sam ${n}`, ...extra }; };
const people = async (projectId: string) => (await ok('GET', `/projects/${projectId}/invites`)).invites as any[];
const shown = async (projectId: string, id: string) => (await people(projectId)).find((x) => x.id === id);
const signIn = async (username: string, password: string) => {
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) });
  const b = (await r.json()) as any;
  return { status: r.status, s: { cookie: r.headers.get('set-cookie')?.split(';')[0] ?? '', csrf: b.csrf } as Sess };
};
const code = async (s: Sess, inviteId: string) => {
  const r = await call(s, 'POST', `/me/invites/${inviteId}/code`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.code as string;
};
const redeem = (key: string, inviteId: string) => pcCall('POST', '/onboard/module-request', { key, body: { kind:'accept_enrollment', record:inviteId } });
/** The PC picks up what it redeemed and says it wrote it: the agent is ready. */
const pickUp = async (key: string, requestId: string) => {
  const up = await pcCall('POST', '/onboard/pickup', { key, body: { request_id: requestId } });
  expect(up.status, JSON.stringify(up.body)).toBe(200);
  expect((await pcCall('POST', '/onboard/pickup/confirm', { key, body: { pickup_id: up.body.pickup_id, written: up.body.agents.map((x: { session_var: string }) => x.session_var) } })).status).toBe(200);
  return up.body.agents[0] as { agent_id: string; secret: string };
};
/** A new person, signed in, their PC paired with their invite's code, and their agent ready. */
const ready = async () => {
  const p = await project(), out = await invited(p.id, { person: newPerson(), agent: true });
  const m = await signIn(out.welcome.username, out.welcome.password);
  const pc = await pair(await code(m.s, out.invite.agent.invite_id));
  expect(pc.status, JSON.stringify(pc.body)).toBe(200);
  const key = pc.body.app_key as string, r = await redeem(key, out.invite.agent.invite_id);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  const agent = await pickUp(key, r.body.request_id);
  return { p, out, m, key, agent, userId: out.invite.user.id as string, team: out.invite.agent.team.id as string };
};
async function agentTools(appKey: string, secret: string) {
  const c = new Client({ name: 't', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${appKey}` } } }));
  const login = (await c.callTool({ name: 'session_login', arguments: { session_key: secret } })) as any;
  expect(login.isError, JSON.stringify(login)).toBeFalsy();
  return async (name: string, args: Record<string, unknown> = {}) => (await c.callTool({ name, arguments: { session_token: login.structuredContent.session_token, ...args } })) as any;
}

/** A new item in the team's own part of the Blueprint (a requirement under its module; a risk for a project's only team, which has
 *  no part of its own), written against the version just read. */
async function ownRisk(tool: Awaited<ReturnType<typeof agentTools>>, teamId: string, title: string) {
  const read = await tool('bp_read', {});
  expect(read.isError, JSON.stringify(read)).toBeFalsy();
  const part = row<{ key: string | null; version: number }>("SELECT i.key, p.version FROM teams t JOIN projects p ON p.id=t.project_id LEFT JOIN bp_items i ON i.project_id=p.id AND i.team_id=t.id AND i.kind IN ('module','line') AND i.deleted_at IS NULL WHERE t.id=?", teamId);
  const op = part.key ? { kind: 'fr', key: `FR-${part.key}-*`, parent_key: part.key } : { kind: 'risk', key: 'RK-*' };
  return { version: part.version, ops: [{ op: 'upsert', ...op, title }] };
}

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpinvite-'));
  mkdirSync(join(dir, 'vault', 'Shared'), { recursive: true });
  const ca = testCa();
  writeFileSync(join(dir, 'ca.pem'), ca.caPem);
  caSha = ca.caSha256;
  const config: Config = testConfig(dir, { publicUrl: ORIGIN, caCertFile: join(dir, 'ca.pem'), maintenanceSeconds: undefined });
  app = await buildApp(config);
  await app.store.ready;
  await app.fastify.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(app.fastify.server.address() as { port: number }).port}`;
  admin = await adminLogin(base);
});
afterAll(async () => { await app.close(); });

describe('an Independent invite for a new person with an agent', () => {
  it('makes the account, the grant, their workspace team and the agent invite at once, and sends nothing', async () => {
    const p = await project(), before = totals(), messages = count('SELECT COUNT(*) n FROM messages');
    const person = newPerson();
    const out = await invited(p.id, { person, agent: true });
    expect(totals()).toEqual({ users: before.users + 1, grants: before.grants + 1, teams: before.teams + 1, invites: before.invites + 1, agents: before.agents });
    const userId = out.invite.user.id as string, teamId = out.invite.agent.team.id as string;
    expect(row(`SELECT username, role, status, external, expires_at, last_login_at FROM ${ACCOUNTS} admin_users WHERE id=?`, userId)).toMatchObject({ username: person.username, role: 'member', status: 'active', external: 0, expires_at: null, last_login_at: null });
    const g = grantRow(userId, p.id);
    expect(g).toMatchObject({ collab: 'independent', collab_role: 'decider', may_export: 0 });
    expect(JSON.parse(g.components)).toEqual(['blueprint', 'tasks', 'messages']);
    expect(JSON.parse(g.contribute).teams).toEqual([teamId]);
    expect(JSON.parse(g.delegation).teams).toEqual([teamId]);
    // The workspace: inside the project, running, empty, its coordinator given only the default rights, the person its decider, walled.
    expect(row('SELECT name, project_id, status, recruiting, coordinator_decides_blueprint, coordinator_records_done FROM teams WHERE id=?', teamId))
      .toMatchObject({ name: `${person.display_name}'s workspace`, project_id: p.id, status: 'running', recruiting: 'off', coordinator_decides_blueprint: 0, coordinator_records_done: 0 });
    expect(count('SELECT COUNT(*) n FROM team_members WHERE team_id=?', teamId)).toBe(0);
    expect(count("SELECT COUNT(*) n FROM audit_events WHERE action='team.start' AND target_id=?", teamId)).toBe(1);
    expect(count('SELECT COUNT(*) n FROM team_deciders WHERE team_id=? AND user_id=?', teamId, userId)).toBe(1);
    expect(app.blueprint.wallsOf(p.id)).toEqual([teamId]);
    expect(row('SELECT team_id, team_role, owner_user_id, status, machine_id, code_opened_at FROM onboarding_invites WHERE id=?', out.invite.agent.invite_id))
      .toMatchObject({ team_id: teamId, team_role: 'coordinator', owner_user_id: userId, status: 'open', machine_id: null, code_opened_at: null });
    expect(out.invite.expires_at).toBeGreaterThan(Date.now() + 6 * DAY);
    // The hub sends nothing: the card is for the operator to pass on, and it never carries a pairing code.
    expect(out.welcome).toEqual({ hub_url: ORIGIN, username: person.username, password: expect.any(String) });
    expect(JSON.stringify(out)).not.toMatch(/cnc-pair-/);
    expect(count('SELECT COUNT(*) n FROM messages')).toBe(messages);
    expect(audits('onboarding.project_invite_created').at(-1)).toEqual({ project_invite: out.invite.id, user: userId, how: 'independent', new_user: true, grant: p.id, team: teamId, invite: out.invite.agent.invite_id, days: 7 });
    // The password is in the answer once: never in the audit, the settings row or the list.
    const secret = out.welcome.password as string;
    expect(count('SELECT COUNT(*) n FROM audit_events WHERE instr(details, ?)>0', secret)).toBe(0);
    expect(count('SELECT COUNT(*) n FROM system_settings WHERE instr(value, ?)>0', secret)).toBe(0);
    expect(JSON.stringify(await people(p.id))).not.toContain(secret);
  });

  it('moves on the People card from Invited to Signed in, PC connected and Agent ready, and the agent works in its team', async () => {
    // A project that already has a team, so the workspace gets a part of the Blueprint of its own.
    const p = await project();
    await teamIn(p.id);
    const out = await invited(p.id, { person: newPerson(), agent: true });
    expect(count("SELECT COUNT(*) n FROM bp_items WHERE project_id=? AND team_id=? AND kind IN ('module','line')", p.id, out.invite.agent.team.id)).toBe(1);
    const id = out.invite.id as string, inv = out.invite.agent.invite_id as string;
    expect(await shown(p.id, id)).toMatchObject({ state: 'invited', ended: null, can_withdraw: true });
    // First sign-in: their own open invite is on Home, where Connect your PC shows the code.
    const m = await signIn(out.welcome.username, out.welcome.password);
    expect(m.status).toBe(200);
    expect((await call(m.s, 'GET', '/me/invites')).body.invites).toMatchObject([{ id: inv, project: p.name, role: 'coordinator', status: 'open' }]);
    expect(await shown(p.id, id)).toMatchObject({ state: 'signed_in' });
    const pc = await pair(await code(m.s, inv));
    expect(await shown(p.id, id)).toMatchObject({ state: 'pc_connected', can_withdraw: true });
    const r = await redeem(pc.body.app_key, inv);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await shown(p.id, id)).toMatchObject({ state: 'pc_connected', ended: null, can_withdraw: true });
    const agent = await pickUp(pc.body.app_key, r.body.request_id);
    expect(await shown(p.id, id)).toMatchObject({ state: 'agent_ready', ended: null, can_withdraw: false, cleanup: [] });
    expect(row('SELECT user_id o FROM user_agent_owners WHERE agent_id=?', agent.agent_id).o).toBe(out.invite.user.id);
    const w = await api('POST', `/projects/${p.id}/invites/${id}/withdraw`, {});
    expect(w.status).toBe(409);
    expect(w.body.message).toMatch(/agent is ready/);
    // What the grant gives is enough for the agent to work: it reads its team and its tasks, within its person's access.
    const tool = await agentTools(pc.body.app_key, agent.secret);
    for (const [name, args] of [['team_info', {}], ['task_list', {}], ['bp_read', {}]] as const) {
      const res = await tool(name, args);
      expect(res.isError, `${name}: ${JSON.stringify(res)}`).toBeFalsy();
    }
    // And it writes to its own part of the Blueprint at once: nobody had to start the team.
    const wrote = await tool('bp_write', await ownRisk(tool, out.invite.agent.team.id, 'The paper is not up to date'));
    expect(wrote.isError, JSON.stringify(wrote)).toBeFalsy();
    // Applied, not filed as a proposal for someone else to accept.
    expect(count("SELECT COUNT(*) n FROM bp_items WHERE project_id=? AND kind='fr' AND title='The paper is not up to date' AND deleted_at IS NULL", p.id)).toBe(1);
  });

  it('refuses a team elsewhere for the agent of someone Independent, whose agents work only in their workspace', async () => {
    const a = await ready();
    const p2 = await project(), t = await teamIn(p2.id), before = totals();
    const r = await invite(p2.id, { user_id: a.userId, how: 'teammate', agent: true, team_id: t.id });
    expect(r.status).toBe(409);
    expect(r.body.message).toContain(`can't join this team while`);
    expect(r.body.message).toContain(a.p.name);
    expect(totals()).toEqual(before);
    expect(grantRow(a.userId, p2.id)).toBeUndefined();
  });
});

describe("a collaborator's workspace team that has not started", () => {
  const status = (teamId: string) => row<{ status: string }>('SELECT status FROM teams WHERE id=?', teamId).status;
  const independent = (userId: string, projectId: string, teamId: string) =>
    ok('PUT', `/users/${userId}/grants`, { grants: [{ project_id: projectId, collab: 'independent', components: ['blueprint', 'tasks', 'messages'], contribute: { teams: [teamId] }, delegation: { teams: [teamId] } }] });
  const person = async () => {
    const p = await project(), out = await invited(p.id, { person: newPerson(), how: 'viewer' });
    return { p, userId: out.invite.user.id as string, welcome: out.welcome };
  };

  it('starts when saving a grant makes it an Independent person\'s workspace', async () => {
    const a = await person(), t = await teamIn(a.p.id);
    expect(status(t.id)).toBe('draft');
    // The preview saves nothing and starts nothing.
    await ok('POST', `/users/${a.userId}/grants/preview`, { grants: [{ project_id: a.p.id, collab: 'independent', components: ['blueprint', 'tasks', 'messages'], contribute: { teams: [t.id] } }] });
    expect(status(t.id)).toBe('draft');
    await independent(a.userId, a.p.id, t.id);
    expect(status(t.id)).toBe('running');
    expect(count("SELECT COUNT(*) n FROM audit_events WHERE action='team.start' AND target_id=?", t.id)).toBe(1);
    expect(count('SELECT COUNT(*) n FROM team_deciders WHERE team_id=? AND user_id=?', t.id, a.userId)).toBe(1);
    // A pause stays a pause when the grant is saved again.
    await ok('POST', `/teams/${t.id}/pause`, {});
    await independent(a.userId, a.p.id, t.id);
    expect(status(t.id)).toBe('paused');
  });

  it('is left in draft for a Teammate, a Decider among them', async () => {
    const a = await person(), t = await teamIn(a.p.id);
    await ok('PUT', `/users/${a.userId}/grants`, { grants: [{ project_id: a.p.id, collab: 'teammate', collab_role: 'decider', components: ['blueprint', 'tasks'], contribute: { teams: [t.id] } }] });
    expect(status(t.id)).toBe('draft');
  });

  it("tells the agent who to ask, and offers Start team to that person alone", async () => {
    const r = await ready(), name = row<{ n: string }>('SELECT display_name n FROM admin_users WHERE id=?', r.userId).n;
    // A workspace made before this release: still a draft, as the person's own console and agent find it.
    app.db.prepare("UPDATE teams SET status='draft' WHERE id=?").run(r.team);
    const tool = await agentTools(r.key, r.agent.secret);
    const risk = await ownRisk(tool, r.team, 'The paper is not up to date');
    const refused = await tool('bp_write', risk);
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.content)).toContain(`The team has not been started yet. Ask ${name} to start the team.`);
    expect(JSON.stringify(await tool('work_next', { wait_s: 0 }))).toContain(`Ask ${name} to start the team.`);
    expect(app.teams.notStarted((await teamIn(r.p.id)).id)).toBe('The team has not been started yet. Ask the operator to start the team.');

    // Their console lists it; a member who does not decide for it gets neither the offer nor the act.
    const me = await call(r.m.s, 'GET', '/me');
    expect(me.body.draft_teams).toEqual([{ id: r.team, name: expect.any(String), project_id: r.p.id }]);
    const other = await invited(r.p.id, { person: newPerson(), how: 'viewer' });
    const o = await signIn(other.welcome.username, other.welcome.password);
    await ok('PUT', `/users/${other.invite.user.id}/grants`, { grants: [{ project_id: r.p.id, collab: 'viewer', components: ['blueprint', 'tasks'] }] });
    expect((await call(o.s, 'GET', '/me')).body.draft_teams).toEqual([]);
    const no = await call(o.s, 'POST', `/teams/${r.team}/start`);
    expect([no.status, no.body.error]).toEqual([403, 'not_decider']);
    const outsider = await invited((await project()).id, { person: newPerson(), how: 'viewer' });
    const x = await signIn(outsider.welcome.username, outsider.welcome.password);
    expect((await call(x.s, 'POST', `/teams/${r.team}/start`)).status).toBe(404);
    expect(status(r.team)).toBe('draft');

    const started = await call(r.m.s, 'POST', `/teams/${r.team}/start`);
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    expect(started.body.team.status).toBe('running');
    expect(JSON.parse(row<{ d: string }>("SELECT details d FROM audit_events WHERE action='team.start' AND target_id=? ORDER BY rowid DESC", r.team).d)).toMatchObject({ via: 'decider' });
    expect((await call(r.m.s, 'GET', '/me')).body.draft_teams).toEqual([]);
    const wrote = await tool('bp_write', await ownRisk(tool, r.team, 'The paper is not up to date'));
    expect(wrote.isError, JSON.stringify(wrote)).toBeFalsy();
  });
});

describe('a further invite for the same person', () => {
  it('is redeemed on the paired PC without a new pairing; the code made for it is void', async () => {
    const a = await ready();
    const more = await invited(a.p.id, { user_id: a.userId, agent: true });
    expect(more.welcome).toBeNull();
    expect(more.invite.agent).toMatchObject({ team: { id: a.team }, team_role: 'worker' });
    const inv = more.invite.agent.invite_id as string;
    const unused = await code(a.m.s, inv); // they opened the code before their agent found the PC already paired
    const before = totals(), pairings = count('SELECT COUNT(*) n FROM connector_pairings');
    const r = await redeem(a.key, inv);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.state).toBe('approved');
    expect(totals().agents).toBe(before.agents + 1);
    expect(count('SELECT COUNT(*) n FROM connector_pairings')).toBe(pairings);
    expect((await pair(unused)).status).toBe(401);
    expect((await redeem(a.key, inv)).body.request_id).toBe(r.body.request_id); // once
    expect(await shown(a.p.id, more.invite.id)).toMatchObject({ state: 'pc_connected' });
    const second = await pickUp(a.key, r.body.request_id);
    expect(await shown(a.p.id, more.invite.id)).toMatchObject({ state: 'agent_ready' });
    for (const secret of [a.agent.secret, second.secret]) {
      const tool = await agentTools(a.key, secret);
      expect((await tool('task_list')).isError).toBeFalsy();
    }
  });

  it("is refused to anyone else's PC and to a PC the operator added, and creates nothing", async () => {
    const a = await ready(), b = await ready();
    const more = await invited(a.p.id, { user_id: a.userId, agent: true });
    const inv = more.invite.agent.invite_id as string;
    const operatorPc = (await pair((await ok('POST', '/pcs/add', { name: `op-pc-${++seq}` })).code)).body.app_key as string;
    const before = totals();
    for (const key of [b.key, operatorPc]) {
      const r = await redeem(key, inv);
      expect([r.status, r.body.message]).toEqual([404, 'Not allowed, or does not exist.']);
    }
    expect(totals()).toEqual(before);
    expect(row('SELECT status, machine_id FROM onboarding_invites WHERE id=?', inv)).toMatchObject({ status: 'open', machine_id: null });
  });

  it('stays with the PC its code paired, once it has paired one', async () => {
    const a = await ready();
    const more = await invited(a.p.id, { user_id: a.userId, agent: true });
    const inv = more.invite.agent.invite_id as string;
    const other = (await pair(await code(a.m.s, inv))).body.app_key as string;
    const r = await redeem(a.key, inv);
    expect([r.status, r.body.error]).toEqual([409, 'invite_refused']);
    expect(r.body.message).toMatch(/already paired another PC/);
    expect((await redeem(other, inv)).status).toBe(200);
  });
});

describe('who already has access', () => {
  it('keeps their grant exactly as it is, and only their agent is added', async () => {
    const p = await project(), t = await teamIn(p.id), other = await project();
    const first = await invited(p.id, { person: newPerson(), how: 'teammate', team_id: t.id, agent: true });
    const userId = first.invite.user.id as string;
    await ok('PUT', `/users/${userId}/grants`, { grants: [
      { project_id: p.id, collab: 'teammate', collab_role: 'contributor', components: ['blueprint', 'tasks'], may_export: false, contribute: { teams: [t.id] }, delegation: { teams: [t.id] } },
      { project_id: other.id, collab: 'viewer', components: ['blueprint'] },
    ] });
    const kept = grantRow(userId, p.id), untouched = grantRow(userId, other.id), before = totals();
    for (const [body, why] of [[{ user_id: userId, how: 'independent', agent: true }, /keeps it as it is/], [{ user_id: userId }, /only their agent/]] as const) {
      const r = await invite(p.id, body);
      expect(r.status).toBe(400);
      expect(r.body.message).toMatch(why);
    }
    expect(totals()).toEqual(before);
    const out = await invited(p.id, { user_id: userId, agent: true });
    expect(out.welcome).toBeNull();
    expect(out.invite).toMatchObject({ how: 'teammate', agent: { team: { id: t.id }, team_role: 'worker' } }); // their first invite holds the coordinator's seat
    expect(totals()).toEqual({ ...before, invites: before.invites + 1 });
    expect(grantRow(userId, p.id)).toEqual(kept);
    expect(grantRow(userId, other.id)).toEqual(untouched);
    expect(audits('onboarding.project_invite_created').at(-1)).toMatchObject({ new_user: false, grant: null, team: null });
    // Withdraw has nothing of the grant or the account to offer: the invite made neither.
    expect((await shown(p.id, out.invite.id)).cleanup).toEqual([]);
  });

  it('adds a new grant without rewriting the grants they have elsewhere', async () => {
    const p = await project(), other = await project();
    const first = await invited(other.id, { person: newPerson(), how: 'viewer' });
    const userId = first.invite.user.id as string, untouched = grantRow(userId, other.id);
    const out = await invited(p.id, { user_id: userId, agent: true });
    expect(grantRow(userId, other.id)).toEqual(untouched);
    expect(grantRow(userId, p.id)).toMatchObject({ collab: 'independent' });
    expect(out.welcome).toBeNull();
  });

  it('offers no team to an agent whose access there names none', async () => {
    const p = await project();
    const first = await invited(p.id, { person: newPerson(), how: 'viewer' });
    const r = await invite(p.id, { user_id: first.invite.user.id, agent: true });
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/names no running team/);
  });
});

describe('the presets', () => {
  it('Viewer: an account and a Blueprint grant, no team and no agent; signing in finishes it', async () => {
    const p = await project(), before = totals();
    const out = await invited(p.id, { person: newPerson(), how: 'viewer' });
    expect(totals()).toEqual({ ...before, users: before.users + 1, grants: before.grants + 1 });
    expect(JSON.parse(grantRow(out.invite.user.id, p.id).components)).toEqual(['blueprint']);
    expect(out.invite).toMatchObject({ how: 'viewer', agent: null, state: 'invited', can_withdraw: true });
    await signIn(out.welcome.username, out.welcome.password);
    expect(await shown(p.id, out.invite.id)).toMatchObject({ state: 'signed_in', can_withdraw: false });
    expect((await api('POST', `/projects/${p.id}/invites/${out.invite.id}/withdraw`, {})).status).toBe(409);
    expect((await invite(p.id, { person: newPerson(), how: 'viewer', agent: true })).status).toBe(400);
  });

  it('Teammate: one of the project teams, as a worker once it has a coordinator', async () => {
    const p = await project(), t = await teamIn(p.id);
    expect((await invite(p.id, { person: newPerson(), how: 'teammate', agent: true })).status).toBe(400); // which team?
    const one = await invited(p.id, { person: newPerson(), how: 'teammate', team_id: t.id, agent: true });
    expect(one.invite.agent).toMatchObject({ team: { id: t.id }, team_role: 'coordinator' });
    const two = await invited(p.id, { person: newPerson(), how: 'teammate', team_id: t.id, agent: true });
    expect(two.invite.agent.team_role).toBe('worker');
    expect(grantRow(two.invite.user.id, p.id)).toMatchObject({ collab: 'teammate', collab_role: 'contributor', may_export: 1 });
    expect(two.invite.cleanup.map((c: any) => c.what)).toEqual(['account', 'grant']);
  });

  it('External partner: a 90-day end date and no export, writing only with the tick', async () => {
    const p = await project(), t = await teamIn(p.id), before = totals();
    const person = newPerson({ external: true });
    const refused = await invite(p.id, { person, how: 'teammate', team_id: t.id, agent: true });
    expect(refused.status).toBe(400);
    expect(refused.body.message).toMatch(/external partner/);
    expect(totals()).toEqual(before); // the account made inside the same transaction is gone with it
    const out = await invited(p.id, { person, how: 'teammate', team_id: t.id, agent: true, external_ok: true });
    const u = row(`SELECT external, expires_at, totp_required FROM ${ACCOUNTS} admin_users WHERE id=?`, out.invite.user.id);
    expect(u).toMatchObject({ external: 1, totp_required: 0 });
    expect(Math.abs(u.expires_at - (Date.now() + 90 * DAY))).toBeLessThan(60_000);
    expect(grantRow(out.invite.user.id, p.id)).toMatchObject({ may_export: 0, vault_folders: '[]' });
    const dated = await invited(p.id, { person: newPerson({ external: true, expires_at: Date.now() + 10 * DAY, totp_required: true }), how: 'viewer' });
    expect(row(`SELECT totp_required, expires_at FROM ${ACCOUNTS} admin_users WHERE id=?`, dated.invite.user.id)).toMatchObject({ totp_required: 1 });
    expect(row(`SELECT expires_at FROM ${ACCOUNTS} admin_users WHERE id=?`, dated.invite.user.id).expires_at).toBeLessThan(Date.now() + 11 * DAY);
  });
});

describe('a project that takes no new team', () => {
  it('says so before creating, and refuses Independent whole', async () => {
    const single = await project({ single_team: true });
    await teamIn(single.id);
    const closed = await project();
    await ok('PATCH', `/projects/${closed.id}`, { status: 'closed' });
    expect((await ok('GET', `/projects/${single.id}/invite-options`)).no_workspace).toBe('single_team');
    expect((await ok('GET', `/projects/${closed.id}/invite-options`)).no_workspace).toBe('closed');
    expect((await ok('GET', `/projects/${(await project()).id}/invite-options`)).no_workspace).toBeNull();
    const before = totals();
    const r = await invite(single.id, { person: newPerson(), how: 'independent', agent: true });
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/^This project takes one team\. Allow more teams in its settings to make one for Sam \d+\.$/);
    expect((await invite(closed.id, { person: newPerson(), how: 'independent' })).status).toBe(409);
    expect(totals()).toEqual(before);
    // A single-team project with no team yet takes the workspace as its one team.
    const empty = await project({ single_team: true });
    expect((await invited(empty.id, { person: newPerson(), agent: true })).invite.agent.team.status).toBe('running');
  });

  it('gives each workspace its own name', async () => {
    const a = await project(), b = await project();
    const first = await invited(a.id, { person: { username: `sam${++seq}`, display_name: 'Sam Lee' }, agent: true });
    const second = await invited(b.id, { person: { username: `sam${++seq}`, display_name: 'Sam Lee' }, agent: true });
    expect(first.invite.agent.team.name).toBe("Sam Lee's workspace");
    expect(second.invite.agent.team.name).toBe(`Sam Lee's workspace (${b.key})`);
  });
});

describe('Withdraw and the end of an invite', () => {
  it('a withdrawn code is refused with a plain reason, and nothing is created', async () => {
    const p = await project(), out = await invited(p.id, { person: newPerson(), agent: true });
    const inv = out.invite.agent.invite_id as string, m = await signIn(out.welcome.username, out.welcome.password);
    const unused = await code(m.s, inv);
    await ok('POST', `/projects/${p.id}/invites/${out.invite.id}/withdraw`, {});
    const before = totals();
    expect((await pair(unused)).status).toBe(401);
    const again = await call(m.s, 'POST', `/me/invites/${inv}/code`);
    expect(again.status).toBe(409);
    expect(again.body.message).toMatch(/revoked|withdrawn/);
    expect(totals()).toEqual(before);
    // Nothing ticked: only the invite ends; the account, the grant, the team and its wall stay.
    expect(row('SELECT status FROM admin_users WHERE id=?', out.invite.user.id).status).toBe('active');
    expect(grantRow(out.invite.user.id, p.id)).toBeTruthy();
    expect(row('SELECT status FROM teams WHERE id=?', out.invite.agent.team.id).status).toBe('running');
    expect(app.blueprint.wallsOf(p.id)).toEqual([out.invite.agent.team.id]);
    expect(await shown(p.id, out.invite.id)).toBeUndefined();
    expect((await api('POST', `/projects/${p.id}/invites/${out.invite.id}/withdraw`, {})).status).toBe(409);
  });

  it('an expired invite is refused with a plain reason, stays on the card, and can be withdrawn', async () => {
    const a = await ready();
    const more = await invited(a.p.id, { user_id: a.userId, agent: true });
    const inv = more.invite.agent.invite_id as string;
    app.db.prepare('UPDATE onboarding_invites SET expires_at=? WHERE id=?').run(Date.now() - 1000, inv);
    const before = totals();
    const r = await redeem(a.key, inv);
    expect([r.status, r.body.error, r.body.message]).toEqual([409, 'invite_refused', 'The invite is expired.']);
    expect((await call(a.m.s, 'POST', `/me/invites/${inv}/code`)).status).toBe(409);
    expect(totals()).toEqual(before);
    expect(await shown(a.p.id, more.invite.id)).toMatchObject({ ended: 'expired', can_withdraw: true });
    await ok('POST', `/projects/${a.p.id}/invites/${more.invite.id}/withdraw`, {});
    expect(await shown(a.p.id, more.invite.id)).toBeUndefined();
  });

  it('offers, ticked, what the invite made and nobody used, and undoes exactly what is ticked', async () => {
    const p = await project(), other = await project();
    const out = await invited(p.id, { person: newPerson(), agent: true });
    const userId = out.invite.user.id as string, teamId = out.invite.agent.team.id as string;
    expect(out.invite.cleanup).toEqual([
      { what: 'account', name: out.invite.user.name, ticked: true },
      { what: 'grant', name: p.name, ticked: true },
      { what: 'team', name: out.invite.agent.team.name, ticked: true },
    ]);
    await ok('PUT', `/users/${userId}/grants`, { grants: [{ project_id: p.id, collab: 'independent', components: ['blueprint', 'tasks', 'messages'], contribute: { teams: [teamId] }, delegation: { teams: [teamId] } }, { project_id: other.id, collab: 'viewer', components: ['blueprint'] }] });
    const untouched = grantRow(userId, other.id);
    const w = await ok('POST', `/projects/${p.id}/invites/${out.invite.id}/withdraw`, { account: true, grant: true, team: true });
    expect(w.removed).toEqual(['grant', 'account', 'team']);
    expect(row('SELECT status FROM admin_users WHERE id=?', userId).status).toBe('disabled');
    expect(grantRow(userId, p.id)).toBeUndefined();
    expect(grantRow(userId, other.id)).toEqual(untouched);
    expect(row('SELECT status FROM teams WHERE id=?', teamId).status).toBe('stopped');
    expect(app.blueprint.wallsOf(p.id)).toEqual([]);
    expect(row('SELECT status FROM onboarding_invites WHERE id=?', out.invite.agent.invite_id).status).toBe('revoked');
    expect(audits('onboarding.project_invite_withdrawn').at(-1)).toEqual({ project_invite: out.invite.id, user: userId, invite: out.invite.agent.invite_id, removed: ['grant', 'account', 'team'] });
  });

  it('leaves what has been used unticked, and keeps a workspace that is no longer empty', async () => {
    const p = await project(), out = await invited(p.id, { person: newPerson(), agent: true });
    const teamId = out.invite.agent.team.id as string;
    const m = await signIn(out.welcome.username, out.welcome.password);
    expect(m.status).toBe(200);
    // They signed in, so they keep their access unless ticked, and their workspace with it: no access left naming a stopped team.
    const v = await shown(p.id, out.invite.id);
    expect(v.cleanup).toEqual([{ what: 'account', name: v.user.name, ticked: false }, { what: 'grant', name: p.name, ticked: false }, { what: 'team', name: out.invite.agent.team.name, ticked: false }]);
    await ok('POST', '/invites', { team_id: teamId, team_role: 'worker', owner_id: out.invite.user.id }); // another agent is on its way into the workspace
    expect((await shown(p.id, out.invite.id)).cleanup).toEqual([]);
    const r = await api('POST', `/projects/${p.id}/invites/${out.invite.id}/withdraw`, { team: true });
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/no longer empty/);
    expect(row('SELECT status FROM onboarding_invites WHERE id=?', out.invite.agent.invite_id).status).toBe('open'); // refused whole
  });

  it('keeps the account and the access while another invite of theirs needs them, and offers them again once it ends', async () => {
    const p = await project(), first = await invited(p.id, { person: newPerson(), agent: true });
    const userId = first.invite.user.id as string, withdraw = (body: Record<string, unknown>) => api('POST', `/projects/${p.id}/invites/${first.invite.id}/withdraw`, body);
    const second = await invited(p.id, { user_id: userId, agent: true });
    expect((await shown(p.id, first.invite.id)).cleanup).toEqual([]);
    for (const [body, thing] of [[{ account: true }, 'account'], [{ grant: true }, 'access']] as const) {
      const r = await withdraw(body);
      expect([r.status, r.body.message]).toEqual([409, `Another invite of theirs still needs that ${thing}, so it stays.`]);
    }
    // The second agent ready: still in the team, so the access stays under it.
    const m = await signIn(first.welcome.username, first.welcome.password), inv = second.invite.agent.invite_id as string;
    const key = (await pair(await code(m.s, inv))).body.app_key as string;
    await pickUp(key, (await redeem(key, inv)).body.request_id);
    expect((await shown(p.id, first.invite.id)).cleanup).toEqual([]);
    // Its agent removed: nothing relies on the first invite's account and access any more.
    app.keys.archiveAgent(row('SELECT agent_id FROM onboarding_invites WHERE id=?', inv).agent_id, { kind: 'system', id: null });
    expect((await shown(p.id, first.invite.id)).cleanup.map((c: { what: string }) => c.what)).toEqual(expect.arrayContaining(['account', 'grant']));
  });

  it('keeps the account while they have an invite to another project, and offers it once that one expires', async () => {
    const p = await project(), q = await project(), first = await invited(p.id, { person: newPerson(), agent: true });
    const other = await invited(q.id, { user_id: first.invite.user.id, how: 'viewer' });
    expect((await shown(p.id, first.invite.id)).cleanup.map((c: { what: string }) => c.what)).toEqual(['grant', 'team']);
    app.db.prepare("UPDATE system_settings SET value=json_set(value,'$.expires_at',?) WHERE key=?").run(Date.now() - 1000, `project_invite:${other.invite.id}`);
    expect((await shown(p.id, first.invite.id)).cleanup.map((c: { what: string }) => c.what)).toEqual(['account', 'grant', 'team']);
  });

  it('keeps the PC key when that PC has taken a newer invite, and revokes it when it has not', async () => {
    const p = await project(), first = await invited(p.id, { person: newPerson(), agent: true });
    const m = await signIn(first.welcome.username, first.welcome.password);
    const key = (await pair(await code(m.s, first.invite.agent.invite_id))).body.app_key as string;
    const second = await invited(p.id, { user_id: first.invite.user.id, agent: true });
    const taken = await redeem(key, second.invite.agent.invite_id);
    expect(taken.status, JSON.stringify(taken.body)).toBe(200);
    await ok('POST', `/projects/${p.id}/invites/${first.invite.id}/withdraw`, {});
    expect(row('SELECT status FROM onboarding_invites WHERE id=?', first.invite.agent.invite_id).status).toBe('revoked');
    const agent = await pickUp(key, taken.body.request_id);
    expect((await (await agentTools(key, agent.secret))('task_list')).isError).toBeFalsy();

    const alone = await invited(p.id, { person: newPerson(), agent: true });
    const m2 = await signIn(alone.welcome.username, alone.welcome.password);
    const lone = (await pair(await code(m2.s, alone.invite.agent.invite_id))).body.app_key as string;
    await ok('POST', `/projects/${p.id}/invites/${alone.invite.id}/withdraw`, {});
    expect((await redeem(lone, alone.invite.agent.invite_id)).status).toBe(401);
  });

  it('cancels the setup a PC has redeemed but not picked up', async () => {
    const p = await project(), out = await invited(p.id, { person: newPerson(), agent: true });
    const inv = out.invite.agent.invite_id as string, m = await signIn(out.welcome.username, out.welcome.password);
    const key = (await pair(await code(m.s, inv))).body.app_key as string;
    const r = await redeem(key, inv);
    await ok('POST', `/projects/${p.id}/invites/${out.invite.id}/withdraw`, { account: true });
    expect(row('SELECT state FROM onboarding_requests WHERE id=?', r.body.request_id).state).toBe('cancelled');
    expect((await pcCall('POST', '/onboard/pickup', { key, body: { request_id: r.body.request_id } })).status).not.toBe(200);
  });
});

describe('the requests the sheet sends', () => {
  const sheet = (extra: Record<string, unknown>) => ({ who: 'new', name: 'Rui Costa', username: `rui${++seq}`, userId: '', how: '', agent: true, teamId: '', role: '', external: false, externalOk: false, totp: false, ends: null, days: 7, ...extra });
  const sent = async (projectId: string, extra: Record<string, unknown>) => {
    const o = await ok('GET', `/projects/${projectId}/invite-options`), s = sheet(extra), body = inviteBody(o, s);
    expect(Array.isArray(body), JSON.stringify(body)).toBe(false);
    return { o, s, form: inviteForm(o, s), out: await invited(projectId, body) };
  };

  it('are accepted by the hub for each way of working, new and existing people alike', async () => {
    const p = await project(), crew = await teamIn(p.id);
    const independent = await sent(p.id, {});
    expect(independent.out.invite).toMatchObject({ how: 'independent', agent: { team_role: 'coordinator' } });
    expect((await sent(p.id, { how: 'teammate' })).out.invite.agent.team.id).toBe(crew.id);
    expect((await sent(p.id, { how: 'teammate', agent: false })).out.invite).toMatchObject({ how: 'teammate', agent: null });
    expect((await sent(p.id, { how: 'viewer' })).out.invite).toMatchObject({ how: 'viewer', agent: null });
    expect((await sent(p.id, { external: true, ends: Date.now() + 30 * DAY, externalOk: true })).out.invite.how).toBe('independent');
    // Someone who has the access already: their agent only, the grant untouched.
    const again = await sent(p.id, { who: 'old', userId: independent.out.invite.user.id });
    expect(again.form.kept).toMatchObject({ collab: 'independent' });
    expect(again.out.welcome).toBeNull();
    expect(again.out.invite.agent.team.id).toBe(independent.out.invite.agent.team.id);
  });

  it('offer no Independent where the project takes no new team', async () => {
    const p = await project({ single_team: true });
    await teamIn(p.id);
    const o = await ok('GET', `/projects/${p.id}/invite-options`);
    expect(inviteForm(o, sheet({ how: 'independent' }))).toMatchObject({ how: 'teammate', off: { independent: expect.stringContaining('This project takes one team.') } });
    expect((await sent(p.id, {})).out.invite.how).toBe('teammate');
  });
});

describe('the routes', () => {
  it('are for the operator only', async () => {
    const p = await project(), out = await invited(p.id, { person: newPerson(), how: 'viewer' });
    const m = await signIn(out.welcome.username, out.welcome.password);
    for (const [method, path, body] of [['GET', 'invite-options'], ['GET', 'invites'], ['POST', 'invites', { person: newPerson() }], ['POST', `invites/${out.invite.id}/withdraw`, {}]] as const) {
      expect((await call(m.s, method, `/projects/${p.id}/${path}`, body)).status, path).toBe(403);
    }
  });

  it('refuse a request that says both or neither of who, an unknown person or an admin', async () => {
    const p = await project(), before = totals();
    const me = row('SELECT id FROM admin_users WHERE username=?', 'admin').id as string;
    for (const body of [{}, { user_id: 'usr_x', person: newPerson() }, { user_id: me, agent: true }, { person: newPerson(), days: 91 }]) {
      expect((await invite(p.id, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await invite(p.id, { user_id: 'usr_nope' })).status).toBe(404);
    expect(totals()).toEqual(before);
  });
});
