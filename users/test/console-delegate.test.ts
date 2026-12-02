/**
 * Delegate one agent to a collaborator (docs/dashboard-ux.md "Delegate an agent"), in the Users console: the sheet's choices,
 * the steps it walks through, the status line, Take back and Run on my PC, filled into core's agent.delegate slot. The
 * sheet's source and its drawn markup are checked here; the member's own Home card is in console-member-home.test.ts.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
// @ts-expect-error plain JS module served to the browser, no type declarations
import { agentDelegate } from '../src/users/console.js';

const USERS = readFileSync(join(process.cwd(), 'src', 'users', 'console.js'), 'utf8').replace(/\r\n/g, '\n');
const APP = readFileSync(join(process.cwd(), 'public', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const CSS = readFileSync(join(process.cwd(), 'src', 'users', 'console.css'), 'utf8').replace(/\r\n/g, '\n');
const at = USERS.indexOf('export function agentDelegate(');
const blk = USERS.slice(at, USERS.indexOf('\n}\n', at) + 3);

const realEsc = new Function(`return ${APP.slice(APP.indexOf('const esc = ') + 12, APP.indexOf('\n', APP.indexOf('const esc = '))).replace(/;$/, '')}`)() as (s: unknown) => string;
/** The step and the permission helpers, run as the page runs them. */
const { dlgStep, dlgPerms } = new Function('esc', `${blk.slice(blk.indexOf('const DLG_OPEN'), blk.indexOf('/* The Status card'))}
  ${blk.slice(blk.indexOf('const dlgPerms'), blk.indexOf('/* The sheet\'s choices'))}
  return { dlgStep, dlgPerms };`)(realEsc) as { dlgStep: (c: any) => { tone: string; head: string; text: string }; dlgPerms: (p: string) => string[] };

const ui = { kv: (k: string, v: string) => `<kv ${k}>${v}</kv>`, clients: () => ({ claude: 'Claude Code' }), permNames: {}, pcs: () => [], meId: 'u_op' };
const filled = agentDelegate({ api: async () => ({ delegations: [] }), esc: realEsc, pill: (t: string, tone: string) => `<pill ${tone}>${t}</pill>`, ic: () => '', vnote: (t: string) => t,
  run: (fn: () => unknown) => fn(), openD: () => undefined }) as {
  load: (id: string) => Promise<any>; badge: (dl: any) => string; row: (dl: any, ui: unknown) => string; actions: (a: any, dl: any, reopen: () => void, ui: unknown) => { label: string }[];
};

describe('Users console: Delegate sheet', () => {
  it('has the choices: member, one of the administrator\'s PCs or a new one, what it runs with, and what is lost', () => {
    expect(blk).toContain("selField('dlgMember', 'Member'");
    expect(blk).toContain('data-dlg-pc="have"');
    expect(blk).toContain('Already set up');
    expect(blk).toContain('data-dlg-pc="new"');
    expect(blk).toContain('>PC not added yet<');
    expect(blk).toContain("ui.pcs().filter((p) => p.status === 'active')");
    expect(blk).toContain('What the agent loses while delegated');
    expect(blk).toContain('DLG_R.preview(a.id, u)');
    expect(blk).toContain('!p.keeps_team_work && !p.reads_project');
    expect(blk).toContain("selField('dlgPerm', 'Permissions'");
  });
  it('offers active users by display name (else username), external ones with their org', () => {
    expect(blk).toContain("filter((x) => x.status === 'active' && x.id !== ui.meId)");
    expect(blk).toContain('(x.display_name || x.username) + (x.external');
  });
  it('lists only permission levels at or below the agent\'s own: lowered, never raised', () => {
    expect(dlgPerms('plan')).toEqual(['plan']);
    expect(dlgPerms('default')).toEqual(['plan', 'default']);
    expect(dlgPerms('acceptEdits')).toEqual(['plan', 'default', 'acceptEdits']);
    expect(dlgPerms('bypassPermissions')).toHaveLength(4);
    expect(dlgPerms('something-new')).toEqual(['plan']);
  });
  it('names the step in words: saving work, the prompt, the restore, then the running line', () => {
    expect(dlgStep({ status: 'collecting' }).head).toBe('Saving work…');
    expect(dlgStep({ status: 'rendered', member: { name: 'Lena Ortiz' }, pc: { name: 'lena-laptop' } }).head).toBe('Waiting for Lena Ortiz to run the prompt');
    expect(dlgStep({ status: 'restoring', member: { name: 'Lena Ortiz' }, pc: { name: 'lena-laptop' } }).head).toBe('Restored on lena-laptop');
    expect(dlgStep({ status: 'restored', member: { name: 'Lena Ortiz' }, pc: { name: 'lena-laptop' } }).head).toBe('Running on lena-laptop · delegated to Lena Ortiz');
  });
  it('never shows the prompt to the administrator and keeps nothing in the browser', () => {
    expect(blk).not.toContain('codeBox');
    expect(blk).toContain('own console, behind their sign-in');
    expect(blk).not.toMatch(/localStorage|sessionStorage|indexedDB/);
    expect(blk).not.toContain('/me/delegations');
  });
  it('has no approval of a new PC: a PC must be added with the connector first', () => {
    expect(blk).not.toContain('dlgOk');
    expect(blk).not.toContain('approve-pc');
    expect(blk).not.toContain('confirm_pc');
    expect(blk).toContain('Add this PC with the connector first');
  });
  it('the Hermes model field offers the chosen PC\'s models and stays a text box', () => {
    expect(blk).toContain('id="dlgModel" maxlength="80" autocomplete="off" placeholder="Agent\'s own" list="dlgModelList"');
    expect(blk).toContain('connector?.hermes_models || []');
    expect(blk).toContain("$('#dlgPc', sh)?.addEventListener('change', provHint)");
  });
  it('escapes the collaborator\'s and the PC\'s names where they are drawn', () => {
    const progress = blk.slice(blk.indexOf('function dlgProgressHtml'), blk.indexOf('/* Open the sheet'));
    expect(progress).toContain("esc(c.member?.name || 'the member')");
    expect(progress).toContain("esc(c.pc?.name || '—')");
    expect(progress).toContain('<b>${esc(s.head)}</b>');
    expect(dlgStep({ status: 'restored', member: { name: '<img src=x onerror=alert(1)>' }, pc: { name: 'p' } }).text).toBe('');
    const hostile = dlgStep({ status: 'rendered', member: { name: '<img src=x onerror=alert(1)>' }, pc: { name: '<b>pc</b>', new: true } });
    expect(hostile.text).not.toContain('<img');
    expect(hostile.text).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(hostile.text).toContain('&lt;b&gt;pc&lt;/b&gt;');
  });
  it('offers a drafts folder as an explicit choice (None by default)', () => {
    expect(blk).toContain('id="dlgDraft"');
    expect(blk).toContain('drafts_folder:');
    expect(blk).toContain('ends at Take back');
  });
  it('the sheet stacks on a phone and the prompt scrolls inside itself, from the Users stylesheet', () => {
    expect(CSS).toContain('.dlg-sheet .co-prompt .code{max-height:40vh;overflow:auto;');
    expect(CSS).toContain('@media (max-width:767.98px){.dlg-sheet .sheet-acts{flex-wrap:wrap}');
    expect(CSS).toContain('@keyframes dlgbar');
  });
});

describe('Users console: Delegate on the agent page (agent.delegate slot)', () => {
  const dl = (status: string, extra = {}) => ({ delegation: { id: 'co_1', status, member: { name: 'Lena Ortiz' }, pc: { name: 'lena-laptop' } }, can_delegate: true, run_here: false, ...extra });
  it('fills the slot, and core draws the row, the tag and the actions from it', () => {
    expect(USERS).toContain("fillSlot('agent.delegate', agentDelegate({ ...components, api }));");
    expect(APP).toContain("slot('agent.delegate')?.row(dl, dlgUi())");
    expect(APP).toContain("slot('agent.delegate')?.actions(a, dl, reopen, dlgUi())");
    expect(APP).toContain("slot('agent.delegate')?.badge(dl)");
  });
  it('shows the delegation as a Status row while it is open or running, and nothing after it ends', () => {
    expect(filled.row(dl('rendered'), ui)).toBe('<kv Delegation><pill acc>Waiting for Lena Ortiz to run the prompt</pill></kv><p class="hint dlg-note">Lena Ortiz sees it in their own console. It runs on lena-laptop and starts the agent.</p>');
    expect(filled.row(dl('restored'), ui)).toBe('<kv Delegation><pill ok>Running on lena-laptop · delegated to Lena Ortiz</pill></kv>');
    expect(filled.row(dl('ended'), ui)).toBe('');
  });
  it('tags a running agent as a Contributor, and only then', () => {
    expect(filled.badge(dl('restored'))).toContain('>Contributor</span>');
    expect(filled.badge(dl('rendered'))).toBe('');
  });
  it('offers Delegate, Open delegation, Take back and Run on my PC as the delegation stands', () => {
    const labels = (d: unknown) => filled.actions({ id: 'ag_1', label: 'Scout' }, d, () => undefined, ui).map((x) => x.label);
    expect(labels({ delegation: null, can_delegate: true, run_here: false })).toEqual(['Delegate']);
    expect(labels({ delegation: null, can_delegate: true, run_here: true })).toEqual(['Delegate', 'Run on my PC']);
    expect(labels(dl('rendered'))).toEqual(['Open delegation']);
    expect(labels(dl('restored'))).toEqual(['Take back']);
    expect(labels({ ...dl('restored'), can_delegate: false })).toEqual([]);
    expect(labels(null)).toEqual([]);
  });
  it('Take back confirms first and says what is not recovered', () => {
    expect(blk).toContain("title: 'Take back', tone: 'bad', label: 'Take back', dismiss: 'Keep delegated'");
    expect(blk).toContain('stops working at once');
    expect(blk).toContain('is not recovered');
    expect(blk).not.toContain('retire_pc');
  });
  it('reads the agent\'s delegations, the standing one and whether Run on my PC applies', async () => {
    const seen: string[] = [];
    const rows = [{ id: 'co_2', status: 'rendered', delegate: { label: 'Lena Ortiz' } }, { id: 'co_1', released_at: 1, release_reason: 'taken_back' }];
    const d = agentDelegate({ api: async (p: string) => { seen.push(p); return { delegations: rows }; } });
    const r = await d.load('ag_1');
    expect(seen).toEqual(['/delegations?agent_id=ag_1']);
    expect(r).toMatchObject({ delegation: { id: 'co_2', status: 'rendered', member: { name: 'Lena Ortiz' } }, can_delegate: true, run_here: false });
    expect((await agentDelegate({ api: async () => ({ delegations: rows.slice(1) }) }).load('ag_1')).run_here).toBe(true);
  });
});
