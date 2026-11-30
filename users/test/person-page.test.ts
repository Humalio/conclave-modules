/**
 * The person page (docs/dashboard-ux.md): one header line, one access row per project, and each project's access on its own
 * screen (#useracc/<user>/<project>) with a summary, cards and switch rows, not a dialog. The console is one script, so these read
 * its source; the two row summaries, the route check and the leave guard are pure and are run.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const core = readFileSync(join(__dirname, '../public/app.js'), 'utf8').replace(/\r\n/g, '\n');
const users = readFileSync(join(__dirname, '../src/users/console.js'), 'utf8').replace(/\r\n/g, '\n');
const app = users + '\n' + core;
const css = readFileSync(join(__dirname, '../public/style.css'), 'utf8');
const at = (from: string, to: string) => { const a = app.indexOf(from), b = app.indexOf(to, a + 1); expect(a, from).toBeGreaterThan(-1); expect(b, to).toBeGreaterThan(a); return app.slice(a, b); };
const view = at('MU_VIEWS.user = async', 'function usEdit(');
const editor = at('function usGrantsRows(', '/* ---------- The vault folder picker');
const screen = at('function usAccessScreen(', 'MU_VIEWS.useracc = async');
const MU_COMP = [['blueprint', 'Blueprint', ''], ['tasks', 'Tasks', ''], ['feed', 'Activity', ''], ['messages', 'Messages', ''], ['vault', 'Vault', ''], ['graph', 'Graph', ''], ['topology', 'Map', '']];
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const rowFn = new Function('MU_COMP', 'plural', `${at('function usRowSummary(', 'function usFolderRow(')}; return usRowSummary;`)(MU_COMP, plural) as (g: unknown, n: (id: string) => string) => { how: string; sees: string; agents: string };
const folderFn = new Function('plural', `${at('function usFolderRow(', 'function usGrantsRows(')}; return usFolderRow;`)(plural) as (F: { mode: string }[]) => string;
const name = (id: string) => ({ t1: 'One', t2: 'Two' } as Record<string, string>)[id] ?? '';
const g = (o: object) => ({ co: 'viewer', comps: ['blueprint'], ct: [], dt: [], df: [], ...o });

describe('the access row of a project', () => {
  it('reads Viewer as its parts', () => expect(rowFn(g({ comps: ['blueprint', 'tasks'] }), name)).toEqual({ how: 'Viewer', sees: 'Blueprint, Tasks', agents: '' }));
  it('reads Teammate as its parts and the teams it works in', () => expect(rowFn(g({ co: 'teammate', ct: ['t1'], comps: ['blueprint', 'feed'] }), name).sees).toBe('Blueprint, Activity · works in One'));
  it('reads Independent as its parts, then the workspace', () => {
    expect(rowFn(g({ co: 'independent', ct: ['t2'], comps: ['blueprint', 'tasks'] }), name)).toMatchObject({ how: 'Independent', sees: 'Blueprint, Tasks · workspace: Two' });
    expect(rowFn(g({ co: 'independent', ct: [] }), name).sees).toBe('Blueprint · workspace: none yet');
  });
  it('names the agents of the project when any are delegated', () => {
    expect(rowFn(g({ dt: ['t1'] }), name).agents).toBe('agents: 1 team');
    expect(rowFn(g({ dt: ['t1', 't2'], df: [{ path: '/a/' }] }), name).agents).toBe('agents: 2 teams, 1 folder');
  });
  it('reads Shared folders as a count and its Write folders', () => {
    expect(folderFn([{ mode: 'read' }, { mode: 'contribute' }, { mode: 'read' }])).toBe('3 folders · 1 Write');
    expect(folderFn([{ mode: 'read' }])).toBe('1 folder · Read');
    expect(folderFn([])).toBe('none');
  });
});

describe('the person page keeps everything it showed', () => {
  it('labels the account facts and edits them inline', () => {
    for (const s of ['esc(u.username)', 'Collaborator · colleague', 'u.org', 'Access ends', 'u.expired', 'Last sign-in', 'Required, setup pending', 'id="usEd"', 'id="usProfileForm"']) expect(view, s).toContain(s);
    expect(view).toContain("kd('Account'");
  });
  it('keeps the menu, Owns agents with Hand on, Decides for and the danger zone', () => {
    for (const s of ["label: 'Reset password'", "label: 'Disable user'", "label: 'Enable user'", 'Owns agents', 'id="usHo"', 'Decides for', "kd('Danger zone')"]) expect(view, s).toContain(s);
  });
  it('keeps the danger zone as the last card of the right column', () => expect(view).toMatch(/kd-col">\$\{owns\}\$\{danger\}<\/div>/));
  it('has one row per project and Shared folders as a row, each opening its own screen', () => {
    expect(editor).toContain('data-pr="${esc(g.project_id)}"');
    expect(view).toContain('id="usFRow" data-sf');
    expect(view).not.toContain('id="usFAcc"'); // no folder card on the person page: Shared folders has its own screen
    expect(editor).toContain("openD('useracc', usAccessPath(u.id, pr.dataset.pr))");
    expect(editor).toContain("openD('useracc', usAccessPath(u.id, 'folders'))");
    expect(editor).toContain("$('#usGAdd').onchange = (e) => { if (e.target.value) openD('useracc', usAccessPath(u.id, e.target.value)); };");
    expect(view).toContain('if (u.role !== \'admin\') usGrantsRows(u, P);');
  });
  it('shows the one-time notes after a save on the person page, as before', () => {
    expect(editor).toContain('const notes = [...(US_NOTES[u.id] || []), ...(US_FNOTES[u.id] || [])]; delete US_NOTES[u.id]; delete US_FNOTES[u.id];');
    expect(editor).toContain("$('#usNotes').innerHTML = vnote(notes.map(esc).join('<br>'));");
  });
});

describe('the access screen of a project', () => {
  it('is a route, not a dialog, titled "<Name> in <Project>", with the person as its parent', () => {
    expect(editor).toContain('MU_VIEWS.useracc = async (arg) => {');
    expect(screen).toContain('${esc(name)} in ${esc(g0.name)}');
    expect(users).toContain("registerScreen('useracc', MU_VIEWS.useracc, { label: 'Access'");
    expect(users).toContain("parent: (arg) => ['user', String(arg).split('/')[0]], area: 'security', tab: 'users'");
    for (const s of ['usDlg', 'us-dlg', "openSheet({ title: `${G[i].name}"]) expect(app, s).not.toContain(s);
  });
  it('accepts a project or folders after the user, and nothing else', () => {
    const ok = new Function('return ' + /registerScreen\('useracc'.*valid: (\(arg\) => \/.*?\.test\(arg\)), parent:/.exec(users)![1])() as (a: string) => boolean;
    expect(ok('adm_abc123/prj_xyz789')).toBe(true);
    expect(ok('adm_abc123/folders')).toBe(true);
    expect(ok('adm_abc123')).toBe(false);
    expect(ok('')).toBe(false);
    expect(ok('adm_abc123/prj_x/extra')).toBe(false);
    expect(ok('../prj_xyz789')).toBe(false);
  });
  it('has the summary on top, then how they work, their workspace or teams, what they see and their agents, with nothing under More settings', () => {
    const order = ['<div id="usNow">', 'card(`How ${name} works here`', "card(g.co === 'independent' ? 'Their workspace' : 'Their teams'", "card('What they see', presel, ", "card('Their agents', ", '<div id="usSw">', 'class="savebar us-foot"'].map((s) => screen.indexOf(s, screen.indexOf('const pageH = ')));
    expect(order.every((x) => x > -1), String(order)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(screen).not.toContain('More settings');
    expect(screen).toMatch(/<details class="us-fold" data-fold="\$\{key\}"\$\{OPEN\.has\(key\) \? ' open' : ''\}>/); // long explanations: closed until opened, kept open across a redraw
    for (const s of ['data-g-x=', 'data-d-t=', 'data-g-tt=', 'data-g-ok=', 'data-g-role=', 'data-g-presel=', 'data-d-rm=', 'Allow this external person to write', 'Remove project']) expect(screen, s).toContain(s);
    expect(app).toContain("this team's agents; saved at once"); // the Team text row's line (usTeamText)
  });
  it('shows each part as a switch row: Blueprint locked on, Graph and Map locked until their part is on, the Vault field inside the Vault row', () => {
    expect(screen).toContain('const swRow = (title, meta, label, on, attrs, locked) => row({ title, meta, trail: switchBtn(label, on, attrs + (locked ? \' disabled\' : \'\')), cls: \'us-sw\' });');
    expect(screen).toContain("const need = MU_NEEDS[c], locked = c === 'blueprint' || (!!need && !g.comps.includes(need));");
    expect(screen).toContain("c === 'vault' && g.comps.includes('vault') ?");
    expect(screen).toContain('`data-g-c="${i}|${c}"`, locked)');
    expect(screen).not.toContain('type="checkbox"'); // no raw checkboxes on the screen
    expect(app).toContain("['graph', 'Graph', 'Needs Vault']");
    expect(app).toContain("['topology', 'Map', 'Needs Tasks']");
    expect(app).toContain("['blueprint', 'Blueprint', 'Always on']");
    expect(css).toContain('.switch:disabled{');
  });
  it('puts the preset menu in the card header and what Save will do beside it in a sticky footer', () => {
    expect(screen).toContain("card('What they see', presel, ");
    expect(screen).toContain('data-g-presel="${i}"');
    expect(screen).toMatch(/<div class="savebar us-foot"><span class="us-sum" id="usCw\$\{i\}"[^>]*>\$\{esc\(saveLine\(g\)\)\}<\/span>[\s\S]*id="usSave"/);
    expect(css).toContain('.savebar{position:sticky;');
    expect(css).toMatch(/\.us-foot\{bottom:calc\(var\(--h-nav\)/); // above the bottom bar on phones
  });
  it('keeps the grants the switch rows change, one handler per kind', () => {
    expect(screen).toContain("sw.matches('[data-g-c],[data-g-ct],[data-g-ok],[data-g-tt],[data-d-t]')");
    expect(screen).toContain('if (c.checked) { S_.add(k); if (MU_NEEDS[k]) S_.add(MU_NEEDS[k]); }');
  });
});

describe('what Save sends', () => {
  it('is the whole grant list with the switch choices, as the editor always sent it', () => {
    expect(screen).toContain("const body = () => G.map((g) => ({ project_id: g.project_id, collab: g.co, ...(g.co === 'teammate' ? { collab_role: g.role } : {}), contribute: { teams: g.ct, external_ok: g.ok }, components: g.comps, vault_folders: g.comps.includes('vault') ? g.folders.split('\\n').map((s) => s.trim()).filter(Boolean) : [], may_export: g.exp,");
    expect(screen).toContain("delegation: { teams: g.dt, folders: g.comps.includes('vault') ? g.df.filter((f) => f.path.trim()).map((f) => ({ path: f.path.trim(), mode: 'read' })) : [] } }));");
    expect(screen).toContain("api(`/users/${encodeURIComponent(u.id)}/grants`, 'PUT', { grants, ...(MV.into ? { into: MV.into } : {}), move: MV.keys.size ? [...MV.keys] : 'none', ...(TK.size ? { takeover: [...TK] } : {}) })");
  });
  it('covers every project, so editing one changes only its own project', () => expect(screen).toContain('const body = () => G.map('));
  it('refuses a Teammate or Independent with no team, and Vault with no folder, as before', () => {
    expect(screen).toContain("G.find((g) => g.co !== 'viewer' && !g.ct.length)");
    expect(screen).toContain('Add a vault folder for ${miss.name}, or switch Vault off.');
    expect(screen).toContain("if (g.comps.includes('vault') && !g.folders.trim() && p) g.folders = muRoot(p);"); // the folder field arrives with the Vault switch
    expect(screen).toContain('if (c.checked) { S_.add(k); if (MU_NEEDS[k]) S_.add(MU_NEEDS[k]); }'); // Graph needs Vault, Map needs Tasks
    expect(screen).toContain("Object.entries(MU_NEEDS).forEach(([a, need]) => { if (need === k) S_.delete(a); })"); // switching Vault or Tasks off switches them off
  });
  it('goes back to the person page after a save, which shows the notes', () => expect(screen).toContain("leaveGuard(null); toast('Access saved'); openD('user', u.id, true);"));
});

describe('leaving with unsaved changes', () => {
  it('protects an inline profile draft and clears it after cancel or save', async () => {
    type Guard = { dirty: () => boolean };
    let guard: Guard | null = null, name = 'Casey', saved!: Promise<unknown>;
    const form = {hidden:true,replaceChildren(){},onsubmit:(_:unknown)=>{}};
    const edit = {hidden:false,focus(){}}, cancel = {disabled:false,onclick(){}};
    const nodes = { '#usProfileForm':form, '#usProfileFacts':{hidden:false}, '#usEd':edit, '#usGo':{disabled:false},
      '#usN':{focus(){}}, '#usErr':{textContent:''}, '#usEditCancel':cancel };
    const requested: unknown[] = [];
    const editProfile = new Function('$', 'usFields', 'usWire', 'leaveGuard', 'run', 'api', 'toast', 'openD',
      at('function usEdit(', '/* One extra click') + '\nreturn usEdit;')(
        (selector:keyof typeof nodes)=>nodes[selector], ()=>'', ()=>()=>({display_name:name}),
        (value:Guard|null)=>{guard=value;}, (fn:()=>Promise<unknown>)=>{saved=fn();},
        async (...args:unknown[])=>{requested.push(args);}, ()=>{}, ()=>{});
    editProfile({id:'casey'});
    const dirty = () => guard?.dirty();
    expect(dirty()).toBe(false);
    name='New name';
    expect(dirty()).toBe(true);
    cancel.onclick();
    expect(guard).toBeNull();
    name='Casey';
    editProfile({id:'casey'});
    name='Saved name';
    form.onsubmit({preventDefault(){}});
    await saved;
    expect(requested).toEqual([['/users/casey','PATCH',{display_name:'Saved name'}]]);
    expect(guard).toBeNull();
  });

  it('registers the screen as a draft and clears it on save', () => {
    expect(screen).toContain('leaveGuard({ el: box, dirty, hash: null });');
    expect(app).toContain("leaveGuard(null); toast('Shared folders saved'); openD('user', u.id, true);");
    expect(app).toContain('leaveGuard({ el: box, dirty, hash: null });');
  });
  it('asks before a navigation, the browser Back button and closing the page', () => {
    expect(app).toContain('function onceBlocked(go) {\n  if (leaveBlocked(go)) return true;');
    expect(app).toContain("addEventListener('beforeunload', (e) => { if (onceLive() || leaveLive()) {");
  });
  const mk = (dirty: boolean, hash = '#useracc/u/p') => {
    const calls: string[] = [], asked: { onGo?: () => unknown }[] = [], pushed: string[] = [];
    const LEAVEv = { el: { isConnected: true }, dirty: () => dirty, hash };
    const fn = new Function('LEAVE0', 'fbSheet', 'history', 'location', `let LEAVE = LEAVE0; ${at('const leaveLive = ', 'function onceBlocked(go) {')}; return { leaveBlocked, get: () => LEAVE };`)(LEAVEv, (o: { onGo?: () => unknown }) => asked.push(o), { pushState: (_a: unknown, _b: unknown, h: string) => pushed.push(h) }, { hash: '#user/u' }) as { leaveBlocked: (go: () => void) => boolean; get: () => unknown };
    return { fn, calls, asked, pushed };
  };
  it('lets a clean screen go, and asks about a draft: Keep editing stays, Leave goes on', () => {
    const clean = mk(false);
    expect(clean.fn.leaveBlocked(() => clean.calls.push('go'))).toBe(false);
    expect(clean.asked).toHaveLength(0);
    const d = mk(true);
    expect(d.fn.leaveBlocked(() => d.calls.push('go'))).toBe(true);
    expect(d.asked).toHaveLength(1);
    expect(d.calls).toEqual([]); // nothing moves until Leave
    expect(d.pushed).toEqual(['#useracc/u/p']); // the browser's Back moved the address: it is put back while the question shows
    expect(d.fn.get()).not.toBeNull();
    d.asked[0].onGo!();
    expect(d.fn.get()).toBeNull();
  });
  it('says so in plain words, with Keep editing as the safe choice', () => {
    const src = at('function leaveBlocked(go) {', 'function onceBlocked(go) {');
    for (const s of ['Leave without saving?', 'You have changes that are not saved. Leave anyway?', "dismiss: 'Keep editing'", "label: 'Leave'"]) expect(src, s).toContain(s);
  });
  it('installs the Users tab and its person and access routes together', () => {
    for (const route of ['users', 'user', 'useracc']) expect(users).toContain(`registerScreen('${route}',`);
    expect(users).toContain("registerNav({ id: 'users'");
  });
});

it('omits Projects and Decides for on admin profiles and hides empty decider lists', () => {
    expect(view).toContain("const access = u.role === 'admin' ? ''");
    expect(view).toContain("const dec = u.role === 'admin' || !u.decider_teams.length ? ''");
    expect(view).not.toContain('Admins see every project');
    expect(view).not.toContain('Admins decide for every team');
  });
