/**
 * A person's access screen (docs/dashboard-ux.md): what the person and their agents may do, in plain words, Before → After once the choice
 * changes, and "If you save this" as one sentence, grouped one-line rows and one "Also changes" list. The console is one script, so these run
 * its pure helpers with sample data.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { collabWords } from '../src/users/accounts.js';

const app = readFileSync(join(__dirname, '../src/users/console.js'), 'utf8');
const at = (from: string, to: string) => { const a = app.indexOf(from), b = app.indexOf(to, a + 1); expect(a, from).toBeGreaterThan(-1); expect(b, to).toBeGreaterThan(a); return app.slice(a, b); };

type Grant = { project_id: string; co: string; role: string; comps: string[]; ct: string[]; dt: string[]; df: { path: string }[]; exp: boolean; ok: boolean; tt: string[] };
type Fact = [string, string, string?];
type Ctx = { name: string; project: string; team: (id: string) => string; external: boolean; enforced?: boolean; cos?: string[]; agents: Record<string, string[]>; refused?: string[]; wasRefused?: string[]; indep?: string[]; walls?: { team_id: string; team: string; owners: string[] }[] };
type Ticks = { into: string | null; keys: Set<string>; open: Set<string>; also: boolean | null };
type Ui = {
  usFacts: (g: Grant | null, x: Ctx) => { they: Fact[]; agents: Fact[] };
  usNowH: (g: Grant, was: Grant | null, x: Ctx, changed: boolean) => string;
  usSwitchH: (sw: unknown[], MV: Ticks, P: { id: string; name: string }[], who: { name: string; co: string; was: string }) => string;
  usSaveLine: (g: Grant, was: Grant | null, name: string, changed: boolean, sw: unknown[], MV: Ticks) => string;
  usWsWarnH: (g: Grant, PV: { tk: unknown[] }, name: string, TK: Set<string>) => string;
  usTeamText: (g: Grant, x: Ctx, id: string) => { on: boolean; locked: boolean; meta: string };
};
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const vpName = (p: string) => p.split('/').filter(Boolean).pop() ?? '';
const US_CO = /const US_CO = (\[.*\]);/.exec(app)![1];
const ic = (n: string) => `<i data-ic="${n}"></i>`;
const ui = new Function('esc', 'plural', 'cap', 'vpName', 'ic', `const US_CO = ${US_CO}; ${at("const US_KINDS = [", 'function usRowSummary(')}; return { usFacts, usNowH, usSwitchH, usSaveLine, usWsWarnH, usTeamText };`)(esc, plural, cap, vpName, ic) as Ui;

/* What a person reads: the markup's text, without tags and attributes. */
const text = (h: string) => h.replace(/<[^>]*>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ');
const JARGON = /\bL[0-3]\b|\bwall(ed|s)?\b|\bour part\b|operator text/i;

const teams: Record<string, string> = { cad: 'CAD Motion', web: 'Web and Hub' };
const grant = (o: Partial<Grant> = {}): Grant => ({ project_id: 'p1', co: 'viewer', role: 'contributor', comps: ['blueprint', 'tasks', 'feed'], ct: [], dt: [], df: [], exp: false, ok: false, tt: [], ...o });
const ctx = (o: Partial<Ctx> = {}): Ctx => ({ name: 'Dana', project: 'Orion', team: (id) => teams[id] ?? '', external: false, enforced: true, agents: {}, ...o });
const indep = grant({ co: 'independent', ct: ['cad'], dt: ['cad'] });
const values = (F: Fact[]) => Object.fromEntries(F.map(([l, v]) => [l, v]));

const move = [...Array.from({ length: 12 }, (_, i) => ({ key: `D-${i}`, kind: 'decision', title: `Decision number ${i}`, children: i ? [] : ['a', 'b'] })), { key: 'Q-1', kind: 'question', title: 'Which tolerance?', children: [] }];
const web = { id: 'web', name: 'Web and Hub' };
const plan = (o: object = {}) => ({ walls: ['CAD Motion'], into: web, into_choices: [web], move, stays: [], by_hand: [{ key: 'H', kind: 'plan', title: 'Release plan', why: 'stays at project level; place it with a team' }],
  pins: { will_pin: [{ from: 'D-1', to: 'Q-1', rel: 'answers' }], frozen: [{ from: 'C-1', to: 'D-1', rel: 'cites', why: 'crosses the wall' }] }, claims: [{ key: 'C-1', title: 'The importer copes', support: 'finding' }], stale_proposals: [{}], ...o });
const stops = { proposals: [{}], decider_of: [web], agents: [{ label: 'CAD helper', team: 'Web and Hub', tasks: ['t1', 't2'], reviews: ['r1'] }] };
const ticks = (o: Partial<Ticks> = {}): Ticks => ({ into: null, keys: new Set(), open: new Set(), also: null, ...o });
const sheet = (pl: object | null, MV = ticks(), st: object | null = null, was = 'viewer') => ui.usSwitchH([{ project_id: 'p1', plan: pl, stops: st }], MV, [{ id: 'p1', name: 'Orion' }], { name: 'Dana', co: 'independent', was });

describe('what a person and their agents may do', () => {
  it('reads a Viewer as reading only, with agents nowhere', () => {
    const F = ui.usFacts(grant(), ctx());
    expect(values(F.they)).toEqual({ Read: 'The Blueprint, tasks and activity', Write: 'Nothing', Decide: 'Nothing' });
    expect(values(F.agents)).toEqual({ Work: 'Nowhere in Orion', Folders: 'None' });
  });
  it('reads an Independent person as writing and deciding in their workspace only, agents included', () => {
    const F = ui.usFacts(indep, ctx({ agents: { cad: ['CAD helper'] } }));
    expect(values(F.they)).toMatchObject({ Write: 'Only in the CAD Motion workspace', Decide: 'In the CAD Motion workspace' });
    expect(F.agents[0]).toEqual(['Work', 'Only in the CAD Motion workspace', 'Agents there now: CAD helper']);
    expect(ui.usFacts(indep, ctx({ agents: { cad: [] } })).agents[0][2]).toBe('None of their agents is there yet');
    expect(ui.usFacts(indep, ctx()).agents[0][2]).toBe(''); // before the preview answers, no claim about who is there
  });
  it('tells a Contributor from a Decider, and names folders and downloads', () => {
    const t = grant({ co: 'teammate', ct: ['cad', 'web'], dt: ['web'], comps: ['blueprint', 'vault'], df: [{ path: '/Projects/Orion/Specs/' }], exp: true });
    const F = ui.usFacts(t, ctx());
    expect(values(F.they)).toEqual({ Read: 'The Blueprint and the chosen vault folders', Write: 'In CAD Motion and Web and Hub: findings apply at once, other changes wait for a decider', Decide: 'Nothing', Download: 'Chats and the Blueprint as files, and files from the chosen vault folders' });
    expect(values(F.agents)).toEqual({ Work: 'In Web and Hub', Folders: 'Read and download Specs' });
    expect(values(ui.usFacts({ ...t, exp: false }, ctx()).agents).Folders).toBe('Read Specs');
    expect(values(ui.usFacts({ ...t, comps: ['blueprint'] }, ctx()).they).Download).toBe('Chats and the Blueprint as files'); // no Vault, no vault files
    expect(values(ui.usFacts({ ...t, role: 'decider' }, ctx()).they)).toMatchObject({ Write: 'In CAD Motion and Web and Hub', Decide: 'In CAD Motion and Web and Hub' });
  });
  it('counts only the workspace for an Independent person, whose agents cannot work in another team', () => {
    const kept = grant({ co: 'independent', ct: ['cad'], dt: ['cad', 'web'] }); // the other team stayed ticked through the switch
    expect(ui.usFacts(kept, ctx({ agents: { cad: ['CAD helper'], web: ['Web helper'] } })).agents[0]).toEqual(['Work', 'Only in the CAD Motion workspace', 'Agents there now: CAD helper']);
    const other = grant({ co: 'independent', ct: ['cad'], dt: ['web'] });
    expect(values(ui.usFacts(other, ctx()).agents).Work).toBe('Nowhere in Orion');
    expect(text(ui.usNowH(other, other, ctx(), false))).toContain('Once switched on, their agents read');
    expect(values(ui.usFacts(grant({ co: 'independent', dt: ['web'] }), ctx()).agents).Work).toBe('Nowhere in Orion');
  });
  it('names a folder the hub does not permit apart from the ones the agents read', () => {
    const g = grant({ co: 'teammate', ct: ['cad'], comps: ['blueprint', 'vault'], df: [{ path: '/Projects/Orion/Specs/' }, { path: 'Projects/Orion/Legal' }] });
    expect(ui.usFacts(g, ctx({ refused: ['/Projects/Orion/Legal/'] })).agents[1]).toEqual(['Folders', 'Read Specs', 'Not permitted for them: Legal']);
    expect(ui.usFacts(g, ctx({ refused: ['/Projects/Orion/Legal/', '/Projects/Orion/Specs/'] })).agents[1]).toEqual(['Folders', 'None', 'Not permitted for them: Specs and Legal']);
    // Before → After reads the saved access with what the hub refused for it.
    const t = text(ui.usNowH(g, g, ctx({ refused: [], wasRefused: ['/Projects/Orion/Legal/'] }), true));
    expect(t).toContain('Before: Read Specs After: Read Specs and Legal');
  });
  it('says what is still missing instead of promising a right', () => {
    expect(values(ui.usFacts(grant({ co: 'independent' }), ctx()).they)).toMatchObject({ Write: 'Nothing until you choose their workspace', Decide: 'Nothing' });
    expect(values(ui.usFacts(grant({ co: 'teammate', ct: ['cad'] }), ctx({ external: true })).they).Write).toBe('Nothing until you allow this external person to write');
  });
});

describe('the summary on top', () => {
  it('shows Now for the saved access, with what their agents read as your instructions', () => {
    const h = ui.usNowH(indep, indep, ctx(), false), t = text(h);
    for (const s of ['Now', 'Independent', 'They can', 'Their agents can', 'Their agents read as your instructions : what you write for the whole project or in the CAD Motion workspace, and what Dana writes there.', 'What Dana and their agents write is information only for your agents.']) expect(t, s).toContain(s);
    expect(h).not.toContain('Changes</span>');
    expect(t).not.toContain('Not enforced');
    expect(t).not.toMatch(JARGON);
  });
  it('turns into Before → After when the choice changes, marking only the changed lines', () => {
    const h = ui.usNowH(grant({ co: 'independent', ct: ['cad'] }), grant(), ctx(), true), t = text(h);
    expect(t).toContain('Before → After');
    expect(t).toContain('Not saved');
    expect(t).toContain('Before: Nothing After: Only in the CAD Motion workspace');
    expect(h.match(/class="us-fact chg"/g)).toHaveLength(2); // Write and Decide; Read and the agents stay as they were
    expect(t).toContain('Once switched on, their agents read as your instructions');
    expect(t).not.toMatch(JARGON);
  });
  it('shows a dropped right as Nothing, and a new project against nothing at all', () => {
    expect(text(ui.usNowH(grant(), grant({ exp: true }), ctx(), true))).toContain('Before: Chats and the Blueprint as files After: Nothing');
    expect(text(ui.usNowH(grant(), null, ctx(), true))).toContain('Before: Nothing After: The Blueprint, tasks and activity');
  });
  it('warns that these settings do not limit the agents only while the switch is off and every project is Viewer', () => {
    const shown = (g: Grant, o: Partial<Ctx>) => text(ui.usNowH(g, g, ctx(o), false)).includes('Agent limits are not enforced yet');
    expect(shown(grant(), { enforced: false })).toBe(true);
    expect(shown(grant(), { enforced: false, cos: ['viewer', 'viewer'] })).toBe(true);
    // The hub limits a Teammate's or Independent person's agents in every case, one such project being enough.
    expect(shown(indep, { enforced: false })).toBe(false);
    expect(shown(grant({ co: 'teammate', ct: ['cad'] }), { enforced: false })).toBe(false);
    expect(shown(grant(), { enforced: false, cos: ['viewer', 'teammate'] })).toBe(false);
    expect(shown(grant(), { enforced: true })).toBe(false);
    expect(shown(grant(), { enforced: undefined })).toBe(false); // unknown: no claim
  });
  it('excepts another person’s Independent workspace from what their agents take as your instructions', () => {
    const walls = [{ team_id: 'cad', team: 'research', owners: ['Dana'] }], mate = grant({ co: 'teammate', ct: ['web'], dt: ['web'] });
    const sum = (g: Grant, o: Partial<Ctx> = { walls }) => text(ui.usNowH(g, g, ctx({ name: 'Ana', ...o }), false));
    for (const g of [grant(), mate]) expect(sum(g)).toContain('what you write for the project and its teams. Except Dana’s research: read as information only.');
    const two = [...walls, { team_id: 'ops', team: 'Operations', owners: [] }];
    expect(sum(mate, { walls: two })).toContain('Except Dana’s research and the Operations workspace: read as information only.');
    expect(sum(grant(), {})).not.toContain('Except');
    expect(sum(indep)).not.toContain('Except'); // their own reading already says other teams are information only
    expect(sum(mate)).not.toMatch(JARGON);
  });
  it('says which of their agents it means when they work inside that workspace', () => {
    const walls = [{ team_id: 'cad', team: 'research', owners: ['Dana'] }], ops = { team_id: 'ops', team: 'Operations', owners: [] };
    const sum = (dt: string[], w = walls) => text(ui.usNowH(grant({ dt }), grant({ dt }), ctx({ name: 'Ana', walls: w }), false));
    const within = 'Their agents in Dana’s research read it as your instructions, and the other teams’ items as information only.';
    const without = 'Their agents outside Dana’s research read it as information only.';
    expect(sum(['cad'])).toContain(within);
    expect(sum(['cad'])).not.toContain('outside');
    expect(sum(['cad'])).not.toContain('Except');
    expect(sum(['cad', 'web'])).toContain(`what you write for the project and its teams. ${without} ${within}`);
    expect(sum(['cad', 'web'])).not.toContain('Except');
    // A workspace none of their agents is in stays a plain exception.
    expect(sum(['cad', 'web'], [...walls, ops])).toContain(`Except the Operations workspace: read as information only. ${without} ${within}`);
  });
  it('says that what a Teammate writes in an Independent workspace is read as your instructions by that team’s agents', () => {
    const walls = [{ team_id: 'cad', team: 'research', owners: ['Dana'] }];
    const sum = (g: Grant, w = walls) => text(ui.usNowH(g, g, ctx({ name: 'Ana', walls: w }), false));
    const inside = grant({ co: 'teammate', ct: ['cad', 'web'], tt: ['cad', 'web'] });
    expect(sum(inside)).toContain('In Dana’s research, what Ana writes is read as your instructions by that team’s agents. Everywhere else it is never your instructions: agents read it as information only, or as team instructions in Web and Hub.');
    expect(sum(inside)).not.toContain('What Ana writes is never your instructions');
    expect(sum(inside, [{ team_id: 'cad', team: 'CAD Motion', owners: [] }])).toContain('In the CAD Motion workspace, what Ana writes is read as your instructions');
    for (const g of [grant({ co: 'teammate', ct: ['web'], tt: ['web'] }), grant({ co: 'teammate', ct: ['web'], dt: ['cad'] })]) {
      expect(sum(g)).toContain('What Ana writes is never your instructions');
      expect(sum(g)).not.toContain('Everywhere else');
    }
    expect(sum(grant({ ct: ['cad'] }))).toContain('A Viewer writes nothing.'); // teams kept from before the switch to Viewer
    expect(sum(grant({ ct: ['cad'] }))).not.toContain('what Ana writes is read');
    expect(sum(inside)).not.toMatch(JARGON);
  });
  it('says under Their agents that they join no new team here while the person is Independent elsewhere', () => {
    const line = 'Their agents can’t join new teams here while Dana is Independent in Orion.';
    const sum = (g: Grant, indepIn?: string[]) => text(ui.usNowH(g, g, ctx({ project: 'Apollo', indep: indepIn }), false));
    for (const g of [grant(), grant({ co: 'teammate', ct: ['web'], dt: ['web'] })]) {
      const t = sum(g, ['Orion']);
      expect(t).toContain(line);
      expect(t.indexOf(line)).toBeGreaterThan(t.indexOf('Their agents can '));
      expect(t.indexOf(line)).toBeLessThan(t.indexOf('as your instructions'));
    }
    expect(sum(grant(), ['Orion', 'Atlas'])).toContain('while Dana is Independent in Orion and Atlas.');
    expect(sum(grant(), [])).not.toContain('can’t join');
    expect(sum(grant())).not.toContain('can’t join');
    expect(sum(indep, ['Atlas'])).not.toContain('can’t join'); // Independent here too: the team rows say where they can work
  });
});

describe('the Team text switch', () => {
  const walls = [{ team_id: 'cad', team: 'research', owners: ['Dana'] }], mate = grant({ co: 'teammate', ct: ['cad', 'web'] });
  it('shows on and locked, with the reason, in an Independent workspace, as the summary says', () => {
    const x = ctx({ name: 'Ana', walls });
    expect(ui.usTeamText(mate, x, 'cad')).toEqual({ on: true, locked: true, meta: 'Always: this is Dana’s workspace' });
    expect(text(ui.usNowH(mate, mate, x, false))).toContain('In Dana’s research, what Ana writes is read as your instructions by that team’s agents.');
    const owners = (o: string[]) => ui.usTeamText(mate, ctx({ walls: [{ ...walls[0]!, owners: o }] }), 'cad');
    expect(owners(['Dana', 'Mia']).meta).toBe('Always: this is Dana and Mia’s workspace');
    expect(owners([])).toEqual({ on: true, locked: true, meta: 'Always: this is an Independent workspace' }); // nobody is Independent there now
  });
  it('stays the admin’s choice in every other team', () => {
    const meta = "What they write counts as team instructions for this team's agents; saved at once";
    expect(ui.usTeamText(mate, ctx({ walls }), 'web')).toEqual({ on: false, locked: false, meta });
    expect(ui.usTeamText({ ...mate, tt: ['web'] }, ctx({ walls }), 'web')).toEqual({ on: true, locked: false, meta });
    expect(ui.usTeamText(mate, ctx(), 'cad').locked).toBe(false);
  });
});

describe('If you save this', () => {
  const h = sheet(plan(), ticks({ keys: new Set(['D-0', 'D-7']) }), stops);
  it('opens with one sentence saying what a tick does', () => {
    expect(text(h)).toContain("Saving makes Dana Independent in Orion. Tick the project items to move to Web and Hub ; Dana’s agents then read them as information only. The rest stay project-wide, read as your instructions. Nothing moves unless you tick it.");
    expect(text(sheet(plan(), ticks(), null, 'independent'))).toContain('Saving changes the access of Dana in Orion.');
  });
  it('lists the items one line each, grouped by kind with counts, five per kind until asked', () => {
    expect(text(h)).toContain('Decisions 2 of 12 ticked Select all Select none');
    expect(text(h)).toContain('Open questions 0 of 1 ticked');
    expect(h.match(/data-sw-mv=/g)).toHaveLength(6);
    expect(h).toContain('<label class="lrow one us-mv" title="Decision number 0">');
    expect(h).toContain('data-sw-mv="D-0" checked');
    expect(text(h)).toContain('+ 2 under it');
    expect(h).toContain('data-sw-all="decision"');
    expect(h).toContain('data-sw-none="question"');
    expect(text(h)).toContain('Show 7 more');
    expect(h).not.toContain('data-sw-more="question"');
    const open = sheet(plan(), ticks({ open: new Set(['decision']) }));
    expect(open.match(/data-sw-mv=/g)).toHaveLength(13);
    expect(text(open)).toContain('Show fewer');
  });
  it('puts the rest into one Also changes list, folded when long and kept as the person left it', () => {
    const t = text(h);
    for (const s of ['Also changes · 7', 'Place yourself 1 item stays project-wide until you give each a team: Release plan Plan · stays at project level; place it with a team', 'Links 1 link between the two sides keeps today’s value; 1 link stays and is flagged', 'Claims 1 claim keeps its support', 'Requests 1 open change request no longer fits and needs to be sent again', 'Requests 1 open request of theirs is withdrawn', 'Stops Their Decider seat in Web and Hub is removed', 'CAD helper leaves Web and Hub; its 2 open tasks go to the coordinator, or are blocked with a reason; 1 review waits for another reviewer']) expect(t, s).toContain(s);
    expect(t).not.toMatch(JARGON); // the hub's reasons for a link that stays name a wall and are not shown
    expect(h).toContain('data-fold="also">');
    expect(sheet(plan(), ticks({ also: true }), stops)).toContain('data-fold="also" open>');
    expect(sheet(plan())).toContain('data-fold="also" open>'); // five lines or fewer: open
    expect(text(sheet(plan()))).toContain('Stops Nothing that is running stops');
  });
  it('lists every item to place by hand with its reason, folded when there are many', () => {
    const by_hand = Array.from({ length: 11 }, (_, i) => ({ key: `H-${i}`, kind: 'risk', title: `Hand item ${i} <b>`, why: `sits under G-${i}, which stays at project level` }));
    const many = sheet(plan({ by_hand }));
    expect(many.match(/<li>/g)).toHaveLength(11);
    expect(many).toContain('Hand item 10 &#60;b&#62;');
    expect(text(many)).toContain('Risk · sits under G-10, which stays at project level');
    expect(text(many)).not.toContain('and 1 more');
    expect(many).toContain('data-fold="also">'); // long: folded until opened
    expect(sheet(plan({ by_hand }), ticks({ also: true }))).toContain('data-fold="also" open>');
  });
  it('asks which team takes the ticked items only when there is a choice', () => {
    expect(h).not.toContain('data-sw-into');
    const two = sheet(plan({ into: null, into_choices: [web, { id: 'ops', name: 'Operations' }] }), ticks({ into: 'ops' }));
    expect(two).toContain('<option value="ops" selected>');
    expect(text(two)).toContain('move to the team below');
  });
  it('offers no ticks when no other team can take an item', () => {
    const one = sheet(plan({ into: null, into_choices: [] }));
    expect(text(one)).toContain('There is no other team to move project items to, so they stay project-wide and Dana’s agents read them as your instructions.');
    expect(one).not.toContain('data-sw-mv');
    expect(text(sheet(plan({ move: [] })))).toContain('No project item can move.');
  });
  it('says nothing when saving moves and stops nothing', () => expect(sheet(null)).toBe(''));
});

describe('the save bar', () => {
  const was = grant(), next = grant({ co: 'independent', ct: ['cad'] }), sw = [{ project_id: 'p1', plan: plan() }];
  it('names the change and how many items move', () => {
    expect(ui.usSaveLine(was, was, 'Dana', false, [], ticks())).toBe('No changes');
    expect(ui.usSaveLine(next, was, 'Dana', true, sw, ticks())).toBe('Dana becomes Independent');
    expect(ui.usSaveLine(next, was, 'Dana', true, sw, ticks({ keys: new Set(['D-1', 'Q-1']) }))).toBe('Dana becomes Independent · 2 items move to Web and Hub');
    expect(ui.usSaveLine(next, null, 'Dana', true, [], ticks())).toBe('Dana gets access as Independent');
    expect(ui.usSaveLine({ ...was, exp: true }, was, 'Dana', true, [], ticks())).toBe('Changes not saved');
  });
});

describe('the screen', () => {
  const screen = at('function usAccessScreen(', 'MU_VIEWS.useracc = async');
  it('sends the team its choice list shows', () => expect(screen).toContain('if (v.plan && !MV.into && !v.plan.into && v.plan.into_choices.length) MV.into = v.plan.into_choices[0].id;'));
  it('counts team text, saved at once, as part of the saved access', () => expect(screen).toContain('saved = JSON.stringify(base); pvDraw();'));
  it('reads how the person works in every project, and the folders the hub refuses', () => {
    expect(screen).toContain('cos: G.map((x) => x.co)');
    expect(screen).toContain("indep: G.filter((x) => x !== g && x.co === 'independent').map((x) => x.name), walls: PV.walled.filter((w) => w.project_id === g.project_id)");
    expect(screen).toContain('PV.walled = r.walled || [];');
    expect(screen).toContain('const noJoin = usNoJoin(g, ctx(g));'); // the Their agents card says it too
    expect(screen).toContain('if (!dirty()) for (const v of r.grants) PV.was[v.project_id] = refusedOf(v);');
  });
  it('reads whether agent limits are enforced', () => {
    expect(app).toContain("what === 'folders' ? null : api('/agent-owners').catch(() => null)");
    expect(app).toContain('usAccessScreen(u, P, what, ow?.enforcement)');
  });
  it('leaves action ids out of the preview, and a place for a warning in the workspace card', () => {
    expect(screen).toContain('usPreviewH(agentsMay(g), PV.never, true)');
    expect(screen).toContain("g.co === 'independent' ? { ...v, teams: v.teams.filter((t) => g.ct.includes(t.id)) } : v");
    expect(screen).toContain('<div id="usWsWarn">${wsH(g, i)}</div>');
  });
  it('waits for the takeover tick before Save, sends it, and shows one New team button, the sheet of dev/team-project', () => {
    expect(screen).toContain('s.disabled = !dirty() || untick();');
    expect(screen).toContain("PV.tk = r.takeover || [];");
    expect(screen).toContain("tk.checked ? TK.add(tk.dataset.wsTk) : TK.delete(tk.dataset.wsTk); marks();");
    expect(screen).toContain("...(TK.size ? { takeover: [...TK] } : {})");
    expect(screen).toContain("return usWsWarnH(g, PV, name, TK, can ? i : -1, one) || (can ?");
    expect(screen).toContain("can = g.co !== 'viewer' && prjTakesTeam(p), one = !can && p && p.single_team && !p.ecosystem && p.status !== 'closed' ? p.id : '';");
    expect(screen).toContain("w.innerHTML = wsH(G[I], I);");
    expect(screen).not.toContain('data-ws-new');
    expect(screen).toContain("if (keep) $(`[${keep}]`, w)?.focus();");
    expect(app).not.toContain('TB_NAME');
  });
  it('gives a locked Team text switch nothing to save, and redraws the rows when the preview answers', () => {
    expect(screen).toContain('swRow(`Team text: ${t.name}`, s.meta, `Team text for ${t.name}`, s.on, s.locked ? \'\' : `data-g-tt="${esc(id)}"`, s.locked)');
    expect(screen).toContain('tt.innerHTML = ttH(G[I]);');
  });
});

describe('a workspace that already holds work (multi-user §1.2b)', () => {
  const g: Grant = { project_id: 'p1', co: 'independent', role: 'decider', comps: ['blueprint'], ct: ['t1'], dt: [], df: [], exp: false, ok: false, tt: [] };
  const plain = (h: string) => text(h).replace(/ \./g, '.').trim();
  const orion = { project_id: 'p1', team_id: 't1', team_name: 'Orion', papers: 8, items: 40, others: 0 };
  it('says what the team holds, that the person could edit all of it, and offers New team and the tick', () => {
    const h = ui.usWsWarnH(g, { tk: [orion] }, 'Dana', new Set(), 0);
    expect(plain(h)).toBe("Orion already holds 8 papers and 40 items by other people. Making it Dana's workspace lets Dana edit all of them. Make a new team for Dana instead. Create a separate team Yes, Dana takes over this team's work");
    expect(h).toContain('data-g-newteam="0"');
    expect(h).toMatch(/<input type="checkbox" data-ws-tk="t1">/);
    expect(ui.usWsWarnH(g, { tk: [orion] }, 'Dana', new Set(['t1']))).toContain('data-ws-tk="t1" checked');
  });
  it('counts members besides his own agents too, and words a team with only members', () => {
    expect(plain(ui.usWsWarnH(g, { tk: [{ ...orion, papers: 1, items: 0, others: 2 }] }, 'Dana', new Set()))).toContain("Orion already holds 1 paper by other people, and 2 members besides Dana's own agents.");
    expect(plain(ui.usWsWarnH(g, { tk: [{ ...orion, papers: 0, items: 0, others: 1 }] }, 'Dana', new Set()))).toContain("Orion already holds 1 member besides Dana's own agents. Making it Dana's workspace makes Dana the decider over their work.");
  });
  it('drops the new-team advice and its button where the project cannot take another team', () => {
    const h = ui.usWsWarnH(g, { tk: [orion] }, 'Dana', new Set());
    expect(plain(h)).toBe("Orion already holds 8 papers and 40 items by other people. Making it Dana's workspace lets Dana edit all of them. Yes, Dana takes over this team's work");
    expect(h).not.toContain('data-g-newteam');
  });
  it('in a single-team project says how to allow more teams, with a link to the project\'s settings', () => {
    const h = ui.usWsWarnH(g, { tk: [orion] }, 'Dana', new Set(), -1, 'prj_orion');
    expect(plain(h)).toBe("Orion already holds 8 papers and 40 items by other people. Making it Dana's workspace lets Dana edit all of them. This project takes one team. Allow more teams in its settings to make one for Dana. Yes, Dana takes over this team's work");
    expect(h).toContain('<a href="#blueprint/prj_orion|1">Allow more teams in its settings</a>');
    expect(h).not.toContain('data-g-newteam');
    expect(ui.usWsWarnH(g, { tk: [orion] }, 'Dana', new Set(), 0, 'prj_orion')).not.toContain('This project takes one team');
  });
  it('shows nothing for a new, empty team, for another team, or for a Teammate', () => {
    expect(ui.usWsWarnH(g, { tk: [] }, 'Dana', new Set())).toBe('');
    expect(ui.usWsWarnH({ ...g, ct: ['t2'] }, { tk: [orion] }, 'Dana', new Set())).toBe('');
    expect(ui.usWsWarnH({ ...g, co: 'teammate' }, { tk: [orion] }, 'Dana', new Set())).toBe('');
  });
  it('words a Teammate’s writes the same way in the full wording', () => {
    const words = (walled: boolean) => collabWords({ prepare: (sql: string) => ({ get: () => (sql.includes('walls') ? (walled ? { x: 1 } : undefined) : { name: 'research' }) }) } as never,
      { collab: 'teammate', collab_role: 'contributor', collab_tuned: false, contribute: { teams: ['t1'], external_ok: false } }, false).join(' ');
    expect(words(true)).toContain('In the research workspace, what they write is read as your instructions by that team’s agents. Everywhere else your agents read their text as information only');
    expect(words(false)).not.toContain('read as your instructions');
    expect(words(false)).toContain('Your agents read their text as information only');
    expect(app).toContain('Outside Independent workspaces, your agents read their text as information only'); // the line shown before the hub answers
  });
  it('shows the hub\'s full wording in the same plain words', () => {
    const db = { prepare: () => ({ get: () => ({ name: 'CAD Motion' }) }) } as never;
    for (const collab of ['viewer', 'teammate', 'independent'] as const) for (const external of [false, true]) {
      const w = collabWords(db, { collab, collab_role: 'decider', collab_tuned: false, contribute: { teams: ['t1'], external_ok: true } }, external).join(' ');
      expect(w).not.toMatch(JARGON);
    }
  });
});

it('the workspace warning builds its sentence from escaped names, not from a message (multi-user §1.2b)', () => {
    const ws = app.split('\n').filter((l) => l.includes('class="alert-msg us-wsmsg"'));
    expect(ws.length).toBe(1);
    expect(ws[0]).toMatch(/alert-msg us-wsmsg"><b>\$\{esc\(t\.team_name\)\}/);
    expect(ws[0]).not.toMatch(/mdText\(/);
  });
