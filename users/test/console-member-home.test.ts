/**
 * What waits on the collaborator's own Home (docs/users.md, Console behavior), filled into core's member.home slot: a
 * delegated agent (each state, Show the prompt held in the page only, Dismiss after a take-back) and an invite (Show the
 * code, New code). Also checks the operator's invite sheet under Add (project.people's inviteAgent), that the member's
 * console loads this module's console, and that the Delegate sheet gets core's pieces (ui) as arguments.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
// @ts-expect-error plain JS module served to the browser, no type declarations
import { memberHome } from '../src/users/console.js';

const USERS = readFileSync(join(process.cwd(), 'src', 'users', 'console.js'), 'utf8').replace(/\r\n/g, '\n');
const APP = readFileSync(join(process.cwd(), 'public', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const esc = new Function(`return ${APP.slice(APP.indexOf('const esc = ') + 12, APP.indexOf('\n', APP.indexOf('const esc = '))).replace(/;$/, '')}`)() as (s: unknown) => string;

type Home = { load: () => Promise<any[]>; html: (list: any[]) => string; act: (kind: string, id: string) => Promise<void> };
function make(delegations: unknown, o: { fail?: boolean; invites?: unknown } = {}) {
  const calls: string[] = [], toasts: string[] = [];
  let redrawn = 0;
  const home = memberHome({
    api: async (u: string) => { calls.push('GET ' + u); return u === '/me/invites' ? { invites: o.invites ?? [] } : { delegations }; },
    post: async (u: string) => {
      calls.push('POST ' + u); if (o.fail) throw new Error('The prompt could not be made.');
      return u.startsWith('/me/invites/') ? { code: 'ABCD-1234', connector_prompt: 'Join <us>', pairing: { code_expires_at: Date.UTC(2026, 0, 1, 10, 30) } } : { prompt: { text: 'Run me <now>' }, expires_at: Date.now() + 20 * 60_000 };
    },
    esc, ic: (n: string) => `<i ${n}>`, codeBox: (t: string) => `<code>${esc(t)}</code>`, toast: (t: string) => { toasts.push(t); },
    redraw: async () => { redrawn++; },
  }) as Home;
  return { home, calls, toasts, redraws: () => redrawn };
}

const store: Record<string, string> = {};
beforeEach(() => { for (const k of Object.keys(store)) delete store[k]; (globalThis as any).localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; } }; });
afterEach(() => { delete (globalThis as any).localStorage; });

describe('Users console: the member\'s Home card for a delegated agent', () => {
  it('fills core\'s member.home slot, and reads the member\'s own delegations', async () => {
    expect(USERS).toContain("fillSlot('member.home', memberHome({ ...components, api, redraw }));");
    const { home, calls } = make([{ id: 'c1', state: 'waiting', agent: 'Rowan', for: 'Sam', prompt_available: true }]);
    expect(await home.load()).toHaveLength(1);
    expect(calls).toEqual(['GET /me/delegations', 'GET /me/invites']);
  });
  it('waits with nothing when the list cannot be read', async () => {
    const home = memberHome({ api: async () => { throw new Error('down'); }, post: async () => ({}), esc, ic: () => '', codeBox: () => '', toast: () => {}, redraw: async () => {} }) as Home;
    expect(await home.load()).toEqual([]);
  });
  it('offers Show the prompt, then shows it with its time left, held only in the page', async () => {
    const { home, calls, redraws } = make([{ id: 'c1', state: 'waiting', agent: 'Rowan', for: 'Sam', pc: 'lab-pc', prompt_available: true }]);
    const before = home.html(await home.load());
    expect(before).toContain('<b>Run Rowan for Sam</b>');
    expect(before).toContain('data-mu-home="show" data-id="c1"');
    expect(before).toContain('The prompt is made when you open it.');
    await home.act('show', 'c1');
    expect(calls).toContain('POST /me/delegations/c1/prompt');
    expect(redraws()).toBe(1);
    const after = home.html(await home.load());
    expect(after).toContain('<code>Run me &lt;now&gt;</code>');
    expect(after).toMatch(/data-co-cd="\d+">Expires in (19|20) min</);
    expect(after).toContain('Paste it into Claude Code on lab-pc.');
    expect(Object.keys(store)).toEqual([]);
  });
  it('says so with a toast when the prompt cannot be made, and draws again', async () => {
    const { home, toasts, redraws } = make([{ id: 'c1', state: 'waiting', prompt_available: true }], { fail: true });
    await home.act('show', 'c1');
    expect(toasts).toEqual(['The prompt could not be made.']);
    expect(redraws()).toBe(1);
  });
  it('says the agent runs for them while it runs, with no buttons', async () => {
    const { home } = make([{ id: 'c1', state: 'running', agent: 'Rowan', for: 'Sam', pc: 'lab-pc' }]);
    const h = home.html(await home.load());
    expect(h).toContain('card dlg-mu ok');
    expect(h).toContain('<b>You run Rowan for Sam on lab-pc</b>');
    expect(h).not.toContain('data-mu-home');
  });
  it('after a take-back says who took it back, and Dismiss keeps it gone', async () => {
    const { home, redraws } = make([{ id: 'c1', state: 'taken_back', agent: 'Rowan', for: 'Sam' }]);
    const h = home.html(await home.load());
    expect(h).toContain('<b>Sam took Rowan back</b>');
    expect(h).toContain('data-mu-home="dismiss" data-id="c1"');
    await home.act('dismiss', 'c1');
    expect(redraws()).toBe(1);
    expect(JSON.parse(store.dlgSeen!)).toEqual(['c1']);
    expect(await home.load()).toEqual([]);
  });
  it('escapes what the hub sends', async () => {
    const { home } = make([{ id: 'c"1', state: 'waiting', agent: '<b>x</b>', for: 'A&B', text: '<script>' }]);
    const h = home.html(await home.load());
    expect(h).toContain('Run &lt;b&gt;x&lt;/b&gt; for A&amp;B');
    expect(h).toContain('&lt;script&gt;');
    expect(h).not.toContain('<script>');
  });
  it('draws an invite after the delegations, as "Join <team> as <role>", with Show the code', async () => {
    const { home } = make([{ id: 'c1', state: 'running', agent: 'Rowan', for: 'Sam' }], { invites: [{ id: 'iv1', team: { name: 'Echo <1>' }, role: 'writer', project: 'Alpha' }] });
    const list = await home.load();
    expect(list.map((x) => x.kind)).toEqual(['dlg', 'inv']);
    const h = home.html(list);
    expect(h.indexOf('You run Rowan')).toBeLessThan(h.indexOf('Connect your PC'));
    expect(h).toContain('<b>Join Echo &lt;1&gt; as writer</b>');
    expect(h).toContain('Your agent joins Alpha · Echo &lt;1&gt;');
    expect(h).toContain('data-mu-home="code" data-id="iv1"');
    expect(h).toContain('The code works for 30 minutes from when you open it.');
  });
  it('an invite alone is enough to wait on Home', async () => {
    const { home } = make([], { invites: [{ id: 'iv1', team: { name: 'Echo' }, role: 'worker' }] });
    expect(await home.load()).toHaveLength(1);
  });
  it('Show the code opens a code with the invite\'s prompt, held in the page only, and New code asks again', async () => {
    const { home, calls, redraws } = make([], { invites: [{ id: 'iv1', team: { name: 'Echo' }, role: 'worker' }] });
    await home.act('code', 'iv1');
    expect(calls).toContain('POST /me/invites/iv1/code');
    expect(redraws()).toBe(1);
    const h = home.html(await home.load());
    expect(h).toContain('<code>Join &lt;us&gt;</code>');
    expect(h).toContain('<code>ABCD-1234</code>');
    expect(h).toContain("Pass it only to the installer; don't share it.");
    expect(h).toContain('New code');
    expect(h).not.toMatch(/Claude/);
    expect(Object.keys(store)).toEqual([]);
  });
  it('says so when the PC joined with the invite, with no buttons', async () => {
    const { home } = make([], { invites: [{ id: 'iv1', team: { name: 'Echo' }, role: 'worker', paired: true }] });
    const h = home.html(await home.load());
    expect(h).toContain('<b>Your PC joined with this invite</b>');
    expect(h).not.toContain('data-mu-home');
  });
  it('ignores a kind it does not know', async () => {
    const { home, calls, redraws } = make([]);
    await home.act('other', 'c1');
    expect(calls).toEqual([]);
    expect(redraws()).toBe(0);
  });
});

describe('Users console: the operator\'s invite sheet under Add', () => {
  const at = USERS.indexOf('export function agentInvite('), sheet = USERS.slice(at, USERS.indexOf('\n}\n', at) + 3);
  it('is core\'s project.people inviteAgent', () => {
    expect(USERS).toContain('inviteAgent: agentInvite({ ...components, api, teams, me }) });');
  });
  it('invites to one team and role, withdraws, and never sees the code', () => {
    expect(sheet).toContain("await post('/invites', { owner_id: $('#invUser', sh).value, team_id: $('#invTeam', sh).value, team_role: $('#invKind', sh).value");
    expect(sheet).toContain("await api(`/invites/${encodeURIComponent(b.dataset.invRm)}`, 'DELETE');");
    expect(sheet).toContain('Making the invite approves it');
    expect(sheet).not.toMatch(/\.code\b/);
    expect(sheet).not.toMatch(/Claude/);
  });
});

describe('the member\'s console loads this module', () => {
  it('core loads every module /api/me lists for a member, the account module among them', () => {
    expect(APP).toContain('async function loadModuleConsole(me) {');
    expect(APP).not.toContain('projectOnly');
  });
});

describe('the Delegate sheet gets core\'s pieces as arguments', () => {
  it('passes ui down to the sheet instead of keeping it between calls', () => {
    const at = USERS.indexOf('export function agentDelegate('), blk = USERS.slice(at, USERS.indexOf('\n}\n', at) + 3);
    expect(blk).not.toMatch(/let ui\b|\bui = /);
    expect(blk).toContain('fn: () => run(() => dlgSheet(a, dl, reopen, ui)) }];');
    expect(blk).toContain('async function dlgSheet(a, dl, reopen, ui) {');
    expect(blk).toContain('    row: dlgRow,\n    actions: dlgActions,');
  });
});
