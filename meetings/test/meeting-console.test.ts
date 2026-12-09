import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BROWSER, drawn } from './moduleTestApi.js';

const source = readFileSync(new URL('../src/meetings/console.js', import.meta.url), 'utf8');
const install = new Function(source.replace('export default function install', 'function install') + '\nreturn install;')();
const css = readFileSync(new URL('../src/meetings/console.css', import.meta.url), 'utf8');
const longTitle = 'Rethinking how the method decides whether the assembly can move when contact geometry is uncertain';
const defaults = {
  meeting: { meeting_at: Date.UTC(2026, 10, 30), lookback_days: 30 },
  people: [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }],
  coordinator: { id: 'lead' }, items: [], connections: [], steps: [],
};
const network = {
  meeting: { meeting_at: defaults.meeting.meeting_at, focus: longTitle },
  items: [
    { id: 'anchor', title: longTitle, kind: 'finding', key: 'F-1', owner_id: 'one' },
    ...['Geometry', 'Solver', 'Validation', 'Tolerance', 'Meshing'].map((title, at) =>
      ({ id: 'source-' + at, title, kind: 'line', key: 'L-' + at, owner_id: 'two' })),
    { id: 'receipt', title: 'Independent benchmark', kind: 'paper', key: 'P-1', owner_id: null },
  ],
  connections: ['complement', 'overlap', 'tension', 'overlap', 'overlap'].map((relation, at) => ({
    id: 'pair-' + at, item_a: 'anchor', item_b: 'source-' + at, state: 'suggested', relation,
    direction: relation === 'complement' ? 'b_to_a' : undefined,
    sentence: at===1?'A solver offers another way to test the finding.':'A shared motion-analysis question.',
    comparison: {
      difference: 'Assembly vs. contact', impact: 'Fewer unknowns', tradeoff: 'Cost is unknown',
      trial: 'Try one case', success: 'Match a known result',
      source_a_method: 'Enumerates candidate motions', source_b_method: 'Checks collision constraints', references: ['receipt'],
      source_a_strength: 'Covers the full search space', source_a_limit: 'Scales poorly', source_a_maturity: 'Early prototype',
      source_b_strength: 'Fast collision checks', source_b_limit: 'Assumes rigid contacts', source_b_maturity: 'Benchmarked implementation',
      decision: 'Run a benchmark before choosing a solver.',
    },
  })),
};

async function render(overrides = {}) {
  const result = { ...defaults, ...overrides };
  let view: (arg: string) => Promise<{b: string}>;
  const display = (s: string) => s;
  install({
    api: async () => result,
    components: {
      esc: display, overline: display, plural: (n: number, s: string) => n + ' ' + s + 's', ic: () => '',
      routeOf: () => '#fixture', row: ({ title }: { title: string }) => title, none: (_: string, text: string) => text,
    },
    me: () => ({ role: 'admin' }),
    addProjectMenuItem() {},
    addProjectOverviewLine() {},
    registerScreen(_name: string, callback: typeof view) { view = callback; },
  });
  return (await view!('project|meeting')).b;
}

describe('Meeting brief console', () => {
  it('contributes meeting actions to Briefings when available', async () => {
    let projectMenu!: (context: { project: { id: string; ecosystem?: boolean } }) => Promise<unknown[]>;
    install({
      api: async () => ({ meetings: [{ meeting_at: 0, status: 'held' }] }), components: {}, me: () => ({ role: 'admin' }),
      addProjectMenuItem(callback: typeof projectMenu) { projectMenu = callback; },
      addProjectOverviewLine() {}, registerScreen() {},
    });
    expect(await projectMenu({ project: { id: 'project' } })).toMatchObject([
      { label: 'New meeting', group: 'briefings' }, { label: 'Meeting schedule', group: 'briefings', section: 'read' },
    ]);
    expect(await projectMenu({ project: { id: 'portfolio', ecosystem: true } })).toEqual([]);
  });

  it('shows the team page card only when the project has a meeting, asking for one', async () => {
    const card = async (meetings: unknown[] | null) => {
      let line!: (context: { project: { id: string; ecosystem?: boolean } }) => Promise<unknown>;
      const asked: string[] = [];
      install({
        api: async (url: string) => { asked.push(url); if (!meetings) throw new Error('forbidden'); return { meetings }; },
        components: { routeOf: () => '#schedule' }, me: () => ({ role: 'admin' }),
        addProjectMenuItem() {}, addProjectOverviewLine(callback: typeof line) { line = callback; }, registerScreen() {},
      });
      return { line: await line({ project: { id: 'project' } }), asked, portfolio: await line({ project: { id: 'portfolio', ecosystem: true } }) };
    };
    const empty = await card([]);
    expect(empty.line).toBeNull();
    expect(empty.asked).toEqual(['/projects/project/meeting-brief?limit=1']);
    expect((await card([{ meeting_at: 0, status: 'held', people: [] }])).line)
      .toEqual({ label: 'Meeting schedule', detail: 'Upcoming and past meetings', href: '#schedule' });
    expect((await card(null)).line).toBeNull();
    expect(empty.portfolio).toBeNull();
  });

  it('leaves out an empty schedule section, and shows one line when there are no meetings', async () => {
    const schedule = async (meetings: unknown[]) => {
      const views: Record<string, (arg: string) => Promise<{ t: string; a: string; b: string }>> = {};
      install({
        api: async () => ({ meetings }), me: () => ({ role: 'admin' }), addProjectMenuItem() {}, addProjectOverviewLine() {},
        components: {
          esc: String, ic: () => '', dt: (at: number) => 'at ' + at, routeOf: () => '#fixture',
          overline: (label: string) => `<h3>${label}</h3>`, row: ({ title }: { title: string }) => `<a>${title}</a>`,
          none: (icon: string, text: string) => `<div class="empty">${icon}:${text}</div>`,
        },
        registerScreen(name: string, render: (arg: string) => Promise<{ t: string; a: string; b: string }>) { views[name] = render; },
      });
      return views['meeting-list']('project');
    };
    const later = Date.now() + 86_400_000, earlier = Date.now() - 86_400_000;
    const empty = await schedule([]);
    expect(empty.b).toBe('<div class="empty">clock:No meetings yet</div>');
    expect(empty.a).toContain('New meeting');
    const pastOnly = await schedule([{ id: 'm1', meeting_at: earlier, status: 'held', people: ['One'] }]);
    expect(pastOnly.b).toContain('<h3>Past</h3>');
    expect(pastOnly.b).not.toContain('Upcoming');
    expect(pastOnly.b).not.toContain('class="empty"');
    expect(pastOnly.b).toContain('Manage past meetings');
    const upcomingOnly = await schedule([{ id: 'm2', meeting_at: later, status: 'planned', people: ['Two'] }]);
    expect(upcomingOnly.b).toContain('<h3>Upcoming</h3>');
    expect(upcomingOnly.b).not.toContain('Past');
    const both = await schedule([{ id: 'm1', meeting_at: earlier, status: 'held', people: [] }, { id: 'm2', meeting_at: later, status: 'planned', people: [] }]);
    expect(both.b.indexOf('<h3>Upcoming</h3>')).toBeLessThan(both.b.indexOf('<h3>Past</h3>'));
  });

  it('draws each scheduled meeting as one list item that opens the meeting, named by its focus when it has one', async () => {
    let view!: (arg: string) => Promise<{ b: string }>;
    install({
      api: async () => ({ meetings: [
        { id: 'm1', meeting_at: 1000, status: 'held', focus: 'Which part can we test together?', people: ['One', 'Two'] },
        { id: 'm2', meeting_at: 500, status: 'held', focus: null, people: ['One', 'Two'] },
      ] }),
      me: () => ({ role: 'member' }), addProjectMenuItem() {}, addProjectOverviewLine() {},
      components: {
        esc: String, ic: () => '', dt: (at: number) => 'at ' + at, routeOf: (_: string, id: string) => '#' + id, overline: (label: string) => `<h3>${label}</h3>`,
        row: ({ title, meta, href, cls }: Record<string, string>) => `<a class="lrow ${cls}" href="${href}">${title}|${meta}</a>`, none: () => '',
      },
      registerScreen(name: string, render: typeof view) { if (name === 'meeting-list') view = render; },
    });
    const html = (await view('project')).b;
    expect(html).toContain('<ul class="meeting-rows" aria-label="Past meetings"><li><a class="lrow meeting-row"');
    expect(html).toContain('>Which part can we test together?|at 1000 · One, Two</a></li>');
    expect(html).toContain('>at 500|One, Two</a></li></ul>');
    expect(html.match(/<li>/g)).toHaveLength(2);
    // A divider between rows (none after the last) and a surface on hover and keyboard focus, as list rows in the design guidelines.
    expect(css).toContain('.meeting-rows{margin:0;padding:0;list-style:none;border:1px solid var(--line);border-radius:var(--r-md);overflow:hidden}');
    expect(css).toContain('.meeting-rows>li+li{border-top:1px solid var(--line)}');
    expect(css).toContain('.meeting-row:hover,.meeting-row:focus-visible{background:var(--panel-2)}');
  });

  it('opens Past meetings as a list sheet: one row per meeting, a quiet delete inside it, the whole row opens it', async () => {
    let view!: (arg: string) => Promise<{ b: string; after(): void }>;
    const sheets: Record<string, unknown>[] = [], manage: { onclick?: (e: unknown) => void } = {};
    install({
      api: async () => ({ meetings: [
        { id: 'm1', meeting_at: 1000, status: 'held', focus: null, people: ['One', 'Two'] },
        { id: 'm2', meeting_at: 500, status: 'held', focus: null, people: [] },
      ] }),
      me: () => ({ role: 'admin' }), addProjectMenuItem() {}, addProjectOverviewLine() {},
      components: {
        esc: String, ic: (name: string) => '<i>' + name + '</i>', dt: (at: number) => 'at ' + at, routeOf: (_: string, id: string) => '#' + id,
        overline: (label: string) => `<h3>${label}</h3>`, none: () => '', run: (fn: () => unknown) => fn(),
        $: (selector: string) => (selector === '#meetingManagePast' ? manage : null),
        row: ({ title, meta, cls, attrs }: Record<string, any>) => `<button class="lrow ${cls}" data-open-meeting="${attrs?.['data-open-meeting'] ?? ''}">${title}|${meta}</button>`,
        openSheet: (options: Record<string, unknown>) => { sheets.push(options); return { addEventListener() {} }; },
      },
      registerScreen(name: string, render: typeof view) { if (name === 'meeting-list') view = render; },
    });
    (await view('project')).after();
    manage.onclick!({ currentTarget: {} });
    const sheet = sheets[0]!, html = String(sheet.html);
    // No anchor: a list sheet opens centred on a desktop and as a bottom sheet on a phone, not as the 360 px form popover.
    expect(sheet.anchor).toBeUndefined();
    expect(html).not.toContain('sheet-form');
    expect(html.startsWith('<ul class="meeting-rows meeting-past-list" aria-label="Past meetings">')).toBe(true);
    expect(html.match(/<li class="meeting-past-row" data-open-meeting="m[12]">/g)).toHaveLength(2);
    // Date, people, then the quiet delete and the chevron, inside the one row.
    const first = html.slice(html.indexOf('<li'), html.indexOf('</li>') + 5);
    expect(first.indexOf('|One, Two</button>')).toBeLessThan(first.indexOf('class="ibtn meeting-del"'));
    expect(first.indexOf('class="ibtn meeting-del"')).toBeLessThan(first.indexOf('<i>chev</i>'));
    expect(first).toContain('aria-label="Delete meeting · ');
    expect(first).not.toMatch(/btn sm ic bad/);
    // A meeting with nobody listed has no trailing dot in its delete label.
    expect(html).toMatch(/aria-label="Delete meeting · [^"·]+" title="Delete meeting"/);
    expect(css).toContain('.meeting-past-row:hover,.meeting-past-row:focus-within{background:var(--panel-2)}');
    expect(css).toContain('.meeting-del{color:var(--muted)}');
    expect(css).toContain('.meeting-del:hover,.meeting-del:focus-visible{color:var(--bad-t);background:var(--bad-soft)}');
  });

  it('shows the original request and its delivery failure without an empty chat panel', async () => {
    const html = await render({coordinator:{label:'Lead'},preparation:'chat_in_use',
      operator_brief:'Compare real cases.',preparation_prompt:'Read the records.\nUse plain language.'});
    expect(html).toContain('Compare real cases.');
    expect(html).toContain('Prompt for the coordinator');
    expect(html).toContain('Read the records.\nUse plain language.');
    expect(html).toContain('Lead did not start the brief because their chat was in use.');
    expect(html).toContain('Send request again');
    expect(html).not.toContain('<summary>Chat</summary>');
    expect(html).not.toMatch(/data-meeting-present|data-meeting-compare/);
  });

  it('offers to open a newly prepared brief without redrawing the current board', async () => {
    const root = {isConnected:true};
    const status = {textContent:''};
    const open = {hidden:true,onclick:()=>{}};
    const request = {hidden:false,disabled:false,onclick:async()=>{}};
    const nodes = {'[data-meeting-board]':root, '[data-meeting-prepare-status]':status,
      '[data-meeting-open-brief]':open, '[data-meeting-request]':request};
    let poll!:()=>void, redraws=0, reads=0;
    let view!:(arg:string)=>Promise<{after:()=>void}>;
    const installForPoll = new Function('setInterval','clearInterval','document',
      source.replace('export default function install','function install')+'\nreturn install;')(
        (fn:()=>void)=>{poll=fn;return 1;},()=>{},{hidden:false});
    installForPoll({
      api:async(url:string)=>{
        if (reads++===0) return defaults;
        expect(url).toMatch(/\/prepare$/);
        return {brief_ready:true};
      },
      components:{$:(selector:keyof typeof nodes)=>nodes[selector],$$:()=>[],esc:String},
      me:()=>({role:'admin'}), redraw:()=>{redraws++;}, addProjectMenuItem(){}, addProjectOverviewLine(){},
      registerScreen(_:string,render:typeof view){view=render;},
    });
    (await view('project|meeting')).after();
    poll();
    await Promise.resolve();
    expect(redraws).toBe(0);
    expect(status.textContent).toBe('The brief is ready.');
    expect(open.hidden).toBe(false);
    expect(request.hidden).toBe(true);
    open.onclick();
    expect(redraws).toBe(1);
  });

  it('keeps text typed during a send and retries the same message ID after a failed response', async () => {
    let view!:(arg:string)=>Promise<{after:()=>void}>;
    let sending!:Promise<unknown>, finish!:()=>void;
    const submit={disabled:false}, input={value:'First draft'};
    const form={elements:{meetingText:input},querySelector:()=>submit,onsubmit:(_:unknown)=>{}};
    const payloads:{text:string;client_id:string}[]=[];
    const nodes={'[data-meeting-board]':{isConnected:true}, '[data-meeting-chat]':{innerHTML:''},
      '.meeting-chat-panel':{addEventListener(){}}, '[data-meeting-reload]':{}, '[data-meeting-message]':form};
    const installForChat = new Function('setInterval',
      source.replace('export default function install','function install')+'\nreturn install;')(()=>1);
    installForChat({
      api:async(url:string,method:string,payload:{text:string;client_id:string})=>{
        if(method==='POST'){
          payloads.push(payload);
          if(payloads.length===1) await new Promise<void>((resolve)=>{finish=resolve;});
          if(payloads.length===2) throw new Error('Response lost');
          return {};
        }
        if(url.includes('/chat?')) return {messages:[]};
        return {...defaults,research_brief:{programmes:[],chain:[],tests:[]}};
      },
      components:{$:(selector:keyof typeof nodes)=>nodes[selector],$$:()=>[],esc:String,ic:()=>'',none:()=>'',run:(fn:()=>Promise<unknown>)=>{sending=fn();}},
      me:()=>({role:'admin'}), addProjectMenuItem(){}, addProjectOverviewLine(){},
      registerScreen(_:string,render:typeof view){view=render;},
    });
    (await view('project|meeting')).after();
    const send=()=>form.onsubmit({preventDefault(){},currentTarget:form});
    send();
    input.value='Second draft';
    finish();
    await sending;
    expect(input.value).toBe('Second draft');
    send();
    await expect(sending).rejects.toThrow('Response lost');
    expect(input.value).toBe('Second draft');
    send();
    await sending;
    expect(payloads[2]).toEqual(payloads[1]);
    expect(input.value).toBe('');
  });

  it('prefills the prompt in the creation sheet and submits edits verbatim', async () => {
    let menu!: (context:{project:{id:string}})=>Promise<{fn:(anchor?:unknown)=>Promise<void>}[]>;
    let form!: {fields:string;onGo:(sheet:unknown)=>Promise<unknown>};
    let sent: unknown;
    const edited='Use the shared test.\n\nKeep both sides editable.  ';
    const inputs:Record<string,unknown>={
      '[name="meetingAt"]':{value:'2026-11-30T13:00',reportValidity:()=>true},
      '[name="meetingBrief"]':{value:' Check one real case. '},
      '[name="meetingCoordinator"]':{value:'lead'},
      '#meetingPrompt':{value:edited},
      '#fbGo':{disabled:false},
      '[data-meeting-reset-prompt]':{},
    };
    install({
      api:async (url:string,_method?:string,payload?:unknown)=>{
        if (url.endsWith('/options')) return {people:defaults.people,organizer:'one',coordinator:{id:'lead'},coordinators:[{id:'lead',label:'Lead'}],
          brief_limit:4000,prompt_limit:8000,preparation_prompt:'Read both records.'};
        if (payload) {sent=payload;return {id:'created'};}
        return {meetings:[]};
      },
      me:()=>({role:'admin'}), open(){}, addProjectOverviewLine(){}, registerScreen(){},
      addProjectMenuItem(callback:typeof menu){menu=callback;},
      components:{$:(name:string)=>inputs[name],$$:()=>[{value:'one'},{value:'two'}],esc:String,run:(fn:()=>unknown)=>fn(),
        closeSheet(){},fbSheet(options:typeof form){form=options;return {};}},
    });
    await (await menu({project:{id:'project'}}))[0].fn();
    expect(form.fields).toContain('Brief for the coordinator');
    expect(form.fields).toContain('Read both records.');
    await form.onGo({});
    expect(sent).toMatchObject({preparation_prompt:edited,operator_brief:'Check one real case.',coordinator:'lead'});
  });

  it('shows four full comparison summaries before opening their source records', async () => {
    const html = await render(network);
    expect(html.match(/data-meeting-edge="/g)).toHaveLength(4);
    expect(html).toContain('A solver offers another way to test the finding.');
    expect(html).not.toContain('title="'+longTitle+'"');
    expect(html).toContain('4 of 5');
    expect(html).toContain('data-meeting-present');
    expect(html).not.toContain('Independent benchmark');
    expect(html).not.toContain('Meshing');
  });

  it('puts the published brief and its sources on the board', async () => {
    const research_brief = {
      programmes: defaults.people.map((person)=>({participant:person.id, stage:'One case checked.', objection:'Try a second case.', references:[],
        lines:[{title:'Contact check',stage:'shown',bet:'Use the two faces.',payoff:'Check a move early.',prior:'Clearance checks exist.',
          addition:'Check both tolerance extremes.',evidence:'Agreed on 2 of 3 moves.',objection:'Measure it directly.',
          falsifier:'One blocked move passes.',overlap:'Use the same faces.',references:['receipt']}]})),
      chain:[{title:'CAD to test',kind:'waiting',explanation:'The original face is needed.',references:['receipt']}],
      tests:['Try the verified stop.'],
    };
    const html = await render({...network,research_brief});
    expect(html.indexOf('One case checked.')).toBeLessThan(html.indexOf('aria-label="Work comparison"'));
    expect(html).toContain('Agreed on 2 of 3 moves.');
    expect(html).toContain('<summary>Sources</summary>');
    expect(html).toContain('Independent benchmark');
    expect(html).toContain('Try the verified stop.');
  });

  it.skipIf(!BROWSER)('traces an edge through its three branches and returns focus on phones and desktops in both themes', async () => {
    const script = `<script>
      ${source.replace('export default function install', 'function install')}
      install({
        api: async (path) => path.includes('/chat?') ? {messages: []} : ${JSON.stringify({ ...defaults, ...network })},
        components: {
          $: (s, root=document) => root.querySelector(s), $$: (s, root=document) => [...root.querySelectorAll(s)],
          esc: (s) => s, overline:(s)=>s, ic:()=>'', routeOf:()=> '#fixture', none:(_, text)=>text, run:(fn)=>fn(),
        },
        me:()=>({role:'admin'}), addProjectMenuItem(){}, addProjectOverviewLine(){},
        registerScreen: async (_, view) => {
          const screen = await view('project|meeting');
          document.querySelector('#fixture').innerHTML=screen.b;
          screen.after();
        },
      });
    </script>`;
    const views = await drawn('<style>'+css+'</style><div id="fixture"></div>'+script,[390,1440],`(doc, win) => {
      doc.querySelector('[data-meeting-edge="1"]').focus();
      const preview = doc.querySelector('[data-meeting-edge="1"]').textContent.includes('A solver offers');
      const edge = doc.querySelector('[data-meeting-edge="0"]');
      edge.focus();
      edge.click();
      const trace = doc.querySelector('.meeting-trace');
      const detail = () => trace.querySelector('.meeting-branch-detail:not([hidden])').textContent;
      const focusMoved = doc.activeElement === trace.querySelector('h4');
      const evidence = detail().includes('Fewer unknowns') && detail().includes('Independent benchmark');
      const evidenceBySource = [...trace.querySelectorAll('[data-meeting-source-evidence]')].map((source)=>
        [...source.querySelectorAll('dd')].map((answer)=>answer.textContent).join(' | '));
      trace.querySelector('[data-meeting-branch="critique"]').click();
      const critique = detail().includes('Cost is unknown') && [...trace.querySelectorAll('[data-meeting-source-evidence]')].every((node)=>node.hidden);
      const reviewShown = trace.querySelector('.meeting-review').tagName === 'SECTION' && !!trace.querySelector('.meeting-review [data-meeting-pair$="|dismiss"]').offsetParent;
      const test = trace.querySelector('[data-meeting-branch="test"]');
      test.focus();
      test.click();
      const jointTest = detail().includes('Match a known result');
      const decision = trace.querySelector('.meeting-branch-detail:not([hidden]) dd').textContent;
      const traceFits = doc.documentElement.scrollWidth <= win.innerWidth;
      test.dispatchEvent(new win.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
      const focusReturned=doc.activeElement === doc.querySelector('[data-meeting-edge="0"]');
      const fits = traceFits && doc.documentElement.scrollWidth <= win.innerWidth;
      doc.querySelector('[data-meeting-network-page="1"]').click();
      const next = doc.querySelectorAll('[data-meeting-edge]').length===1;
      return {fits,preview,evidence,evidenceBySource,critique,jointTest,decision,focusMoved,focusReturned,next,reviewShown};
    }`);
    expect(views).toHaveLength(4);
    for (const view of views) expect(view).toMatchObject({
      fits:true, preview:true, evidence:true,
      evidenceBySource:[
        'Enumerates candidate motions | Covers the full search space | Scales poorly | Early prototype',
        'Checks collision constraints | Fast collision checks | Assumes rigid contacts | Benchmarked implementation',
      ],
      critique:true, jointTest:true, decision:'Run a benchmark before choosing a solver.',
      focusMoved:true, focusReturned:true, next:true, reviewShown:true,
    });
  },75_000);
});

describe('Meeting schedule spacing', () => {
  it('keeps the stack gap between the Past list and Manage past meetings', () => {
    expect(css).toContain('#meetingManagePast{margin-top:var(--s3)}');
  });
});
