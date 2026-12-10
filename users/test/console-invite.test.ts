/**
 * Inviting someone to a project in the Users console:
 * what the sheet offers for each choice, the request it sends, the Welcome card with the password shown once, the People
 * card's states and Withdraw, and the places that open the sheet. The hub side is in project-invite.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
// @ts-expect-error plain JS module served to the browser, no type declarations
import { inviteUsername, inviteNoWorkspace, inviteForm, inviteBody, inviteWelcomeText, inviteItemH, projectInvites } from '../src/users/console.js';

const read = (f: string) => readFileSync(join(process.cwd(), 'public', f), 'utf8');
const APP = read('app.js');
const USERS = readFileSync(join(process.cwd(), 'src', 'users', 'console.js'), 'utf8');
/** One of the one-line helpers the invite controls take: a console building block from app.js, or a date field helper of the Users module. */
const line = (name: string) => { const m = (APP + '\n' + USERS).match(new RegExp(`^const ${name} = .*$`, 'm')); if (!m) throw new Error(`no ${name} in app.js or the Users console`); return m[0]!; };
const helpers = new Function(`${['ic', 'esc', 'none', 'codeBox', 'selField', 'kd', 'switchBtn', 'flipSwitch', 'muDay', 'muEnd'].map(line).join('\n')}
  return { ic, esc, none, codeBox, selField, kd, switchBtn, flipSwitch, muDay, muEnd };`)() as Record<string, (...a: any[]) => any>;
const ui0 = { ...helpers, planDate: (t: number) => `day ${new Date(t).getUTCDate()}` };

const team = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, name, status: 'active', roles: ['worker', 'reviewer', 'stakeholder'], default_role: 'worker', ...extra });
const options = (extra: Record<string, unknown> = {}) => ({
  project: { id: 'prj_1', key: 'ATL', name: 'Atlas', status: 'active' }, hub_url: 'https://hub.test', no_workspace: null,
  teams: [team('tm_a', 'Core'), team('tm_b', 'Field', { roles: ['coordinator', 'worker'], default_role: 'coordinator' })], people: [] as unknown[], ...extra,
});
const person = (extra: Record<string, unknown> = {}) => ({ id: 'u_s', name: 'Sam', username: 'sam', external: false, grant: null, independent_in: [], ...extra });
const state = (extra: Record<string, unknown> = {}) => ({ who: 'new', name: 'Ana Ribeiro', username: 'ana.ribeiro', userId: '', how: '', agent: true, teamId: '', role: '', external: false, externalOk: false, totp: false, ends: null, days: 7, ...extra });
const old = (p: unknown, extra: Record<string, unknown> = {}) => [options({ people: [p] }), state({ who: 'old', userId: 'u_s', ...extra })] as const;

describe('the username it suggests', () => {
  it('takes the email before @, else the name as first.last, in plain letters', () => {
    expect(inviteUsername('Ana Ribeiro', 'a.ribeiro+work@partner.example')).toBe('a.ribeirowork');
    expect(inviteUsername('  João  Simões ', '')).toBe('joao.simoes');
    expect(inviteUsername('_x', 'half-typed')).toBe('x');
    expect(inviteUsername('', '')).toBe('');
  });
});

describe('what the sheet offers', () => {
  it('starts a new person as Independent with their agent', () => {
    const f = inviteForm(options(), state());
    expect(f).toMatchObject({ how: 'independent', agent: true, stop: '', team: null, kept: null });
    expect(f.off).toEqual({ viewer: '', teammate: '', independent: '' });
  });

  it('says why Independent is not offered, in the grant editor\'s words, and falls back to Teammate', () => {
    for (const [why, words] of [['single_team', 'This project takes one team. Allow more teams in its settings to make one for Ana Ribeiro.'],
      ['closed', 'Atlas is closed, so no new team can be made in it.'], ['ecosystem', 'Atlas is an ecosystem: it groups projects and has no teams of its own.']] as const) {
      const f = inviteForm(options({ no_workspace: why }), state({ how: 'independent' }));
      expect(f.off.independent).toBe(words);
      expect(f.how).toBe('teammate');
      expect(f.team.id).toBe('tm_a');
    }
    expect(inviteNoWorkspace(null, 'Atlas', 'Ana')).toBe('');
  });

  it('leaves Viewer when there is neither a team nor room for one, and a Viewer brings no agent', () => {
    const none = inviteForm(options({ teams: [], no_workspace: 'closed' }), state());
    expect(none).toMatchObject({ how: 'viewer', agent: false, role: null });
    expect(none.off.teammate).toBe('This project has no team yet.');
    expect(inviteForm(options(), state({ how: 'viewer' }))).toMatchObject({ agent: false, teams: [] });
    expect(inviteForm(options(), state({ agent: false }))).toMatchObject({ how: 'viewer', agent: false });
  });

  it('gives a Teammate the chosen team and the role that team takes next', () => {
    expect(inviteForm(options(), state({ how: 'teammate' }))).toMatchObject({ role: 'worker' });
    expect(inviteForm(options(), state({ how: 'teammate', teamId: 'tm_b' }))).toMatchObject({ role: 'coordinator' });
    expect(inviteForm(options(), state({ how: 'teammate', teamId: 'tm_b', role: 'worker' }))).toMatchObject({ role: 'worker' });
    expect(inviteForm(options(), state({ how: 'teammate', teamId: 'tm_a', role: 'coordinator' }))).toMatchObject({ role: 'worker' }); // not one that team takes
  });

  it('keeps an existing grant and offers only their agent, in the teams it names', () => {
    const grant = { collab: 'teammate', tuned: false, teams: [{ id: 'tm_b', name: 'Field', status: 'active', works: true, roles: ['worker'], default_role: 'worker' }] };
    const f = inviteForm(...old(person({ grant }), { how: 'independent', agent: false }));
    expect(f).toMatchObject({ how: 'teammate', agent: true, role: 'worker', stop: '', note: '' });
    expect(f.team.id).toBe('tm_b');
    const idle = inviteForm(...old(person({ grant: { ...grant, teams: [{ ...grant.teams[0], works: false }] } })));
    expect(idle.note).toContain('the agent joins but cannot work there');
    expect(inviteForm(...old(person({ grant: { ...grant, teams: [] } }))).stop).toContain('names no running team');
  });

  it('refuses a team here for the agent of someone Independent elsewhere, and allows their own new workspace', () => {
    const p = person({ independent_in: [{ project_id: 'prj_2', name: 'Orion', teams: ['tm_o'] }] });
    expect(inviteForm(...old(p, { how: 'teammate' })).stop).toBe('Sam’s agents can’t join this team while Sam is Independent in Orion.');
    expect(inviteForm(...old(p, { how: 'independent' })).stop).toBe('');
    expect(inviteForm(...old(p, { how: 'teammate', agent: false })).how).toBe('teammate');
    expect(inviteForm(...old(p, { how: 'teammate', agent: false })).stop).toBe('');
  });

  it('asks the tick before an external partner may write, and not for a Viewer', () => {
    expect(inviteForm(options(), state({ external: true })).needsTick).toBe(true);
    expect(inviteForm(options(), state({ external: true, how: 'viewer' })).needsTick).toBe(false);
    expect(inviteForm(...old(person({ external: true }))).needsTick).toBe(true);
    expect(inviteForm(options(), state()).needsTick).toBe(false);
  });
});

describe('the request Create invite sends', () => {
  it('names the field that is missing or wrong', () => {
    expect(inviteBody(options(), state({ name: ' ' }))).toEqual(['Enter their name.', 'invName']);
    expect(inviteBody(options(), state({ username: 'a b' }))[1]).toBe('invUser');
    expect(inviteBody(options(), state({ who: 'old' }))).toEqual(['Choose who.', 'invPerson']);
    for (const days of [0, 91, 1.5, 'soon']) expect(inviteBody(options(), state({ days }))[1]).toBe('invDays');
  });

  it('makes a new Colleague Independent with their agent, and never sends the email', () => {
    expect(inviteBody(options(), state({ email: 'ana@partner.example', days: '' }))).toEqual({
      days: 7, person: { username: 'ana.ribeiro', display_name: 'Ana Ribeiro', external: false, totp_required: false }, agent: true, how: 'independent',
    });
  });

  it('sends an external partner\'s end date and tick, and asks for the tick first', () => {
    const s = state({ external: true, ends: 1_800_000_000_000, totp: true, how: 'teammate', days: 30 });
    expect(inviteBody(options(), s)).toEqual(['Tick that Ana Ribeiro may write here, or choose Viewer.']);
    expect(inviteBody(options(), { ...s, externalOk: true })).toEqual({
      days: 30, person: { username: 'ana.ribeiro', display_name: 'Ana Ribeiro', external: true, totp_required: true, expires_at: 1_800_000_000_000 },
      agent: true, how: 'teammate', team_id: 'tm_a', team_role: 'worker', external_ok: true,
    });
  });

  it('sends no preset for someone who keeps their grant', () => {
    const grant = { collab: 'teammate', tuned: false, teams: [{ id: 'tm_b', name: 'Field', status: 'active', works: true, roles: ['worker'], default_role: 'worker' }] };
    expect(inviteBody(...old(person({ grant })))).toEqual({ days: 7, user_id: 'u_s', agent: true, team_id: 'tm_b', team_role: 'worker' });
  });

  it('sends a Viewer with no team and no agent, a person in a team without an agent, and stops what the hub would refuse', () => {
    expect(inviteBody(...old(person(), { how: 'viewer' }))).toEqual({ days: 7, user_id: 'u_s', agent: false, how: 'viewer' });
    expect(inviteBody(...old(person(), { how: 'teammate', agent: false }))).toEqual({ days: 7, user_id: 'u_s', agent: false, how: 'teammate', team_id: 'tm_a' });
    const away = person({ independent_in: [{ project_id: 'prj_2', name: 'Orion', teams: [] }] });
    expect(inviteBody(...old(away, { how: 'teammate' }))[0]).toContain('Independent in Orion');
  });
});

describe('the Welcome card\'s text', () => {
  const w = { hub_url: 'https://hub.test', username: 'ana.ribeiro', password: 'made-up-for-this-test' };
  it('holds the address, the username, the password and the next step, and no pairing code', () => {
    const text = inviteWelcomeText('Atlas', w, true);
    expect(text.split('\n')).toEqual(['You are invited to Atlas on Conclave.', '', 'Address: https://hub.test', 'Username: ana.ribeiro', 'Password: made-up-for-this-test', '',
      'Sign in, change the password under Account, then follow Connect your PC on Home.']);
    expect(text).not.toMatch(/pairing|code/i);
    expect(inviteWelcomeText('Atlas', w, false)).not.toContain('Connect your PC');
  });
});

describe('an invite on the People card', () => {
  const view = (extra: Record<string, unknown> = {}) => ({ id: 'pin_1', user: { id: 'u_s', name: 'Sam <S>', username: 'sam' }, how: 'independent', created_at: 0, expires_at: Date.UTC(2026, 11, 4),
    agent: { invite_id: 'inv_1', team: { id: 'tm_j', name: "Sam's workspace", status: 'draft' }, team_role: 'coordinator' }, state: 'invited', ended: null, can_withdraw: true, cleanup: [], ...extra });
  const h = (extra: Record<string, unknown> = {}) => inviteItemH(view(extra), ui0) as string;

  it('moves from Invited to Signed in, PC connected and Agent ready, marking what has happened', () => {
    const marks = (s: string) => [...h({ state: s }).matchAll(/<li(?: class="(done|now)")?[^>]*>([^<]+)<\/li>/g)].map((m) => `${m[1] ?? 'later'}:${m[2]}`);
    expect(marks('invited')).toEqual(['done:Invited', 'now:Signed in', 'later:PC connected', 'later:Agent ready']);
    expect(marks('signed_in')).toEqual(['done:Invited', 'done:Signed in', 'now:PC connected', 'later:Agent ready']);
    expect(marks('pc_connected')).toEqual(['done:Invited', 'done:Signed in', 'done:PC connected', 'now:Agent ready']);
    expect(marks('agent_ready')).toEqual(['done:Invited', 'done:Signed in', 'done:PC connected', 'done:Agent ready']);
    expect(h({ state: 'signed_in' })).toContain('<span class="pill info">Signed in</span>');
  });

  it('names the preset, role and team, and until when it is open, with the name escaped', () => {
    expect(h()).toContain('Independent · Coordinator in Sam&#39;s workspace · open until day 4');
    expect(h()).toContain('Sam &lt;S&gt;');
    expect(h()).not.toContain('<J>');
  });

  it('offers Withdraw only while the hub says it can be withdrawn', () => {
    expect(h()).toContain('data-inv-withdraw="pin_1"');
    expect(h({ state: 'agent_ready', can_withdraw: false })).not.toContain('data-inv-withdraw');
  });

  it('points to a workspace that has not started once the agent is ready', () => {
    const done = h({ state: 'agent_ready', can_withdraw: false });
    expect(done).toContain('The team has not started yet.');
    expect(done).toContain('data-inv-team="tm_j"');
    expect(done).toContain('<span class="pill ok">Agent ready</span>');
    expect(h({ state: 'agent_ready', agent: { ...view().agent, team: { id: 'tm_j', name: 'W', status: 'active' } } })).not.toContain('data-inv-team');
    expect(h()).not.toContain('data-inv-team');
  });

  it('shows a person without an agent two steps, done at sign-in', () => {
    const v = h({ how: 'viewer', agent: null, state: 'signed_in', can_withdraw: false });
    expect(v).toContain('Viewer · No agent');
    expect(v).not.toContain('PC connected');
    expect(v).not.toContain('open until');
    expect(v).toContain('<span class="pill ok">Signed in</span>');
  });

  it('says how an invite ended, without the steps', () => {
    for (const [ended, word] of [['expired', 'Expired'], ['cancelled', 'Setup cancelled'], ['withdrawn', 'Code withdrawn']]) {
      const out = h({ ended });
      expect(out).toContain(`<span class="pill bad">${word}</span>`);
      expect(out).not.toContain('col-steps');
    }
    expect(h({ ended: 'expired' })).toContain('ended day 4');
  });
});

/* The sheet itself, over stand-ins for the console's DOM helpers: an element is made the first time it is asked for. */
function fakeEl(): any {
  const el: any = { innerHTML: '', value: '', hidden: false, disabled: false, dataset: {}, on: {} as Record<string, (e: unknown) => void>, kids: new Map<string, unknown>(), classes: new Set<string>() };
  el.classList = { add: (c: string) => el.classes.add(c), contains: (c: string) => el.classes.has(c), toggle: (c: string, v: boolean) => (v ? el.classes.add(c) : el.classes.delete(c)) };
  el.addEventListener = (t: string, f: (e: unknown) => void) => { el.on[t] = f; };
  el.contains = () => false; el.setAttribute = () => {}; el.toggleAttribute = () => {}; el.focus = () => {};
  return el;
}
function console_(answers: Record<string, unknown>) {
  const root = fakeEl();
  const $ = (s: string, r: any = root) => { if (!r.kids.has(s)) r.kids.set(s, fakeEl()); return r.kids.get(s); };
  const log = { reads: [] as string[], posts: [] as [string, any][], sheets: [] as any[], cards: [] as any[], toasts: [] as string[], once: [] as string[], opened: [] as string[], redraws: 0, marked: [] as any[] };
  let refuse: Error | null = null;
  const ui = {
    ...ui0, $, $$: () => log.marked,
    api: async (p: string) => { log.reads.push(p); const a = answers[p]; if (a === undefined) throw new Error(`no answer for ${p}`); return a; },
    post: async (p: string, b: unknown) => { log.posts.push([p, b]); if (refuse) throw refuse; return answers[`POST ${p}`]; },
    fbSheet: (o: any) => { const sh = $(`sheet${log.sheets.length}`); log.sheets.push({ ...o, sh }); return sh; },
    openSheet: (o: any) => { const sh = $(`card${log.cards.length}`); log.cards.push({ ...o, sh }); return sh; },
    toast: (m: string) => log.toasts.push(m), run: (f: () => Promise<unknown>) => f(), onceArm: (_: unknown, what: string) => log.once.push(what),
    openTeam: (id: string) => log.opened.push(id), openAccess: (uid: string, pid: string) => log.opened.push(`${uid}/${pid}`),
    row: ({ title }: { title: string }) => title, routeOf: (screen: string, arg: string) => `#${screen}/${arg}`,
    redraw: () => { log.redraws++; },
  };
  return { ui, $, log, refuseWith: (e: Error | null) => { refuse = e; }, invites: projectInvites(ui) };
}

describe('the Invite someone sheet', () => {
  beforeEach(() => { vi.stubGlobal('document', { activeElement: null }); });
  afterEach(() => { vi.unstubAllGlobals(); });
  const PATH = '/projects/prj_1';
  const made = (extra: Record<string, unknown> = {}) => ({ invite: { id: 'pin_1', user: { id: 'u_a', name: 'Ana Ribeiro', username: 'ana' }, how: 'independent', agent: { team: { id: 'tm_j', name: "Ana Ribeiro's workspace", status: 'draft' }, team_role: 'coordinator' } }, welcome: { hub_url: 'https://hub.test', username: 'ana', password: 'made-up-for-this-test' }, ...extra });
  const type = (c: ReturnType<typeof console_>, sh: unknown, id: string, value: string) => { const el = c.$(id, sh); el.value = value; el.oninput({ target: el }); };

  it('asks who, how they work, their agent and how long, and suggests the username', async () => {
    const c = console_({ [`${PATH}/invite-options`]: options() });
    await c.invites.sheet('prj_1');
    const { title, label, fields, sh } = c.log.sheets[0];
    expect([title, label]).toEqual(['Invite someone to Atlas', 'Create invite']);
    for (const part of ['Someone new', 'Already on this hub', 'id="invName"', 'Email (optional, not saved)', 'id="invUser"', 'Colleague', 'External partner', 'Ask for a two-factor code at sign-in', 'id="invDays"', 'value="7"', 'The hub sends nothing.']) expect(fields).toContain(part);
    const choices = () => c.$('#invChoices', sh).innerHTML as string;
    expect([...choices().matchAll(/data-inv-how="(\w+)" aria-pressed="(\w+)"/g)].map((m) => `${m[1]}:${m[2]}`)).toEqual(['viewer:false', 'teammate:false', 'independent:true']);
    expect(choices()).toContain('aria-label="Their agent"');
    type(c, sh, '#invName', 'Ana Ribeiro');
    expect(c.$('#invUser', sh).value).toBe('ana.ribeiro');
    expect(choices()).toContain('“Ana Ribeiro’s workspace”');
    // A username typed by hand stays as it is.
    type(c, sh, '#invUser', 'ana');
    type(c, sh, '#invName', 'Ana R');
    expect(c.$('#invUser', sh).value).toBe('ana');
  });

  it('says before creating that a one-team project takes no workspace', async () => {
    const c = console_({ [`${PATH}/invite-options`]: options({ no_workspace: 'single_team' }) });
    await c.invites.sheet('prj_1');
    const html = c.$('#invChoices', c.log.sheets[0].sh).innerHTML as string;
    expect(html).toMatch(/data-inv-how="independent" aria-pressed="false" disabled>/);
    expect(html).toContain('This project takes one team. Allow more teams in its settings to make one for this person.');
    expect(c.log.posts).toEqual([]);
  });

  it('creates the invite and shows the Welcome card once, guarded until it is copied', async () => {
    const c = console_({ [`${PATH}/invite-options`]: options(), [`POST ${PATH}/invites`]: made() });
    await c.invites.sheet('prj_1');
    const { sh, onGo } = c.log.sheets[0];
    expect(await onGo(sh)).toEqual(['Enter their name.', 'invName']);
    type(c, sh, '#invName', 'Ana Ribeiro');
    type(c, sh, '#invMail', 'ana@partner.example');
    expect(await onGo(sh)).toBeNull();
    expect(c.log.posts).toEqual([[`${PATH}/invites`, { days: 7, person: { username: 'ana', display_name: 'Ana Ribeiro', external: false, totp_required: false }, agent: true, how: 'independent' }]]);
    const card = c.log.cards[0];
    expect(card.title).toBe('Welcome card');
    expect(card.html).toContain('Password: made-up-for-this-test');
    expect(card.html).toContain('Address: https://hub.test');
    expect(card.html).toContain('data-copy');
    expect(card.html).toContain('Shown once. Copy it and send it yourself to ana@partner.example: the hub sends nothing.');
    expect(card.html).toContain('Start that team from its page');
    expect(c.log.once).toEqual(['Welcome card']);
    expect(c.log.redraws).toBe(0);
    card.onClose();
    expect(c.log.redraws).toBe(1);
  });

  it('shows no password or guard for someone who already signs in', async () => {
    const c = console_({ [`${PATH}/invite-options`]: options({ people: [person()] }), [`POST ${PATH}/invites`]: made({ welcome: null }) });
    await c.invites.sheet('prj_1');
    const { sh, onGo } = c.log.sheets[0];
    c.$('#invWho', sh).onclick({ target: { closest: () => ({ dataset: { v: 'old' } }) }, currentTarget: c.$('#invWho', sh) });
    const pick = c.$('#invPerson', sh); pick.value = 'u_s'; pick.onchange({ target: pick });
    expect(await onGo(sh)).toBeNull();
    expect(c.log.posts[0]![1]).toMatchObject({ user_id: 'u_s', agent: true });
    expect(c.log.cards[0].title).toBe('Invite created');
    expect(c.log.cards[0].html).toContain('finds Connect your PC on their Home');
    expect(c.log.cards[0].html).not.toContain('Password');
    expect(c.log.once).toEqual([]);
  });

  it('sends a new external partner a 90-day end date', async () => {
    const c = console_({ [`${PATH}/invite-options`]: options(), [`POST ${PATH}/invites`]: made() });
    await c.invites.sheet('prj_1');
    const { sh, onGo } = c.log.sheets[0], kind = c.$('#invKind', sh);
    type(c, sh, '#invName', 'Ana Ribeiro');
    kind.onclick({ target: { closest: () => ({ dataset: { v: 'ext' } }) }, currentTarget: kind });
    const end = c.$('#invEnd', sh).value as string;
    expect(c.$('#invEndF', sh).hidden).toBe(false);
    expect(Math.round((Date.parse(end) - Date.now()) / 86400000)).toBeGreaterThanOrEqual(89);
    expect(await onGo(sh)).toEqual(['Tick that Ana Ribeiro may write here, or choose Viewer.']);
    const box = c.$('#invChoices', sh);
    box.on.click({ target: { closest: () => ({ dataset: { invHow: 'viewer' } }) } });
    expect(await onGo(sh)).toBeNull();
    expect(c.log.posts[0]![1]).toMatchObject({ person: { external: true, expires_at: helpers.muEnd!(end) }, how: 'viewer', agent: false });
  });

  it('points at the username when it is taken, and keeps the sheet for any other refusal', async () => {
    const c = console_({ [`${PATH}/invite-options`]: options() });
    await c.invites.sheet('prj_1');
    const { sh, onGo } = c.log.sheets[0];
    type(c, sh, '#invName', 'Ana Ribeiro');
    c.refuseWith(Object.assign(new Error('That username is taken.'), { code: 'conflict' }));
    expect(await onGo(sh)).toEqual(['That username is taken. Choose another.', 'invUser']);
    c.refuseWith(new Error('Atlas is closed, so no new team can be made in it.'));
    expect(await onGo(sh)).toBe('Atlas is closed, so no new team can be made in it.');
    expect(c.log.cards).toEqual([]);
  });
});

describe('the People card and Withdraw', () => {
  const PATH = '/projects/prj_1';
  const open = { id: 'pin_1', user: { id: 'u_a', name: 'Ana', username: 'ana' }, how: 'independent', expires_at: Date.UTC(2026, 11, 4), agent: { invite_id: 'inv_1', team: { id: 'tm_j', name: "Ana's workspace", status: 'draft' }, team_role: 'coordinator' },
    state: 'signed_in', ended: null, can_withdraw: true, cleanup: [{ what: 'account', name: 'Ana', ticked: false }, { what: 'grant', name: 'Atlas', ticked: false }, { what: 'team', name: "Ana's workspace", ticked: true }] };

  it('shows populated grants and invites, hides empty sections, and reports a read failure', async () => {
    const c = console_({ [`${PATH}/invites`]: { invites: [open], people: [person({ collab: 'viewer' })] } }), slot = c.$('slot');
    await c.invites.mount(slot, 'prj_1');
    expect(slot.innerHTML).toContain('<h3>People</h3>');
    expect(slot.innerHTML).toContain('Invite someone');
    expect(slot.innerHTML).toContain('aria-label="Current access"');
    expect(slot.innerHTML).toContain('aria-label="Invitations"');
    expect(slot.innerHTML).toContain('data-inv-withdraw="pin_1"');
    const none = console_({ [`${PATH}/invites`]: { invites: [] } }), s2 = none.$('slot');
    await none.invites.mount(s2, 'prj_1');
    expect(s2.innerHTML).toContain('Give access');
    expect(s2.innerHTML).not.toContain('Current access');
    expect(s2.innerHTML).not.toContain('Invitations');
    const down = console_({}), s3 = down.$('slot');
    await down.invites.mount(s3, 'prj_1');
    expect(s3.innerHTML).toContain('Project access and invitations could not be read.');
    await down.invites.mount(null, 'prj_1');
  });

  it('opens the project access editor for the selected existing account', async () => {
    const c = console_({ [`${PATH}/invites`]: { invites: [] },
      [`${PATH}/invite-options`]: options({ people: [person(), person({ id: 'u_g', name: 'Already granted', grant: {} })] }) });
    const slot = c.$('slot');
    await c.invites.mount(slot, 'prj_1');
    await c.$('[data-inv-access]', slot).onclick();
    const { sh, title, fields, onGo } = c.log.sheets[0];
    expect(title).toBe('Give access to Atlas');
    expect(fields).not.toContain('Already granted');
    c.$('#invAccessPerson', sh).value = 'u_s';
    await onGo(sh);
    expect(c.log.opened).toEqual(['u_s/prj_1']);
    expect(c.log.posts).toEqual([]);
  });

  it('asks before withdrawing, with what the invite made and nobody used already ticked', async () => {
    const c = console_({ [`${PATH}/invites`]: { invites: [open] }, [`POST ${PATH}/invites/pin_1/withdraw`]: { removed: [] } }), slot = c.$('slot');
    const button = { dataset: { invWithdraw: 'pin_1' } } as any;
    c.log.marked = [button];
    await c.invites.mount(slot, 'prj_1');
    await button.onclick();
    const { title, label, tone, dismiss, fields, onGo, sh } = c.log.sheets[0];
    expect([title, label, tone, dismiss]).toEqual(['Withdraw Ana’s invite', 'Withdraw', 'bad', 'Keep it']);
    expect(fields).toContain('The code stops working. Anything else stays unless you tick it.');
    expect([...fields.matchAll(/data-inv-undo="(\w+)"( checked)?><span>([^<]+)/g)].map((m: RegExpMatchArray) => [m[1], !!m[2], m[3]])).toEqual([
      ['account', false, 'Disable Ana’s account (they have signed in)'], ['grant', false, 'Remove their access to Atlas (they have signed in)'], ['team', true, 'Archive Ana&#39;s workspace, which is still empty']]);
    c.log.marked = [{ dataset: { invUndo: 'account' }, checked: false }, { dataset: { invUndo: 'team' }, checked: true }];
    expect(await onGo(sh)).toBeNull();
    expect(c.log.posts).toEqual([[`${PATH}/invites/pin_1/withdraw`, { account: false, team: true }]]);
    expect(c.log.toasts).toEqual(['Invite withdrawn']);
  });

  it('withdraws nothing when the agent got ready meanwhile', async () => {
    const answers: Record<string, unknown> = { [`${PATH}/invites`]: { invites: [open] } };
    const c = console_(answers), button = { dataset: { invWithdraw: 'pin_1' } } as any;
    c.log.marked = [button];
    await c.invites.mount(c.$('slot'), 'prj_1');
    answers[`${PATH}/invites`] = { invites: [{ ...open, state: 'agent_ready', can_withdraw: false }] };
    await button.onclick();
    expect(c.log.sheets).toEqual([]);
    expect(c.log.toasts).toEqual(['This invite can no longer be withdrawn']);
  });
});

describe('Add → Someone to a project', () => {
  beforeEach(() => { vi.stubGlobal('document', { activeElement: null }); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('asks which project, leaving out closed ones, then opens its sheet', async () => {
    const c = console_({ '/projects?limit=100': { projects: [{ id: 'prj_2', key: 'ZED', name: 'Zed', status: 'active' }, { id: 'prj_1', key: 'ATL', name: 'Atlas', status: 'active' }, { id: 'prj_3', key: 'OLD', name: 'Old', status: 'closed' }] }, '/projects/prj_1/invite-options': options() });
    await c.invites.pickProject();
    const first = c.log.sheets[0];
    expect(first.fields.indexOf('Atlas · ATL')).toBeLessThan(first.fields.indexOf('Zed · ZED'));
    expect(first.fields).not.toContain('Old');
    c.$('#invPrj', first.sh).value = 'prj_1';
    expect(await first.onGo(first.sh)).toBeNull();
    expect(c.log.sheets[1].title).toBe('Invite someone to Atlas');
  });

  it('says to make a project first when there is none', async () => {
    const c = console_({ '/projects?limit=100': { projects: [] } });
    await c.invites.pickProject();
    expect(c.log.sheets).toEqual([]);
    expect(c.log.toasts).toEqual(['Make a project first']);
  });
});

describe('where the console opens it', () => {
  it('registers the invite controls through the module installer', () => {
    expect(USERS).toContain("fillSlot('project.people', { ...projectInvites(");
    expect(USERS).toContain("fillSlot('vault.share', vpAddPerson);");
    expect(APP).toContain("const projectPeople = () => slot('project.people');");
    expect(APP).toContain("const vaultShare = () => slot('vault.share');");
    expect(read('index.html')).not.toContain('/invite.js');
  });

  it('supplies every helper the invite controls take', () => {
    const takes = USERS.match(/const \{ ([^}]+) \} = ui;/)![1]!.split(', ');
    const block = APP.replace(/\r\n/g, '\n').match(/const consoleComponents = \(\) => Object\.freeze\(\{\n([\s\S]*?)\n\}\);/)![1]!;
    const components = block.split('\n').filter((l) => !l.trim().startsWith('//')).join(' ').split(',').map((x) => x.split(':')[0]!.trim()).filter(Boolean);
    // The Users module's own: the installer's api and redraw, its openTeam, and its date field helpers.
    const own = ['api', 'openTeam', 'openAccess', 'redraw', 'muDay', 'muEnd'];
    expect(USERS).toContain('projectInvites({ ...components, muDay, muEnd, api, openTeam:');
    for (const name of [...takes, 'planDate']) {
      if (own.includes(name)) expect(USERS).toContain(name);
      else expect(components, name).toContain(name);
    }
  });

  it('offers it in Add, on the project popup, on Foundation and in the project settings', () => {
    expect(APP).toContain("['Invite a person', 'Give someone project access, with an agent if needed.', 'user', people?.pickProject]");
    expect(APP).toContain("{ label: 'Invite someone', icon: 'plus', fn: () => run(() => projectPeople()?.sheet(pid)) }");
    // The People card is the administrator's, and an ecosystem has no teams to invite into.
    expect(APP).toContain("const ppl = projectPeople() && S.me?.role === 'admin' && !p.ecosystem ?");
    expect(APP).toContain("if (projectPeople() && !p.ecosystem) run(() => projectPeople()?.mount($('#admPeople', sh), p.id));");
  });

  it('asks before an uncopied Welcome card is closed, naming it', () => {
    expect(APP).toContain("You haven't copied this ${ONCE.what || 'prompt'}. Close anyway?");
  });
});
