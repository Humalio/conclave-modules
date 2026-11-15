/**
 * A review by a person (docs/multi-user.md §1.3): where no agent in the team can review, the submission goes to the
 * team's Decider, who approves it or requests changes. With no Decider either, the refusal names the fix.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { buildApp, type App } from '../src/app.js';
import { testConfig, adminLogin, ADMIN_PASSWORD } from './hub.js';

const sys = { kind: 'system' as const, id: null };
const REFUSAL = 'This team has no reviewer. Add a reviewer agent or a Decider.';
const PW = 'routing test password 1234';
type Res = { isError?: boolean; structuredContent?: any; content?: { text: string }[] };
type Call = (name: string, args?: Record<string, unknown>) => Promise<Res>;
type S = { cookie: string; csrf: string };
let app: App, base = '', appKey = '', project = '', admin: S, dana: S, eve: S, danaId = '', eveId = '';
const text = (r: Res) => (r.content ?? []).map((c) => c.text).join('\n');
const ok = (r: Res) => { if (r.isError) throw new Error(text(r)); return r.structuredContent; };
const api = async (who: S, method: string, path: string, body?: unknown) => {
  const r = await fetch(`${base}/api${path}`, { method, headers: { 'content-type': 'application/json', cookie: who.cookie, ...(method === 'GET' ? {} : { 'x-csrf-token': who.csrf }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as any };
};
async function session(secret: string): Promise<Call> {
  const c = new Client({ name: 'test', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${appKey}` } } }));
  const token = ((await c.callTool({ name: 'session_login', arguments: { session_key: secret } })) as Res).structuredContent.session_token;
  return async (name, args = {}) => (await c.callTool({ name, arguments: { session_token: token, ...args } })) as Res;
}
const agent = async (label: string) => {
  const a = app.keys.createAgent(label, null, sys);
  const k = app.keys.createSessionKey({ agentId: a.id, label }, sys);
  app.keys.setRules(k.credential.policy_id, [{ effect: 'allow', actions: ['tool.invoke'], resource: 'tool:*' }], 'test', sys);
  return { id: a.id, cred: k.credential.id, call: await session(k.secret) };
};
/** A running team with a coordinator (who may not review: the default) and a worker, no reviewer, in the shared project. */
async function team(name: string, o: { decider?: boolean; checkpoints?: string[] } = {}) {
  const c = await agent(`${name}-coord`), w = await agent(`${name}-worker`);
  const id = app.teams.create({ name, goal: 'g', checkpoints: o.checkpoints, members: [
    { agent_id: c.id, role: 'coordinator', credential_id: c.cred }, { agent_id: w.id, role: 'worker', credential_id: w.cred }] }, sys).id;
  app.teams.start(id, sys);
  app.db.prepare('UPDATE teams SET project_id=? WHERE id=?').run(project, id);
  if (o.decider !== false) expect((await api(admin, 'PUT', `/teams/${id}/deciders`, { user_ids: [danaId] })).status).toBe(200);
  return { id, c, w };
}
type T = Awaited<ReturnType<typeof team>>;
async function started(X: T, title: string) {
  const t = ok(await X.c.call('task_create', { operator_request: { source: 'Fixture request', start_now: true }, team_id: X.id, title })).task;
  ok(await X.c.call('task_assign', { task_id: t.id, agent_id: X.w.id }));
  ok(await X.w.call('task_start', { task_id: t.id }));
  return t.id as string;
}
const task = (id: string) => app.teams.task(id)!;
const row = async (who: S, id: string) => (await api(who, 'GET', '/needs-you')).body.items.find((i: any) => i.source.id === id);
const act = (who: S, r: any, action: string, note?: string) => api(who, 'POST', '/needs-you/act', { id: r.id, version: r.source.version, action, ...(note ? { note } : {}) });
const verdict = (who: S, teamId: string, id: string, decision: string, comments = '', version = task(id).version) => api(who, 'POST', `/teams/${teamId}/tasks/${id}/verdict`, { decision, comments, version });
const audit = (id: string) => (app.db.prepare("SELECT details FROM audit_events WHERE action='task.person_review' AND target_id=? ORDER BY id").all(id) as { details: string }[]).map((r) => JSON.parse(r.details));
const openTurns = (id: string) => (app.db.prepare('SELECT COUNT(*) n FROM task_turns WHERE task_id=? AND closed_at IS NULL').get(id) as { n: number }).n;
const notice = (agentId: string, kind: string) => (app.db.prepare('SELECT body FROM agent_notices WHERE agent_id=? AND kind=? ORDER BY seq DESC LIMIT 1').get(agentId, kind) as { body: string } | undefined)?.body;

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahpr-'));
  mkdirSync(join(dir, 'vault'));
  app = await buildApp(testConfig(dir));
  await app.store.ready;
  await app.fastify.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(app.fastify.server.address() as { port: number }).port}`;
  admin = await adminLogin(base, 'admin', ADMIN_PASSWORD);
  const pc = (await api(admin, 'POST', '/pcs', { name: 'pc' })).body.pc.id as string;
  appKey = app.keys.createAppKey({ machineId: pc, appName: 'claude-code', maxLiveSessions: 40 }, sys).secret;
  project = (await api(admin, 'POST', '/projects', { key: 'BRZ', name: 'Echo' })).body.project.id;
  // Agents' task_create opens tasks at once here: the backlog is task-backlog.test.ts's subject.
  app.db.prepare("UPDATE projects SET task_intake='open' WHERE id=?").run(project);
  const member = async (username: string) => {
    const c = await api(admin, 'POST', '/users', { username });
    const first = await adminLogin(base, username, c.body.password);
    expect((await api(first, 'POST', '/me/password', { current: c.body.password, new: PW })).status).toBe(200);
    expect((await api(admin, 'PUT', `/users/${c.body.user.id}/grants`, { grants: [{ project_id: project, components: ['tasks'] }] })).status).toBe(200);
    return { id: c.body.user.id as string, s: await adminLogin(base, username, PW) };
  };
  const j = await member('dana'); danaId = j.id; dana = j.s;
  const e = await member('eve'); eve = e.s; eveId = e.id;
});
afterAll(async () => { await app?.close(); });

describe('a team with a Decider and no reviewer agent', () => {
  it('accepts the submission, and the Decider approves it from Needs you', async () => {
    const X = await team('Research', { checkpoints: ['done'] });
    const id = await started(X, 'Read the paper');
    const s = await X.w.call('task_submit', { task_id: id, summary: 'Notes are in the report.' });
    expect(ok(s).task).toMatchObject({ status: 'in_review', reviewer: null });
    expect(text(s)).toContain('waits for a person');
    // A person's review is no agent's turn.
    expect(openTurns(id)).toBe(0);
    const r = await row(dana, id);
    expect(r).toMatchObject({ kind: 'task_review', title: 'Read the paper', reason: 'No agent can review it · waits for your review', summary: 'Notes are in the report.', open: { kind: 'task', id, team_id: X.id },
      detail: { kind: 'review', summary: 'Notes are in the report.', assignee: 'Research-worker', review_rounds: 0 } });
    expect(r.actions.map((a: any) => a.label)).toEqual(['Approve', 'Request changes']);
    // The operator does not get a team's routed row while a Decider is active.
    expect(await row(admin, id)).toBeUndefined();
    expect(await row(eve, id)).toBeUndefined();
    expect((await verdict(eve, X.id, id, 'approve')).status).toBe(403);
    const a = await act(dana, r, 'approve');
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    // The coordinator closes approved work; the done checkpoint is the same people's call, so it asks nothing more.
    expect(task(id)).toMatchObject({ status: 'approved', approval_requested: 0 });
    expect(audit(id)).toEqual([expect.objectContaining({ via: 'decider', via_team: X.id, decision: 'approve', title: 'Read the paper' })]);
    expect(notice(X.c.id, 'task_approved')).toMatch(/task_complete/);
    expect(notice(X.w.id, 'task_approved')).toMatch(/approved by a person/);
    expect(await row(dana, id)).toBeUndefined();
    expect(ok(await X.c.call('task_complete', { task_id: id }))).toMatchObject({ awaiting_approval: false, task: { status: 'done' } });
  });

  it('sends it back with the Decider\'s comments, which a request for changes needs, and reviews the new submission', async () => {
    const X = await team('Rework');
    const id = await started(X, 'Draft');
    ok(await X.w.call('task_submit', { task_id: id, summary: 'First draft.' }));
    const first = task(id).version;
    expect((await verdict(dana, X.id, id, 'request_changes', '  ')).body.message).toBe('Say what should change.');
    const r = await row(dana, id);
    expect((await act(dana, r, 'request_changes', 'Add the sources.')).status).toBe(200);
    expect(task(id)).toMatchObject({ status: 'changes_requested', review_comments: 'Add the sources.', review_rounds: 1 });
    expect(app.db.prepare("SELECT from_status, to_status, tool FROM task_events WHERE task_id=? AND tool='person_review'").all(id)).toEqual([{ from_status: 'in_review', to_status: 'changes_requested', tool: 'person_review' }]);
    // No verdict on a task that is not in review.
    expect((await verdict(dana, X.id, id, 'approve')).body.message).toBe('The task is changes requested, not in review.');
    ok(await X.w.call('task_start', { task_id: id }));
    ok(await X.w.call('task_submit', { task_id: id, summary: 'With sources.' }));
    // A verdict read before the new submission is refused.
    expect((await verdict(dana, X.id, id, 'approve', '', first)).status).toBe(409);
    expect((await verdict(dana, X.id, id, 'approve', 'Good.')).body.task).toMatchObject({ status: 'approved', review_comments: 'Good.' });
  });

  it('ends the task, done checkpoint included, in a team that closes on approval', async () => {
    const X = await team('Closing', { checkpoints: ['done'] });
    app.teams.update(X.id, { close_on_approve: true }, sys);
    const id = await started(X, 'Patch');
    ok(await X.w.call('task_submit', { task_id: id, summary: 'Branch pushed.' }));
    expect((await verdict(dana, X.id, id, 'approve')).body.task).toMatchObject({ status: 'done' });
    expect(task(id).approval_requested).toBe(0);
    expect(notice(X.w.id, 'task_done')).toMatch(/approved by a person and the task is done/);
  });

  it('works with no coordinator agent either', async () => {
    const X = await team('Solo');
    const id = await started(X, 'Alone');
    app.db.prepare('DELETE FROM team_members WHERE team_id=? AND agent_id=?').run(X.id, X.c.id);
    ok(await X.w.call('task_submit', { task_id: id, summary: 'Done.' }));
    // Nobody would close approved work, so the approval ends it.
    expect((await verdict(dana, X.id, id, 'approve')).body.task).toMatchObject({ status: 'done' });
  });

  it('takes the review from the person when an agent reviewer is named', async () => {
    const X = await team('Named');
    const id = await started(X, 'Later reviewer');
    ok(await X.w.call('task_submit', { task_id: id, summary: 'Done.' }));
    const r = await agent('Named-reviewer');
    app.teams.addMember(X.id, { agent_id: r.id, role: 'reviewer', credential_id: r.cred }, sys);
    ok(await X.c.call('task_update', { task_id: id, version: task(id).version, reviewer: r.id }));
    expect((await verdict(dana, X.id, id, 'approve')).body.message).toMatch(/An agent reviews this task/);
    expect(await row(dana, id)).toBeUndefined();
  });

  it('keeps a task whose last reviewer leaves waiting for the Decider', async () => {
    const X = await team('Leaver');
    const r = await agent('Leaver-reviewer');
    app.teams.addMember(X.id, { agent_id: r.id, role: 'reviewer', credential_id: r.cred }, sys);
    const id = await started(X, 'Orphaned review');
    ok(await X.w.call('task_submit', { task_id: id, summary: 'Done.' }));
    app.teams.removeMember(X.id, r.id, sys);
    expect(task(id)).toMatchObject({ status: 'in_review', reviewer_agent_id: null });
    expect(notice(X.c.id, 'reviewer_missing')).toMatch(/waits in review for the team's Decider/);
    expect(await row(dana, id)).toMatchObject({ kind: 'task_review' });
  });
});

describe('a team with no Decider', () => {
  it('refuses the submission and names the fix', async () => {
    const X = await team('Nobody', { decider: false });
    const id = await started(X, 'Stuck');
    const no = await X.w.call('task_submit', { task_id: id, summary: 'Done.' });
    expect(no.structuredContent.error).toBe('invalid_state');
    expect(text(no)).toContain(REFUSAL);
    expect(task(id).status).toBe('in_progress');
  });

  it('lets the operator review a task whose Decider has gone', async () => {
    const X = await team('Gone');
    const id = await started(X, 'Waiting');
    ok(await X.w.call('task_submit', { task_id: id, summary: 'Done.' }));
    expect((await api(admin, 'PUT', `/teams/${X.id}/deciders`, { user_ids: [] })).status).toBe(200);
    expect((await row(admin, id))).toMatchObject({ kind: 'task_review' });
    expect((await verdict(dana, X.id, id, 'approve')).status).toBe(403);
    expect((await verdict(admin, X.id, id, 'approve')).body.task).toMatchObject({ status: 'approved' });
    expect(audit(id)).toEqual([expect.objectContaining({ decision: 'approve' })]);
  });
});

describe('what a person\'s approval does not cover', () => {
  const flag = (taskId: string) => app.db.prepare("INSERT INTO kg_flags(id,file_id,cause_file,cause_rev,kind,task_id) VALUES (?,?,?,?,'stale',?)").run(`flag_${taskId}`, 'file_a', 'file_b', 'rev_b', taskId);

  it('asks the done checkpoint again once the work came back and was approved without a person', async () => {
    const X = await team('Again', { checkpoints: ['done'] });
    expect((await api(admin, 'PATCH', `/projects/${project}`, { review_policy: 'per_task' })).status).toBe(200);
    try {
      const id = await started(X, 'Approved twice');
      ok(await X.w.call('task_submit', { task_id: id, summary: 'First.' }));
      expect((await verdict(dana, X.id, id, 'approve')).status).toBe(200);
      expect(task(id).status).toBe('approved');
      ok(await X.c.call('task_reopen', { task_id: id, reason: 'The merge failed.' }));
      ok(await X.c.call('task_update', { task_id: id, version: task(id).version, review: 'none', reason: 'A small fix.' }));
      ok(await X.w.call('task_start', { task_id: id }));
      ok(await X.w.call('task_submit', { task_id: id, summary: 'Changed work.' }));
      expect(ok(await X.c.call('task_complete', { task_id: id })).awaiting_approval).toBe(true);
      expect(task(id)).toMatchObject({ status: 'approved', approval_requested: 1 });
    } finally {
      expect((await api(admin, 'PATCH', `/projects/${project}`, { review_policy: 'required' })).status).toBe(200);
    }
  });

  it('closes the task when nobody runs the coordinator who would close it', async () => {
    const X = await team('Unrun');
    const id = await started(X, 'No one to close');
    ok(await X.w.call('task_submit', { task_id: id, summary: 'Done.' }));
    // The coordinator's key exists but nobody has ever used it.
    app.db.prepare('UPDATE credentials SET first_used_at=NULL WHERE id=?').run(X.c.cred);
    expect((await verdict(dana, X.id, id, 'approve')).status).toBe(200);
    expect(task(id).status).toBe('done');
  });

  it('leaves a knowledge-flag task to the operator', async () => {
    const X = await team('Flags');
    const id = await started(X, 'Check the flagged note');
    flag(id);
    ok(await X.w.call('task_submit', { task_id: id, summary: 'Updated.' }));
    expect(await row(dana, id)).toBeUndefined();
    expect(await row(admin, id)).toMatchObject({ kind: 'task_review' });
    const v = await verdict(dana, X.id, id, 'approve');
    expect([v.status, v.body.error]).toEqual([403, 'not_decider']);
    expect((await api(dana, 'GET', `/teams/${X.id}/tasks/${id}/review-files`)).status).toBe(404);
    expect(task(id).status).toBe('in_review');
    expect(app.db.prepare('SELECT status FROM kg_flags WHERE task_id=?').get(id)).toEqual({ status: 'open' });
  });

  it('refuses a Decider who turns off the review of a knowledge-flag task, and only that', async () => {
    const X = await team('Switch');
    const off = (who: S, id: string) => api(who, 'POST', `/teams/${X.id}/tasks/${id}/review`, { review: 'none', reason: 'No need.' });
    expect((await api(admin, 'PATCH', `/projects/${project}`, { review_policy: 'per_task' })).status).toBe(200);
    try {
      const id = await started(X, 'Flagged, review off?');
      flag(id);
      // Before the submission and while it waits: either way the switch would approve it past the flags.
      for (const status of ['in_progress', 'in_review']) {
        const r = await off(dana, id);
        expect([r.status, r.body.error]).toEqual([403, 'not_decider']);
        expect(r.body.message).toContain('Only the operator turns off');
        expect(task(id)).toMatchObject({ status, review: 'required' });
        expect(app.db.prepare('SELECT status FROM kg_flags WHERE task_id=?').get(id)).toEqual({ status: 'open' });
        if (status === 'in_progress') ok(await X.w.call('task_submit', { task_id: id, summary: 'Updated.' }));
      }

      const plain = await started(X, 'No flag');
      ok(await X.w.call('task_submit', { task_id: plain, summary: 'Done.' }));
      expect((await off(dana, plain)).status).toBe(200);
      expect(task(plain)).toMatchObject({ status: 'done', review: 'none' });

      const mine = await started(X, 'Flagged, the operator');
      flag(mine);
      expect((await off(admin, mine)).status).toBe(200);
      expect(task(mine).review).toBe('none');
    } finally {
      expect((await api(admin, 'PATCH', `/projects/${project}`, { review_policy: 'required' })).status).toBe(200);
    }
  });
});

describe('the files of a task waiting for a Decider', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const att = (path: string, content: string | Buffer) => ({ path, content: Buffer.from(content).toString('base64'), encoding: 'base64' });
  const list = (who: S, teamId: string, id: string) => api(who, 'GET', `/teams/${teamId}/tasks/${id}/review-files`);
  const file = async (who: S, id: string, role: string, path: string, v?: number, method = 'GET') => {
    const url = `${base}/api/tasks/${id}/attachments/${role}/file?path=${encodeURIComponent(path)}${v ? `&v=${v}` : ''}`;
    const r = await fetch(url, { method, headers: { cookie: who.cookie } });
    return { status: r.status, type: r.headers.get('content-type'), disposition: r.headers.get('content-disposition'), body: Buffer.from(await r.arrayBuffer()).toString('latin1') };
  };
  const last = () => (app.db.prepare('SELECT COALESCE(MAX(id),0) n FROM audit_events').get() as { n: number }).n;
  const reads = (since: number) => (app.db.prepare("SELECT action, target_kind, target_id, details FROM audit_events WHERE id>? AND action IN ('share.read','task.attachment_read') ORDER BY id").all(since) as { action: string; target_kind: string; target_id: string; details: string }[])
    .map((r) => ({ action: r.action, target: `${r.target_kind}:${r.target_id}`, ...JSON.parse(r.details) }));
  const deciding = new Map<string, S>();
  /** A task with a brief and two submission rounds, waiting for the team's Decider. */
  async function waiting(X: T, title: string) {
    const t = ok(await X.c.call('task_create', { operator_request: { source: 'Fixture request', start_now: true }, team_id: X.id, title, attachments: [att('brief.txt', 'What to build')] })).task;
    ok(await X.c.call('task_assign', { task_id: t.id, agent_id: X.w.id }));
    ok(await X.w.call('task_start', { task_id: t.id }));
    ok(await X.w.call('task_submit', { task_id: t.id, summary: 'First.', attachments: [att('shot.png', PNG), att('notes.txt', 'round one')] }));
    expect((await verdict(deciding.get(X.id) ?? dana, X.id, t.id, 'request_changes', 'Again.')).status).toBe(200);
    ok(await X.w.call('task_start', { task_id: t.id }));
    ok(await X.w.call('task_submit', { task_id: t.id, summary: 'Second.', attachments: [att('notes.txt', 'round two')] }));
    return t.id as string;
  }
  /** Both routes refuse, with exactly the answer a task that does not exist gets. */
  async function refused(who: S, teamId: string, id: string) {
    const l = await list(who, teamId, id), none = await list(who, teamId, 'tsk_none');
    expect([l.status, l.body]).toEqual([404, none.body]);
    const f = await file(who, id, 'submission', 'notes.txt'), nothing = await file(who, 'tsk_none', 'submission', 'notes.txt');
    expect([f.status, f.body]).toEqual([404, nothing.body]);
    expect((await file(who, id, 'brief', 'brief.txt', 1)).status).toBe(404);
  }

  it('lets the Decider open and download the brief and every round, each read recorded', async () => {
    const X = await team('Files');
    const id = await waiting(X, 'With files');
    let from = last();
    const l = await list(dana, X.id, id);
    expect(l.status, JSON.stringify(l.body)).toBe(200);
    expect(l.body.attachments.brief.files.map((f: any) => f.path)).toEqual(['brief.txt']);
    expect(l.body.attachments.rounds.map((v: any) => v.version)).toEqual([1, 2]);
    expect(l.body.attachments.rounds[0].files.map((f: any) => f.path).sort()).toEqual(['notes.txt', 'shot.png']);
    const set = (role: string) => (app.db.prepare('SELECT id FROM shares WHERE task_id=? AND task_role=?').get(id, role) as { id: string }).id;
    const via = { via: 'decider', via_team: X.id };
    expect(reads(from)).toEqual([
      { action: 'share.read', target: `share:${set('brief')}`, task: id, role: 'brief', versions: [1], ...via },
      { action: 'share.read', target: `share:${set('submission')}`, task: id, role: 'submission', versions: [1, 2], ...via }]);

    from = last();
    expect((await file(dana, id, 'brief', 'brief.txt')).body).toBe('What to build');
    expect((await file(dana, id, 'submission', 'notes.txt', 1)).body).toBe('round one');
    const now = await file(dana, id, 'submission', 'notes.txt');
    expect(now).toMatchObject({ status: 200, type: 'application/octet-stream', body: 'round two' });
    expect(now.disposition).toMatch(/^attachment/);
    expect(await file(dana, id, 'submission', 'shot.png', 1)).toMatchObject({ status: 200, type: 'image/png' });
    // HEAD sends no bytes and a missing file nothing at all: neither is a read.
    expect((await file(dana, id, 'submission', 'notes.txt', 2, 'HEAD')).status).toBe(200);
    expect((await file(dana, id, 'submission', 'absent.txt')).status).toBe(404);
    expect(reads(from)).toEqual([
      ['brief', 'brief.txt', 1], ['submission', 'notes.txt', 1], ['submission', 'notes.txt', 2], ['submission', 'shot.png', 1],
    ].map(([role, path, version]) => ({ action: 'task.attachment_read', target: `task:${id}`, role, path, version, ...via })));

    // The operator reads as before, unrecorded; the task page still gives a member the count only; shares stay the admin's.
    from = last();
    expect((await list(admin, X.id, id)).status).toBe(200);
    expect((await file(admin, id, 'submission', 'notes.txt')).status).toBe(200);
    expect(reads(from)).toEqual([]);
    expect((await api(dana, 'GET', `/teams/${X.id}/tasks/${id}`)).body.task.attachments).toBeUndefined();
    expect((await api(dana, 'GET', `/shares/${set('submission')}`)).status).toBe(403);
  });

  it('refuses everyone else, another team\'s task, and the Decider once the review ends', async () => {
    const X = await team('Mine'), Y = await team('Theirs');
    expect((await api(admin, 'PUT', `/teams/${Y.id}/deciders`, { user_ids: [eveId] })).status).toBe(200);
    deciding.set(Y.id, eve);
    const id = await waiting(X, 'Mine to review'), other = await waiting(Y, 'Not mine');
    await refused(eve, X.id, id);
    await refused(dana, Y.id, other);
    // The path of their own team opens nothing of another team.
    await refused(dana, X.id, other);
    expect((await list(dana, X.id, id)).status).toBe(200);

    expect((await verdict(dana, X.id, id, 'request_changes', 'No.')).status).toBe(200);
    await refused(dana, X.id, id);
    ok(await X.w.call('task_start', { task_id: id }));
    ok(await X.w.call('task_submit', { task_id: id, summary: 'Third.' }));
    expect((await file(dana, id, 'submission', 'notes.txt')).status).toBe(200);
    expect((await verdict(dana, X.id, id, 'approve')).status).toBe(200);
    await refused(dana, X.id, id);
  });

  it('refuses once the Decider seat or the project grant is gone, and once an agent reviews', async () => {
    const X = await team('Seat');
    const id = await waiting(X, 'Seat test');
    const opens = async () => (await file(dana, id, 'submission', 'notes.txt')).status;
    const seat = async (ids: string[]) => expect((await api(admin, 'PUT', `/teams/${X.id}/deciders`, { user_ids: ids })).status).toBe(200);
    const grants = async (g: unknown[]) => expect((await api(admin, 'PUT', `/users/${danaId}/grants`, { grants: g })).status).toBe(200);
    expect(await opens()).toBe(200);
    await seat([]);
    await refused(dana, X.id, id);
    await seat([danaId]);
    expect(await opens()).toBe(200);

    await grants([]);
    expect(await opens()).toBe(404);
    expect((await list(dana, X.id, id)).status).toBe(404);
    await grants([{ project_id: project, components: ['tasks'] }]);
    await seat([danaId]);

    const r = await agent('Seat-reviewer');
    app.teams.addMember(X.id, { agent_id: r.id, role: 'reviewer', credential_id: r.cred }, sys);
    ok(await X.c.call('task_update', { task_id: id, version: task(id).version, reviewer: r.id }));
    await refused(dana, X.id, id);
  });
});
