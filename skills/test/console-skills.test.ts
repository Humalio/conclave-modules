/**
 * Operator console, Skills (docs/skills.md; docs/dashboard-ux.md, Skills): the library of a project, one skill's page with
 * who gets it, and the approval view that shows every file of a version in full. The helpers run as the console runs them.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

const read = (...p: string[]) => readFileSync(join(process.cwd(), ...p), 'utf8').replace(/\r\n/g, '\n');
const js = read('public', 'app.js'), css = read('src', 'skills', 'console.css'), html = read('public', 'index.html');
const mod = read('src', 'skills', 'console.js');
const line = (name: string) => { const i = js.indexOf(`\nconst ${name} = `); if (i < 0) throw new Error(`app.js has no ${name}`); return js.slice(i + 1, js.indexOf('\n', i + 1) + 1); };
const from = mod.indexOf('/* ---------- Skills (docs/skills.md'), to = mod.indexOf('  mount.registerNav(', from);
const block = mod.slice(from, to);

/* eslint-disable @typescript-eslint/no-explicit-any */
const NAMES = ['skSafe', 'skHasHidden', 'skState', 'skWho', 'skNeedsPick', 'skUse', 'skAgentUse', 'skRowMeta', 'skFrontMatter', 'skSkillMd', 'skDiff', 'skAssignBody', 'skTeamLine', 'skVersionLine', 'skPickProblem', 'skRefusal', 'skFileH', 'skWithBase', 'skOrder'];
const ctx: Record<string, unknown> = { VIEWS: {}, dt: () => '12 Nov' };
vm.createContext(ctx);
const K = vm.runInContext([...['ic', 'esc', 'cap', 'plural', 'pill'].map(line), block, `({ ${NAMES.join(', ')} })`].join('\n'), ctx) as Record<string, (...a: any[]) => any>;
// Values made inside the vm have their own prototypes; compare them as plain data.
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const ch = (code: number) => String.fromCharCode(code);

const skill = (more: Record<string, unknown> = {}) => ({ name: 'release-notes', current_version: 3, latest_draft: null, assigned: { mode: 'off', teams: 0, agents: 0 }, reach: 0, quarantined: 0, usage: null, assign_version: 4, ...more });
const some = { mode: 'some', teams: 2, agents: 1 };
const chosen = [{ scope: 'team', target_id: 'team_docs', label: 'Team Docs' }, { scope: 'team', target_id: 'team_gone', label: 'Team Old' }, { scope: 'agent', target_id: 'agent-w', label: 'Writer 3' }];

describe('the library row', () => {
  it('starts on all libraries and offers only libraries with skills as filters', async () => {
    const records = [
      skill({ id: 'sk_hub', project_id: null, name: 'hub-skill' }),
      skill({ id: 'sk_one', project_id: 'p_one', name: 'project-skill' }),
    ];
    Object.assign(ctx, {
      api: async () => ({ skills: records }),
      usProjects: async () => [{ id: 'p_one', name: 'Research' }, { id: 'p_two', name: 'Empty project' }],
      overline: () => '', row: ({ title, meta }: { title: string; meta: string }) => `<p>${title} · ${meta}</p>`,
    });
    const view = (ctx.VIEWS as { skills: (arg?: string) => Promise<{ a: string; b: string; skillCount: number }> }).skills;
    const all = await view();
    expect(all.a).toContain('All libraries (2)');
    expect(all.a).toContain('Hub library (1)');
    expect(all.a).toContain('Research (1)');
    expect(all.a).toContain('New skill');
    expect(all.b).toContain('project-skill · Research');
    expect(all.a).not.toContain('Empty project');
    const research = await view('p_one');
    expect(research.a).toContain('value="p_one" selected');
    expect(research.b).not.toContain('hub-skill');
    expect(research.skillCount).toBe(2);
    expect((await view('p_two')).b).toContain('hub-skill');
  });

  it('reads To decide while a draft waits, On when someone gets an approved version, else Off', () => {
    expect(K.skState!(skill({ latest_draft: { version: 4 }, assigned: some }))[0]).toBe('To decide');
    expect(K.skState!(skill({ assigned: some }))[0]).toBe('On');
    expect(K.skState!(skill())[0]).toBe('Off');
    expect(K.skState!(skill({ current_version: null, assigned: { mode: 'all' } }))[0]).toBe('Off');
  });
  it('lists uses this week by agent, only for agents with some', () => {
    expect(K.skAgentUse!({ week: 4, by_agent: [{ label: 'Ada', week: 3, total: 9 }, { label: 'Bo', week: 0, total: 5 }, { label: 'Cy', week: 1, total: 1 }] })).toBe('Ada: 3 uses this week · Cy: 1 use this week');
    expect(K.skAgentUse!({ week: 0, by_agent: [{ label: 'Ada', week: 0, total: 9 }] })).toBe('');
    expect(K.skAgentUse!(null)).toBe('');
  });


  it('says once, under the list, that Codex and Hermes agents cannot report skill uses', () => {
    expect(block).toContain('Codex and Hermes agents cannot report skill uses');
    expect(block.match(/cannot report skill uses/g)?.length).toBe(1);
  });
  it('asks for a pick, and keeps Approve off, when some agents are chosen but nobody is picked', () => {
    const draft = { status: 'draft' };
    expect(K.skNeedsPick!(skill({ assigned: { mode: 'some' }, assignments: [] }), draft)).toBe(true);
    expect(K.skNeedsPick!(skill({ assigned: { mode: 'some' }, assignments: chosen }), draft)).toBe(false);
    expect(K.skNeedsPick!(skill({ assigned: { mode: 'all' }, assignments: [{ scope: 'all', label: 'All teams' }] }), draft)).toBe(false);
    expect(K.skNeedsPick!(skill({ assigned: { mode: 'some' }, assignments: [] }), { status: 'approved' })).toBe(false);
  });
  it('says only what happened: the version, who gets it, how far it reaches, and uses when there were some', () => {
    expect(K.skRowMeta!(skill({ assigned: some, reach: 6, quarantined: 1 }))).toBe('v3 · 2 teams and 1 agent · reaches 6 agents · changed on a PC');
    // Nobody has it and its use is not known: the line says neither (the Off chip says the first).
    expect(K.skRowMeta!(skill({ current_version: null, latest_draft: { version: 1 } }))).toBe('v1');
    // No uses this week is not news either.
    expect(K.skRowMeta!(skill({ assigned: some, reach: 2, usage: { week: 0 } }))).toBe('v3 · 2 teams and 1 agent · reaches 2 agents');
    for (const u of [null, undefined, { week: null }, { week: 0 }]) expect(K.skUse!(u)).toBe('');
    expect(K.skWho!(skill())).toBe('');
    expect(K.skWho!(skill({ assigned: { mode: 'some' }, assignments: [] }))).toBe('');
    expect(K.skRowMeta!(skill({ assigned: { mode: 'all' }, reach: 1, usage: { week: 3 } }))).toBe('v3 · Every team in the project · reaches 1 agent · 3 uses this week');
  });
  it('names who gets it where the names are known', () => {
    expect(K.skWho!(skill({ assigned: some, assignments: chosen }))).toBe('Team Docs, Team Old, Writer 3');
    expect(K.skWho!(skill({ assigned: { mode: 'all' }, assignments: [{ scope: 'all', label: 'All teams' }] }))).toBe('Every team in the project');
  });
});

describe('who gets it', () => {
  const live = ['team_docs', 'team_support'], members = ['agent-w', 'agent-s'];
  const on = skill({ assigned: some, assignments: chosen });
  it('sends the whole choice with the version it was read at, without teams that are no longer live', () => {
    expect(plain(K.skAssignBody!(on, live, members, { team: 'team_support', on: true }))).toEqual({ mode: 'some', teams: ['team_docs', 'team_support'], agents: ['agent-w'], base_version: 4 });
    expect(plain(K.skAssignBody!(on, live, [], { team: 'team_docs', on: false }))).toEqual({ mode: 'off', base_version: 4 });
  });
  it('turns every team on or off, and a team switched off under Every team leaves the others', () => {
    expect(plain(K.skAssignBody!(on, live, members, { all: true }))).toEqual({ mode: 'all', base_version: 4 });
    const all = skill({ assigned: { mode: 'all' }, assignments: [{ scope: 'all', target_id: null }] });
    expect(plain(K.skAssignBody!(all, live, members, { team: 'team_docs', on: false }))).toEqual({ mode: 'some', teams: ['team_support'], agents: [], base_version: 4 });
    expect(plain(K.skAssignBody!(all, live, members, { all: false }))).toEqual({ mode: 'off', base_version: 4 });
  });
  it('adds and removes a single agent', () => {
    expect(plain(K.skAssignBody!(skill(), live, members, { agent: 'agent-s', on: true }))).toEqual({ mode: 'some', teams: [], agents: ['agent-s'], base_version: 4 });
    expect(plain(K.skAssignBody!(on, live, members, { agent: 'agent-w', on: false })).agents).toEqual([]);
  });
  it('puts the switch back and reads the page again after any failed save', async () => {
    for (const fail of [new Error('The hub cannot be reached.'), Object.assign(new Error('changed'), { code: 'conflict' })]) {
      const cls = new Set(['on']), read: string[] = [], said: string[] = [];
      const sw = { dataset: { skTeam: 'team_docs' }, onclick: null as null | (() => Promise<unknown>), setAttribute: () => {},
        classList: { contains: (c: string) => cls.has(c), toggle: (c: string, v: boolean) => (v ? cls.add(c) : cls.delete(c)) } };
      const page = vm.createContext({ VIEWS: {}, mount: { name: () => {} }, dt: () => '12 Nov', row: () => '', kd: () => '', moreBtn: () => '', usProjects: async () => [],
        $: () => null, $$: (sel: string) => (sel === '#dB [data-sk-team]' ? [sw] : []), toast: (m: string) => said.push(m), openD: async (...a: unknown[]) => { read.push(a.join(' ')); },
        api: async (p: string, method?: string) => { if (method === 'PUT') throw fail; return p === '/skills/s1' ? skill({ id: 's1', project_id: 'p', versions: [], assigned: some, assignments: chosen }) : { files: [] }; } }) as { VIEWS: Record<string, (id: string) => Promise<{ after(): void }>> };
      vm.runInContext([...['ic', 'esc', 'cap', 'plural', 'pill', 'run', 'switchBtn', 'flipSwitch'].map(line), block].join('\n'), page);
      (await page.VIEWS.skill!('s1')).after();
      await sw.onclick!();
      expect(cls.has('on')).toBe(true);
      expect(read).toEqual(['skill s1 true']);
      expect(said.at(-1)).toBe(fail.message === 'changed' ? 'Someone changed who gets it meanwhile. Here it is now' : fail.message);
    }
  });
  it('names the agents that get no copy, with the reason said once', async () => {
    const why = 'Gets the skill notes from the project Docs instead: when two projects have a skill of the same name, the older one wins.';
    const left_out = [{ id: 'a1', label: 'Writer 3', reason: why }, { id: 'a2', label: '<Writer 4>', reason: why }];
    const page = vm.createContext({ VIEWS: {}, mount: { name: () => {} }, dt: () => '12 Nov', row: () => '', kd: () => '', moreBtn: () => '', usProjects: async () => [],
      api: async (p: string) => (p === '/skills/s1' ? skill({ id: 's1', project_id: 'p', versions: [], left_out }) : { files: [] }) }) as { VIEWS: Record<string, (id: string) => Promise<{ b: string }>> };
    vm.runInContext([...['ic', 'esc', 'cap', 'plural', 'pill', 'switchBtn'].map(line), block].join('\n'), page);
    expect((await page.VIEWS.skill!('s1')).b).toContain(`<p class="meta">No copy for Writer 3, &lt;Writer 4&gt;. ${why}</p>`);
  });
  it('counts a team by its PCs, with those that changed it or could not install it', () => {
    const pc = (a: string) => ({ a: 'pc1', b: 'pc2', c: 'pc3' } as Record<string, string>)[a];
    const installs = [{ agent_id: 'a', machine_id: 'pc1', state: 'installed' }, { agent_id: 'b', machine_id: 'pc2', state: 'quarantined' }, { agent_id: 'c', machine_id: 'pc3', state: 'refused' }];
    expect(K.skTeamLine!({ agent_ids: ['a', 'b', 'c'] }, installs, pc)).toBe('Installed on 1 of 3 PCs · changed on 1 PC · not installed on 1 PC');
    expect(K.skTeamLine!({ agent_ids: ['z'] }, installs, pc)).toBe(''); // no PC yet: nothing to say
  });
});

describe('versions', () => {
  it('says who made or suggested each one and who approved it', () => {
    const at = { created_at: 1, approved_at: 2, status: 'approved' };
    expect(K.skVersionLine!({ ...at, origin: 'suggestion', suggested_by: { label: 'Reviewer 12' } })).toBe('Suggested by Reviewer 12 · approved by the operator · 12 Nov');
    expect(K.skVersionLine!({ ...at, origin: 'upload', created_by: { kind: 'operator', id: 'u1' } })).toBe('Uploaded by the operator · approved by the operator · 12 Nov');
    expect(K.skVersionLine!({ created_at: 1, status: 'draft', origin: 'console', created_by: { kind: 'agent', id: 'a' } }, () => 'Writer 3')).toBe('Written by Writer 3 · waits for approval · 12 Nov');
    expect(K.skVersionLine!({ created_at: 1, status: 'discarded', origin: 'suggestion' })).toBe('Suggested by an agent · rejected · 12 Nov');
  });
});

describe('new skills and refusals', () => {
  it('writes SKILL.md with the description as a block, so what was typed is what is stored', () => {
    const md = K.skSkillMd!('release-notes', 'When: a release\nis cut', '1. Read.\n');
    expect(md).toBe('---\nname: release-notes\ndescription: >-\n  When: a release is cut\n---\n\n1. Read.\n');
    expect(K.skFrontMatter!(md).name).toBe('release-notes');
    const typed = 'Use when: the user says "deploy" or "Ship it" # not C:\\temp, [draft]: yes';
    expect(K.skSkillMd!('release-notes', typed, 'x')).toContain(`\ndescription: >-\n  ${typed}\n---\n`);
  });
  it('says what is wrong with a picked folder before reading it', () => {
    const f = (path: string, size = 10) => ({ name: path.split('/').pop(), webkitRelativePath: `top/${path}`, size });
    expect(K.skPickProblem!([f('SKILL.md'), f('scripts/a.sh')])).toBe('');
    expect(K.skPickProblem!([f('notes.md')])).toBe('The folder needs a SKILL.md at its top.');
    expect(K.skPickProblem!([f('SKILL.md'), f('big.txt', 2 << 20)])).toBe('Each file is at most 1 MB; big.txt is 2.0 MB.');
    expect(K.skPickProblem!(Array.from({ length: 65 }, (_, i) => f(`f${i}.md`)))).toBe('A skill holds at most 64 files; this folder has 65.');
    expect(K.skPickProblem!([])).toBe('The folder is empty.');
  });
  it('shows every problem the hub listed, a single one once', () => {
    expect(K.skRefusal!({ message: 'tool.exe is not an allowed file type.', problems: ['tool.exe is not an allowed file type.'] })).toBe('tool.exe is not an allowed file type.');
    expect(K.skRefusal!({ message: 'The package was refused: 2 problems.', problems: ['A.', 'B.'] })).toBe('The package was refused: 2 problems. · A. · B.');
  });
});

describe('the approval view', () => {
  const base = (gone: boolean) => `/api/skills/s/versions/${gone ? 1 : 2}`;
  const before = { files: [{ path: 'SKILL.md', size: 4, text: 'a\r\nb\r\n' }, { path: 'old.txt', size: 3, text: 'old' }] };
  const after = { files: [{ path: 'SKILL.md', size: 4, text: 'a\nc\n', change: 'changed' }, { path: 'scripts/run.sh', size: 2, text: 'ls', change: 'added' }], removed: ['old.txt'] };
  const files = () => K.skOrder!(K.skWithBase!(after, before)) as { path: string; change: string }[];

  it('puts SKILL.md first, then scripts, and keeps removed files in the list', () => {
    expect(plain(files().map((f) => [f.path, f.change]))).toEqual([['SKILL.md', 'changed'], ['scripts/run.sh', 'added'], ['old.txt', 'removed']]);
  });
  it('keeps the whole file in a diff and ignores line endings', () => {
    expect(plain(K.skDiff!('a\nb\nc', 'a\nx\nc'))).toEqual([[' ', 'a'], ['-', 'b'], ['+', 'x'], [' ', 'c']]);
    const h = K.skFileH!(files()[0], true, base) as string;
    expect(h).toContain('<div class="">  a</div><div class="d">- b</div><div class="a">+ c</div></pre>');
    expect(h).toContain('+1 −1');
  });
  it('marks scripts, shows a removed file only among the changes, and shows full files without marks', () => {
    const [, script, gone] = files();
    expect(K.skFileH!(script, true, base)).toContain('>Script</span>');
    expect(K.skFileH!(gone, true, base)).toContain('<div class="d">- old</div>');
    expect(K.skFileH!(gone, false, base)).toBe('');
    expect(K.skFileH!(script, false, base)).toContain('<pre class="sk-pre">ls</pre>');
  });
  it('shows file text and names as inert text, with characters that do not show written out', () => {
    const text = `<img src=x onerror=alert(1)> ${ch(0x202e)}gnp.exe${ch(0x200b)}`;
    const h = K.skFileH!({ path: 'a"<b>.md', size: 1, text }, false, base) as string;
    expect(h).not.toContain('<img src=x');
    expect(h).not.toContain('<b>.md');
    expect(h).toContain('<span class="sk-hid">U+202E</span>');
    expect(h).toContain('<span class="sk-hid">U+200B</span>');
    expect(h).toContain('characters that do not show');
    expect(K.skHasHidden!(`${ch(0xfeff)}plain\r\ntext`)).toBe(false);
  });
  it('writes out every character that does not show, tag characters included', () => {
    // Tag characters can spell a sentence a model reads; the others are marks, selectors, fillers and C1 controls.
    for (const c of [0xe0001, 0xe0048, 0xe007f, 0xe0100, 0xfe00, 0x061c, 0x115f, 0x3164, 0xffa0, 0x180e, 0x034f, 0x206a, 0x206f, 0x0080, 0x009f, 0x0000, 0x00ad, 0x200d, 0x2028, 0x2066]) {
      const t = `a${String.fromCodePoint(c)}b`, code = c.toString(16).toUpperCase().padStart(4, '0');
      expect(K.skSafe!(t), code).toBe(`a<span class="sk-hid">U+${code}</span>b`);
      expect(K.skHasHidden!(t), code).toBe(true);
    }
    expect(K.skHasHidden!(`é ü ✔${ch(0xfe0f)} 🚀\tok\r\nfine${ch(0xa0)}text`)).toBe(false);
    expect(K.skHasHidden!(`✔${ch(0xfe0f)}${ch(0xfe0f)}`)).toBe(true); // a second selector is not part of the emoji
    expect(K.skHasHidden!(`a${ch(0xfe0f)}`)).toBe(true);
  });
  it('shows an image from the version that holds it', () => {
    expect(K.skFileH!({ path: 'a b.png', size: 9, text: null, change: 'removed' }, true, base)).toContain('src="/api/skills/s/versions/1/file?path=a%20b.png"');
    expect(K.skFileH!({ path: 'logo.png', size: 9, text: null, change: 'same' }, true, base)).toContain('src="/api/skills/s/versions/2/file?path=logo.png"');
  });
  it('approves the package that was on screen, and reads it again if it changed', () => {
    expect(block).toContain('hash = F.package_hash');
    expect(block).toMatch(/versions\/\$\{n\}\/approve`, \{ package_hash: hash \}/);
    expect(block).toMatch(/e\.code !== 'conflict'/);
  });
});

describe('where Skills sits in the console', () => {
  it('is a Work tab before Usage, on desktop and on phones, with its icon', () => {
    // The console has no Directives tab: Skills is a nav item placed before Usage.
    expect(mod).toContain("id: 'skills', label: 'Skills', icon: 'book', area: 'agents', before: 'usage'");
    expect(html).toContain('<symbol id="i-book"');
  });
  it('has links for the library, a skill and a version, and a Needs you row for a changed copy', () => {
    expect(mod).toContain("registerScreen('skillv'");
    expect(mod).toContain("skill_quarantine: ['Skill changed on a PC', 'warn']");
    expect(mod).toContain("registerRecordLink('skill', (record) => record.version ? ['skillv'");
  });
  it('opens an agent\'s suggestion from its Needs you row, with the same file view and an answer that needs a reason', () => {
    expect(mod).toContain("skill_suggestion: ['Skill suggestion', 'book']");
    expect(mod).toContain("registerRecordLink('skill_suggestion', (record) => ['sksug', record.id]");
    const view = block.slice(block.indexOf('VIEWS.sksug = '));
    expect(view).toContain('skOrder(skWithBase(s, s.base))');
    expect(view).toContain("{ decision: 'accept' }");
    expect(view).toContain("fbArea('sksWhy', 'Why (the agent is told this)'");
    expect(view).toContain('Accept as a draft');
    expect(view).not.toContain('/approve');
  });
  it('lets rows grow with their text and keeps the approval buttons in reach on phones', () => {
    expect(css).toContain('.sk-row.lrow,.sk-col .lrow{height:auto;min-height:56px}');
    expect(css).toMatch(/\.sk-foot\{[^}]*position:sticky/);
    expect(css).toContain('.sk-foot{bottom:calc(var(--h-nav) + env(safe-area-inset-bottom))}');
  });
  it('is described in the docs', () => {
    expect(read('..', 'docs', 'design-guidelines.md')).toContain('| Skills screens |');
    expect(read('..', 'docs', 'skills.md')).toContain('# Skills');
  });
});
