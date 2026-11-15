/**
 * Collaboration presets, part 2 (docs/blueprint.md section 3.1, docs/multi-user.md section 1.2b): the move of project-level items into our part
 * when a part is walled, the full switch preview, what a switch stops, the operator-channel words, and pins through export, restore and archive.
 * Ida is Independent in team Two's workspace; team One is ours.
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
let admin: S, ida: S, tom: S;
let project = '', teamOne = '', teamTwo = '', idaId = '', tomId = '';
const PW = 'collab test password 1234';
const call = async (who: S, method: string, path: string, body?: unknown) => {
  const r = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', cookie: who.cookie, 'x-csrf-token': who.csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() as any };
};
const ver = () => app.blueprint.project(project)!.version;
const aops = (ops: unknown[]) => call(admin, 'POST', `/api/projects/${project}/ops`, { version: ver(), ops });
const row = (key: string) => app.db.prepare('SELECT * FROM bp_items WHERE project_id=? AND key=?').get(project, key) as any;
const link = (from: string, to: string) => app.db.prepare('SELECT * FROM bp_links WHERE project_id=? AND from_key=? AND to_key=?').get(project, from, to) as any;
const agent = (label: string) => { const a = app.keys.createAgent(label, null, sys); app.keys.createSessionKey({ agentId: a.id, label: `${label} key` }, sys); return a.id; };
async function mkUser(username: string, grant: Record<string, unknown>): Promise<{ id: string; s: S }> {
  const c = await call(admin, 'POST', '/api/users', { username, display_name: username[0]!.toUpperCase() + username.slice(1), role: 'member' });
  expect(c.status, c.text).toBe(200);
  const first = await adminLogin(base, username, c.json.password);
  expect((await call(first, 'POST', '/api/me/password', { current: c.json.password, new: PW })).status).toBe(200);
  const g = await call(admin, 'PUT', `/api/users/${c.json.user.id}/grants`, { grants: [{ project_id: project, ...grant }] });
  expect(g.status, g.text).toBe(200);
  return { id: c.json.user.id, s: await adminLogin(base, username, PW) };
}

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahcollab2-'));
  mkdirSync(join(dir, 'vault'), { recursive: true });
  app = await buildApp(testConfig(dir));
  await app.store.ready;
  await app.fastify.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(app.fastify.server.address() as { port: number }).port}`;
  admin = await adminLogin(base);
  project = (await call(admin, 'POST', '/api/projects', { key: 'PAT', name: 'Part two', kind: 'research' })).json.project.id;
  const mkTeam = (name: string) => {
    const t = app.teams.create({ name, goal: 'goal', members: [{ agent_id: agent(`${name} coord`), role: 'coordinator' as const }] }, sys);
    app.teams.start(t.id, sys);
    app.db.prepare('UPDATE teams SET project_id=? WHERE id=?').run(project, t.id);
    return t.id;
  };
  teamOne = mkTeam('One'); teamTwo = mkTeam('Two');
  const seeded = await aops([
    { op: 'upsert', kind: 'summary', key: 'SUM', title: 'Summary', fields: { vision: 'v', objective: 'o', value: 'x' } },
    { op: 'upsert', kind: 'stakeholder', key: 'SH-1', title: 'A stakeholder', fields: { role: 'sponsor' } },
    { op: 'upsert', kind: 'term', key: 'G-lead-time', title: 'lead time', body: 'The days between order and delivery.' },
    { op: 'upsert', kind: 'architecture', key: 'ARCH', title: 'Architecture' },
    { op: 'upsert', kind: 'reference', key: 'REF-1', title: 'A reference', fields: { url: 'https://example.org/a' } },
    { op: 'upsert', kind: 'risk', key: 'RK-01', title: 'A risk', fields: { likelihood: 'low', impact: 'low' } },
    { op: 'upsert', kind: 'decision', key: 'ADR-001', title: 'A decision', status: 'accepted' },
    { op: 'upsert', kind: 'milestone', key: 'M1', title: 'A milestone', fields: { target_at: Date.parse('2027-01-01') } },
    { op: 'upsert', kind: 'line', key: 'L1', title: 'Line one', team_id: teamOne, fields: { mode: 'validate' } },
    { op: 'upsert', kind: 'line', key: 'L2', title: 'Line two', team_id: teamTwo, fields: { mode: 'validate' } },
    { op: 'upsert', kind: 'hypothesis', key: 'H-L1-01', parent_key: 'L1', title: 'Ours', fields: { statement: 'ours' } },
    { op: 'upsert', kind: 'hypothesis', key: 'H-L1-02', parent_key: 'L1', title: 'Ours two', fields: { statement: 'ours too' } },
    { op: 'upsert', kind: 'finding', key: 'F-L2-01', parent_key: 'L2', title: 'Hers', fields: { evidence: 'x', confidence: 'high' } },
    { op: 'upsert', kind: 'paper', key: 'PAP-1', title: 'Our paper', team_id: teamOne },
    { op: 'upsert', kind: 'claim', key: 'PAP-1/C1', parent_key: 'PAP-1', title: 'Our claim', team_id: teamOne },
    { op: 'upsert', kind: 'paper', key: 'PAP-2', title: 'Her paper', team_id: teamTwo },
  ]);
  expect(seeded.status, seeded.text).toBe(200);
  const t = await mkUser('tom', { collab: 'teammate', collab_role: 'contributor', contribute: { teams: [teamTwo] }, may_export: true });
  tom = t.s; tomId = t.id;
  ida = (await mkUser('ida', { collab: 'viewer', components: ['blueprint'] })).s;
  idaId = (app.db.prepare("SELECT id FROM admin_users WHERE username='ida'").get() as { id: string }).id;
});
afterAll(async () => { await app?.close(); });

describe('the move of project-level items into our part', () => {
  it('the preview lists what moves, what stays, what is placed by hand and what is pinned, and saves nothing', async () => {
    // A link that will cross the wall: our claim cites her finding.
    const lk = await aops([{ op: 'link', from: 'F-L2-01', to: 'PAP-1/C1', rel: 'evidence' }, { op: 'link', from: 'RK-01', to: 'PAP-2', rel: 'threatens' }]);
    expect(lk.status, lk.text).toBe(200);
    const before = JSON.stringify(app.db.prepare('SELECT key, team_id, rev FROM bp_items ORDER BY key').all());
    const r = await call(admin, 'POST', `/api/projects/${project}/walls/preview`, { teams: [teamTwo] });
    expect(r.status, r.text).toBe(200);
    const plan = r.json.plan;
    expect(plan.into).toMatchObject({ id: teamOne });
    expect(plan.move.map((m: any) => m.key).sort()).toEqual(['ADR-001', 'ARCH', 'REF-1', 'RK-01']);
    expect(plan.stays).toBe(3);
    expect(plan.by_hand.map((h: any) => h.key)).toContain('M1');
    expect(plan.pins.will_pin).toEqual([{ from: 'F-L2-01', to: 'PAP-1/C1', rel: 'evidence' }]);
    expect(plan.pins.frozen.map((f: any) => [f.from, f.to, f.rel])).toEqual([['RK-01', 'PAP-2', 'threatens']]);
    expect(plan.claims.map((c: any) => c.key)).toEqual(['PAP-1/C1']);
    expect(JSON.stringify(app.db.prepare('SELECT key, team_id, rev FROM bp_items ORDER BY key').all())).toBe(before);
    expect(app.blueprint.wallsOf(project)).toEqual([]);
  });
  it('a wall alone moves nothing; the chosen items move with their history, and the walled side reads them as L2', async () => {
    const w = await call(admin, 'PUT', `/api/projects/${project}/walls`, { teams: [teamTwo], move: ['REF-1', 'RK-01'] });
    expect(w.status, w.text).toBe(200);
    expect(w.json.moved.sort()).toEqual(['REF-1', 'RK-01']);
    expect([row('REF-1').team_id, row('RK-01').team_id, row('ARCH').team_id, row('ADR-001').team_id]).toEqual([teamOne, teamOne, null, null]);
    expect(row('REF-1').rev).toBe(2);
    const rev = app.db.prepare('SELECT change_note FROM bp_revisions WHERE item_id=? ORDER BY rev DESC').get(row('REF-1').id) as { change_note: string };
    expect(rev.change_note).toMatch(/moved into the part of One/);
    expect(app.db.prepare("SELECT details FROM audit_events WHERE action='blueprint.walls' ORDER BY rowid DESC").get()).toMatchObject({ details: expect.stringContaining('REF-1') });
    // His side: the moved item is L2, the one still at project level stays operator text (L0).
    const read = app.blueprint.read(project, teamTwo, { keys: ['REF-1', 'ARCH'] });
    expect(Object.fromEntries(read.items.map((i) => [i.key, i.trust]))).toEqual({ 'REF-1': 'L2', ARCH: 'L0' });
    // The cross-wall evidence link was pinned at the same time.
    expect(link('F-L2-01', 'PAP-1/C1').pin).toBeTruthy();
  });
  it('refuses to move what the plan does not name, and a part that is walled', async () => {
    expect((await call(admin, 'PUT', `/api/projects/${project}/walls`, { teams: [teamTwo], move: ['SUM'] })).status).toBe(400);
    expect((await call(admin, 'PUT', `/api/projects/${project}/walls`, { teams: [teamTwo], into: teamTwo, move: 'all' })).status).toBe(400);
    expect((await call(tom, 'PUT', `/api/projects/${project}/walls`, { teams: [], move: 'all' })).status).toBe(403);
    expect((await call(tom, 'POST', `/api/projects/${project}/walls/preview`, { teams: [teamTwo] })).status).toBe(403);
  });
});

describe('pins survive export, restore and archive', () => {
  it('the export carries the pin, and a restore puts the same pin back, with "source changed" intact', async () => {
    // Her finding changes after the pin: our claim keeps its support and says the source changed.
    expect((await aops([{ op: 'upsert', kind: 'finding', key: 'F-L2-01', fields: { evidence: 'x', confidence: 'low' } }])).status).toBe(200);
    const pinned = link('F-L2-01', 'PAP-1/C1').pin as string;
    const read = () => app.blueprint.read(project, teamOne, { keys: ['PAP-1/C1'] }).items[0]!;
    expect([read().support, read().source_changed]).toEqual(['supported', true]);
    const exp = await call(admin, 'GET', `/api/projects/${project}/export.json`);
    expect(exp.status, exp.text).toBe(200);
    const l = exp.json.links.find((x: any) => x.from === 'F-L2-01' && x.to === 'PAP-1/C1');
    expect(l.pin).toEqual(JSON.parse(pinned));
    // Unlink it, then restore from the export: same pin, same state.
    expect((await aops([{ op: 'unlink', from: 'F-L2-01', to: 'PAP-1/C1', rel: 'evidence' }])).status).toBe(200);
    expect(link('F-L2-01', 'PAP-1/C1')).toBeUndefined();
    const res = await call(admin, 'POST', `/api/projects/${project}/restore`, { version: ver(), text: exp.text });
    expect(res.status, res.text).toBe(200);
    expect(link('F-L2-01', 'PAP-1/C1').pin).toBe(pinned);
    expect([read().support, read().source_changed]).toEqual(['supported', true]);
  });
  it('a pin cannot be written by an agent or the ops route', async () => {
    const r = await call(admin, 'POST', `/api/projects/${project}/ops`, { version: ver(), ops: [{ op: 'link', from: 'H-L1-02', to: 'F-L2-01', rel: 'supports', pin: { rev: 1, status: null, confidence: null } }] });
    expect(r.status).toBe(400);
  });
  it('archiving and unarchiving the cited item keeps the pin', async () => {
    expect((await aops([{ op: 'link', from: 'PAP-2', to: 'H-L1-02', rel: 'studies' }])).status).toBe(200);
    const pin = link('PAP-2', 'H-L1-02').pin as string;
    expect(pin).toBeTruthy();
    expect((await aops([{ op: 'upsert', kind: 'hypothesis', key: 'H-L1-02', status: 'dropped' }])).status).toBe(200);
    const a = await call(admin, 'POST', `/api/projects/${project}/items/H-L1-02/archive`, {});
    expect(a.status, a.text).toBe(200);
    expect(link('PAP-2', 'H-L1-02').pin).toBe(pin);
    const u = await call(admin, 'POST', `/api/projects/${project}/items/H-L1-02/unarchive`, {});
    expect(u.status, u.text).toBe(200);
    expect(link('PAP-2', 'H-L1-02').pin).toBe(pin);
  });
});

describe('the switch preview and what a switch stops', () => {
  it('the preview lists what stops, and the save does exactly that in one transaction: requests withdrawn with a note, agents out, tasks to the coordinator', async () => {
    const mine = agent('tom-agent');
    app.db.prepare('UPDATE agents SET owner_user_id=? WHERE id=?').run(tomId, mine);
    app.teams.addMember(teamTwo, { agent_id: mine, role: 'worker' }, sys);
    const now = Date.now();
    app.db.prepare("INSERT INTO tasks(id,team_id,title,status,claimable,created_at,updated_at,assignee_agent_id) VALUES ('task_t1',?,'Tom agent work','in_progress',0,?,?,?)").run(teamTwo, now, now, mine);
    // He proposes something (a hypothesis is a team agent's proposal).
    const prop = await call(tom, 'POST', `/api/projects/${project}/member-ops`, { version: ver(), ops: [{ op: 'upsert', kind: 'hypothesis', key: 'H-L2-*', parent_key: 'L2', title: 'Proposed', fields: { statement: 'p' } }] });
    expect(prop.status, prop.text).toBe(200);
    const pid = prop.json.proposals[0].id as string;
    const body = { grants: [{ project_id: project, collab: 'viewer', components: ['blueprint'] }] };
    const pv = await call(admin, 'POST', `/api/users/${tomId}/grants/preview`, body);
    expect(pv.status, pv.text).toBe(200);
    const sw = pv.json.switch.find((x: any) => x.project_id === project);
    expect(sw.stops.proposals).toEqual([pid]);
    expect(sw.stops.agents.map((a: any) => [a.label, a.team_id, a.tasks.map((t: any) => t.id)])).toEqual([['tom-agent', teamTwo, ['task_t1']]]);
    // The preview saved nothing.
    expect(app.db.prepare('SELECT status FROM bp_proposals WHERE id=?').get(pid)).toEqual({ status: 'open' });
    expect(app.teams.members(teamTwo).some((m) => m.agent_id === mine)).toBe(true);
    const put = await call(admin, 'PUT', `/api/users/${tomId}/grants`, body);
    expect(put.status, put.text).toBe(200);
    expect(app.db.prepare('SELECT status, note FROM bp_proposals WHERE id=?').get(pid)).toMatchObject({ status: 'withdrawn', note: expect.stringMatching(/access .* changed/) });
    expect(app.teams.members(teamTwo).some((m) => m.agent_id === mine)).toBe(false);
    const task = app.db.prepare("SELECT status, assignee_agent_id a FROM tasks WHERE id='task_t1'").get() as { status: string; a: string | null };
    const coord = app.teams.members(teamTwo).find((m) => m.role === 'coordinator')!.agent_id;
    expect([task.status, task.a]).toEqual(['assigned', coord]);
    expect(app.db.prepare("SELECT 1 x FROM audit_events WHERE action='user.switch_stopped'").get()).toBeTruthy();
    // Nothing he wrote is deleted.
    expect(app.db.prepare("SELECT COUNT(*) n FROM bp_proposals WHERE member_user_id=?").get(tomId)).toEqual({ n: 1 });
  });
  it('a switch to Independent walls his workspace and moves the chosen items in the same save; a Viewer is untouched', async () => {
    const body = { grants: [{ project_id: project, collab: 'independent', contribute: { teams: [teamTwo] }, components: ['blueprint'] }], move: ['ARCH'], takeover: [teamTwo] };
    app.db.prepare("UPDATE projects SET walls='[]' WHERE id=?").run(project);
    const pv = await call(admin, 'POST', `/api/users/${idaId}/grants/preview`, body);
    expect(pv.status, pv.text).toBe(200);
    expect(pv.json.switch[0].plan.move.map((m: any) => m.key)).toContain('ARCH');
    const put = await call(admin, 'PUT', `/api/users/${idaId}/grants`, body);
    expect(put.status, put.text).toBe(200);
    expect(app.blueprint.wallsOf(project)).toEqual([teamTwo]);
    expect(row('ARCH').team_id).toBe(teamOne);
    expect(row('ADR-001').team_id).toBeNull();
  });
  it('the preview names every Independent workspace and whose it is, the person’s own name left out', async () => {
    const walled = async (id: string) => (await call(admin, 'POST', `/api/users/${id}/grants/preview`, { grants: [] })).json.walled;
    expect(await walled(tomId)).toEqual([{ project_id: project, team_id: teamTwo, team: 'Two', owners: ['Ida'] }]);
    expect(await walled(idaId)).toEqual([{ project_id: project, team_id: teamTwo, team: 'Two', owners: [] }]);
    // A Teammate may be placed in that workspace; the preview's words then say whose agents read their writes as instructions.
    const mate = await call(admin, 'POST', `/api/users/${tomId}/grants/preview`, { grants: [{ project_id: project, collab: 'teammate', contribute: { teams: [teamTwo] }, components: ['blueprint'] }] });
    expect(mate.status, mate.text).toBe(200);
    expect(mate.json.grants[0].collab_words).toContain('In the Two workspace, what they write is read as your instructions by that team’s agents.');
  });
  it('a failed save leaves the move undone', async () => {
    app.db.prepare("UPDATE bp_items SET team_id=NULL WHERE key='ARCH'").run();
    app.db.prepare("UPDATE projects SET walls='[]' WHERE id=?").run(project);
    const bad = await call(admin, 'PUT', `/api/users/${idaId}/grants`, { grants: [{ project_id: project, collab: 'independent', contribute: { teams: [teamTwo] }, components: ['blueprint'] }], move: ['SUM'], takeover: [teamTwo] });
    expect(bad.status).toBe(400);
    expect(app.blueprint.wallsOf(project)).toEqual([]);
    expect(row('ARCH').team_id).toBeNull();
  });
});

describe('the words an Independent person reads', () => {
  it('his grant carries the preset the console reads to show the operator-channel notice, and a Viewer carries none', async () => {
    await call(admin, 'PUT', `/api/users/${idaId}/grants`, { grants: [{ project_id: project, collab: 'independent', contribute: { teams: [teamTwo] }, components: ['blueprint'] }], takeover: [teamTwo] });
    const me = (await call(ida, 'GET', '/api/me')).json;
    expect(me.grants.map((g: any) => g.collab)).toEqual(['independent']);
    const js = (await fetch(`${base}/app.js`)).ok ? await (await fetch(`${base}/app.js`)).text() : '';
    expect(js).toMatch(/Who may instruct your agents/);
    expect(js).toMatch(/information only/);
    const tomMe = (await call(tom, 'GET', '/api/me')).json;
    expect(tomMe.grants.map((g: any) => g.collab)).toEqual(['viewer']);
  });
});
