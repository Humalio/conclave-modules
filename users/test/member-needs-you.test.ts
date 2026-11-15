/**
 * What waits for a collaborator reaches them (docs/multi-user.md §1.3). Ines is Independent and decides for the walled
 * workspace Own; her agent proposes a change that opens a new paper with its claims, and asks her a question. Both are in
 * her Needs you and the proposal is not the admin's; accepting it writes only her part.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp, type App } from '../src/app.js';
import { testConfig, adminLogin } from './hub.js';
import { BpRouting, heldForAdmin } from '../src/admin/bpRouting.js';

const sys = { kind: 'system' as const, id: null };
let app: App, base = '';
type S = { cookie: string; csrf: string };
let admin: S, ines: S;
let project = '', theirs = '', own = '', ownCoord = '', theirsCoord = '', ownCred = '', proposal = '', question = '';
const PW = 'collab test password 1234';
const call = async (who: S, method: string, path: string, body?: unknown) => {
  const r = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', cookie: who.cookie, 'x-csrf-token': who.csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() as any };
};
const ver = () => app.blueprint.project(project)!.version;
const agent = (label: string) => { const a = app.keys.createAgent(label, null, sys); const k = app.keys.createSessionKey({ agentId: a.id, label: `${label} key` }, sys); return { id: a.id, cred: k.credential.id }; };
/** Everything in the other team's part and at project level, to compare before and after. */
const outside = () => JSON.stringify(app.db.prepare('SELECT key, title, body, fields, status, team_id, rev, deleted_at FROM bp_items WHERE project_id=? AND (team_id IS NULL OR team_id<>?) ORDER BY key').all(project, own));
const needs = async (who: S) => { const r = await call(who, 'GET', '/api/needs-you?limit=200'); expect(r.status, r.text).toBe(200); return r.json.items as { id: string; kind: string; source: { version: string }; scope: { team_id: string | null }; actions: { id: string }[] }[]; };
const aware = async (who: S) => (await call(who, 'GET', '/api/needs-you?limit=200')).json.awareness.items as { id: string }[];
/** Her agent proposes these ops, she accepts them from Needs you, and the new items are all in her part with nothing else changed. */
const acceptsInHerPart = async (reason: string, ops: { op: 'upsert'; kind: string; key: string; [k: string]: unknown }[]) => {
  const sent = app.blueprint.submit(project, { version: ver(), team_id: own, reason, ops }, ownCoord);
  expect(sent.status).toBe('proposed');
  const id = (sent as { proposal: { id: string } }).proposal.id, before = outside();
  expect((await needs(admin)).map((r) => r.id)).not.toContain(`proposal:${id}`);
  const row = (await needs(ines)).find((r) => r.id === `proposal:${id}`);
  expect(row, 'not in her Needs you').toBeTruthy();
  expect(row!.scope.team_id).toBe(own);
  expect(row!.actions.map((a) => a.id)).toEqual(['apply', 'reject']);
  const r = await call(ines, 'POST', '/api/needs-you/act', { id: row!.id, version: row!.source.version, action: 'apply' });
  expect(r.status, r.text).toBe(200);
  expect(app.blueprint.proposal(id)!.status).toBe('applied');
  const keys = ops.map((o) => o.key).sort();
  const parts = app.db.prepare('SELECT key, team_id FROM bp_items WHERE project_id=? AND key IN (SELECT value FROM json_each(?)) AND deleted_at IS NULL ORDER BY key').all(project, JSON.stringify(keys)) as { key: string; team_id: string }[];
  expect(parts.map((p) => [p.key, p.team_id])).toEqual(keys.map((k) => [k, own]));
  expect(outside()).toBe(before);
};
const openList = async (who: S) => (await call(who, 'GET', `/api/projects/${project}/proposals?status=open`)).json.proposals as { id: string; needs_admin?: boolean }[];

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahneeds-'));
  mkdirSync(join(dir, 'vault'), { recursive: true });
  app = await buildApp(testConfig(dir));
  await app.store.ready;
  await app.fastify.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(app.fastify.server.address() as { port: number }).port}`;
  admin = await adminLogin(base);
  project = (await call(admin, 'POST', '/api/projects', { key: 'RES', name: 'Research', kind: 'research' })).json.project.id;
  const mkTeam = (name: string, coord: string) => {
    const t = app.teams.create({ name, goal: 'goal', members: [{ agent_id: coord, role: 'coordinator' as const }] }, sys);
    app.teams.start(t.id, sys);
    app.db.prepare('UPDATE teams SET project_id=? WHERE id=?').run(project, t.id);
    return t.id;
  };
  const mine = agent('Own coordinator');
  ownCoord = mine.id; ownCred = mine.cred;
  theirsCoord = agent('Theirs coordinator').id;
  theirs = mkTeam('Theirs', theirsCoord); own = mkTeam('Own', ownCoord);
  const seeded = await call(admin, 'POST', `/api/projects/${project}/ops`, { version: ver(), ops: [
    { op: 'upsert', kind: 'line', key: 'L1', title: 'Their line', team_id: theirs, fields: { mode: 'validate' } },
    { op: 'upsert', kind: 'line', key: 'L2', title: 'Own line', team_id: own, fields: { mode: 'validate' } },
    { op: 'upsert', kind: 'hypothesis', key: 'H-L1-01', parent_key: 'L1', title: 'Theirs', fields: { statement: 'Theirs' } },
    { op: 'upsert', kind: 'finding', key: 'F-L2-01', parent_key: 'L2', title: 'Own finding', fields: { evidence: 'run 1', confidence: 'high' } },
    { op: 'upsert', kind: 'line', key: 'L2.1', parent_key: 'L2', title: 'A line inside her line', status: 'active', fields: { mode: 'explore' } },
  ] });
  expect(seeded.status, seeded.text).toBe(200);
  const c = await call(admin, 'POST', '/api/users', { username: 'ines', display_name: 'Ines', role: 'member' });
  expect(c.status, c.text).toBe(200);
  const first = await adminLogin(base, 'ines', c.json.password);
  expect((await call(first, 'POST', '/api/me/password', { current: c.json.password, new: PW })).status).toBe(200);
  const g = await call(admin, 'PUT', `/api/users/${c.json.user.id}/grants`, { grants: [{ project_id: project, collab: 'independent', contribute: { teams: [own] } }], takeover: [own] });
  expect(g.status, g.text).toBe(200);
  ines = await adminLogin(base, 'ines', PW);
  expect(app.blueprint.wallsOf(project)).toEqual([own]);

  // Her agent records an approach in a new paper: the paper, its claims and their evidence all arrive in one proposal.
  const sent = app.blueprint.submit(project, { version: ver(), team_id: own, reason: 'Record the approach in the paper', ops: [
    { op: 'upsert', kind: 'paper', key: 'PAP-1', title: 'The approach', status: 'submitted' },
    { op: 'upsert', kind: 'claim', key: 'PAP-1/C1', parent_key: 'PAP-1', title: 'The tolerance holds' },
    { op: 'upsert', kind: 'claim', key: 'PAP-1/C2', parent_key: 'PAP-1', title: 'The region is stable' },
  ] }, ownCoord);
  expect(sent.status).toBe('proposed');
  proposal = (sent as { proposal: { id: string } }).proposal.id;
  question = app.decisions.ask({ agentId: ownCoord, credId: ownCred, tokenHash: 'th_own', rules: app.keys.rulesFor(ownCred), cap: [] }, { team_id: own, question: 'Which tolerance do we report?' }).id;
});
afterAll(async () => { await app?.close(); });

describe('a collaborator who decides for their own workspace', () => {
  it('gets the proposal and the question in Needs you; the admin does not get the proposal', async () => {
    const mine = await needs(ines);
    const pr = mine.find((r) => r.id === `proposal:${proposal}`);
    expect(pr, JSON.stringify(mine.map((r) => r.id))).toBeTruthy();
    expect(pr!.scope.team_id).toBe(own);
    expect(pr!.actions.map((a) => a.id)).toEqual(['apply', 'reject']);
    expect(mine.map((r) => r.id)).toContain(`question:${question}`);
    expect((await needs(admin)).map((r) => r.id)).not.toContain(`proposal:${proposal}`);
    const list = await call(ines, 'GET', `/api/projects/${project}/proposals?status=open`);
    expect(list.json.proposals.map((p: { id: string }) => p.id)).toEqual([proposal]);
  });

  it('accepts it from there: it lands in her part, and nothing outside changes', async () => {
    const before = outside();
    const row = (await needs(ines)).find((r) => r.id === `proposal:${proposal}`)!;
    const r = await call(ines, 'POST', '/api/needs-you/act', { id: row.id, version: row.source.version, action: 'apply' });
    expect(r.status, r.text).toBe(200);
    expect(app.blueprint.proposal(proposal)!.status).toBe('applied');
    const parts = app.db.prepare("SELECT key, team_id FROM bp_items WHERE project_id=? AND key LIKE 'PAP-1%' AND deleted_at IS NULL ORDER BY key").all(project) as { key: string; team_id: string }[];
    expect(parts.map((p) => [p.key, p.team_id])).toEqual([['PAP-1', own], ['PAP-1/C1', own], ['PAP-1/C2', own]]);
    expect(outside()).toBe(before);
  });

  it('accepts a proposal that opens a research line and names no team: it is her part\'s', async () => {
    await acceptsInHerPart('Open a line for the contact region', [
      { op: 'upsert', kind: 'line', key: 'L3', title: 'Contact region', status: 'active', fields: { mode: 'validate' } },
      { op: 'upsert', kind: 'hypothesis', key: 'H-L3-01', parent_key: 'L3', title: 'The region is bounded', fields: { statement: 'The region is bounded' } },
    ]);
  });

  it('accepts a sub-line under her own line', async () => {
    await acceptsInHerPart('Split the own line', [{ op: 'upsert', kind: 'line', key: 'L2.2', parent_key: 'L2', title: 'A second line inside her line', status: 'active', fields: { mode: 'explore' } }]);
  });

  it('accepts a new line that names her own team', async () => {
    await acceptsInHerPart('Open a line for her team', [{ op: 'upsert', kind: 'line', key: 'L5', title: 'Named for her team', team_id: own, status: 'active', fields: { mode: 'explore' } }]);
  });

  it('reads one that adds a term or removes a line, marked for the admin, and cannot decide it', async () => {
    for (const ops of [
      [{ op: 'upsert' as const, kind: 'line', key: 'L4', title: 'Another line', status: 'active', fields: { mode: 'explore' } }, { op: 'upsert' as const, kind: 'term', key: 'G-tolerance', title: 'Tolerance', body: 'The allowed error.' }],
      [{ op: 'remove' as const, key: 'L2.1' }],
    ]) {
      const sent = app.blueprint.submit(project, { version: ver(), team_id: own, reason: 'For the admin', ops }, ownCoord);
      expect(sent.status).toBe('proposed');
      const id = (sent as { proposal: { id: string } }).proposal.id, row = `admin-proposal:${id}`;
      expect((await needs(admin)).map((r) => r.id)).toContain(`proposal:${id}`);
      expect((await needs(ines)).map((r) => r.id)).not.toContain(`proposal:${id}`);
      expect((await aware(ines)).find((r) => r.id === row)).toMatchObject({ kind: 'proposal_admin', title: 'For the admin', reason: 'Part of this needs the admin', scope: { team_id: own }, open: { kind: 'proposal', id } });
      expect((await aware(admin)).map((r) => r.id)).not.toContain(row);
      expect((await openList(ines)).find((p) => p.id === id)).toMatchObject({ needs_admin: true });
      expect((await openList(admin)).find((p) => p.id === id)).not.toHaveProperty('needs_admin');
      for (const action of ['apply', 'reject']) expect((await call(ines, 'POST', `/api/proposals/${id}/${action}`, {})).status).toBe(404);
      expect(app.blueprint.proposal(id)!.status).toBe('open');
      expect((await call(admin, 'POST', `/api/proposals/${id}/reject`, { note: 'test' })).status).toBe(200);
      expect((await aware(ines)).map((r) => r.id)).not.toContain(row);
    }
  });

  it('does not read another team\'s proposal that waits for the admin', async () => {
    const sent = app.blueprint.submit(project, { version: ver(), team_id: theirs, reason: 'Theirs', ops: [{ op: 'upsert', kind: 'term', key: 'G-theirs', title: 'Theirs' }] }, theirsCoord);
    expect(sent.status).toBe('proposed');
    const id = (sent as { proposal: { id: string } }).proposal.id;
    expect((await aware(ines)).map((r) => r.id)).not.toContain(`admin-proposal:${id}`);
    expect((await openList(ines)).map((p) => p.id)).not.toContain(id);
    expect((await call(admin, 'POST', `/api/proposals/${id}/reject`, {})).status).toBe(200);
  });
});

describe('what still goes to the admin', () => {
  const routeOf = (ops: unknown[], team: string | null) => new BpRouting(app.db, app.blueprint, app.routing).proposalTeam({ project_id: project, team_id: team, type: 'ops', ops } as never);
  it('a new line or module goes to the proposing team\'s deciders only when it lands in that team\'s part', () => {
    const line = { op: 'upsert', kind: 'line', key: 'L9', title: 'New track' };
    expect(routeOf([line], own)).toBe(own);
    expect(routeOf([{ ...line, kind: 'module', key: 'NEW' }], own)).toBe(own);
    expect(routeOf([line, { op: 'upsert', kind: 'hypothesis', key: 'H-L9-01', parent_key: 'L9', title: 'Under it' }], own)).toBe(own);
    expect(routeOf([{ ...line, team_id: own }], own)).toBe(own);
    expect(routeOf([{ ...line, key: 'L2.9', parent_key: 'L2' }], own)).toBe(own);
    expect(routeOf([line, { ...line, key: 'L9.1', parent_key: 'L9' }], own)).toBe(own);
    expect(routeOf([{ ...line, key: 'L2.9', parent_key: 'L2' }], theirs)).toBeNull();
    expect(routeOf([{ ...line, team_id: own }], theirs)).toBeNull();
    expect(routeOf([{ ...line, key: 'L2.9', parent_key: 'L2', team_id: null }], own)).toBeNull();
    expect(routeOf([{ op: 'upsert', kind: 'finding', key: 'F-L2-09', parent_key: 'L2', title: 'Says no team', team_id: null }], own)).toBeNull();
    expect(routeOf([{ ...line, team_id: null }], own)).toBeNull();
    expect(routeOf([{ ...line, team_id: theirs }], own)).toBeNull();
    expect(routeOf([{ ...line, key: 'L1.9', parent_key: 'L1' }], own)).toBeNull();
    expect(routeOf([line], null)).toBeNull();
    expect(routeOf([{ op: 'remove', key: 'L2' }], own)).toBeNull();
    expect(routeOf([{ op: 'upsert', kind: 'line', key: 'L2', team_id: theirs }], own)).toBeNull();
    expect(routeOf([line, { op: 'upsert', kind: 'term', key: 'G-nine', title: 'A term' }], own)).toBeNull();
    expect(routeOf([{ op: 'upsert', kind: 'decision', key: 'ADR-9', title: 'No part' }], own)).toBeNull();
  });

  it('only an open change of their own team that waits for the admin is a decider\'s to read', () => {
    const base = { status: 'open', type: 'ops', team_id: own, ops: [{ op: 'upsert', kind: 'term', key: 'G-x', title: 'X' }] };
    const held = (over: object, route: string | null = null) => heldForAdmin({ ...base, ...over } as never, route, new Set([own]));
    expect(held({})).toBe(true);
    expect(held({}, own)).toBe(false);
    expect(held({ status: 'applied' })).toBe(false);
    expect(held({ type: 'replan' })).toBe(false);
    expect(held({ team_id: theirs })).toBe(false);
    expect(held({ team_id: null })).toBe(false);
    expect(held({ ops: [{ op: 'upsert', kind: 'fr', key: 'FR-1', restore: { created_by: 'x' } }] })).toBe(false);
  });

  it('a change that reaches another part or project level, also through items it creates itself', () => {
    const paper = { op: 'upsert', kind: 'paper', key: 'PAP-7', title: 'P' };
    const claim = { op: 'upsert', kind: 'claim', key: 'PAP-7/C1', parent_key: 'PAP-7', title: 'C' };
    expect(routeOf([paper, claim], own)).toBe(own);
    expect(routeOf([paper, claim], null)).toBeNull();
    expect(routeOf([paper, claim, { op: 'link', from: 'H-L1-01', to: 'PAP-7/C1', rel: 'evidence' }], own)).toBeNull();
    expect(routeOf([{ ...paper, team_id: theirs }, claim], own)).toBe(theirs);
    expect(routeOf([paper, { ...paper, team_id: theirs }], own)).toBeNull();
    expect(routeOf([paper, { op: 'upsert', kind: 'term', key: 'T-1', title: 'A term' }], own)).toBeNull();
    expect(routeOf([paper, { op: 'upsert', kind: 'risk', key: 'RK-1', title: 'No part' }], own)).toBeNull();
    expect(routeOf([claim], own)).toBeNull();
  });
});
