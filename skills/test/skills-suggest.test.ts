/**
 * Skills, part 4: suggestions (docs/skills.md, "Suggestions"). An agent proposes a new skill or a change with skill_suggest;
 * it shows in the operator's Needs you; accepting makes a draft that still needs approval, declining tells the agent why.
 * An agent can't decide, approve, turn on or install anything.
 */
import { skillsFor } from '../src/skills/module.js';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp, type App, testConfig, adminLogin, LeakGuard, ScanBudgetExceeded } from './moduleTestApi.js';
import { SKILL_LIMITS } from '../src/skills/package.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const sys = { kind: 'system' as const, id: null };
let app: App, base = '', cookie = '', csrf = '', appKey = '', pc = { id: '', key: '' };

const api = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(`${base}/api${path}`, { method, headers: { 'content-type': 'application/json', cookie, 'x-csrf-token': csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as any };
};
const rpc = async (method: string, params: Record<string, unknown>, token?: string) => {
  const r = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${appKey}`, ...(token ? { 'x-agent-hub-session': token } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return (await r.json()) as any;
};
interface Agent { id: string; token: string; secret: string; policy: string }
const call = async (a: Agent, name: string, args: Record<string, unknown>) => {
  const r = (await rpc('tools/call', { name, arguments: args }, a.token)).result;
  return { error: r?.isError ? (r.structuredContent?.error as string) : null, text: (r?.content?.[0]?.text ?? '') as string, data: r?.structuredContent as any };
};
const agent = async (label: string): Promise<Agent> => {
  const a = app.keys.createAgent(label, null, sys);
  const k = app.keys.createSessionKey({ agentId: a.id, label: 'k', machineId: pc.id }, sys);
  const r = await rpc('tools/call', { name: 'session_login', arguments: { session_key: k.secret } });
  return { id: a.id, token: r.result.structuredContent.session_token, secret: k.secret, policy: k.credential.policy_id };
};
let n = 0;
const project = (name: string) => {
  const id = `prj_${name.toLowerCase()}`, now = Date.now();
  app.db.prepare("INSERT INTO projects(id,key,name,kind,created_by_kind,created_at,updated_at) VALUES (?,?,?,'implementation','system',?,?)").run(id, name.toLowerCase(), name, now, now + n++);
  return id;
};
const team = (name: string, projectId: string, agents: Agent[]) => {
  const t = app.teams.create({ name, goal: 'g', members: agents.map((a, i) => ({ agent_id: a.id, role: i === 0 ? 'coordinator' : 'worker' })) }, sys);
  app.db.prepare('UPDATE teams SET project_id=? WHERE id=?').run(projectId, t.id);
  return t.id;
};
const skillMd = (name: string, body = '') => `---\nname: ${name}\ndescription: Helps with ${name}.\n---\n\n# ${name}\n${body}`;
const pkg = (name: string, more: { path: string; text?: string; base64?: string }[] = [], body = '') => [{ path: 'SKILL.md', text: skillMd(name, body) }, ...more];
const notices = (a: Agent) => (app.db.prepare("SELECT body FROM agent_notices WHERE agent_id=? AND kind='skill' ORDER BY seq").all(a.id) as { body: string }[]).map((r) => r.body);
const rows = async () => ((await api('GET', '/needs-you')).body.items as any[]).filter((r) => r.kind === 'skill_suggestion');
const checkIn = async () => (await (await fetch(`${base}/connector/v1/check-in`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${pc.key}` }, body: JSON.stringify({ version: '1.4.0', platform: 'win32-x64' }) })).json()) as any;
const installed = async (a: Agent, name: string) => ((await checkIn()).skills.agents.find((x: any) => x.agent_id === a.id)?.skills ?? []).find((s: any) => s.name === name);
const approve = async (skill: string, v: number) => api('POST', `/skills/${skill}/versions/${v}/approve`, { package_hash: (await api('GET', `/skills/${skill}/versions/${v}`)).body.package_hash });

let prj = '', other = '', teamId = '', lead: Agent, maker: Agent, stranger: Agent, loner: Agent;

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahsuggest-'));
  mkdirSync(join(dir, 'vault'), { recursive: true });
  app = await buildApp(testConfig(dir));
  await app.store.ready;
  await app.fastify.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(app.fastify.server.address() as { port: number }).port}`;
  ({ cookie, csrf } = await adminLogin(base));
  const id = (await api('POST', '/pcs', { name: 'suggest-pc' })).body.pc.id as string;
  pc = { id, key: app.keys.createAppKey({ machineId: id, appName: 'claude-code', maxLiveSessions: 50 }, sys).secret };
  appKey = pc.key;
  lead = await agent('Suggest lead'); maker = await agent('Suggest maker'); stranger = await agent('Other maker'); loner = await agent('No team');
  prj = project('Gamma'); other = project('Delta');
  teamId = team('Team G', prj, [lead, maker]); team('Team D', other, [stranger]);
});
afterAll(async () => { await app?.close(); });

describe('a suggested new skill', () => {
  let sid = '', skill = '';
  it('the only skill tool an agent has proposes: there is none to approve, turn on or install', async () => {
    const names = ((await rpc('tools/list', {}, maker.token)).result.tools as { name: string }[]).map((t) => t.name);
    expect(names.filter((x) => x.startsWith('skill'))).toEqual(['skill_suggest']);
  });
  it('goes to Needs you as a decision, with every file to read', async () => {
    const r = await call(maker, 'skill_suggest', { name: 'tidy-notes', reason: 'We tidy the same notes by hand every week.', files: pkg('tidy-notes', [{ path: 'scripts/tidy.py', text: 'print("tidy")\n' }]) });
    expect(r.error).toBeNull();
    sid = r.data.suggestion.id;
    expect(r.data.suggestion).toMatchObject({ new_skill: true, base_version: null, changes: { added: 2, changed: 0, removed: 0 } });
    expect(r.text).toContain('Nothing is installed or turned on by suggesting it.');
    expect((await api('GET', `/skills?project=${prj}`)).body.skills).toEqual([]); // no skill and no version yet
    const row = (await rows())[0];
    expect(row).toMatchObject({ kind: 'skill_suggestion', tier: 3, title: 'New skill suggested: tidy-notes', by: 'Suggest maker', reason: 'Suggested by Suggest maker · 2 files · accept or decline', summary: 'We tidy the same notes by hand every week.', open: { kind: 'skill_suggestion', id: sid, project_id: prj }, actions: [] });
    const s = (await api('GET', `/skills/suggestions/${sid}`)).body;
    expect(s).toMatchObject({ status: 'open', new_skill: true, base: null, removed: [], not_markdown: ['scripts/tidy.py'], agent: { id: maker.id, label: 'Suggest maker' } });
    expect(s.files.map((f: any) => [f.path, f.text.includes(f.path === 'SKILL.md' ? 'name: tidy-notes' : 'print("tidy")')])).toEqual([['SKILL.md', true], ['scripts/tidy.py', true]]);
    expect((await api('GET', `/skills/suggestions?project=${prj}&status=open`)).body.suggestions.map((x: any) => x.id)).toEqual([sid]);
  });
  it('can be set aside with Later, brought back and pinned like any row, and never dismissed', async () => {
    const row = (await rows())[0], at = { record: row.id, episode: row.source.version };
    const refused = await api('POST', '/needs-you/dismiss', at);
    expect([refused.status, refused.body.message]).toEqual([400, 'A decision that waits for you cannot be dismissed. Set it aside with Later instead.']);
    expect((await api('POST', '/needs-you/dismiss', { ...at, kind: 'later', until: Date.now() + 3600_000 })).status).toBe(200);
    expect(await rows()).toEqual([]);
    expect((await api('GET', '/needs-you')).body.later.items.map((x: any) => x.id)).toEqual([row.id]);
    expect((await api('POST', '/needs-you/bring-back', { record: row.id })).status).toBe(200);
    expect((await api('POST', '/needs-you/pin', at)).status).toBe(200);
    expect((await rows())[0]).toMatchObject({ id: row.id, pinned: true });
    expect((await api('POST', '/needs-you/unpin', { record: row.id })).status).toBe(200);
  });
  it('accepted, becomes a draft that names the agent, is off and reaches no one until the operator approves and turns it on', async () => {
    const d = await api('POST', `/skills/suggestions/${sid}/decide`, { decision: 'accept' });
    expect(d.status).toBe(200);
    skill = d.body.skill_id;
    expect(d.body).toMatchObject({ status: 'accepted', result_version: 1, new_skill: true });
    const s = (await api('GET', `/skills/${skill}`)).body;
    expect(s).toMatchObject({ name: 'tidy-notes', current_version: null, latest_draft: { version: 1 }, assigned: { mode: 'off' }, reach: 0 });
    expect(s.versions[0]).toMatchObject({ status: 'draft', origin: 'suggestion', suggestion_id: sid, suggested_by: { id: maker.id, label: 'Suggest maker' } });
    expect(await rows()).toEqual([]);
    expect(notices(maker)).toContain('The operator accepted your suggestion for the skill tidy-notes as version 1, a draft. Nobody gets it until the operator approves it.');
    expect((await approve(skill, 1)).status).toBe(200);
    expect(await installed(maker, 'tidy-notes')).toBeUndefined(); // approved, still off
    expect((await api('PUT', `/skills/${skill}/assignments`, { mode: 'all', base_version: 0 })).status).toBe(200);
    expect(await installed(maker, 'tidy-notes')).toMatchObject({ version: 1 });
    expect((await api('POST', `/skills/suggestions/${sid}/decide`, { decision: 'decline', note: 'late' })).status).toBe(409); // decided once
    expect((app.db.prepare("SELECT action FROM audit_events WHERE target_id=? ORDER BY id").all(sid) as { action: string }[]).map((r) => r.action)).toEqual(['skill.suggest', 'skill.suggestion']);
  });
});

describe('a suggested change', () => {
  let skill = '', sid = '';
  beforeAll(async () => {
    const c = await api('POST', '/skills', { project_id: prj, name: 'release-steps', files: pkg('release-steps', [{ path: 'checklist.md', text: '- one\n' }, { path: 'old.txt', text: 'old\n' }]) });
    skill = c.body.id;
    await approve(skill, 1);
    await api('PUT', `/skills/${skill}/assignments`, { mode: 'all', base_version: 0 });
  });
  it('shows the diff of every file against the current version', async () => {
    const r = await call(maker, 'skill_suggest', { name: 'release-steps', reason: 'Add a check script.', files: pkg('release-steps', [{ path: 'checklist.md', text: '- one\n- two\n' }, { path: 'scripts/check.sh', text: 'echo ok\n' }]) });
    expect(r.data.suggestion).toMatchObject({ new_skill: false, base_version: 1, changes: { added: 1, changed: 1, removed: 1, same: 1 } });
    sid = r.data.suggestion.id;
    expect((await rows())[0]).toMatchObject({ title: 'Change suggested to the skill release-steps', reason: 'Suggested by Suggest maker · 1 changed, 1 added, 1 removed · accept or decline' });
    const s = (await api('GET', `/skills/suggestions/${sid}`)).body;
    expect(s.files.map((f: any) => [f.path, f.change])).toEqual([['SKILL.md', 'same'], ['checklist.md', 'changed'], ['scripts/check.sh', 'added']]);
    expect(s.removed).toEqual(['old.txt']);
    expect(s.base.version).toBe(1);
    expect(s.base.files.map((f: any) => [f.path, f.text])).toEqual([['SKILL.md', skillMd('release-steps')], ['checklist.md', '- one\n'], ['old.txt', 'old\n']]);
  });
  it('accepted, agents keep the current version until the operator approves the draft', async () => {
    expect((await api('POST', `/skills/suggestions/${sid}/decide`, { decision: 'accept', note: 'Good.' })).body).toMatchObject({ status: 'accepted', result_version: 2 });
    expect((await api('GET', `/skills/${skill}`)).body).toMatchObject({ current_version: 1, latest_draft: { version: 2 } });
    expect(await installed(maker, 'release-steps')).toMatchObject({ version: 1 });
    expect(notices(maker).at(-1)).toBe('The operator accepted your suggestion for the skill release-steps as version 2, a draft. Nobody gets it until the operator approves it. Their note: Good.');
    await approve(skill, 2);
    expect(await installed(maker, 'release-steps')).toMatchObject({ version: 2 }); // it was already on
  });
  it('declined, needs a reason, which the agent is told; nothing is added', async () => {
    const id = (await call(maker, 'skill_suggest', { name: 'release-steps', reason: 'Drop the script.', files: pkg('release-steps', [], 'short\n') })).data.suggestion.id;
    expect((await api('POST', `/skills/suggestions/${id}/decide`, { decision: 'decline' })).status).toBe(400);
    expect((await api('POST', `/skills/suggestions/${id}/decide`, { decision: 'decline', note: '   ' })).status).toBe(400);
    const d = await api('POST', `/skills/suggestions/${id}/decide`, { decision: 'decline', note: 'The script is still needed.' });
    expect(d.body).toMatchObject({ status: 'declined', decision_note: 'The script is still needed.', result_version: null });
    expect(notices(maker).at(-1)).toBe('The operator declined your suggestion for the skill release-steps. Their reason: The script is still needed.');
    expect((await api('GET', `/skills/${skill}`)).body.versions).toHaveLength(2);
    expect(await rows()).toEqual([]);
  });
  it('a newer suggestion from the same agent replaces its open one', async () => {
    const first = (await call(maker, 'skill_suggest', { name: 'release-steps', reason: 'First try.', files: pkg('release-steps', [], 'a\n') })).data.suggestion.id;
    const second = await call(maker, 'skill_suggest', { name: 'release-steps', reason: 'Second try.', files: pkg('release-steps', [], 'b\n') });
    expect(second.data.suggestion.replaced).toEqual([first]);
    expect((await rows()).map((r) => r.source.id)).toEqual([second.data.suggestion.id]);
    expect((await api('GET', `/skills/suggestions/${first}`)).body.status).toBe('withdrawn');
    expect((await api('POST', `/skills/suggestions/${first}/decide`, { decision: 'accept' })).status).toBe(409);
    await api('POST', `/skills/suggestions/${second.data.suggestion.id}/decide`, { decision: 'decline', note: 'Not now.' });
  });
  it('a suggestion that can no longer be accepted stays open and writes nothing', async () => {
    const id = (await call(maker, 'skill_suggest', { name: 'late-name', reason: 'New.', files: pkg('late-name') })).data.suggestion.id;
    await api('POST', '/skills', { project_id: prj, name: 'late-name', files: pkg('late-name', [], 'the operator got there first\n') });
    const d = await api('POST', `/skills/suggestions/${id}/decide`, { decision: 'accept' });
    expect(d.status).toBe(409);
    expect((await api('GET', `/skills/suggestions/${id}`)).body.status).toBe('open');
    expect(app.db.prepare('SELECT COUNT(*) n FROM skill_versions WHERE suggestion_id=?').get(id)).toEqual({ n: 0 });
    await api('POST', `/skills/suggestions/${id}/decide`, { decision: 'decline', note: 'Already there.' });
  });
  it('a skill whose only draft was discarded still takes a change', async () => {
    const c = await api('POST', '/skills', { project_id: prj, name: 'dropped', files: pkg('dropped') });
    await api('POST', `/skills/${c.body.id}/versions/1/discard`);
    const r = await call(maker, 'skill_suggest', { name: 'dropped', reason: 'A better one.', files: pkg('dropped', [], 'more\n') });
    expect(r.data.suggestion).toMatchObject({ new_skill: false, base_version: 1 });
    const d = await api('POST', `/skills/suggestions/${r.data.suggestion.id}/decide`, { decision: 'accept' });
    expect(d.body).toMatchObject({ status: 'accepted', skill_id: c.body.id, result_version: 2 });
  });
  it('a picture is served as data', async () => {
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64');
    const id = (await call(maker, 'skill_suggest', { name: 'with-picture', reason: 'A diagram helps.', files: pkg('with-picture', [{ path: 'shape.png', base64: png }]) })).data.suggestion.id;
    const r = await fetch(`${base}/api/skills/suggestions/${id}/file?path=shape.png`, { headers: { cookie } });
    expect([r.status, r.headers.get('content-type'), r.headers.get('content-security-policy')]).toEqual([200, 'image/png', "sandbox; default-src 'none'"]);
    expect(Buffer.from(await r.arrayBuffer()).toString('base64')).toBe(png);
    await api('POST', `/skills/suggestions/${id}/decide`, { decision: 'decline', note: 'No.' });
  });
});

describe('what an agent may not do', () => {
  let sid = '', skill = '';
  beforeAll(async () => {
    const c = await api('POST', '/skills', { project_id: prj, name: 'guarded', files: pkg('guarded') });
    skill = c.body.id;
    sid = (await call(maker, 'skill_suggest', { name: 'guarded', reason: 'More detail.', files: pkg('guarded', [], 'detail\n') })).data.suggestion.id;
  });
  it('decide, approve or turn on: the admin routes refuse its keys and session, and no tool does it', async () => {
    const hash = (await api('GET', `/skills/${skill}/versions/1`)).body.package_hash;
    const tries: [string, string, unknown][] = [
      ['POST', `/skills/suggestions/${sid}/decide`, { decision: 'accept' }],
      ['POST', `/skills/${skill}/versions/1/approve`, { package_hash: hash }],
      ['PUT', `/skills/${skill}/assignments`, { mode: 'all', base_version: 0 }],
      ['POST', `/skills/${skill}/installs/restore`, { machine_id: pc.id, agent_id: maker.id }],
      ['POST', '/skills', { project_id: prj, name: 'sneaked', files: pkg('sneaked') }],
    ];
    for (const key of [maker.secret, maker.token, appKey]) {
      for (const [method, path, body] of tries) {
        const r = await fetch(`${base}/api${path}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'x-agent-hub-session': maker.token }, body: JSON.stringify(body) });
        expect([401, 403], `${method} ${path}`).toContain(r.status);
      }
    }
    for (const tool of ['skill_approve', 'skill_decide', 'skill_assign', 'skill_install']) {
      const r = await rpc('tools/call', { name: tool, arguments: {} }, maker.token);
      expect(r.error ?? r.result?.isError, tool).toBeTruthy();
    }
    // Even the service refuses an agent as the one deciding.
    await expect(skillsFor(app.db).suggestions.decide({ kind: 'agent', id: maker.id }, sid, { decision: 'accept' })).rejects.toThrow('Only the operator decides');
    const s = (await api('GET', `/skills/${skill}`)).body;
    expect(s).toMatchObject({ current_version: null, assigned: { mode: 'off' } });
    expect(s.versions).toHaveLength(1);
    expect((await api('GET', `/skills/suggestions/${sid}`)).body.status).toBe('open');
  });
  it('suggest outside its own projects, without a team, or for another team\'s task', async () => {
    const send = (a: Agent, more: Record<string, unknown> = {}) => call(a, 'skill_suggest', { name: 'elsewhere', reason: 'r', files: pkg('elsewhere'), ...more });
    expect((await send(stranger, { project: 'gamma' })).error).toBe('denied');
    expect((await send(loner)).error).toBe('denied');
    const task = app.db.prepare('SELECT id FROM tasks LIMIT 1').get() as { id: string } | undefined;
    expect((await send(stranger, { task_id: task?.id ?? 'task_none' })).error).toBe('invalid_argument');
  });
  it('send a package the hub refuses, or one that changes nothing', async () => {
    const bad = await call(maker, 'skill_suggest', { name: 'risky', reason: 'r', files: [{ path: 'SKILL.md', text: '---\nname: risky\ndescription: d\nallowed-tools: Bash\n---\n' }] });
    expect(bad.error).toBe('invalid_argument');
    expect(bad.text).toContain('allowed-tools');
    const path = await call(maker, 'skill_suggest', { name: 'risky', reason: 'r', files: pkg('risky', [{ path: '../out.md', text: 'x' }]) });
    expect(path.error).toBe('invalid_argument');
    const same = await call(maker, 'skill_suggest', { name: 'guarded', reason: 'r', files: pkg('guarded') });
    expect(same.error).toBe('invalid_state');
    expect(app.db.prepare("SELECT COUNT(*) n FROM skill_suggestions WHERE name='risky'").get()).toEqual({ n: 0 });
  });
  it('keep the hub busy with key-shaped pieces: a package gets a limited number of lookups', async () => {
    // Read without the other characters each piece is shaped like a key, so it costs a lookup; as written none looks like one.
    // The pieces differ (the scan checks a repeated piece once), and use no a or h, so none starts another.
    const B30 = 'bcdefgijklmnopqrstuvwxyz234567';
    const piece = (i: number) => { let t = ''; for (let n = i; t.length < 44; n = Math.floor(n / 30)) t = B30[n % 30] + t; return `ahapp${t}`; };
    const pieces = (count: number) => Array.from({ length: count }, (_, i) => piece(i).split('').join('#')).join('#');
    const half = Math.ceil(SKILL_LIMITS.keyLookups / 2) + 1; // each file is within the limit, the two together are not
    const send = (name: string, count: number) => call(maker, 'skill_suggest', { name, reason: 'r', files: pkg(name, [{ path: 'a.txt', text: pieces(count) }, { path: 'b.txt', text: pieces(count) }]) });
    const packed = await send('packed', half);
    expect(packed.error).toBe('invalid_argument');
    expect(packed.text).toContain('b.txt has too much text shaped like a Conclave key to check; remove it.');
    expect(app.db.prepare("SELECT COUNT(*) n FROM skill_suggestions WHERE name='packed'").get()).toEqual({ n: 0 });
    expect((await send('roomy', 100)).error).toBeNull();

    let asked = 0;
    const guard = new LeakGuard({ isIssued: () => { asked++; return false; } });
    const budget = { left: 15 }, ten = pieces(10);
    expect(guard.scan(ten, undefined, undefined, budget)).toBeNull();
    expect(() => guard.scan(ten, undefined, undefined, budget)).toThrow(ScanBudgetExceeded);
    expect(asked).toBe(10); // the second scan needs 10 with 5 left, so it is refused before it checks any
    asked = 0;
    expect(guard.scan(pieces(40))).toBeNull(); // without a budget the scan goes on, as for every other caller
    expect(asked).toBe(40);
  });
  it('hold more than ten open suggestions', async () => {
    const results = [];
    for (let i = 0; i < 11; i++) results.push((await call(stranger, 'skill_suggest', { name: `many-${i}`, reason: 'r', files: pkg(`many-${i}`) })).error);
    expect(results.slice(0, 10).every((e) => e === null)).toBe(true);
    expect(results[10]).toBe('invalid_state');
  });
  it('suggest while an explicit rule denies it, or the module is off for its team or the hub', async () => {
    const send = () => call(maker, 'skill_suggest', { name: 'switched', reason: 'r', files: pkg('switched') });
    const rules = app.keys.rules(maker.policy);
    app.keys.setRules(maker.policy, [...rules, { effect: 'deny', actions: ['tool.invoke'], resource: 'tool:skill_*' }], 'test', sys);
    expect((await send()).error).toBe('denied');
    app.keys.setRules(maker.policy, rules, 'test', sys);
    await api('PUT', `/teams/${teamId}/modules/skills`, { mode: 'off' });
    expect((await send()).error).toBe('module_disabled');
    await api('PUT', `/teams/${teamId}/modules/skills`, { mode: 'inherit' });
    app.modules.set('skills', false);
    try {
      expect((await send()).error).toBe('module_disabled');
      expect(await rows()).toEqual([]);
      expect((await api('GET', `/skills/suggestions/${sid}`)).status).toBe(404);
    } finally { app.modules.set('skills', true); }
  });
});
