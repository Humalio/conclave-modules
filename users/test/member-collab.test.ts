/**
 * Collaboration presets (ADR-017, docs/multi-user.md section 1.5): a person in a project is a Viewer, a Teammate or Independent.
 * Ana is a Teammate Contributor of team One; Dora is a Teammate Decider; Ines is Independent with team Two as her workspace;
 * Vera keeps an existing grant (a Viewer). They write through POST /api/projects/:id/member-ops.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { buildApp, type App } from '../src/app.js';
import { testConfig, adminLogin } from './hub.js';
import { OwnerScope } from '../src/policy/ownerScope.js';

const sys = { kind: 'system' as const, id: null };
let app: App, base = '';
type S = { cookie: string; csrf: string };
let admin: S, ana: S, dora: S, ines: S, vera: S;
let anaId = '', project = '', other = '', teamOne = '', teamTwo = '';
const PW = 'collab test password 1234';
const call = async (who: S, method: string, path: string, body?: unknown) => {
  const r = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', cookie: who.cookie, 'x-csrf-token': who.csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() as any };
};
const ver = (p = project) => app.blueprint.project(p)!.version;
const mops = (who: S, ops: unknown[], p = project) => call(who, 'POST', `/api/projects/${p}/member-ops`, { version: ver(p), ops });
const aops = (ops: unknown[], p = project) => call(admin, 'POST', `/api/projects/${p}/ops`, { version: ver(p), ops });
const row = (key: string, p = project) => app.db.prepare('SELECT * FROM bp_items WHERE project_id=? AND key=?').get(p, key) as any;
const hash = () => createHash('sha256').update(JSON.stringify(['bp_items', 'bp_links', 'bp_revisions', 'bp_events', 'bp_proposals', 'projects', 'audit_events', 'bp_member_writes']
  .map((t) => app.db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()))).digest('hex');
const agent = (label: string) => { const a = app.keys.createAgent(label, null, sys); app.keys.createSessionKey({ agentId: a.id, label: `${label} key` }, sys); return a.id; };
async function mkUser(username: string, grant: Record<string, unknown>, extra: Record<string, unknown> = {}): Promise<{ id: string; s: S }> {
  const c = await call(admin, 'POST', '/api/users', { username, display_name: username[0]!.toUpperCase() + username.slice(1), role: 'member', ...extra });
  expect(c.status, c.text).toBe(200);
  const first = await adminLogin(base, username, c.json.password);
  expect((await call(first, 'POST', '/api/me/password', { current: c.json.password, new: PW })).status).toBe(200);
  // An Independent workspace here is a team that already holds the operator's work, so the save carries the tick (multi-user §1.2b).
  const g = await call(admin, 'PUT', `/api/users/${c.json.user.id}/grants`, { grants: [{ project_id: project, ...grant }], ...(grant.collab === 'independent' ? { takeover: (grant.contribute as { teams: string[] }).teams } : {}) });
  expect(g.status, g.text).toBe(200);
  return { id: c.json.user.id, s: await adminLogin(base, username, PW) };
}

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahcollab-'));
  mkdirSync(join(dir, 'vault'), { recursive: true });
  app = await buildApp(testConfig(dir));
  await app.store.ready;
  await app.fastify.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(app.fastify.server.address() as { port: number }).port}`;
  admin = await adminLogin(base);
  project = (await call(admin, 'POST', '/api/projects', { key: 'RES', name: 'Research', kind: 'research' })).json.project.id;
  other = (await call(admin, 'POST', '/api/projects', { key: 'OTH', name: 'Other', kind: 'research' })).json.project.id;
  const mkTeam = (name: string) => {
    const t = app.teams.create({ name, goal: 'goal', members: [{ agent_id: agent(`${name} coord`), role: 'coordinator' as const }] }, sys);
    app.teams.start(t.id, sys);
    app.db.prepare('UPDATE teams SET project_id=? WHERE id=?').run(project, t.id);
    return t.id;
  };
  teamOne = mkTeam('One'); teamTwo = mkTeam('Two');
  const seeded = await aops([
    { op: 'upsert', kind: 'line', key: 'L1', title: 'Line one', team_id: teamOne, fields: { mode: 'validate' } },
    { op: 'upsert', kind: 'line', key: 'L2', title: 'Line two', team_id: teamTwo, fields: { mode: 'validate' } },
    { op: 'upsert', kind: 'hypothesis', key: 'H-L1-01', parent_key: 'L1', title: 'Theirs', fields: { statement: 'Theirs' } },
    { op: 'upsert', kind: 'hypothesis', key: 'H-L2-01', parent_key: 'L2', title: 'Other team', fields: { statement: 'Other' } },
    { op: 'upsert', kind: 'module', key: 'MA', title: 'Module A', team_id: teamOne },
    { op: 'upsert', kind: 'fr', key: 'FR-MA-01', parent_key: 'MA', title: 'A requirement' },
    { op: 'upsert', kind: 'paper', key: 'PAP-1', title: 'Their paper', team_id: teamOne },
  ]);
  expect(seeded.status, seeded.text).toBe(200);
  const j = await mkUser('ana', { collab: 'teammate', collab_role: 'contributor', contribute: { teams: [teamOne] }, may_export: true });
  ana = j.s; anaId = j.id;
  dora = (await mkUser('dora', { collab: 'teammate', collab_role: 'decider', contribute: { teams: [teamOne] }, may_export: true })).s;
  ines = (await mkUser('ines', { collab: 'independent', contribute: { teams: [teamTwo] } })).s;
  vera = (await mkUser('vera', { components: ['blueprint', 'feed'] })).s;
});
afterAll(async () => { await app?.close(); });

describe('a Teammate Contributor', () => {
  it('edits a finding directly, proposes the rest, and his text is L2 and recorded as his', async () => {
    const f = await mops(ana, [{ op: 'upsert', kind: 'finding', key: 'F-L1-*', parent_key: 'L1', title: 'My finding', fields: { evidence: 'x', confidence: 'high' } }]);
    expect(f.status, f.text).toBe(200);
    expect(f.json.status).toBe('applied');
    const key = f.json.result.keys['F-L1-*'] as string;
    expect([row(key).created_by_kind, row(key).created_by_id]).toEqual(['member', anaId]);
    expect((await mops(ana, [{ op: 'upsert', kind: 'finding', key, title: 'My finding, edited' }])).status).toBe(200);
    expect(row(key).title).toBe('My finding, edited');
    const read = app.blueprint.read(project, teamOne, { keys: [key] });
    expect(read.items.find((i) => i.key === key)?.trust).toBe('L2');
    // A hypothesis is a team agent's proposal, never applied by him.
    const h = await mops(ana, [{ op: 'upsert', kind: 'hypothesis', key: 'H-L1-*', parent_key: 'L1', title: 'Proposed', fields: { statement: 'p' } }]);
    expect(h.status, h.text).toBe(200);
    expect(h.json.status).toBe('proposed');
    expect(h.json.proposals.length).toBe(1);
    const stored = app.db.prepare('SELECT member_user_id, agent_id FROM bp_proposals WHERE id=?').get(h.json.proposals[0].id) as { member_user_id: string; agent_id: string | null };
    expect([stored.member_user_id, stored.agent_id]).toEqual([anaId, null]);
    // He takes it back.
    const w = await call(ana, 'POST', `/api/proposals/${h.json.proposals[0].id}/withdraw`, {});
    expect(w.status, w.text).toBe(200);
    expect(w.json.proposal.status).toBe('withdrawn');
  });

  it('cannot agree a requirement or submit a paper, and a delete or a link removal is refused', async () => {
    const agree = await mops(ana, [{ op: 'upsert', kind: 'fr', key: 'FR-MA-01', status: 'agreed' }]);
    expect(agree.status, agree.text).toBeGreaterThanOrEqual(400);
    expect(row('FR-MA-01').status).toBe('draft');
    const before = hash();
    const rm = await mops(ana, [{ op: 'remove', key: 'H-L1-01' }]);
    expect(rm.status).toBeGreaterThanOrEqual(400);
    expect(hash()).toBe(before);
  });

  it('writes in another team\'s part only as a proposal or not at all, and never in a project he does not read', async () => {
    const elsewhere = await mops(ana, [{ op: 'upsert', kind: 'finding', key: 'F-L2-*', parent_key: 'L2', title: 'In team two', fields: { evidence: 'x', confidence: 'low' } }]);
    expect(row('F-L2-01')).toBeUndefined();
    expect([200, 403]).toContain(elsewhere.status);
    app.db.prepare("UPDATE bp_proposals SET status='withdrawn' WHERE member_user_id=?").run(anaId);
    const ungranted = await call(ana, 'POST', `/api/projects/${other}/member-ops`, { version: 0, ops: [{ op: 'upsert', kind: 'finding', key: 'F-X-01', title: 'x' }] });
    const missing = await call(ana, 'POST', '/api/projects/prj_nope/member-ops', { version: 0, ops: [{ op: 'upsert', kind: 'finding', key: 'F-X-01', title: 'x' }] });
    expect(ungranted.status).toBe(404);
    expect(ungranted.text).toBe(missing.text);
  });

  it('is refused on lockdown and a paused project, and the 61st write in an hour is refused', async () => {
    const op = [{ op: 'upsert', kind: 'finding', key: 'F-L1-*', parent_key: 'L1', title: 'x', fields: { evidence: 'x', confidence: 'low' } }];
    app.lockdown.set('writes', undefined, true, null);
    expect((await mops(ana, op)).status).toBe(423);
    app.lockdown.set('writes', undefined, false, null);
    app.db.prepare("UPDATE projects SET status='paused' WHERE id=?").run(project);
    expect((await mops(ana, op)).status).toBe(409);
    app.db.prepare("UPDATE projects SET status='active' WHERE id=?").run(project);
    const ins = app.db.prepare('INSERT INTO bp_member_writes(user_id,project_id,at) VALUES (?,?,?)');
    const n = (app.db.prepare('SELECT COUNT(*) n FROM bp_member_writes WHERE user_id=?').get(anaId) as { n: number }).n;
    for (let i = n; i < 60; i++) ins.run(anaId, project, Date.now());
    expect((await mops(ana, op)).status).toBe(429);
    app.db.prepare('DELETE FROM bp_member_writes').run();
  });
});

describe('a Teammate Decider', () => {
  it('agrees a requirement and submits a paper of his team directly', async () => {
    const agree = await mops(dora, [{ op: 'upsert', kind: 'fr', key: 'FR-MA-01', status: 'agreed' }]);
    expect([agree.status, agree.json.status], agree.text).toEqual([200, 'applied']);
    expect(row('FR-MA-01').status).toBe('agreed');
    expect(row('FR-MA-01').updated_by_kind).toBe('member');
    const sub = await mops(dora, [{ op: 'upsert', kind: 'paper', key: 'PAP-1', status: 'drafting' }]);
    expect(sub.status, sub.text).toBe(200);
  });
});

describe('an Independent person', () => {
  it('writes in his own workspace and is refused, with nothing proposed, everywhere else', async () => {
    const mine = await mops(ines, [{ op: 'upsert', kind: 'hypothesis', key: 'H-L2-*', parent_key: 'L2', title: 'Hers', fields: { statement: 'h' } }]);
    expect([mine.status, mine.json.status], mine.text).toEqual([200, 'applied']);
    const before = hash();
    const open = (app.db.prepare("SELECT COUNT(*) n FROM bp_proposals WHERE status='open'").get() as { n: number }).n;
    for (const ops of [
      [{ op: 'upsert', kind: 'finding', key: 'F-L1-*', parent_key: 'L1', title: 'Across', fields: { evidence: 'x', confidence: 'low' } }],
      [{ op: 'upsert', kind: 'hypothesis', key: 'H-L1-01', title: 'Taken' }],
      [{ op: 'upsert', kind: 'summary', key: 'SUM', title: 'Project level' }],
      [{ op: 'link', from: 'PAP-1', to: 'H-L2-01', rel: 'studies' }],
    ]) {
      const r = await mops(ines, ops);
      expect([r.status, r.json.error], r.text).toEqual([403, 'walled_part']);
    }
    expect(hash()).toBe(before);
    expect((app.db.prepare("SELECT COUNT(*) n FROM bp_proposals WHERE status='open'").get() as { n: number }).n).toBe(open);
  });

  it('cannot move her own item out of her workspace, to the project level or another part', async () => {
    const made = await mops(ines, [{ op: 'upsert', kind: 'decision', key: 'ADR-001', title: 'Hers to keep', team_id: teamTwo }]);
    expect([made.status, made.json.status], made.text).toEqual([200, 'applied']);
    const before = hash();
    for (const ops of [
      [{ op: 'upsert', kind: 'decision', key: 'ADR-001', team_id: null }],
      [{ op: 'upsert', kind: 'decision', key: 'ADR-001', team_id: teamOne }],
      [{ op: 'upsert', kind: 'decision', key: 'ADR-002', title: 'Made and moved', team_id: teamTwo }, { op: 'upsert', kind: 'decision', key: 'ADR-002', team_id: null }],
    ]) {
      const r = await mops(ines, ops);
      expect([r.status, r.json.error], r.text).toEqual([403, 'walled_part']);
    }
    expect(hash()).toBe(before);
    expect(row('ADR-001').team_id).toBe(teamTwo);
    expect(row('ADR-002')).toBeUndefined();
  });
});

describe('the wall of an Independent person', () => {
  const coordOf = (team: string) => (app.db.prepare("SELECT agent_id FROM team_members WHERE team_id=? AND role='coordinator'").get(team) as { agent_id: string }).agent_id;
  it('saving his grant walls his workspace, audited with before and after', async () => {
    expect(app.blueprint.wallsOf(project)).toEqual([teamTwo]);
    const e = app.db.prepare("SELECT details FROM audit_events WHERE action='blueprint.walls' ORDER BY rowid DESC LIMIT 1").get() as { detail: string } | undefined;
    expect(e, 'blueprint.walls is audited').toBeTruthy();
    expect(JSON.parse((e as any).details)).toMatchObject({ before: [], after: [teamTwo] });
  });
  it('our agent writing in his part is refused with nothing proposed, and his agent cannot write in ours', async () => {
    const before = hash();
    const ours = coordOf(teamOne), his = coordOf(teamTwo);
    const into = () => app.blueprint.submit(project, { version: ver(), ops: [{ op: 'upsert', kind: 'hypothesis', key: 'H-L2-01', title: 'Overwritten' }] }, ours);
    expect(into).toThrowError(/walled/i);
    try { into(); } catch (e) { expect((e as { code: string }).code).toBe('walled_part'); }
    const out = () => app.blueprint.submit(project, { version: ver(), ops: [{ op: 'upsert', kind: 'hypothesis', key: 'H-L1-01', title: 'Overwritten' }] }, his);
    try { out(); expect.fail('refused'); } catch (e) { expect((e as { code: string }).code).toBe('walled_part'); }
    expect(hash()).toBe(before);
    const chk = app.blueprint.check(project, { version: ver(), ops: [{ op: 'upsert', kind: 'hypothesis', key: 'H-L2-01', title: 'x' }] }, ours);
    expect([chk.outcome, chk.code]).toEqual(['refused', 'walled_part']);
  });
  it('trust goes by side: the other part is L2 whoever wrote it, his own writes count as the operator text for his agents, and the team text tick lifts a Teammate to L1', async () => {
    const hers = app.blueprint.read(project, teamTwo, { keys: ['H-L2-01'] }).items.find((i) => i.key === 'H-L2-01')!;
    expect(hers.trust).toBe('L0');
    const key = (await mops(ines, [{ op: 'upsert', kind: 'finding', key: 'F-L2-*', parent_key: 'L2', title: 'Her finding', fields: { evidence: 'x', confidence: 'high' } }])).json.result.keys['F-L2-*'] as string;
    expect(app.blueprint.read(project, teamTwo, { keys: [key] }).items[0]!.trust).toBe('L0');
    // Our agents read her part, and the operator's own item in it, as L2.
    expect(app.blueprint.read(project, teamOne, { keys: [key, 'H-L2-01'] }).items.map((i) => i.trust)).toEqual(['L2', 'L2']);
    // His items read by her side too.
    expect(app.blueprint.read(project, teamTwo, { keys: ['H-L1-01'] }).items[0]!.trust).toBe('L2');
    // Team text: Ana's text is L2 for his team's agents until the admin ticks it.
    const jf = (await mops(ana, [{ op: 'upsert', kind: 'finding', key: 'F-L1-*', parent_key: 'L1', title: 'Ana', fields: { evidence: 'x', confidence: 'low' } }])).json.result.keys['F-L1-*'] as string;
    expect(app.blueprint.read(project, teamOne, { keys: [jf] }).items[0]!.trust).toBe('L2');
    app.db.prepare('INSERT INTO user_team_text(user_id,team_id,set_by,set_at) VALUES (?,?,?,?)').run(anaId, teamOne, 'admin', Date.now());
    expect(app.blueprint.read(project, teamOne, { keys: [jf] }).items[0]!.trust).toBe('L1');
    app.db.prepare('DELETE FROM user_team_text').run();
  });
  it('his finding cited by our claim keeps its support until we accept the change, and it shows "source changed"', async () => {
    const f = (await mops(ines, [{ op: 'upsert', kind: 'finding', key: 'F-L2-*', parent_key: 'L2', title: 'Pinned source', fields: { evidence: 'x', confidence: 'high' } }])).json.result.keys['F-L2-*'] as string;
    const w = await aops([{ op: 'upsert', kind: 'claim', key: 'PAP-1/C1', parent_key: 'PAP-1', title: 'Our claim', team_id: teamOne }, { op: 'link', from: f, to: 'PAP-1/C1', rel: 'evidence' }]);
    expect(w.status, w.text).toBe(200);
    const pin = app.db.prepare("SELECT pin FROM bp_links WHERE to_key='PAP-1/C1'").get() as { pin: string | null };
    expect(pin.pin).toBeTruthy();
    const read = () => app.blueprint.read(project, teamOne, { keys: ['PAP-1/C1'] }).items[0]!;
    expect([read().support, read().source_changed]).toEqual(['supported', undefined]);
    // She lowers her confidence: our claim keeps its support and says the source changed.
    expect((await mops(ines, [{ op: 'upsert', kind: 'finding', key: f, fields: { evidence: 'x', confidence: 'low' } }])).status).toBe(200);
    expect([read().support, read().source_changed]).toEqual(['supported', true]);
    expect(app.blueprint.claim(project, 'PAP-1/C1')!.support).toBe('supported');
    // We accept (an audited write): the claim now reads the new value.
    const acc = await call(admin, 'POST', `/api/projects/${project}/accept-source`, { claim: 'PAP-1/C1' });
    expect(acc.status, acc.text).toBe(200);
    expect([read().support, read().source_changed]).toEqual(['weak', undefined]);
    expect(app.db.prepare("SELECT 1 x FROM audit_events WHERE action='blueprint.accept_source'").get()).toBeTruthy();
  });
  it('evidence from the other side onto her own claim is allowed, any other link across is refused', async () => {
    const own = await mops(ines, [{ op: 'upsert', kind: 'paper', key: 'PAP-2', title: 'Her paper', team_id: teamTwo }]);
    expect(own.status, own.text).toBe(200);
    const claim = await mops(ines, [{ op: 'upsert', kind: 'claim', key: 'PAP-2/C1', parent_key: 'PAP-2', title: 'Her claim' }]);
    expect(claim.status, claim.text).toBe(200);
    const ev = await mops(ines, [{ op: 'link', from: 'H-L1-01', to: 'PAP-2/C1', rel: 'evidence' }]);
    expect(ev.status, ev.text).toBe(200);
    expect((app.db.prepare("SELECT pin FROM bp_links WHERE from_key='H-L1-01' AND to_key='PAP-2/C1'").get() as { pin: string | null }).pin).toBeTruthy();
    const bad = await mops(ines, [{ op: 'link', from: 'H-L2-01', to: 'PAP-1/C1', rel: 'evidence' }]);
    expect([bad.status, bad.json.error]).toEqual([403, 'walled_part']);
  });
});

describe('around the wall', () => {
  it('his vault folder is his: our agent with a broad rule and an admin-less collaborator are refused, audited, while his agent and the admin write', async () => {
    const inesId = (app.db.prepare("SELECT id FROM admin_users WHERE username='ines'").get() as { id: string }).id;
    const put = await call(admin, 'PUT', `/api/users/${inesId}/grants`, { grants: [{ project_id: project, collab: 'independent', contribute: { teams: [teamTwo] }, components: ['blueprint', 'vault'], vault_folders: ['/Projects/Research/Ines/'] }] });
    expect(put.status, put.text).toBe(200);
    expect(app.db.prepare("SELECT owner_user_id o FROM vault_folder_flags WHERE path='/Projects/Research/Ines/'").get()).toEqual({ o: inesId });
    const ours = agent('broad'), hers = agent('hers');
    app.db.prepare('UPDATE agents SET owner_user_id=? WHERE id=?').run(inesId, hers);
    await expect(app.store.write(['Projects', 'Research', 'Ines', 'a.md'], Buffer.from('x'), 'absent', 'create', { agentId: ours })).rejects.toThrow(/belongs to its owner/);
    expect(app.db.prepare("SELECT 1 x FROM audit_events WHERE action='vault.file.refused'").get()).toBeTruthy();
    await expect(app.store.write(['Projects', 'Research', 'Ines', 'a.md'], Buffer.from('x'), 'absent', 'create', { person: { kind: 'collaborator', userId: anaId } })).rejects.toThrow(/belongs to its owner/);
    await app.store.write(['Projects', 'Research', 'Ines', 'a.md'], Buffer.from('x'), 'absent', 'create', { agentId: hers });
    await app.store.write(['Projects', 'Research', 'Ines', 'b.md'], Buffer.from('x'), 'absent', 'create', { person: { kind: 'operator', userId: 'adm' } });
  });
  it('his agent cannot join our team, and an agent of a collaborator is capped without the hub-wide switch', async () => {
    const inesId = (app.db.prepare("SELECT id FROM admin_users WHERE username='ines'").get() as { id: string }).id;
    const hers = agent('hers2');
    app.db.prepare('UPDATE agents SET owner_user_id=? WHERE id=?').run(inesId, hers);
    expect(() => app.teams.create({ name: 'Joined', goal: 'g', members: [{ agent_id: hers, role: 'coordinator' as const }] }, sys)).toThrow(/Independent/);
    expect(new OwnerScope(app.db, 'vault', () => true, app.users).layers(hers)).not.toBeNull();
    expect(new OwnerScope(app.db, 'vault', () => true, app.users).layers(agent('nobody'))).toBeNull();
  });
  it('team text is ticked by the admin only, for a Teammate, and is audited', async () => {
    const ok = await call(admin, 'PUT', `/api/users/${anaId}/team-text`, { team_id: teamOne, on: true });
    expect(ok.status, ok.text).toBe(200);
    expect((await call(ana, 'PUT', `/api/users/${anaId}/team-text`, { team_id: teamOne, on: true })).status).toBe(403);
    const inesId = (app.db.prepare("SELECT id FROM admin_users WHERE username='ines'").get() as { id: string }).id;
    expect((await call(admin, 'PUT', `/api/users/${inesId}/team-text`, { team_id: teamTwo, on: true })).status).toBe(400);
    expect(app.db.prepare("SELECT 1 x FROM audit_events WHERE action='user.team_text'").get()).toBeTruthy();
    await call(admin, 'PUT', `/api/users/${anaId}/team-text`, { team_id: teamOne, on: false });
  });
  it('a Teammate Decider holds the existing decider seat, and switching withdraws his open requests in the same save', async () => {
    const doraId = (app.db.prepare("SELECT id FROM admin_users WHERE username='dora'").get() as { id: string }).id;
    expect(app.db.prepare('SELECT 1 x FROM team_deciders WHERE team_id=? AND user_id=?').get(teamOne, doraId)).toBeTruthy();
    const h = await mops(ana, [{ op: 'upsert', kind: 'hypothesis', key: 'H-L1-*', parent_key: 'L1', title: 'Pending', fields: { statement: 'p' } }]);
    expect(h.json.status, h.text).toBe('proposed');
    const pid = h.json.proposals[0].id as string;
    const put = await call(admin, 'PUT', `/api/users/${doraId}/grants`, { grants: [{ project_id: project, collab: 'teammate', collab_role: 'contributor', contribute: { teams: [teamOne] }, may_export: true }] });
    expect(put.status, put.text).toBe(200);
    expect(app.db.prepare('SELECT 1 x FROM team_deciders WHERE team_id=? AND user_id=?').get(teamOne, doraId)).toBeUndefined();
    const anaId2 = anaId;
    const sw = await call(admin, 'PUT', `/api/users/${anaId2}/grants`, { grants: [{ project_id: project, collab: 'teammate', collab_role: 'decider', contribute: { teams: [teamOne] }, may_export: true }] });
    expect(sw.status, sw.text).toBe(200);
    expect(app.db.prepare('SELECT status FROM bp_proposals WHERE id=?').get(pid)).toEqual({ status: 'withdrawn' });
    // restore him for the next tests
    await call(admin, 'PUT', `/api/users/${anaId2}/grants`, { grants: [{ project_id: project, collab: 'teammate', collab_role: 'contributor', contribute: { teams: [teamOne] }, may_export: true }] });
  });
});

describe('the grant', () => {
  it('every existing grant is a Viewer, marked tuned where it holds more, and has no write route', async () => {
    const g = (await call(admin, 'GET', `/api/users/${anaId}`)).json;
    expect(g).toBeTruthy();
    const veraId = (app.db.prepare("SELECT id FROM admin_users WHERE username='vera'").get() as { id: string }).id;
    const row_ = app.db.prepare('SELECT collab, collab_role, collab_tuned FROM user_project_grants WHERE user_id=?').get(veraId) as { collab: string; collab_role: string | null; collab_tuned: number };
    expect([row_.collab, row_.collab_role, row_.collab_tuned]).toEqual(['viewer', null, 1]);
    const r = await mops(vera, [{ op: 'upsert', kind: 'finding', key: 'F-L1-*', parent_key: 'L1', title: 'x', fields: { evidence: 'x', confidence: 'low' } }]);
    expect(r.status).toBe(403);
    expect(r.json.error).toBe('read_only');
  });

  it('a Teammate needs teams of the project, an external user needs the explicit tick, and the preview shows the teams', async () => {
    const put = (grant: Record<string, unknown>, id = anaId, path = 'grants') => call(admin, 'PUT', `/api/users/${id}/${path}`, { grants: [{ project_id: project, ...grant }] });
    expect((await put({ collab: 'teammate', contribute: { teams: [] } })).status).toBe(400);
    expect((await put({ collab: 'teammate', contribute: { teams: ['tm_nope'] } })).status).toBe(400);
    const prev = await call(admin, 'POST', `/api/users/${anaId}/grants/preview`, { grants: [{ project_id: project, collab: 'teammate', contribute: { teams: [teamOne] } }] });
    expect(prev.status, prev.text).toBe(200);
    expect(prev.json.grants[0].contribute.map((t: { id: string }) => t.id)).toEqual([teamOne]);
    const words = (prev.json.grants[0].collab_words as string[]).join(' ');
    expect(words).toMatch(/Teammate in One, as a Contributor/);
    expect(words).toMatch(/deciders/);
    expect(words).toMatch(/all of their projects/);
    const ind = await call(admin, 'POST', `/api/users/${anaId}/grants/preview`, { grants: [{ project_id: project, collab: 'independent', contribute: { teams: [teamTwo] } }] });
    expect((ind.json.grants[0].collab_words as string[]).join(' ')).toMatch(/Your agents cannot write in their workspace/);
    const e = await call(admin, 'POST', '/api/users', { username: 'ext', external: true, org: 'Partner', role: 'member' });
    expect((await put({ collab: 'teammate', contribute: { teams: [teamOne] } }, e.json.user.id)).status).toBe(400);
    expect((await put({ collab: 'teammate', contribute: { teams: [teamOne], external_ok: true } }, e.json.user.id)).status).toBe(200);
  });

  it('switching to Viewer stops writes at the next call and deletes nothing', async () => {
    const key = (await mops(ana, [{ op: 'upsert', kind: 'finding', key: 'F-L1-*', parent_key: 'L1', title: 'Kept', fields: { evidence: 'x', confidence: 'low' } }])).json.result.keys['F-L1-*'] as string;
    const put = await call(admin, 'PUT', `/api/users/${anaId}/grants`, { grants: [{ project_id: project, collab: 'viewer' }] });
    expect(put.status, put.text).toBe(200);
    expect((await mops(ana, [{ op: 'upsert', kind: 'finding', key, title: 'After' }])).status).toBe(403);
    expect(row(key).title).toBe('Kept');
  });
});
