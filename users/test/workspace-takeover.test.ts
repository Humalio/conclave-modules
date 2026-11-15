/**
 * A workspace that already holds work (docs/multi-user.md §1.2b): making a team that holds other people's papers, items or members
 * an Independent person's workspace shows in the preview with its counts, and the save needs the operator's tick, which the audit records.
 * A new team with only his own agent, or the workspace he already has, needs no tick. The team's own part counts only by what is
 * inside it, so a team just made in a project that already has teams (its part empty) needs none either.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp, type App } from '../src/app.js';
import { testConfig, adminLogin } from './hub.js';

const sys = { kind: 'system' as const, id: null };
let app: App, base = '';
type S = { cookie: string; csrf: string };
let admin: S, project = '', orion = '', fresh = '', danaId = '', danaAgent = '';
const call = async (who: S, method: string, path: string, body?: unknown) => {
  const r = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', cookie: who.cookie, 'x-csrf-token': who.csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() as any };
};
const agent = (label: string) => { const a = app.keys.createAgent(label, null, sys); app.keys.createSessionKey({ agentId: a.id, label: `${label} key` }, sys); return a.id; };
const mkTeam = (name: string, agentId: string) => {
  const t = app.teams.create({ name, goal: 'goal', members: [{ agent_id: agentId, role: 'coordinator' as const }] }, sys);
  app.db.prepare('UPDATE teams SET project_id=? WHERE id=?').run(project, t.id);
  return t.id;
};
const independent = (team: string) => [{ project_id: project, collab: 'independent', contribute: { teams: [team] }, components: ['blueprint'] }];
const collab = () => (app.db.prepare('SELECT collab, contribute FROM user_project_grants WHERE user_id=?').get(danaId) as { collab: string; contribute: string } | undefined);
const lastAudit = () => JSON.parse((app.db.prepare("SELECT details FROM audit_events WHERE action='user.grant_set' AND target_id=? ORDER BY id DESC LIMIT 1").get(danaId) as { details: string }).details);

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahtakeover-'));
  mkdirSync(join(dir, 'vault'), { recursive: true });
  app = await buildApp(testConfig(dir));
  await app.store.ready;
  await app.fastify.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(app.fastify.server.address() as { port: number }).port}`;
  admin = await adminLogin(base);
  project = (await call(admin, 'POST', '/api/projects', { key: 'BRZ', name: 'Orion', kind: 'research' })).json.project.id;
  const u = await call(admin, 'POST', '/api/users', { username: 'dana', display_name: 'Dana', role: 'member' });
  expect(u.status, u.text).toBe(200);
  danaId = u.json.user.id;
  danaAgent = agent('Dana agent');
  app.db.prepare('UPDATE agents SET owner_user_id=? WHERE id=?').run(danaId, danaAgent);
  orion = mkTeam('Orion', agent('Operator coord'));
  fresh = mkTeam('Dana', danaAgent);
  const ops = await call(admin, 'POST', `/api/projects/${project}/ops`, { version: app.blueprint.project(project)!.version, ops: [
    { op: 'upsert', kind: 'paper', key: 'PAP-1', title: 'Paper one', team_id: orion },
    { op: 'upsert', kind: 'paper', key: 'PAP-2', title: 'Paper two', team_id: orion },
    { op: 'upsert', kind: 'paper', key: 'PAP-3', title: 'Paper three', team_id: orion },
    { op: 'upsert', kind: 'line', key: 'L1', title: 'Line one', team_id: orion, fields: { mode: 'validate' } },
  ] });
  expect(ops.status, ops.text).toBe(200);
  // The team's line itself is not work; the hypothesis inside it is (no team_id of its own).
  const inLine = await call(admin, 'POST', `/api/projects/${project}/ops`, { version: app.blueprint.project(project)!.version, ops: [
    { op: 'upsert', kind: 'hypothesis', key: 'H-L1-01', parent_key: 'L1', title: 'The field is axisymmetric' },
  ] });
  expect(inLine.status, inLine.text).toBe(200);
  // One paper his own agent wrote: his own work does not count.
  app.db.prepare("UPDATE bp_items SET created_by_kind='agent', created_by_id=? WHERE project_id=? AND key='PAP-3'").run(danaAgent, project);
});
afterAll(async () => { await app?.close(); });

describe('a workspace that already holds work', () => {
  it('the preview lists a team with other people\'s papers, items and members, with the counts', async () => {
    const pv = await call(admin, 'POST', `/api/users/${danaId}/grants/preview`, { grants: independent(orion) });
    expect(pv.status, pv.text).toBe(200);
    expect(pv.json.takeover).toEqual([{ project_id: project, team_id: orion, team_name: 'Orion', papers: 2, items: 1, others: 1 }]);
  });

  it('a new team with only his own agent shows no warning and saves without a tick', async () => {
    const pv = await call(admin, 'POST', `/api/users/${danaId}/grants/preview`, { grants: independent(fresh) });
    expect(pv.json.takeover).toEqual([]);
    const put = await call(admin, 'PUT', `/api/users/${danaId}/grants`, { grants: independent(fresh) });
    expect(put.status, put.text).toBe(200);
    expect(lastAudit().takeover).toBeUndefined();
    // Back to Viewer for the next case.
    expect((await call(admin, 'PUT', `/api/users/${danaId}/grants`, { grants: [{ project_id: project, collab: 'viewer', components: ['blueprint'] }] })).status).toBe(200);
  });

  it('a team made the normal way in a project that already has teams, its part still empty, shows no warning', async () => {
    const t = await call(admin, 'POST', '/api/teams', { name: 'Dana research', goal: 'The work of Dana.', members: [], project_id: project });
    expect(t.status, t.text).toBe(201);
    const id = t.json.team.id;
    expect(app.db.prepare("SELECT kind FROM bp_items WHERE project_id=? AND team_id=? AND deleted_at IS NULL").all(project, id)).toEqual([{ kind: 'line' }]);
    const pv = await call(admin, 'POST', `/api/users/${danaId}/grants/preview`, { grants: independent(id) });
    expect(pv.status, pv.text).toBe(200);
    expect(pv.json.takeover).toEqual([]);
  });

  it('Save refuses that team without the tick and changes nothing', async () => {
    const was = collab();
    const put = await call(admin, 'PUT', `/api/users/${danaId}/grants`, { grants: independent(orion) });
    expect(put.status).toBe(400);
    expect(put.json.message).toBe('Orion already holds other people\'s work. Tick "Yes, Dana takes over this team\'s work" to save, or make a new team for Dana.');
    expect(collab()).toEqual(was);
    // A tick for another team is not this team's tick.
    expect((await call(admin, 'PUT', `/api/users/${danaId}/grants`, { grants: independent(orion), takeover: [fresh] })).status).toBe(400);
  });

  it('with the tick it saves, and the audit entry records the tick with the counts', async () => {
    const put = await call(admin, 'PUT', `/api/users/${danaId}/grants`, { grants: independent(orion), takeover: [orion] });
    expect(put.status, put.text).toBe(200);
    expect(collab()!.collab).toBe('independent');
    expect(lastAudit().takeover).toEqual([{ project, team: orion, papers: 2, items: 1, others: 1 }]);
  });

  it('the workspace he already has needs no tick again', async () => {
    const pv = await call(admin, 'POST', `/api/users/${danaId}/grants/preview`, { grants: independent(orion) });
    expect(pv.json.takeover).toEqual([]);
    expect((await call(admin, 'PUT', `/api/users/${danaId}/grants`, { grants: independent(orion) })).status).toBe(200);
  });
});
