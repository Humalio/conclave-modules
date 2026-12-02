/**
 * What the Users console puts into core's slots besides the Delegate sheet (docs/modules.md, Console slots): Who decides in
 * team Settings (team.approvals), the shared board switch (team.board), the people labels core uses in Audit, Blueprint and
 * vault revisions (people.labels), and a vault agent's owner on its onboarding request (agent.owner). Each runs here with
 * stub helpers; core's side is tested in core (console-team-settings-cards.test.ts).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
// @ts-expect-error plain JS module served to the browser, no type declarations
import { teamDeciders, agentOwner, PEOPLE_LABELS, TEAM_BOARD } from '../src/users/console.js';

const USERS = readFileSync(join(process.cwd(), 'src', 'users', 'console.js'), 'utf8').replace(/\r\n/g, '\n');
const CSS = readFileSync(join(process.cwd(), 'src', 'users', 'console.css'), 'utf8').replace(/\r\n/g, '\n');
const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const row = (o: { title?: string; meta?: string; trail?: string }) => `<row>${o.title ?? ''}|${o.meta ?? ''}|${o.trail ?? ''}</row>`;
const helpers = { esc, plural, row, ic: (n: string) => `<i ${n}>`, pill: (t: string, tone: string) => `<pill ${tone}>${t}</pill>`, info: (t: string) => `<info>${t}</info>`,
  none: (_i: string, t: string) => `<none>${t}</none>`, raw: (s: string) => s, vnote: (t: string) => `<note>${t}</note>` };
const ui = { tsCard: (h: string, b: string, o: { label: string; act: string }) => `<card ${o.label}>${h}${b}${o.act}</card>`, tsTag: (l: string) => `<tag>${l}</tag>`,
  tmgBtn: (id: string, l: string) => `<btn ${id}>${l}</btn>`, actionName: (a: string) => a.slice(3), initials: (n: string) => n.slice(0, 1), reopen: async () => undefined };
const ceiling = { actions: ['fs.list', 'fs.read', 'fs.search', 'fs.history', 'fs.create', 'fs.update'], folders: null, max_s: 7 * 86400 };
const users = [{ id: 'u1', display_name: 'Avery Lund', org: 'Port', role: 'member' }, { id: 'u2', username: 'blake', role: 'member', external: true }];
const T = { id: 'tm_1', name: 'Harbour crew', project_id: 'pr_1' };
const MG = (dec: unknown) => ({ project: { id: 'pr_1', name: 'Harbour' }, appr: dec === undefined ? null : { dec, users } });

describe('Users console: Who decides (team.approvals slot)', () => {
  it('fills the slot core reads, draws and binds through', () => {
    expect(USERS).toContain("fillSlot('team.approvals', teamDeciders({ ...components, api }));");
  });
  it('reads the team\'s deciders and the users who could decide', async () => {
    const seen: string[] = [];
    const d = teamDeciders({ ...helpers, api: async (p: string) => { seen.push(p); return p === '/users' ? { users } : { deciders: ['u1'] }; } });
    expect(await d.load(T)).toEqual({ dec: { deciders: ['u1'] }, users });
    expect(seen).toEqual(['/teams/tm_1/deciders', '/users']);
    expect(await teamDeciders({ ...helpers, api: async () => { throw new Error('403'); } }).load(T)).toEqual({ dec: null, users: [] });
  });
  it('draws the deciders, flags one who cannot decide now, and the default limits as tags', () => {
    const html = teamDeciders(helpers).card(T, MG({ deciders: ['u1', 'u2'], active_deciders: ['u1'], ceiling, ceiling_is_default: true }), ui);
    expect(html).toContain('<card Who decides><h3>Who decides');
    expect(html).toContain('<row>Avery Lund|Port · Collaborator|</row>');
    expect(html).toContain('<row>blake|External partner|<pill warn>Cannot decide now</pill>');
    expect(html).toContain('<tag>Read and edit files</tag><tag>Project folders</tag><tag>Up to 7 d</tag><tag>Default</tag>');
    expect(html).toContain('<btn tmgCeil>Edit</btn>');
    expect(html).toContain('<btn tmgDec>Change</btn></card>');
  });
  it('says You decide with no deciders, and draws no Change while it cannot load', () => {
    const d = teamDeciders(helpers);
    expect(d.card(T, MG({ deciders: [], active_deciders: [], ceiling: { ...ceiling, actions: ['fs.read'], folders: ['a/', 'b/'], max_s: 36 * 3600 }, ceiling_is_default: false }), ui))
      .toContain('<row>You decide|No collaborator is named for this team|</row>');
    const failed = d.card(T, MG(null), ui);
    expect(failed).toContain('<none>Could not load who decides. Reload the page.</none>');
    expect(failed).not.toContain('tmgDec');
    expect(d.card({ ...T, project_id: null }, MG(undefined), ui)).toContain('Put the team in a project to name deciders');
  });
  it('names a non-default limit in its own tags', () => {
    const html = teamDeciders(helpers).card(T, MG({ deciders: [], active_deciders: [], ceiling: { actions: ['fs.read', 'fs.delete'], folders: ['a/', 'b/'], max_s: 36 * 3600 }, ceiling_is_default: false }), ui);
    expect(html).toContain('<tag>2 file actions</tag><tag>2 folders</tag><tag>Up to 36 h</tag>');
    expect(html).not.toContain('<tag>Default</tag>');
  });
  it('saves who decides and the limits with PUT /teams/:id/deciders, and checks the limits first', () => {
    expect(USERS).toContain("await api(tp(t.id) + '/deciders', 'PUT', { user_ids: ids });");
    expect(USERS).toContain("await api(tp(t.id) + '/deciders', 'PUT', { user_ids: d.deciders, ceiling: { actions, folders: folders.length ? folders : null, max_hours: hrs } });");
    expect(USERS).toContain("await api(tp(t.id) + '/deciders', 'PUT', { user_ids: d.deciders, ceiling: null });");
    expect(USERS).toContain("if (!actions.length) return 'Tick at least one action.';");
    expect(USERS).toContain("return 'Longest access: a whole number from 1 to 168 hours.';");
  });
  it('binds nothing while the deciders could not be read', () => {
    expect(() => teamDeciders({ ...helpers, $: () => { throw new Error('should not look'); } }).bind(T, MG(null), ui)).not.toThrow();
  });
  it('brings its own styles', () => {
    expect(CSS).toMatch(/\.ts-who\{/);
    expect(CSS).toMatch(/\.dec-acts\{/);
    expect(CSS).toMatch(/\.dec-reset\{/);
  });
});

describe('Users console: the shared board switch (team.board slot)', () => {
  it('names the switch and says what collaborators see', () => {
    expect(USERS).toContain("fillSlot('team.board', TEAM_BOARD);");
    expect(TEAM_BOARD.label).toBe('Members can see the task board');
    expect(TEAM_BOARD.tip).toContain('read only');
    expect(TEAM_BOARD.tip).toContain('from outside your organisation never see it');
  });
});

describe('Users console: people labels (people.labels slot)', () => {
  it('adds the Collaborators audit category and names actors, authors and the reviewer', () => {
    expect(USERS).toContain("fillSlot('people.labels', PEOPLE_LABELS);");
    expect(PEOPLE_LABELS.auditCategory).toEqual(['@member', 'Collaborators']);
    expect(PEOPLE_LABELS.actor('Avery Lund')).toBe('Collaborator Avery Lund');
    expect(PEOPLE_LABELS.actor('')).toBe('Collaborator');
    expect(PEOPLE_LABELS.author('Avery Lund')).toBe('collaborator Avery Lund');
    expect(PEOPLE_LABELS.author('')).toBe('a collaborator');
    expect(PEOPLE_LABELS.reviewer).toBe('A Decider or you');
    expect(PEOPLE_LABELS.personKind).toBe('collaborator');
  });
  it('gives the deciders\' acts filter and the deciders change its audit sentence', () => {
    expect(PEOPLE_LABELS.acts).toEqual({ kind: 'decider', query: 'decider=1', label: 'Decider acts' });
    expect(PEOPLE_LABELS.auditSentences['team.deciders_set']).toBe('changed the deciders of team');
  });
});

describe('Users console: a vault agent\'s owner (agent.owner slot)', () => {
  const own = agentOwner(helpers);
  const lena = { id: 'u3', role: 'member', username: 'lena', folder_grants: [{ path: 'Shared/', mode: 'contribute' }, { path: 'Ref/', mode: 'read' }] };
  it('offers only collaborators with shared folders', () => {
    expect(USERS).toContain("fillSlot('agent.owner', agentOwner(components));");
    expect(own.can(lena)).toBe(true);
    expect(own.can({ ...lena, folder_grants: [] })).toBe(false);
    expect(own.can({ ...lena, role: 'admin' })).toBe(false);
  });
  it('draws the Owner picker, and says what to do when nobody has shared folders', () => {
    expect(own.section([lena])).toContain('<option value="u3">');
    expect(own.section([lena])).toContain('id="obVo"');
    expect(own.section([lena])).not.toContain('<note>');
    expect(own.section([])).toContain('<note>No collaborator has shared folders yet.');
  });
  it('lists the owner\'s folders with Read or Write, or asks for an owner first', () => {
    expect(own.grants(lena, 'Vault/')).toBe('<row><span class="mono">Vault/Shared/</span>||<pill ok>Write</pill></row><row><span class="mono">Vault/Ref/</span>||<pill idle>Read</pill></row>');
    expect(own.grants(null, 'Vault/')).toBe('<p class="hint">Pick the person this agent works for.</p>');
  });
});
