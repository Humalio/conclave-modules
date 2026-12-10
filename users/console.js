/* The Users screens' own helpers: the parts of a project a person may see and their presets, a person's name and initials, the
   date fields, vault folder names and the audit link. The console's member shell keeps its own copies of the ones it shows. */
const MU_COMP = [['blueprint', 'Blueprint', 'Always on'], ['tasks', 'Tasks', 'Team boards'], ['feed', 'Activity', 'What changed'], ['messages', 'Messages', 'Team chats'],
  ['vault', 'Vault', 'Chosen folders'], ['graph', 'Graph', 'Needs Vault'], ['topology', 'Map', 'Needs Tasks']];
const MU_ALL = MU_COMP.map(([c]) => c);
const MU_PRESETS = [['bp', 'Blueprint only', ['blueprint']], ['follow', 'Follow the work', ['blueprint', 'tasks', 'feed']], ['full', 'Full project', MU_ALL]];
const muPresetOf = (comps) => (MU_PRESETS.find(([, , c]) => c.length === comps.length && c.every((x) => comps.includes(x))) || [''])[0];
const muName = (u) => u.display_name || u.username;
const muIni = (u) => { const w = muName(u).split(/[\s._-]+/).filter(Boolean); return ((w[0]?.[0] || '?') + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase(); };
const muDay = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const muEnd = (v) => (v ? new Date(v + 'T23:59:59').getTime() : null);
const vpName = (p) => p.split('/').filter(Boolean).pop() || 'Vault';
const audBy = (by, dec) => (by ? `audit||${by}${dec ? '|decider' : ''}` : 'audit');
const ownLabel = (u) => u.display_name || u.username;

export default function install({ api, components, isId, teams, me, leaveGuard, registerNav, registerScreen, fillSlot, registerAssistantKinds, registerTableLabels, redraw }) {
  registerAssistantKinds({ user: 'User' });
  registerTableLabels({ onboarding_invites: { health: 'Onboarding invites' } });
  const { $, $$, ic, esc, ago, plural, dt, post, pill, toast, run, codeBox, none, vtools, noneQ, fieldErr, selField, raw, row, dz, kd, overline, info, openSheet, closeSheet, switchBtn, flipSwitch, tipIcons, arm, onSearch, cap, openD, routeOf, go, planDate, dbhSheet, left, vnote, fbSheet, fbArea, fbVal, usProjects, confirmOnce, prjTakesTeam } = components;
  const bpK = (k) => `<span class="bp-k">${esc(k)}</span>`;
  const vpAlias = () => '/' + me().vault_alias;
  const vpRel = (p) => (p === vpAlias() ? '/' : p.startsWith(vpAlias() + '/') ? p.slice(vpAlias().length).replace(/\/*$/, '/') : p);
  /* The owner picker: the active people of this hub, the operator marked (you), a member marked as such. */
  const ownUsers = async () => ((await api('/users').catch(() => ({ users: [] }))).users || []).filter((u) => u.status === 'active');
  const ownOpts = (L, sel) => `<option value=""${sel ? '' : ' selected'}>No owner</option>${L.map((u) => `<option value="${esc(u.id)}"${u.id === sel ? ' selected' : ''}>${esc(ownLabel(u))}${u.id === me()?.id ? ' (you)' : u.role === 'member' ? ' · member' : ''}</option>`).join('')}`;
  const ownField = (id, L, sel) => `<label class="fld"><span class="vlabel">Owner</span><select class="sel" id="${id}" aria-label="Owner">${ownOpts(L, sel)}</select></label>`;
  const MU_NEEDS = { graph: 'vault', topology: 'tasks' };
  const muRoot = (p) => `/Projects/${p.name}/`; // the default vault root of a project (the server checks the real roots)
  /* A user's state, first match wins: [label, tone]. */
  function muState(u) {
    if (u.status === 'disabled') return ['Disabled', 'bad'];
    if (u.expired) return ['Expired', 'idle'];
    if (!u.password_set) return ['No password', 'warn'];
    if (u.totp_required && !u.totp_enrolled) return ['2FA pending', 'warn'];
    return ['Active', 'ok'];
  }
  const mu2fa = (u) => (u.totp_enrolled ? 'On' : u.totp_required ? 'Required' : 'Off');
  const muProjectsTxt = (u) => (u.role === 'admin' ? 'Every project' : u.grants.length ? u.grants.map((g) => g.project_name).join(', ') : 'No projects');

  /* ---------- 1. Settings → Users ---------- */
  const UF = { f: '', q: '' };
  const U = { list: [], projects: [] };
  const UF_SEG = [['', 'All', () => true], ['col', 'Colleagues', (u) => !u.external && u.status !== 'disabled'], ['ext', 'External', (u) => !!u.external && u.status !== 'disabled'], ['off', 'Disabled', (u) => u.status === 'disabled' || !!u.expired]];
  function usRow(u) {
    const [sl, stn] = muState(u), ext = u.external ? pill('External', 'info') : '';
    const mMeta = [u.role === 'admin' ? 'Admin' : u.external ? 'External partner' : 'Collaborator', u.org, u.role === 'admin' ? '' : plural(u.grants.length, 'project')].filter(Boolean).join(' · ');
    return `<div class="tm-row us-row" role="row" tabindex="0" data-uid="${esc(u.id)}" title="Open ${esc(muName(u))}" aria-label="Open user ${esc(muName(u))}">
      <span class="tm-c tm-lead" role="cell" aria-hidden="true"><span class="av lg${u.external ? ' us-ext' : ''}">${esc(muIni(u))}</span></span>
      <span class="tm-c tm-name" role="cell"><b>${esc(muName(u))}</b><span class="meta"><span class="only-d mono">${esc(u.username)}</span><span class="only-m">${esc(mMeta)}</span></span></span>
      <span class="tm-c us-role meta" role="cell">${u.role === 'admin' ? pill('Admin', 'acc') : 'Collaborator'}</span>
      <span class="tm-c us-org meta" role="cell"><span class="ellip" title="${esc(u.org || '')}">${esc(u.org || '–')}</span>${ext}</span>
      <span class="tm-c us-prj meta" role="cell"><span class="ellip" title="${esc(muProjectsTxt(u))}">${esc(muProjectsTxt(u))}</span></span>
      <span class="tm-c us-2fa meta" role="cell">${mu2fa(u)}</span>
      <span class="tm-c us-end meta" role="cell">${u.expires_at ? esc(planDate(u.expires_at)) : 'No end'}</span>
      <span class="tm-c tm-st" role="cell">${stn === 'ok' ? `<span class="meta only-d">${sl}</span>` : pill(sl, stn)}</span>
      <span class="tm-c tm-when us-seen" role="cell" title="${u.last_login_at ? 'Last sign-in ' + esc(dt(u.last_login_at)) : 'Never signed in'}">${u.last_login_at ? ago(u.last_login_at) + ' ago' : 'Never'}${ic('chev', 'chev')}</span></div>`;
  }
  const usHead = () => `<div class="tm-row us-row tm-head only-d" role="row"><span role="columnheader"><span class="sr">Initials</span></span><span role="columnheader">User</span><span role="columnheader" class="us-role">Role</span><span role="columnheader" class="us-org">Organisation</span><span role="columnheader" class="us-prj">Projects</span><span role="columnheader" class="us-2fa">2FA</span><span role="columnheader" class="us-end">Access ends</span><span role="columnheader">Status</span><span role="columnheader" class="tm-when us-seen">Last sign-in</span></div>`;
  function usList() {
    const q = UF.q, test = (UF_SEG.find(([v]) => v === UF.f) || UF_SEG[0])[2];
    const hit = (u) => !q || [u.username, u.display_name || '', u.org || '', ...u.grants.map((g) => g.project_name)].some((s) => s.toLowerCase().includes(q));
    const L = U.list.filter((u) => test(u) && hit(u));
    return L.length ? `<div class="tm-tbl" role="table" aria-label="Users">${usHead()}${L.map(usRow).join('')}</div>` : U.list.length && q ? noneQ('user', 'No users match', 'usQ') : none('user', U.list.length ? 'No users match' : 'No users');
  }

  const usLoad = async () => { const [l, p] = await Promise.all([api('/users'), usProjects()]); U.list = l.users; U.projects = p; };
  const MU_VIEWS = {};
  MU_VIEWS.users = async () => {
    await usLoad();
    return {
      t: `${ic('user')}Users <span class="n">${U.list.length}</span>`,
      a: `<button class="btn sm pri" id="usAdd">${ic('plus')}Grant access</button>`,
      b: vtools(`<div class="srch">${ic('search')}<input class="inp" id="usQ" type="search" placeholder="Search users, organisations, projects" aria-label="Search users" value="${esc(UF.q)}" autocomplete="off"></div>
        <div class="seg" id="usF" role="group" aria-label="Show users">${UF_SEG.map(([v, l, fn]) => `<button type="button" data-f="${v}" class="${UF.f === v ? 'on' : ''}" aria-pressed="${UF.f === v}">${l} <span class="tabn only-d">${U.list.filter(fn).length}</span></button>`).join('')}</div>`)
        + `<div class="pcard pc-card" id="usL">${usList()}</div><div class="actionbar only-m"><button type="button" class="btn pri" id="usAddM">${ic('plus')}Grant access</button></div>`,
      after() {
        const draw = () => { $('#usL').innerHTML = usList(); };
        $('#usF').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; UF.f = b.dataset.f; $$('#usF button').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); }); draw(); };
        onSearch($('#usQ'), (v) => { UF.q = v; draw(); });
        $('#usL').onclick = (e) => { const r = e.target.closest('[data-uid]'); if (r) openD('user', r.dataset.uid); };
        $$('#usAdd,#usAddM').forEach((b) => (b.onclick = (e) => usAddSheet(e.currentTarget)));
      },
    };
  };

  /* The account fields, shared by Grant access and Edit. External partner: collaborator only, an end date 90 days out. Two-factor
     is off until the admin asks for it, whoever the person is (docs/multi-user.md §1.4). */
  const US_2FA = 'Ask for a two-factor code at sign-in';
  function usFields(u) {
    const role = u?.role || 'member';
    return `${u ? '' : `<label class="fld"><span class="vlabel">Username</span><input class="inp mono" id="usU" maxlength="64" autocomplete="off" spellcheck="false" autocapitalize="off" placeholder="ana.ribeiro"></label>`}
      <label class="fld"><span class="vlabel">Name</span><input class="inp" id="usN" maxlength="120" autocomplete="off" value="${esc(u?.display_name || '')}" placeholder="Ana Ribeiro"></label>
      <div class="fld"><span class="vlabel">Kind</span><nav class="seg eq" id="usK" role="group" aria-label="Kind">${[['col', 'Colleague', !u?.external], ['ext', 'External partner', !!u?.external]].map(([v, l, on]) => `<button type="button" data-v="${v}" class="${on ? 'on' : ''}" aria-pressed="${on}">${l}</button>`).join('')}</nav></div>
      <label class="fld"><span class="vlabel">Organisation (optional)</span><input class="inp" id="usO" maxlength="120" autocomplete="off" value="${esc(u?.org || '')}" placeholder="Partner lab"></label>
      <div class="fld"><span class="vlabel">Role</span><nav class="seg eq" id="usR" role="group" aria-label="Role">${[['member', 'Collaborator'], ['admin', 'Admin']].map(([v, l]) => `<button type="button" data-v="${v}" class="${role === v ? 'on' : ''}" aria-pressed="${role === v}">${l}</button>`).join('')}</nav></div>
      <label class="fld"><span class="vlabel">Access ends (optional)</span><input class="inp" type="date" id="usE" min="${muDay(Date.now() + 86400000)}" value="${u?.expires_at ? muDay(u.expires_at) : ''}"></label>
      ${row({ title: US_2FA, meta: u?.totp_enrolled ? 'They have two-factor set up, so they are asked either way' : 'Guards their sign-in, invite codes and delegation prompts. They add an authenticator when they next sign in', trail: switchBtn(US_2FA, !!u?.totp_required, 'id="usT"'), cls: 'us-sw' })}`;
  }
  function usWire(sh, onRole) {
    const k = $('#usK', sh), t = $('#usT', sh), r = $('#usR', sh), e = $('#usE', sh);
    const role = () => $('button.on', r).dataset.v, isExt = () => $('button.on', k).dataset.v === 'ext';
    const pick = (nav, b) => $$('button', nav).forEach((y) => { y.classList.toggle('on', y === b); y.setAttribute('aria-pressed', String(y === b)); });
    const sync = () => {
      const ext = isExt(), adm = role() === 'admin';
      $('[data-v=ext]', k).disabled = adm; $('[data-v=admin]', r).disabled = ext;
      onRole && onRole(adm);
    };
    r.onclick = (ev) => { const b = ev.target.closest('button'); if (!b || b.disabled) return; pick(r, b); sync(); };
    k.onclick = (ev) => { const b = ev.target.closest('button'); if (!b || b.disabled) return; pick(k, b); if (isExt() && !e.value) e.value = muDay(Date.now() + 90 * 86400000); sync(); };
    t.onclick = () => flipSwitch(t);
    sync();
    return () => ({ display_name: $('#usN', sh).value.trim() || null, role: role(), external: isExt(), org: $('#usO', sh).value.trim() || null,
      expires_at: muEnd(e.value), totp_required: t.classList.contains('on') });
  }
  const usGrant = (p, preset) => { const comps = (MU_PRESETS.find(([k]) => k === preset) || MU_PRESETS[0])[2]; return { project_id: p.id, components: comps, vault_folders: comps.includes('vault') ? [muRoot(p)] : [], may_export: false }; };
  async function usAddSheet(anchor) {
    if (!U.projects.length) U.projects = await usProjects();
    const sh = openSheet({ title: 'Grant access', anchor, html: `<div class="sheet-form">${usFields(null)}
      <div id="usPrj">${selField('usP', 'What they see: first project (optional)', [['', 'None for now'], ...U.projects.map((p) => [p.id, `${p.name} · ${p.key}`])], '')}
      <div class="fld" id="usPreF" hidden><span class="vlabel">They see</span><nav class="seg eq" id="usPre" role="group" aria-label="Access">${MU_PRESETS.map(([k, l], i) => `<button type="button" data-v="${k}" class="${i ? '' : 'on'}" aria-pressed="${!i}">${l}</button>`).join('')}</nav></div></div>
      <p class="hint">The hub makes a password. You see it once.</p>
      <span class="err" id="usErr" role="alert"></span>
      <div class="sheet-acts"><button type="button" class="btn lg" data-sheet-close>Cancel</button><button type="button" class="btn pri lg" id="usGo">Grant access</button></div></div>` });
    const read = usWire(sh, (adm) => { $('#usPrj', sh).hidden = adm; });
    const ps = $('#usP', sh), pre = $('#usPre', sh);
    ps.onchange = () => { $('#usPreF', sh).hidden = !ps.value; };
    pre.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; $$('button', pre).forEach((y) => { y.classList.toggle('on', y === b); y.setAttribute('aria-pressed', String(y === b)); }); };
    $('#usU', sh).focus();
    $('#usGo', sh).onclick = () => run(async () => {
      const err = $('#usErr', sh), username = $('#usU', sh).value.trim(), b = read();
      err.textContent = '';
      if (!username) return fieldErr($('#usU', sh), 'Enter a username');
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/.test(username)) return fieldErr($('#usU', sh), 'Use 2 to 64 letters, digits, dots, dashes or underscores');
      const go = $('#usGo', sh); go.disabled = true;
      let r; try { r = await post('/users', { username, ...b }); } catch (e) { go.disabled = false; if (e.code === 'conflict') return fieldErr($('#usU', sh), 'That username is taken. Choose another'); err.textContent = e.message; return; }
      const p = b.role === 'member' && U.projects.find((x) => x.id === ps.value);
      let gErr = '';
      if (p) { try { await api(`/users/${encodeURIComponent(r.user.id)}/grants`, 'PUT', { grants: [usGrant(p, $('button.on', pre).dataset.v)] }); } catch (e) { gErr = e.message; } }
      closeSheet();
      await openD('user', r.user.id);
      toast(gErr ? `Access granted. Projects not saved: ${gErr}` : 'Access granted', !!gErr);
      usPwSheet(r.password, r.user, 'Password');
    });
  }
  /* The generated password, shown once with Copy. It lives only in this sheet: never in storage, the URL or a toast. */
  function usPwSheet(pw, u, title) {
    if (!pw) { toast('The hub sent no password. Use Reset password on their page.', true); return; }
    openSheet({ title, html: `<div class="sheet-form"><div class="fld"><span class="vlabel">Password for <span class="mono">${esc(u.username)}</span></span>${codeBox(pw, true)}</div>
      <p class="hint">Shown once. Hand it to ${esc(muName(u))}; they can change it in Account.</p>${u.totp_required ? '<p class="hint">They add an authenticator at their first sign-in.</p>' : ''}
      <div class="sheet-acts"><button type="button" class="btn pri lg" data-sheet-close>Done</button></div></div>` });
  }

  /* A user's page: the account, per-project access (members), who they decide for, then the danger zone. */
  const US_NOTES = {}; // notes the last grant save returned, shown once on the redrawn page
  MU_VIEWS.user = async (id) => {
    const [u, P, OWNED] = await Promise.all([api('/users/' + encodeURIComponent(id)).then((r) => r.user), usProjects(),
      api('/agent-owners/' + encodeURIComponent(id) + '/agents').then((r) => r.agents || [], () => [])]);
    U.projects = P;
    const self = u.username === me()?.username, on = u.status === 'active', [sl, stn] = muState(u);
    const re = () => openD('user', id, true);
    // Disabling is never refused; when they own agents the toast names them, and "Hand on" moves them to someone else.
    const doStatus = () => run(async () => {
      const r = await post(`/users/${encodeURIComponent(id)}/${on ? 'disable' : 'enable'}`);
      const own = (r && r.owned_agents) || [];
      toast(!on ? 'User enabled' : own.length ? `User disabled. They own ${own.length === 1 ? own[0].label : `${own.length} agents (${own.slice(0, 3).map((a) => a.label).join(', ')}${own.length > 3 ? ', …' : ''})`}: hand them on under Owns agents` : 'User disabled');
      re();
    });
    /* Agent owners (docs/authorization.md#agent-owners): hand every agent this person owns to another person, in one step. */
    const doHandOn = (anchor) => run(async () => {
      const L = (await ownUsers()).filter((x) => x.id !== u.id);
      fbSheet({ title: 'Hand on their agents', anchor, label: 'Hand on', fields: ownField('usHo', L, me()?.id || '').replace('<option value="" selected>No owner</option>', '').replace('<option value="">No owner</option>', '')
        + `<p class="hint">${OWNED.length === 1 ? esc(OWNED[0].label) + ' gets' : `All ${OWNED.length} agents get`} a new owner. Their keys, teams and work stay as they are.</p>`,
      onGo: async (sh) => {
        const to = fbVal(sh, 'usHo'); if (!to) return null;
        const r = await post(`/agent-owners/${encodeURIComponent(u.id)}/reassign`, { to });
        toast(`${r.agents === 1 ? '1 agent' : `${r.agents} agents`} now belong to ${ownLabel(L.find((x) => x.id === to))}`); re(); return null;
      } });
    });
    const owns = OWNED.length ? `<section class="pcard kd-card">${kd(`Owns agents · ${OWNED.length}`, `<button type="button" class="btn sm" id="usHo">Hand on</button>`)}
      ${OWNED.length > 6 ? `<input class="inp us-agent-search" type="search" id="usAgentSearch" aria-label="Search owned agents" placeholder="Search owned agents" autocomplete="off">` : ''}
      <div class="us-agent-grid" id="usAgentGrid"></div><button type="button" class="btn sm" id="usAgentMore" aria-controls="usAgentGrid" hidden></button></section>` : '';
    const doReset = (anchor) => fbSheet({ title: 'Reset password', anchor, label: 'Reset password', tone: 'bad', dismiss: 'Keep password',
      fields: `<p class="hint">Signs ${esc(muName(u))} out everywhere. Shown once.</p>`,
      onGo: async () => { const r = await post(`/users/${encodeURIComponent(id)}/reset-password`); setTimeout(() => run(async () => { await re(); toast('Password reset'); usPwSheet(r.password, u, 'New password'); })); } }); // after fbSheet closes its own sheet
    /* Two-factor (docs/multi-user.md §1.4): for a lost authenticator, or one someone else set up. Never the admin's own. */
    const can2fa = !self && u.totp_enrolled;
    const after2fa = u.totp_required ? 'They set it up again at their next sign-in.' : 'They sign in with their password only.';
    const doReset2fa = (anchor) => dbhSheet({ title: 'Reset two-factor', anchor, goLabel: 'Reset two-factor', bad: true, icon: 'shield',
      body: `<p class="hint">Removes ${esc(muName(u))}'s authenticator and signs them out everywhere. ${after2fa}${on ? ' If someone else set it up, reset their password first.' : ''}</p><p class="hint">Also check their PCs and invites, and <a href="${esc(routeOf('log', audBy(id, u.role !== 'admin')))}" target="_blank" rel="noopener" title="Opens Audit in a new tab">review what they decided</a>.</p>`,
      go: (proof) => post(`/users/${encodeURIComponent(id)}/reset-totp`, proof), onDone: () => run(async () => { await re(); toast('Two-factor reset'); }) });
    const tm = (tid) => teams().find((t) => t.id === tid);
    const pwAt = u.password_changed_at || null; // null for a password set before the hub recorded the date
    const facts = [
      ['Username', `<span class="mono">${esc(u.username)}</span>`],
      ['Role', u.role === 'admin' ? 'Admin' : u.external ? 'Collaborator · external partner' : 'Collaborator · colleague'],
      ['Last sign-in', u.last_login_at ? esc(dt(u.last_login_at)) : 'Never'],
      ['Two-factor', u.totp_enrolled ? pill('On', 'ok') : u.totp_required ? pill('Required, setup pending', 'warn') : 'Off'],
      ...(u.expires_at ? [['Access ends', esc(dt(u.expires_at)) + (u.expired ? ' ' + pill('Expired', 'idle') : '')]] : []),
      ...(u.org ? [['Organisation', esc(u.org)]] : []),
      ...(u.password_set && pwAt ? [['Password set', esc(dt(pwAt))]] : []),
    ];
    const head = `<section class="pcard kd-card us-profile-card">${kd('Account', `${pill(sl, stn)}<button type="button" class="btn sm" id="usEd" aria-controls="usProfileForm">${ic('edit')}Edit</button>`)}
      <dl class="us-profile-facts" id="usProfileFacts">${facts.map(([label,value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
      <form class="us-profile-form" id="usProfileForm" hidden novalidate></form></section>`;
    const dec = u.role === 'admin' || !u.decider_teams.length ? '' : `<div class="pcard kd-card">${kd(`Decides for · ${u.decider_teams.length}`, info('Name deciders on a team\'s page. A decider needs access to the team\'s project.'))}
      ${u.decider_teams.map((tid) => { const t = tm(tid); return row({ one: true, lead: ic('team'), title: t ? t.name : tid, chev: true, attrs: { 'data-team': tid, 'aria-label': `Open team ${t ? t.name : tid}` } }); }).join('')}</div>`;
    const danger = self ? '' : `<div class="pcard kd-card kd-danger only-d">${kd('Danger zone')}
      ${on ? dz('key', 'Reset password', 'A new password, shown once. Their sessions end.', '<button type="button" class="btn sm" id="usPw">Reset password</button>') : ''}
      ${can2fa ? dz('shield', 'Reset two-factor', `Their sessions end. ${u.totp_required ? 'They set it up again at sign-in.' : after2fa}`,'<button type="button" class="btn sm" id="us2fa">Reset two-factor</button>') : ''}
      ${on ? dz('ban', 'Disable user', 'They are signed out and cannot sign in until you enable them.', '<button type="button" class="btn sm" id="usSt">Disable user</button>')
        : dz('play', 'Enable user', 'They can sign in again.', '<button type="button" class="btn sm" id="usSt">Enable user</button>')}</div>
      <p class="hint only-m kd-hint">${on ? (can2fa ? 'Reset password, Reset two-factor and Disable are' : 'Reset password and Disable are') : can2fa ? 'Reset two-factor and Enable are' : 'Enable is'} in ⋯.</p>`;
    const access = u.role === 'admin' ? ''
      : `<div class="pcard kd-card" id="usAcc">${kd(`Access · ${u.grants.length}`, `${info('One row per project: how they work, what they see and their agents. Click a row to open its screen. Blueprint is always on.')}<span class="grow"></span><select class="sel" id="usGAdd" aria-label="Add a project"></select>`)}<div id="usNotes"></div><div id="usG" class="us-rows"></div>
        <button type="button" class="us-pr us-pf" id="usFRow" data-sf aria-label="Shared folders"><span class="us-pr-n"><b>Shared folders</b></span><span class="us-pr-h"></span><span class="us-pr-s" id="usFSum">${esc(usFolderRow(u.folder_grants || []))}</span>${ic('chev')}</button></div>`;
    return {
      t: `<span class="av lg${u.external ? ' us-ext' : ''}" aria-hidden="true">${esc(muIni(u))}</span><span class="ellip">${esc(muName(u))}</span>${u.external ? pill('External', 'info') : ''}`,
      here: { label: muName(u), meta: `${u.username} · ${sl}` },
      dbar: { title: muName(u), menu: [{ label: 'Edit account', icon: 'edit', fn: () => usEdit(u) },
        self || !on ? null : { label: 'Reset password', icon: 'key', fn: () => doReset(null) },
        can2fa ? { label: 'Reset two-factor', icon: 'shield', fn: () => doReset2fa(null) } : null,
        self ? null : on ? { label: 'Disable user', icon: 'ban', bad: true, confirm: 'Tap again: they are signed out', fn: doStatus } : { label: 'Enable user', icon: 'play', confirm: 'Tap again: they can sign in', fn: doStatus }] },
      b: `${head}${u.role === 'admin' ? `<div class="kd-col">${owns}${danger}</div>` : `<div class="kd-grid"><div class="kd-col">${access}${dec}</div><div class="kd-col">${owns}${danger}</div></div>`}`,
      after() {
        $('#usEd').onclick = () => usEdit(u);
        if (OWNED.length) {
          const grid = $('#usAgentGrid'), search = $('#usAgentSearch'), more = $('#usAgentMore');
          let expanded = false;
          const show = () => {
            const q = search?.value.trim().toLowerCase() || '';
            const matches = q ? OWNED.filter((a) => a.label.toLowerCase().includes(q)) : OWNED;
            grid.innerHTML = (expanded || q ? matches : matches.slice(0, 6)).map((a) =>
              `<a class="us-agent-link" href="${esc(routeOf('ses', a.id))}" data-ses="${esc(a.id)}">${ic('bot')}<span>${esc(a.label)}${a.archived ? ' · archived' : ''}</span></a>`).join('') || none('search', 'No agents match');
            more.hidden = Boolean(q) || OWNED.length <= 6;
            more.textContent = expanded ? 'Show fewer' : `Show all ${OWNED.length} agents`;
            more.setAttribute('aria-expanded', String(expanded));
          };
          if (search) search.oninput = show;
          more.onclick = () => { expanded = !expanded; show(); if (!expanded) search?.focus(); };
          show();
        }
        if ($('#usHo')) $('#usHo').onclick = (e) => doHandOn(e.currentTarget);
        if ($('#usSt')) arm($('#usSt'), doStatus, on ? 'Disable: signs them out' : 'Enable: they can sign in');
        if ($('#usPw')) $('#usPw').onclick = (e) => doReset(e.currentTarget);
        if ($('#us2fa')) $('#us2fa').onclick = (e) => doReset2fa(e.currentTarget);
        if (u.role !== 'admin') usGrantsRows(u, P);
      },
    };
  };
  function usEdit(u) {
    const form = $('#usProfileForm'), facts = $('#usProfileFacts'), edit = $('#usEd');
    if (!form.hidden) { $('#usN', form).focus(); return; }
    form.innerHTML = `<div class="us-profile-fields">${usFields(u)}</div>
      <span class="err" id="usErr" role="alert"></span>
      <div class="row"><button type="submit" class="btn pri" id="usGo">Save</button><button type="button" class="btn" id="usEditCancel">Cancel</button></div>`;
    const read = usWire(form), original = read(), save = $('#usGo', form);
    const changedFields = () => Object.entries(read()).filter(([key,value]) => value !== original[key]);
    const close = () => { leaveGuard(null); form.hidden = true; form.replaceChildren(); facts.hidden = false; edit.hidden = false; edit.focus(); };
    form.hidden = false; facts.hidden = true; edit.hidden = true;
    leaveGuard({ el: form, dirty: () => changedFields().length > 0, hash: null });
    $('#usN', form).focus();
    $('#usEditCancel', form).onclick = close;
    form.oninput = () => { save.classList.remove('armed'); save.textContent = 'Save'; };
    form.onclick = (e) => { if (e.target.closest('#usR, #usK, #usT')) form.oninput(); };
    form.onsubmit = (e) => {
      e.preventDefault();
      run(async () => {
        if (save.disabled) return;
        const err = $('#usErr', form); err.textContent = '';
        const changes = Object.fromEntries(changedFields());
        if (changes.role === 'admin' && !confirmOnce(form, 'usGo', 'Save: makes them an admin')) return;
        if (!Object.keys(changes).length) { close(); return; }
        const cancel = $('#usEditCancel', form); save.disabled = true; cancel.disabled = true;
        try { await api('/users/' + encodeURIComponent(u.id), 'PATCH', changes); }
        catch (e) { err.textContent = e.message; return; }
        finally { save.disabled = false; cancel.disabled = false; }
        leaveGuard(null); toast('Saved'); openD('user', u.id, true);
      });
    };
  }
  /* One extra click when a save has a side effect the form does not show. */

  /* The per-project access editor. A draft until Save; presets fill the boxes; the dependency rules tick or untick the box they need. */
  /* Agent delegation in a grant (docs/authorization.md#owner-enforcement): the teams and folders where the person's agents
     may work. The operations it permits come from the hub's own mapping (POST /users/:id/grants/preview), shown before save. */
  const US_MODES = [['read', 'Read'], ['contribute', 'Write']];
  const usOpsH = (L, plain) => `<ul class="us-ops">${L.map((o) => `<li><span>${esc(o.label)}</span>${o.actions.length && !plain ? `<span class="us-ops-a">${esc(o.actions.join(', '))}</span>` : ''}</li>`).join('')}</ul>`;
  /* A delegated folder: its operations, or, when the person cannot see it (a restricted folder), none and the hub's reason. */
  const usFolderH = (f, plain) => `<div class="us-dpi"><div class="us-dpi-h"><b class="mono">${esc(f.path)}</b>${f.refused ? '<span class="meta bad-t">Not permitted</span>' : `<span class="meta">${f.mode === 'contribute' ? 'Write' : 'Read'}</span>`}</div>${f.refused ? `<p class="hint">${esc(f.refused)}</p>` : usOpsH(f.operations, plain)}</div>`;
  function usPreviewH(v, never, plain) {
    if (!v) return '';
    if (!v.teams.length && !v.folders.length) return `<p class="hint">Delegates nothing: their agents may not act here.</p>`;
    const nev = never?.length ? info(`Never delegated: ${never.map((n) => n.label.toLowerCase()).join('; ')}.`) : '';
    return overline('Their agents may', null, nev)
      + v.teams.map((t) => `<div class="us-dpi"><div class="us-dpi-h"><b>${esc(t.name)}</b><span class="meta">${t.agents.length ? esc(t.agents.join(', ')) : 'None of their agents is in it yet'}</span></div>${t.operations.length ? usOpsH(t.operations, plain) + (t.agents.length ? '' : '<p class="hint">These apply once one of their agents joins this team.</p>') : '<p class="hint">No team work in this grant.</p>'}</div>`).join('')
      + v.folders.map((f) => usFolderH(f, plain)).join('');
  }
  /* What saving this choice would do (docs/multi-user.md section 1.2b), as one short block: one opening sentence, the project items that can move to the
     other team (grouped by kind, one line each; the admin ticks them), and one "Also changes" list: what is placed by hand, links, claims, open requests
     and what stops. who = { name, co, was } (was: the saved choice, '' for a new project). MV holds the ticks, the chosen team and what is unfolded. Saved nowhere. */
  const US_KINDS = [['decision', 'Decisions'], ['architecture', 'Architecture'], ['question', 'Open questions'], ['risk', 'Risks'], ['issue', 'Issues'], ['reference', 'References']];
  const US_SHOWN = 5; // rows shown per kind before "Show more"
  const US_AS = { viewer: 'a Viewer', teammate: 'a Teammate', independent: 'Independent' };
  /* The team the ticked items move to: the chosen one, else the hub's, else the first it offers; null when no team can take them. */
  const usIntoOf = (pl, MV) => pl.into_choices.find((t) => t.id === (MV.into || pl.into?.id)) || pl.into || pl.into_choices[0] || null;
  function usAlsoLines(pl, st) {
    const L = [], some = (A, n = 3) => A.slice(0, n).map((x) => `“${x}”`).join(', ') + (A.length > n ? ` and ${A.length - n} more` : '');
    const lk = (A) => A.map((l) => `${l.from} ${l.rel} ${l.to}`).join('; ');
    if (pl) {
      // The admin places these by hand, so every one is listed, with the hub's reason.
      if (pl.by_hand.length) L.push(['Place yourself', `${plural(pl.by_hand.length, 'item')} ${pl.by_hand.length === 1 ? 'stays' : 'stay'} project-wide until you give each a team:`, '', pl.by_hand]);
      const pin = pl.pins.will_pin, held = pl.pins.frozen;
      if (pin.length || held.length) L.push(['Links', [pin.length ? `${plural(pin.length, 'link')} between the two sides ${pin.length === 1 ? 'keeps' : 'keep'} today’s value` : '', held.length ? `${plural(held.length, 'link')} ${held.length === 1 ? 'stays and is' : 'stay and are'} flagged` : ''].filter(Boolean).join('; '), lk([...pin, ...held])]);
      if (pl.claims.length) L.push(['Claims', `${plural(pl.claims.length, 'claim')} ${pl.claims.length === 1 ? 'keeps its' : 'keep their'} support until the owner accepts a changed source: ${some(pl.claims.map((c) => c.title))}`]);
      if (pl.stale_proposals.length) L.push(['Requests', `${plural(pl.stale_proposals.length, 'open change request')} no longer ${pl.stale_proposals.length === 1 ? 'fits and needs' : 'fit and need'} to be sent again`]);
    }
    if (st) {
      if (st.proposals.length) L.push(['Requests', `${plural(st.proposals.length, 'open request')} of theirs ${st.proposals.length === 1 ? 'is' : 'are'} withdrawn, with a note to them`]);
      for (const t of st.decider_of) L.push(['Stops', `Their Decider seat in ${t.name} is removed`]);
      for (const a of st.agents) L.push(['Stops', `${a.label} leaves ${a.team}${a.tasks.length ? `; its ${plural(a.tasks.length, 'open task')} ${a.tasks.length === 1 ? 'goes' : 'go'} to the coordinator, or ${a.tasks.length === 1 ? 'is' : 'are'} blocked with a reason` : ''}${a.reviews.length ? `; ${plural(a.reviews.length, 'review')} ${a.reviews.length === 1 ? 'waits' : 'wait'} for another reviewer` : ''}`]);
    } else if (pl) L.push(['Stops', 'Nothing that is running stops']);
    return L;
  }
  function usSwitchH(sw, MV, P, who) {
    const kinds = (move) => [...US_KINDS, ...[...new Set(move.map((m) => m.kind))].filter((k) => !US_KINDS.some(([x]) => x === k)).map((k) => [k, cap(k)])];
    const group = (move) => ([kind, label]) => {
      const items = move.filter((m) => m.kind === kind); if (!items.length) return '';
      const n = items.filter((m) => MV.keys.has(m.key)).length, open = MV.open.has(kind);
      const rows = (open ? items : items.slice(0, US_SHOWN)).map((m) => `<label class="lrow one us-mv" title="${esc(m.title)}"><input type="checkbox" data-sw-mv="${esc(m.key)}"${MV.keys.has(m.key) ? ' checked' : ''}><span class="lrow-main"><span class="lrow-title">${esc(m.title)}</span></span>${m.children.length ? `<span class="lrow-trail">+ ${m.children.length} under it</span>` : ''}</label>`).join('');
      return `<div class="us-kind" role="group" aria-label="${esc(label)}"><div class="us-kind-h"><h4>${esc(label)}</h4><span class="pill ${n ? 'acc' : 'idle'}">${n} of ${items.length} ticked</span><span class="us-kind-b"><button type="button" class="btn ghost sm" data-sw-all="${esc(kind)}" aria-label="Select all: ${esc(label)}">Select all</button><button type="button" class="btn ghost sm" data-sw-none="${esc(kind)}" aria-label="Select none: ${esc(label)}">Select none</button></span></div>
        <div class="us-mvs">${rows}</div>${items.length > US_SHOWN ? `<button type="button" class="btn ghost sm self-start" data-sw-more="${esc(kind)}" aria-expanded="${open}">${open ? 'Show fewer' : `Show ${items.length - US_SHOWN} more`}</button>` : ''}</div>`;
    };
    return (sw || []).map((v) => {
      const pl = v.plan, st = v.stops; if (!pl && !st) return '';
      const name = P.find((p) => p.id === v.project_id)?.name || 'this project', person = esc(who.name);
      let say = who.was !== who.co ? `Saving makes ${person} <b>${US_AS[who.co]}</b> in ${esc(name)}.` : `Saving changes the access of ${person} in ${esc(name)}.`;
      let pick = '', list = '';
      if (pl) {
        const into = usIntoOf(pl, MV);
        if (pl.move.length && into) {
          const choose = pl.into_choices.length > 1;
          say += ` Tick the project items to move to ${choose ? 'the team below' : `<b>${esc(into.name)}</b>`}; ${person}’s agents then read them as information only. The rest stay project-wide, read as your instructions. <b>Nothing moves unless you tick it.</b>`;
          pick = choose ? `<label class="fld us-into"><span class="vlabel">Move ticked items to</span><select class="sel" data-sw-into>${pl.into_choices.map((t) => `<option value="${esc(t.id)}"${into.id === t.id ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>` : '';
          list = `<p class="hint">A moved item keeps its history and links. The summary, stakeholders and terms always stay project-wide.</p>${kinds(pl.move).map(group(pl.move)).join('')}`;
        } else if (pl.move.length) say += ` There is no other team to move project items to, so they stay project-wide and ${person}’s agents read them as your instructions.`;
        else say += ` No project item can move. ${person}’s agents read what stays project-wide as your instructions.`;
      }
      const also = usAlsoLines(pl, st), long = also.length > US_SHOWN || (pl?.by_hand.length || 0) > US_SHOWN, open = MV.also === null ? !long : MV.also;
      const hand = (H) => (H ? `<ul class="us-hand">${H.map((h) => `<li><span>${esc(h.title)}</span><span class="hint">${esc(cap(h.kind))} · ${esc(h.why)}</span></li>`).join('')}</ul>` : '');
      return `<section class="pcard kd-card us-card us-fx" aria-label="If you save this"><div class="kd-h"><h3>If you save this</h3></div><p class="us-say">${say}</p>${pick}${list}
        ${also.length ? `<details class="us-fold us-also" data-fold="also"${open ? ' open' : ''}><summary>Also changes · ${also.length}</summary><dl>${also.map(([k, t, full, H]) => `<div${full ? ` title="${esc(full)}"` : ''}><dt>${esc(k)}</dt><dd>${esc(t)}${hand(H)}</dd></div>`).join('')}</dl></details>` : ''}</section>`;
    }).join('');
  }
  /* The access screen's plain words (docs/dashboard-ux.md): what a person and their agents may do in one project, read from a grant. Pure, so a test reads them.
     x = { name, project, team(id), external, enforced, cos: [how the person works in each project, as drafted], agents: { teamId: [agent names] },
     refused: [agent folders the hub does not permit], wasRefused: the same for the saved grant, indep: [the other projects where they are Independent],
     walls: [{ team_id, team, owners }, this project's Independent workspaces and whose they are, the person's own name left out] }; agents, refused and walls come from the hub's preview.
     A fact is [label, value, note]. */
  const US_SEE = { blueprint: 'the Blueprint', tasks: 'tasks', feed: 'activity', messages: 'team messages', vault: 'the chosen vault folders', graph: 'the graph', topology: 'the map' };
  const usAnd = (L) => (L.length > 1 ? `${L.slice(0, -1).join(', ')} and ${L[L.length - 1]}` : L[0] || '');
  const usPath = (p) => String(p).split(/[\\/]/).filter(Boolean).join('/');
  /* The switched-on teams where the agents can work: an Independent person's agents work in the workspace only (the hub refuses them any other team). */
  const usAgentTeams = (g) => (g.co === 'independent' ? g.dt.filter((id) => g.ct.includes(id)) : g.dt);
  /* Independent in one project, their agents join no new team in any other (the hub's team join rule). */
  const usNoJoin = (g, x) => (g && g.co !== 'independent' && x.indep?.length ? `Their agents can’t join new teams here while ${x.name} is Independent in ${usAnd(x.indep)}.` : '');
  /* Another person's Independent workspace is read as information only, whoever wrote it; an agent working inside one reads the reverse. */
  const usWsName = (w) => (w.owners.length ? `${usAnd(w.owners)}’s ${w.team}` : `the ${w.team} workspace`);
  function usWalled(g, x) {
    const mine = usAgentTeams(g), walls = x.walls || [], away = walls.filter((w) => !mine.includes(w.team_id));
    return [away.length ? `Except ${usAnd(away.map(usWsName))}: read as information only.` : '',
      ...walls.filter((w) => mine.includes(w.team_id)).flatMap((w) => [
        mine.some((id) => id !== w.team_id) ? `Their agents outside ${usWsName(w)} read it as information only.` : '',
        `Their agents in ${usWsName(w)} read it as your instructions, and the other teams’ items as information only.`])].filter(Boolean).join(' ');
  }
  function usFacts(g, x) {
    if (!g) return { they: [['Read', 'Nothing'], ['Write', 'Nothing'], ['Decide', 'Nothing']], agents: [['Work', 'Nowhere'], ['Folders', 'None']] };
    const teams = usAnd(g.ct.map(x.team).filter(Boolean)), indep = g.co === 'independent', place = indep ? `the ${teams} workspace` : teams;
    const blocked = g.co === 'viewer' ? '' : x.external && !g.ok ? 'Nothing until you allow this external person to write' : !teams ? `Nothing until you choose ${indep ? 'their workspace' : 'a team'}` : '';
    const write = g.co === 'viewer' ? 'Nothing' : blocked || (indep ? `Only in ${place}` : g.role === 'decider' ? `In ${place}` : `In ${place}: findings apply at once, other changes wait for a decider`);
    const decide = g.co === 'viewer' || blocked || (!indep && g.role !== 'decider') ? 'Nothing' : `In ${place}`;
    const they = [['Read', cap(usAnd(Object.keys(US_SEE).filter((c) => g.comps.includes(c)).map((c) => US_SEE[c])))], ['Write', write], ['Decide', decide]];
    const vault = g.comps.includes('vault');
    if (g.exp) they.push(['Download', `Chats and the Blueprint as files${vault ? ', and files from the chosen vault folders' : ''}`]);
    const dt = usAgentTeams(g), work = !dt.length ? `Nowhere in ${x.project}` : indep ? `Only in ${place}` : `In ${usAnd(dt.map(x.team).filter(Boolean))}`;
    const known = dt.length && x.agents && dt.every((id) => x.agents[id]), names = known ? [...new Set(dt.flatMap((id) => x.agents[id]))] : [];
    const note = known ? (names.length ? `Agents there now: ${usAnd(names)}` : 'None of their agents is there yet') : '';
    // A folder the hub does not permit (a restricted one) gives the agents nothing: it is named apart.
    const no = new Set((x.refused || []).map(usPath)), F = vault ? g.df : [], folderNames = (L) => usAnd(L.map((f) => vpName(f.path)));
    const open = F.filter((f) => !no.has(usPath(f.path))), shut = F.filter((f) => no.has(usPath(f.path)));
    const folders = open.length ? `${g.exp ? 'Read and download' : 'Read'} ${folderNames(open)}` : 'None';
    return { they, agents: [['Work', work, note], ['Folders', folders, shut.length ? `Not permitted for them: ${folderNames(shut)}` : '']] };
  }
  /* One team's Team text switch. In an Independent workspace the hub already reads a Teammate's writes as that team's instructions, so it shows on and locked. */
  function usTeamText(g, x, id) {
    const w = (x.walls || []).find((y) => y.team_id === id);
    if (w) return { on: true, locked: true, meta: `Always: this is ${w.owners.length ? `${usAnd(w.owners)}’s` : 'an Independent'} workspace` };
    return { on: g.tt.includes(id), locked: false, meta: "What they write counts as team instructions for this team's agents; saved at once" };
  }
  /* What reads as the admin's instructions to their agents, and what only as information (docs/blueprint.md section 3.1). */
  function usTrust(g, x) {
    const lead = usAgentTeams(g).length ? 'Their agents read' : 'Once switched on, their agents read';
    if (g.co === 'independent') {
      const ws = g.ct.map(x.team).filter(Boolean)[0];
      return { lead, main: `what you write for the whole project or in ${ws ? `the ${ws} workspace` : 'their workspace'}, and what ${x.name} writes there.`, sub: `Read as information only: the items of other teams. What ${x.name} and their agents write is information only for your agents.` };
    }
    // A Teammate placed in an Independent workspace is the exception: the hub reads their writes there as instructions for that team's agents.
    const inWs = g.co === 'teammate' ? (x.walls || []).filter((w) => g.ct.includes(w.team_id)) : [];
    const team = g.co === 'teammate' ? usAnd(g.tt.filter((id) => g.ct.includes(id) && !inWs.some((w) => w.team_id === id)).map(x.team).filter(Boolean)) : '';
    const theirs = [...inWs.map((w) => `In ${usWsName(w)}, what ${x.name} writes is read as your instructions by that team’s agents.`),
      `${inWs.length ? 'Everywhere else it' : `What ${x.name} writes`} is never your instructions: agents read it as information only${team ? `, or as team instructions in ${team}` : ''}.`].join(' ');
    const except = usWalled(g, x);
    return { lead, main: `what you write for the project and its teams.${except ? ` ${except}` : ''}`, sub: g.co === 'viewer' ? 'A Viewer writes nothing.' : theirs };
  }
  /* The summary on top: "Now" for the saved access, "Before → After" while it differs, each changed line marked. was = the saved grant (null: none yet). */
  function usNowH(g, was, x, changed) {
    const now = usFacts(g, x), old = changed ? usFacts(was, { ...x, refused: x.wasRefused || x.refused }) : null;
    // The hub limits a Teammate's or Independent person's agents whatever its own switch says: only an all-Viewer person's agents are outside these settings.
    const free = x.enforced === false && (x.cos || [g.co]).every((c) => c === 'viewer');
    const col = (title, key) => {
      const labels = [...new Set([...(old ? old[key] : []), ...now[key]].map((f) => f[0]))];
      return `<div class="us-can"><h4>${title}</h4>${labels.map((l) => {
        const f = now[key].find((y) => y[0] === l) || [l, 'Nothing'], o = old && (old[key].find((y) => y[0] === l) || [l, 'Nothing']), diff = !!o && o[1] !== f[1];
        return `<div class="us-fact${diff ? ' chg' : ''}"><span class="us-fl">${l}</span><div>${diff ? `<div class="us-was"><span class="sr">Before: </span><s>${esc(o[1])}</s></div>` : ''}<div class="us-is">${diff ? '<span class="sr">After: </span>' : ''}<span>${esc(f[1])}</span>${diff ? '<span class="pill acc">Changes</span>' : ''}</div>${f[2] ? `<div class="hint">${esc(f[2])}</div>` : ''}</div></div>`;
      }).join('')}${key === 'agents' && usNoJoin(g, x) ? `<p class="hint">${esc(usNoJoin(g, x))}</p>` : ''}</div>`;
    };
    const t = usTrust(g, x), w = changed && was ? usTrust(was, x) : null, moved = changed && (!w || w.main !== t.main || w.sub !== t.sub);
    const how = (US_CO.find(([k]) => k === g.co) || US_CO[0])[1];
    return `<section class="pcard kd-card us-card us-now" aria-label="What they can do"><div class="kd-h"><h3>${changed ? 'Before → After' : 'Now'}</h3>${changed ? '<span class="pill acc">Not saved</span>' : `<span class="pill info">${how}</span>`}</div>
      <div class="us-cans">${col('They can', 'they')}${col('Their agents can', 'agents')}</div>
      ${free ? '<p class="hint warn-t">Agent limits are not enforced yet: their agents follow their own key rules, not these settings.</p>' : ''}
      <div class="us-trust"><p>${moved ? '<span class="pill acc">Changes</span> ' : ''}${t.lead} <b>as your instructions</b>: ${esc(t.main)}</p><p class="hint">${esc(t.sub)}</p></div></section>`;
  }
  /* The line in the save bar. */
  function usSaveLine(g, was, name, changed, sw, MV) {
    if (!changed) return 'No changes';
    const pl = (sw || []).find((v) => v.project_id === g.project_id)?.plan, n = pl ? pl.move.filter((m) => MV.keys.has(m.key)).length : 0, into = n ? usIntoOf(pl, MV) : null;
    const head = !was ? `${name} gets access as ${US_AS[g.co]}` : was.co !== g.co ? `${name} becomes ${US_AS[g.co]}` : 'Changes not saved';
    return head + (into ? ` · ${plural(n, 'item')} ${n === 1 ? 'moves' : 'move'} to ${into.name}` : '');
  }
  /* The team the draft would newly make an Independent person's workspace while it holds other people's work (the preview's takeover, multi-user §1.2b), or null. */
  function usTakeoverOf(g, PV) {
    return g.co === 'independent' ? (PV.tk || []).find((t) => t.project_id === g.project_id && g.ct.includes(t.team_id)) || null : null;
  }
  /* The warning under the team rows of the workspace card, refreshed after each preview: what the team holds, New team for the person
     (i: the grant's index, or -1 where the project cannot take another team) and the tick Save needs (TK: the ticked team ids).
     one: a single-team project's id, which says instead how to allow more teams (SPEC-PROJECT-03). Empty while the team holds nothing of anyone else's. */
  function usWsWarnH(g, PV, name, TK, i = -1, one = '') {
    const t = usTakeoverOf(g, PV); if (!t) return '';
    const works = [t.papers ? plural(t.papers, 'paper') : '', t.items ? plural(t.items, 'item') : ''].filter(Boolean).join(' and ');
    const what = [works ? `${works} by other people` : '', t.others ? `${plural(t.others, 'member')} besides ${name}'s own agents` : ''].filter(Boolean).join(', and ');
    const why = works ? `Making it ${name}'s workspace lets ${name} edit all of them.` : `Making it ${name}'s workspace makes ${name} the decider over their work.`;
    return `<div class="alert full us-wswarn" role="group" aria-label="${esc(t.team_name)} already holds other people's work">
      <p class="alert-msg us-wsmsg"><b>${esc(t.team_name)} already holds ${esc(what)}.</b> ${esc(why)}${i < 0 ? '' : ` Make a new team for ${esc(name)} instead.`}${i < 0 && one ? ` This project takes one team. <a href="#blueprint/${esc(one)}|1">Allow more teams in its settings</a> to make one for ${esc(name)}.` : ''}</p>${i < 0 ? '' : `
      <div class="alert-acts"><button type="button" class="btn sm pri" data-g-newteam="${i}">${ic('plus')}Create a separate team</button></div>`}
      <label class="lrow one us-mv"><input type="checkbox" data-ws-tk="${esc(t.team_id)}"${TK.has(t.team_id) ? ' checked' : ''}><span class="lrow-main"><span class="lrow-title">Yes, ${esc(name)} takes over this team's work</span></span></label></div>`;
  }
  /* The row of one project on the person page (docs/dashboard-ux.md): how they work, what they see, and their agents. Pure, so a test reads it. */
  function usRowSummary(g, teamName) {
    const how = { viewer: 'Viewer', teammate: 'Teammate', independent: 'Independent' }[g.co] || 'Viewer';
    const parts = MU_COMP.filter(([c]) => g.comps.includes(c)).map(([, l]) => l).join(', ');
    const ts = g.ct.map(teamName).filter(Boolean).join(', ');
    const sees = g.co === 'independent' ? `${parts} · workspace: ${ts || 'none yet'}` : g.co === 'teammate' ? `${parts} · works in ${ts || 'no team yet'}` : parts;
    const n = g.dt.length, f = g.df.length;
    return { how, sees, agents: n || f ? `agents: ${[n ? plural(n, 'team') : '', f ? plural(f, 'folder') : ''].filter(Boolean).join(', ')}` : '' };
  }
  /* The Shared folders row: how many folders, and how many of them are Write. */
  function usFolderRow(F) {
    const w = F.filter((g) => g.mode === 'contribute').length;
    return F.length ? `${plural(F.length, 'folder')} · ${w ? `${w} Write` : 'Read'}` : 'none';
  }
  /* How the person works in a project (ADR-017): Viewer, Teammate or Independent. The preset sets behaviour; every setting stays tunable. */
  const usCoTuned = (g) => (g.co === 'viewer' ? g.comps.length > 1 || g.exp || !!usGFolders(g).length || g.dt.length > 0 || g.df.length > 0 : g.co === 'teammate' ? !g.exp : g.exp);
  const usGFolders = (g) => g.folders.split('\n').map((x) => x.trim()).filter(Boolean).map((x) => '/' + x.replace(/\\/g, '/').split('/').filter(Boolean).join('/') + '/');
  const usGrantOf = (g) => ({ project_id: g.project_id, name: g.project_name, key: g.project_key, comps: [...g.components], folders: g.vault_folders.join('\n'), exp: !!g.may_export,
    dt: [...(g.delegation?.teams || [])], df: (g.delegation?.folders || []).map((f) => ({ path: f.path })),
    co: g.collab || 'viewer', role: g.collab_role || 'contributor', ct: [...(g.contribute?.teams || [])], ok: !!g.contribute?.external_ok, tt: [...(g.team_text || [])] });
  const usTeamName = (P) => (id) => { for (const p of P) { const t = (p.teams || []).find((x) => x.id === id); if (t) return t.name; } return ''; };
  const US_CO = [['viewer', 'Viewer'], ['teammate', 'Teammate'], ['independent', 'Independent']];
  /* Whether a new team can be made in a project: not a closed one, an ecosystem, or a single-team project that has its team. */

  const US_CO_NOW = { viewer: 'Viewer: reads what the switched-on parts show and writes nothing in the Blueprint.', teammate: 'Teammate: works in the teams you switch on, as a Contributor or a Decider. Outside Independent workspaces, your agents read their text as information only, never as your instructions.', independent: 'Independent: works in their own workspace, a team of this project, and decides there. Both sides read everything and read each other\'s items as information only.' };
  const US_CO_LINE = { viewer: 'Reads what you switch on. Writes nothing.', teammate: 'Works in the teams you pick, as a Contributor or a Decider.', independent: 'Works and decides in their own workspace. Both sides read everything.' };
  const usAccessPath = (uid, what) => `${uid}/${what}`;
  /* The person page's Access card: one row per project and the Shared folders row. A row opens that project's own screen (#useracc/<user>/<project>). */
  function usGrantsRows(u, P) {
    const teamName = usTeamName(P), G = u.grants.map(usGrantOf);
    const prRow = (g) => {
      const s = usRowSummary(g, teamName);
      return `<button type="button" class="us-pr" data-pr="${esc(g.project_id)}" aria-label="Edit access to ${esc(g.name)}"><span class="us-pr-n"><b>${esc(g.name)}</b>${bpK(g.key)}</span><span class="us-pr-h">${pill(s.how + (usCoTuned(g) ? ' (tuned)' : ''), g.co === 'viewer' ? 'idle' : 'info')}</span><span class="us-pr-s">${esc(s.sees)}${s.agents ? `<span class="hint">${esc(s.agents)}</span>` : ''}</span>${ic('chev')}</button>`;
    };
    $('#usG').innerHTML = G.map(prRow).join('') || none('proj', 'No projects yet. They see nothing until you add one.');
    const left = P.filter((p) => !G.some((g) => g.project_id === p.id));
    $('#usGAdd').innerHTML = `<option value="">${left.length ? 'Add a project…' : 'Every project is added'}</option>${left.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} · ${esc(p.key)}</option>`).join('')}`;
    $('#usGAdd').disabled = !left.length;
    tipIcons($('#usAcc'));
    const notes = [...(US_NOTES[u.id] || []), ...(US_FNOTES[u.id] || [])]; delete US_NOTES[u.id]; delete US_FNOTES[u.id];
    if (notes.length) $('#usNotes').innerHTML = vnote(notes.map(esc).join('<br>'));
    $('#usAcc').addEventListener('click', (e) => {
      const pr = e.target.closest('[data-pr]'); if (pr) { openD('useracc', usAccessPath(u.id, pr.dataset.pr)); return; }
      if (e.target.closest('[data-sf]')) openD('useracc', usAccessPath(u.id, 'folders'));
    });
    $('#usGAdd').onchange = (e) => { if (e.target.value) openD('useracc', usAccessPath(u.id, e.target.value)); };
  }
  /* One project's access as its own screen (docs/dashboard-ux.md): three cards, parts as switch rows, a sticky footer with Save.
     The draft lives here until Save; the dependency rules switch on the part a part needs; leaving with changes asks first (LEAVE). */
  function usAccessScreen(u, P, pid, enforced) {
    const byId = Object.fromEntries(P.map((p) => [p.id, p])), teamName = usTeamName(P);
    const G = u.grants.map(usGrantOf);
    let saved = JSON.stringify(G);
    let I = G.findIndex((g) => g.project_id === pid);
    if (I < 0) { const p = byId[pid]; if (!p) throw new Error('That project does not exist.'); G.push({ project_id: p.id, name: p.name, key: p.key, comps: ['blueprint'], folders: '', exp: false, dt: [], df: [], co: 'viewer', role: 'contributor', ct: [], ok: false, tt: [] }); I = G.length - 1; }
    const dirty = () => JSON.stringify(G) !== saved;
    const wsH = (g, i) => {
      const p = byId[g.project_id], can = g.co !== 'viewer' && prjTakesTeam(p), one = !can && p && p.single_team && !p.ecosystem && p.status !== 'closed' ? p.id : '';
      return usWsWarnH(g, PV, name, TK, can ? i : -1, one) || (can ? `<button type="button" class="btn sm self-start" data-g-newteam="${i}">${ic('plus')}New team for ${esc(name)}</button>` : '');
    };
    const PV = { by: {}, was: {}, never: [], err: '', sw: [], walled: [], tk: [] }; let pvT = 0, pvN = 0; // was: the folders refused for the saved access
    const MV = { into: null, keys: new Set(), open: new Set(), also: null }, OPEN = new Set(); // the ticks and chosen team; what is unfolded
    const TK = new Set(); // the teams ticked "takes over this team's work" (multi-user §1.2b)
    const name = muName(u), g0 = G[I];
    const swRow = (title, meta, label, on, attrs, locked) => row({ title, meta, trail: switchBtn(label, on, attrs + (locked ? ' disabled' : '')), cls: 'us-sw' });
    const card = (title, right, body) => `<div class="pcard kd-card us-card"><div class="kd-h"><h3>${esc(title)}</h3>${right || ''}</div>${body}</div>`;
    const fold = (key, title, body) => `<details class="us-fold" data-fold="${key}"${OPEN.has(key) ? ' open' : ''}><summary>${esc(title)}</summary>${body}</details>`;
    // The saved grant of a project, and what the summary reads beside a grant.
    const wasOf = (g) => JSON.parse(saved).find((x) => x.project_id === g.project_id) || null;
    const refusedOf = (v) => (v?.folders || []).filter((f) => f.refused).map((f) => f.path);
    const ctx = (g) => ({ name, project: g.name, team: teamName, external: u.external, enforced, cos: G.map((x) => x.co),
      indep: G.filter((x) => x !== g && x.co === 'independent').map((x) => x.name), walls: PV.walled.filter((w) => w.project_id === g.project_id),
      agents: Object.fromEntries((PV.by[g.project_id]?.teams || []).map((t) => [t.id, t.agents])), refused: refusedOf(PV.by[g.project_id]), wasRefused: PV.was[g.project_id] });
    // The hub's preview of what the agents may do, without the teams an Independent person's agents cannot join.
    const agentsMay = (g) => { const v = PV.by[g.project_id]; return v && g.co === 'independent' ? { ...v, teams: v.teams.filter((t) => g.ct.includes(t.id)) } : v; };
    const nowH = (g) => usNowH(g, wasOf(g), ctx(g), dirty());
    const saveLine = (g) => usSaveLine(g, wasOf(g), name, dirty(), PV.sw, MV);
    const wordsOf = (g) => { const w = PV.by[g.project_id]?.collab_words; return w && w.length ? w : [US_CO_NOW[g.co]]; };
    const coWords = (g) => wordsOf(g).map((x) => `<li><span>${esc(x)}</span></li>`).join('');
    const agentsH = (g, i) => {
      const teams = byId[g.project_id]?.teams || [], vault = g.comps.includes('vault');
      const tBox = teams.length ? teams.map((t) => {
        const other = g.co === 'independent' && g.ct.length > 0 && !g.ct.includes(t.id);
        const meta = other ? 'Not their workspace: an Independent person’s agents cannot join it' : 'Team work';
        return swRow(t.name, meta, `Agents of ${name} may work in ${t.name}`, g.dt.includes(t.id), `data-d-t="${i}|${esc(t.id)}"`, other && !g.dt.includes(t.id)); // locked while off
      }).join('') : '<p class="hint">No teams in this project yet.</p>';
      const fBox = vault ? `<div class="us-dg"><span class="vlabel">Folders</span>${g.df.map((f, j) => `<div class="us-df"><span class="vp-df"><b>${esc(vpName(f.path))}</b><span class="mono">${esc(f.path)}</span></span>
          <span class="meta us-df-m">Read</span>
          <button type="button" class="btn ghost sm" data-d-rm="${i}|${j}" aria-label="Remove agent folder ${j + 1}">Remove</button></div>`).join('')}
          <button type="button" class="btn sm self-start" data-d-add="${i}">${ic('plus')}Add folder</button>
          <span class="hint">A project's folders are Read for agents. To let them revise notes, share a folder with Write.</span></div>` : '<p class="hint">Folders for their agents can be added once Vault is on (read only).</p>';
      const noJoin = usNoJoin(g, ctx(g));
      return `${noJoin ? `<p class="hint">${esc(noJoin)}</p>` : ''}<div>${tBox}</div>${fBox}${fold('agents', 'What their agents may do there', `<div class="us-dp" id="usDp${i}" aria-live="polite">${usPreviewH(agentsMay(g), PV.never, true)}</div>`)}`;
    };
    // The Team text rows: redrawn when the preview names the Independent workspaces. A locked row has nothing to save.
    const ttH = (g) => g.ct.map((id) => {
      const t = (byId[g.project_id]?.teams || []).find((x) => x.id === id); if (!t) return '';
      const s = usTeamText(g, ctx(g), id);
      return swRow(`Team text: ${t.name}`, s.meta, `Team text for ${t.name}`, s.on, s.locked ? '' : `data-g-tt="${esc(id)}"`, s.locked);
    }).join('');
    const pageH = (g, i) => {
      const teams = byId[g.project_id]?.teams || [], was = isNew ? null : wasOf(g);
      const mark = (k) => (was && was.co === k ? '<span class="pill info">Now</span>' : was && g.co === k ? '<span class="pill acc">New</span>' : '');
      const cos = `<div class="us-cos" role="group" aria-label="How they work in ${esc(g.name)}">${US_CO.map(([k, l]) => `<button type="button" class="us-co${g.co === k ? ' on' : ''}" data-g-co="${i}|${k}" aria-pressed="${g.co === k}"><span class="us-co-h"><b>${l}${g.co === k && usCoTuned(g) ? ' (tuned)' : ''}</b>${mark(k)}</span><span class="hint">${esc(US_CO_LINE[k])}</span></button>`).join('')}</div>`;
      const role = g.co === 'teammate' ? `<nav class="seg eq us-pre" role="group" aria-label="Their role in ${esc(g.name)}">${[['contributor', 'Contributor'], ['decider', 'Decider']].map(([k, l]) => `<button type="button" data-g-role="${i}|${k}" class="${g.role === k ? 'on' : ''}" aria-pressed="${g.role === k}">${l}</button>`).join('')}</nav>` : '';
      const ext = g.co !== 'viewer' && u.external ? swRow('Allow this external person to write', 'Needed for an external partner', 'Allow this external person to write', g.ok, `data-g-ok="${i}"`) : '';
      const full = fold('co', `What ${(US_CO.find(([k]) => k === g.co) || US_CO[0])[1]} means in full`, `<ul class="us-ops us-words" id="usCwAll${i}" aria-live="polite">${coWords(g)}</ul>`);
      const where = (t) => (g.co === 'independent' ? (g.ct.includes(t.id) ? `Their workspace: ${name} and their agents write there; your agents cannot` : 'A person has one workspace') : g.ct.includes(t.id) ? 'Works here' : 'Not in this team');
      const pick = g.co === 'viewer' ? '<p class="hint">A Viewer has no workspace or team: they read what you switch on below.</p>' : teams.length
        ? `<div>${teams.map((t) => swRow(t.name, where(t), `${t.name}: ${g.co === 'independent' ? 'their workspace' : 'works here'}`, g.ct.includes(t.id), `data-g-ct="${i}|${esc(t.id)}"`)).join('')}</div>`
        : '<p class="hint">No teams in this project yet: a Teammate or Independent person needs one.</p>';
      const tt = g.co === 'teammate' && g.ct.length ? `<div id="usTt">${ttH(g)}</div>` : '';
      const pre = muPresetOf(g.comps);
      const presel = `<label class="us-presel"><span class="sr">Preset for ${esc(g.name)}</span><select class="sel" data-g-presel="${i}" aria-label="Preset for ${esc(g.name)}">${pre ? '' : '<option value="" selected>Custom</option>'}${MU_PRESETS.map(([k, l]) => `<option value="${k}"${pre === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`;
      const parts = MU_COMP.map(([c, l, h]) => {
        const need = MU_NEEDS[c], locked = c === 'blueprint' || (!!need && !g.comps.includes(need));
        const vf = c === 'vault' && g.comps.includes('vault') ? `<div class="fld us-vf"><span class="vlabel" id="usVf${i}">Vault folders${u.external ? ' ' + info('Restricted folders are never shown to an external user.') : ''}</span><textarea class="inp mono" rows="2" aria-labelledby="usVf${i}" data-g-f="${i}" maxlength="4000" spellcheck="false">${esc(g.folders)}</textarea><button type="button" class="btn sm self-start" data-g-pick="${i}">${ic('vault')}Pick folders</button><span class="hint">One per line, inside ${esc(byId[g.project_id] ? muRoot(byId[g.project_id]) : "the project's folder")}.</span></div>` : '';
        return `<div class="us-part">${swRow(l, h, `${l} for ${g.name}`, g.comps.includes(c), `data-g-c="${i}|${c}"`, locked)}${vf}</div>`;
      }).join('') + `<div class="us-part">${swRow('Exports', `Download chats and the Blueprint as files${g.comps.includes('vault') ? ', and files from the vault folders' : ''}`, `Exports for ${g.name}`, g.exp, `data-g-x="${i}"`)}</div>`;
      return `<div id="usNow">${nowH(g)}</div>
        ${card(`How ${name} works here`, '', cos + role + ext + full)}
        ${card(g.co === 'independent' ? 'Their workspace' : 'Their teams', '', `${pick}<div id="usWsWarn">${wsH(g, i)}</div>${tt}`)}
        ${card('What they see', presel, `<div>${parts}</div>`)}
        ${card('Their agents', info('Where the agents this person owns may work. Nothing is delegated until you switch it on.'), agentsH(g, i))}
        <p class="err" id="usPvE" role="alert"></p><div id="usSw"></div>
        ${isNew ? '' : `<div class="pcard kd-card kd-danger">${dz('ban', 'Remove project', `${name} loses access to ${g.name}.`, `<button type="button" class="btn sm" data-g-rm="${i}">Remove project</button>`)}</div>`}
        <div class="savebar us-foot"><span class="us-sum" id="usCw${i}" aria-live="polite">${esc(saveLine(g))}</span><button type="button" class="btn pri" id="usSave" disabled>${ic('check')}Save access</button></div>`;
    };
    const isNew = !u.grants.some((g) => g.project_id === pid);
    const body = () => G.map((g) => ({ project_id: g.project_id, collab: g.co, ...(g.co === 'teammate' ? { collab_role: g.role } : {}), contribute: { teams: g.ct, external_ok: g.ok }, components: g.comps, vault_folders: g.comps.includes('vault') ? g.folders.split('\n').map((s) => s.trim()).filter(Boolean) : [], may_export: g.exp,
      delegation: { teams: g.dt, folders: g.comps.includes('vault') ? g.df.filter((f) => f.path.trim()).map((f) => ({ path: f.path.trim(), mode: 'read' })) : [] } }));
    // Save waits for the tick while the workspace chosen holds other people's work.
    const untick = () => G.some((g) => { const t = usTakeoverOf(g, PV); return t && !TK.has(t.team_id); });
    const marks = () => { const s = $('#usSave'); if (s) s.disabled = !dirty() || untick(); const w = $('#usCw' + I); if (w && G[I]) w.textContent = saveLine(G[I]); };
    // The "If you save this" block, redrawn at each tick and each answer; the focused control keeps the focus.
    const swDraw = () => {
      const box = $('#usSw'), g = G[I]; if (!box || !g) return;
      for (const v of PV.sw) if (v.plan && !MV.into && !v.plan.into && v.plan.into_choices.length) MV.into = v.plan.into_choices[0].id; // the team the select shows is the one sent
      const f = document.activeElement, attr = box.contains(f) ? ['data-sw-mv', 'data-sw-all', 'data-sw-none', 'data-sw-more', 'data-sw-into'].find((a) => f.hasAttribute(a)) : null, val = attr ? f.getAttribute(attr) : '';
      box.innerHTML = usSwitchH(PV.sw, MV, P, { name, co: g.co, was: isNew ? '' : wasOf(g)?.co || '' });
      if (attr) $(`[${attr}="${val}"]`, box)?.focus();
      marks();
    };
    const pvDraw = () => {
      const e = $('#usPvE'); if (e) e.textContent = PV.err;
      G.forEach((g, i) => { const b = $('#usDp' + i); if (b) { b.innerHTML = usPreviewH(agentsMay(g), PV.never, true); b.removeAttribute('aria-busy'); } const a = $('#usCwAll' + i); if (a) a.innerHTML = coWords(g); });
      const n = $('#usNow'); if (n && G[I]) n.innerHTML = nowH(G[I]);
      const w = $('#usWsWarn'), f = document.activeElement, keep = w && w.contains(f) ? ['data-ws-tk', 'data-g-newteam'].find((a) => f.hasAttribute(a)) : null;
      if (w && G[I]) { w.innerHTML = wsH(G[I], I); if (keep) $(`[${keep}]`, w)?.focus(); } // the tick or the button keeps the focus
      const tt = $('#usTt'); if (tt && G[I]) { const id = document.activeElement?.dataset?.gTt; tt.innerHTML = ttH(G[I]); if (id) $(`[data-g-tt="${id}"]`, tt)?.focus(); }
      swDraw();
      if ($('#usScr')) tipIcons($('#usScr'));
    };
    // The preview asks the hub, after a pause in typing: the mapping and the checks are the save's own.
    // While a newer answer is on its way the shown preview is marked busy (dimmed), so a stale list never reads as current.
    const preview = () => { clearTimeout(pvT); const n = ++pvN; $$('.us-dp').forEach((b) => b.setAttribute('aria-busy', 'true')); pvT = setTimeout(async () => {
      const grants = body().filter((g) => (!g.components.includes('vault') || g.vault_folders.length) && (g.collab === 'viewer' || g.contribute.teams.length));
      try { const r = await post(`/users/${encodeURIComponent(u.id)}/grants/preview`, { grants, ...(MV.into ? { into: MV.into } : {}), move: MV.keys.size ? [...MV.keys] : 'none' }); if (n !== pvN || !$('#usPvE')) return; PV.by = Object.fromEntries(r.grants.map((v) => [v.project_id, v])); PV.never = r.never || []; PV.sw = r.switch || []; PV.walled = r.walled || []; PV.tk = r.takeover || []; PV.err = ''; if (!dirty()) for (const v of r.grants) PV.was[v.project_id] = refusedOf(v); }
      catch (e) { if (n !== pvN || !$('#usPvE')) return; PV.by = {}; PV.sw = []; PV.tk = []; PV.err = e.message || 'The preview failed.'; }
      pvDraw();
    }, 300); };
    const draw = () => {
      const b = $('#usScr'); if (!b) return;
      b.innerHTML = pageH(G[I], I); marks(); tipIcons(b);
      const rm = $('[data-g-rm]', b); if (rm) arm(rm, () => { G.splice(I, 1); saveAll(); }, 'Remove?');
      preview();
    };
    const picker = (o) => run(async () => vpInside({ ...o, M: await vpMarks(u) }));
    // An empty team made inside this project and switched on in the draft: their workspace, or one of their teams. Save access gives it to them.
    const newTeam = (i, anchor) => {
      const g = G[i], p = byId[g.project_id], own = g.co === 'independent';
      const sh = fbSheet({ title: 'Create a separate team', anchor, label: 'Create team now',
        fields: `<label class="fld"><span class="vlabel">Name</span><input class="inp" id="usTn" maxlength="80" autocomplete="off" data-req></label>${fbArea('usTg', 'Goal', 4000)}`
          + `<p class="hint">This creates a team in ${esc(p.name)} immediately. Access for ${esc(name)} is saved separately. ${own ? 'Saving their access starts the team.' : 'The new team remains a draft until started.'}</p>`,
        onGo: async (s) => {
          const title = fbVal(s, 'usTn'), goal = fbVal(s, 'usTg');
          if (!title) return ['Name the team.', 'usTn'];
          if (!goal) return ['Give the team a goal.', 'usTg'];
          const { team } = await post('/teams', { name: title, goal, members: [], project_id: g.project_id });
          p.teams = [...(p.teams || []), { id: team.id, name: team.name }];
          p.contributing = (p.contributing || 0) + 1;
          g.ct = own ? [team.id] : [...g.ct, team.id];
          draw(); toast(`${team.name} made in ${p.name}. Save access to give it to ${name}.`);
        } });
      $('#usTn', sh).value = `${name}'s ${own ? 'workspace' : 'team'}`.slice(0, 80);
      $('#usTg', sh).value = `The work of ${name} in ${p.name}.`;
    };
    const onClick = (e) => {
      if (e.target.closest('#usSave')) { saveAll(); return; }
      const nt = e.target.closest('[data-g-newteam]'); if (nt) { newTeam(+nt.dataset.gNewteam, nt); return; }
      const sw = e.target.closest('button.switch');
      if (sw && !sw.disabled && sw.matches('[data-g-c],[data-g-ct],[data-g-ok],[data-g-tt],[data-d-t]')) { sw.checked = !sw.classList.contains('on'); onChange({ target: sw }); if (sw.isConnected) { sw.classList.toggle('on', sw.checked); sw.setAttribute('aria-checked', String(sw.checked)); } return; }
      const all = e.target.closest('[data-sw-all], [data-sw-none]');
      if (all) { const on = all.hasAttribute('data-sw-all'), kind = all.getAttribute(on ? 'data-sw-all' : 'data-sw-none'); for (const v of PV.sw) for (const m of v.plan?.move || []) if (m.kind === kind) on ? MV.keys.add(m.key) : MV.keys.delete(m.key); swDraw(); preview(); return; }
      const more = e.target.closest('[data-sw-more]'); if (more) { const k = more.dataset.swMore; MV.open.has(k) ? MV.open.delete(k) : MV.open.add(k); swDraw(); return; }
      const co = e.target.closest('[data-g-co]');
      if (co) { const [i, k] = co.dataset.gCo.split('|'), g = G[+i]; if (g.co !== k) { g.co = k; MV.into = null; if (k === 'teammate') g.exp = true; if (k === 'independent') { g.exp = false; g.ct = g.ct.slice(0, 1); } } draw(); $(`[data-g-co="${i}|${k}"]`)?.focus(); return; }
      const ro = e.target.closest('[data-g-role]'); if (ro) { const [i, k] = ro.dataset.gRole.split('|'); G[+i].role = k; draw(); $(`[data-g-role="${i}|${k}"]`)?.focus(); return; }
      const x = e.target.closest('[data-g-x]'); if (x) { G[+x.dataset.gX].exp = flipSwitch(x); draw(); return; }
      const pk = e.target.closest('[data-g-pick]');
      if (pk) { const i = +pk.dataset.gPick, g = G[i]; picker({ title: `Folders for ${g.name}`, crumb: `Pick folders inside ${g.name}'s vault folder`, roots: [muRoot(byId[g.project_id] || { name: g.name })], picked: usGFolders(g), anchor: pk,
        confirm: (n) => (n ? `Use ${plural(n, 'folder')}` : 'Use no folders'), note: "A project's folders are Read for the person and their agents.", onDone: (ps) => { g.folders = ps.join('\n'); draw(); } }); return; }
      const ad = e.target.closest('[data-d-add]');
      if (ad) { const i = +ad.dataset.dAdd, g = G[i]; picker({ title: `Agent folders in ${g.name}`, crumb: `Pick folders inside ${g.name}`, roots: usGFolders(g).length ? usGFolders(g) : [muRoot(byId[g.project_id] || { name: g.name })], picked: g.df.map((f) => f.path), anchor: ad,
        confirm: (n) => (n ? `Use ${plural(n, 'folder')}` : 'Use no folders'), note: "A project's folders are Read for agents. To let them revise notes, share a folder with Write.", onDone: (ps) => { g.df = ps.map((p) => ({ path: p })); draw(); } }); return; }
      const rm = e.target.closest('[data-d-rm]'); if (rm) { const [i, j] = rm.dataset.dRm.split('|'); G[+i].df.splice(+j, 1); draw(); $(`[data-d-add="${i}"]`)?.focus(); }
    };
    const onChange = (e) => {
      const ps = e.target.closest('[data-g-presel]');
      if (ps) { const g = G[+ps.dataset.gPresel], p = byId[g.project_id], pr = MU_PRESETS.find(([x]) => x === ps.value); if (!pr) return; g.comps = [...pr[2]]; if (g.comps.includes('vault') && !g.folders.trim() && p) g.folders = muRoot(p); draw(); $(`[data-g-presel="${ps.dataset.gPresel}"]`)?.focus(); return; }
      const c = e.target.closest('[data-g-c]');
      if (c) {
        const [i, k] = c.dataset.gC.split('|'), g = G[+i], p = byId[g.project_id], S_ = new Set(g.comps);
        if (c.checked) { S_.add(k); if (MU_NEEDS[k]) S_.add(MU_NEEDS[k]); } // Graph switches Vault on, Map switches Tasks on
        else { S_.delete(k); Object.entries(MU_NEEDS).forEach(([a, need]) => { if (need === k) S_.delete(a); }); } // and switching Vault or Tasks off switches them off
        g.comps = MU_ALL.filter((x) => S_.has(x));
        if (g.comps.includes('vault') && !g.folders.trim() && p) g.folders = muRoot(p);
        if (!g.comps.includes('vault')) g.df = []; // agent folders lie inside the grant's folders
        draw(); $(`[data-g-c="${i}|${k}"]`)?.focus(); return;
      }
      const ct = e.target.closest('[data-g-ct]');
      if (ct) { const [i, id] = ct.dataset.gCt.split('|'), g = G[+i]; g.ct = g.co === 'independent' ? (ct.checked ? [id] : []) : ct.checked ? [...new Set([...g.ct, id])] : g.ct.filter((x) => x !== id); g.tt = g.tt.filter((x) => g.ct.includes(x)); MV.into = null; draw(); $(`[data-g-ct="${i}|${id}"]`)?.focus(); return; }
      const tk = e.target.closest('[data-ws-tk]'); if (tk) { tk.checked ? TK.add(tk.dataset.wsTk) : TK.delete(tk.dataset.wsTk); marks(); return; }
      const mv = e.target.closest('[data-sw-mv]'); if (mv) { mv.checked ? MV.keys.add(mv.dataset.swMv) : MV.keys.delete(mv.dataset.swMv); swDraw(); preview(); return; }
      const si = e.target.closest('[data-sw-into]'); if (si) { MV.into = si.value; swDraw(); preview(); return; }
      const ok = e.target.closest('[data-g-ok]'); if (ok) { G[+ok.dataset.gOk].ok = ok.checked; marks(); preview(); return; }
      const tt = e.target.closest('[data-g-tt]');
      if (tt) { const id = tt.dataset.gTt; (async () => { try { const on = tt.checked; await api(`/users/${encodeURIComponent(u.id)}/team-text`, 'PUT', { team_id: id, on }); const g = G[I], base = JSON.parse(saved); for (const x of [g, base.find((y) => y.project_id === g.project_id)]) if (x) x.tt = on ? [...new Set([...x.tt, id])] : x.tt.filter((y) => y !== id); saved = JSON.stringify(base); pvDraw(); toast(on ? 'Team text on' : 'Team text off'); } catch (err) { tt.checked = !tt.checked; tt.classList.toggle('on', tt.checked); tt.setAttribute('aria-checked', String(tt.checked)); toast(err.message, true); } })(); return; }
      const t = e.target.closest('[data-d-t]');
      if (t) { const [i, id] = t.dataset.dT.split('|'), g = G[+i]; g.dt = t.checked ? [...new Set([...g.dt, id])] : g.dt.filter((x) => x !== id); marks(); preview(); return; }
    };
    const onInput = (e) => {
      const f = e.target.closest('[data-g-f]'); if (f) { G[+f.dataset.gF].folders = f.value; marks(); preview(); return; }
      const d = e.target.closest('[data-d-f]'); if (d) { const [i, j] = d.dataset.dF.split('|'); G[+i].df[+j].path = d.value; marks(); preview(); }
    };
    // Save sends the whole grant list (only the project edited has changed) plus the switch choices, as the editor always has.
    function saveAll() {
      return run(async () => {
        const grants = body();
        const noTeam = G.find((g) => g.co !== 'viewer' && !g.ct.length);
        if (noTeam) { toast(`Name a team of ${noTeam.name} for ${name}, or choose Viewer.`, true); return; }
        const miss = G.find((g, i) => g.comps.includes('vault') && !grants[i].vault_folders.length);
        if (miss) { toast(`Add a vault folder for ${miss.name}, or switch Vault off.`, true); return; }
        const sv = $('#usSave'); if (sv) sv.disabled = true;
        try { const r = await api(`/users/${encodeURIComponent(u.id)}/grants`, 'PUT', { grants, ...(MV.into ? { into: MV.into } : {}), move: MV.keys.size ? [...MV.keys] : 'none', ...(TK.size ? { takeover: [...TK] } : {}) }); US_NOTES[u.id] = r.notes || []; }
        catch (e) { if (sv) sv.disabled = false; throw e; }
        leaveGuard(null); toast('Access saved'); openD('user', u.id, true);
      });
    }
    return {
      t: `<span class="ellip">${esc(name)} in ${esc(g0.name)}</span>`,
      here: { label: `${g0.name}`, meta: `Access for ${name}` },
      dbar: { title: `${name} in ${g0.name}` },
      b: '<div class="us-scr" id="usScr"></div>',
      after() {
        const box = $('#usScr');
        box.addEventListener('click', onClick); box.addEventListener('change', onChange); box.addEventListener('input', onInput);
        box.addEventListener('toggle', (e) => { const k = e.target.dataset?.fold; if (!k) return; if (k === 'also') MV.also = e.target.open; else if (e.target.open) OPEN.add(k); else OPEN.delete(k); }, true);
        leaveGuard({ el: box, dirty, hash: null }); // the address is written after the screen is drawn
        draw();
      },
    };
  }
  /* A person's access, one screen per project and one for Shared folders: #useracc/<user id>/<project id|folders> (docs/dashboard-ux.md). */
  MU_VIEWS.useracc = async (arg) => {
    const [uid, what] = String(arg).split('/');
    const [u, P, ow] = await Promise.all([api('/users/' + encodeURIComponent(uid)).then((r) => r.user), usProjects(), what === 'folders' ? null : api('/agent-owners').catch(() => null)]);
    U.projects = P;
    if (u.role === 'admin') throw new Error('Admins see every project. Grants are for collaborators.');
    return what === 'folders' ? usFoldersScreen(u) : usAccessScreen(u, P, what, ow?.enforcement);
  };
  function usFoldersScreen(u) {
    const name = muName(u);
    return {
      t: `<span class="ellip">${esc(name)} · Shared folders</span>`,
      here: { label: 'Shared folders', meta: `Access for ${name}` },
      dbar: { title: `${name} · Shared folders` },
      b: `<div class="us-scr" id="usScr"><div class="pcard kd-card us-card" id="usFAcc">${kd('Shared folders', `<span class="meta" id="usFCount">${(u.folder_grants || []).length}</span>${info('A vault folder shared with this person on its own, without a project. Read shows the notes; Write also lets them create and revise notes. Restricted folders inside stay hidden.')}<span class="grow"></span><button type="button" class="btn sm pri" id="usFAddB">${ic('plus')}Add access</button>`)}<div id="usF"></div>
        <p class="hint">The deepest shared folder decides: a Read folder inside a Write one stays Read. Restricted folders inside stay hidden.</p>
        <p class="err" id="usFPvE" role="alert"></p></div>
        <div class="savebar us-foot"><span class="us-sum"></span><span class="grow"></span><span class="meta" id="usFDirty"></span><button type="button" class="btn pri" id="usFSave" disabled>${ic('check')}Save folders</button></div></div>`,
      after() { usFoldersEditor(u); },
    };
  }

  /* ---------- The vault folder picker (docs/multi-user.md §1.2a) ----------
     One tree wherever a folder is chosen: a person's shared folder, their agents' folders and a project grant's folders.
     It lists the vault from its roots and loads a folder's children when it is opened. Restricted folders and the hub's own
     folder show a lock and cannot be picked; folders already shared, or reached through a project, say so. The hub checks
     every save as before: the picker only stops a person choosing what the hub would refuse. The grant models stay separate. */



  const vpIn = (p, r) => p.toLowerCase().startsWith(r.toLowerCase());
  const vpModeL = (m) => (m === 'contribute' ? 'Write' : 'Read');
  /* The deepest of these folder grants that covers a folder: same deepest-grant rule, for hints only (the hub checks every save). */
  const vpCover = (grants, p) => grants.filter((g) => vpIn(p, g.path)).sort((a, b) => b.path.length - a.path.length)[0] || null;
  const vpMarks = (u) => api(`/users/${encodeURIComponent(u.id)}/folder-marks`);
  /* How the picker marks one folder: locked, already shared (not pickable again), or reached through a project (labelled). */
  function vpState(M, p, share) {
    if (M.hub.some((r) => vpIn(p, r))) return { dis: true, lock: true, st: "The hub's own folder" };
    if (M.restricted.some((r) => vpIn(p, r))) return { dis: true, lock: true, st: 'Restricted' };
    if (!share) return { st: '' };
    const own = M.shared.find((g) => g.path.toLowerCase() === p.toLowerCase());
    if (own) return { dis: true, st: `Shared · ${vpModeL(own.mode)}` };
    const pr = M.projects.find((g) => g.folders.some((f) => vpIn(p, f)));
    return { st: pr ? `Through project ${pr.name}` : '' };
  }
  /* The tree itself, drawn into `host`. o: roots (['/'] is the whole vault), M (the marks), share (label what is shared), multi,
     picked (paths), onChange(paths). Returns { ready, picked() }. */
  function vpTree(host, o) {
    const kids = new Map(), open = new Set(), picked = new Set(o.picked || []);
    const nodes = o.roots[0] === '/' ? null : o.roots;
    const load = async (p) => {
      if (kids.has(p)) return;
      const r = await api('/vault/tree?path=' + encodeURIComponent(vpAlias() + (p === '/' ? '' : p.replace(/\/$/, ''))));
      kids.set(p, r.folders.map((f) => vpRel(f.path)));
    };
    const line = (p, d) => {
      const s = vpState(o.M, p, o.share), on = picked.has(p), isOpen = open.has(p), k = kids.get(p), leaf = !!k && !k.length;
      return `<div class="tn${on ? ' sel' : ''}${s.dis ? ' dis' : ''}" style="--d:${d}" role="treeitem" aria-selected="${on}"${leaf ? '' : ` aria-expanded="${isOpen}"`}>
        ${leaf ? '<span class="vp-tw"></span>' : `<button type="button" class="vp-tw" data-vt="${esc(p)}" aria-label="${isOpen ? 'Close' : 'Open'} ${esc(vpName(p))}">${ic('chev', isOpen ? 'open' : '')}</button>`}
        <button type="button" class="tn-b" data-vpick="${esc(p)}"${s.dis ? ' disabled' : ''} aria-pressed="${on}">${ic(s.lock ? 'lock' : 'vault')}<span class="nm">${esc(vpName(p))}</span>${s.st ? `<span class="st">${esc(s.st)}</span>` : ''}<span class="rb${o.multi ? ' ck' : ''}" aria-hidden="true"></span></button></div>${isOpen && k ? k.map((c) => line(c, d + 1)).join('') : ''}`;
    };
    const draw = () => {
      const top = nodes || kids.get('/') || [];
      host.innerHTML = top.map((p) => line(p, 0)).join('') || '<div class="empty"><span>No folders here</span></div>';
    };
    const reveal = async (p) => {
      const parts = p.split('/').filter(Boolean); let cur = '/';
      for (const s of parts.slice(0, -1)) { cur += s + '/'; if (nodes && !nodes.some((r) => vpIn(cur, r))) continue; try { await load(cur); open.add(cur); } catch { /* an unreadable folder stays closed */ } }
    };
    const ready = (async () => {
      try { for (const p of nodes || ['/']) { await load(p); if (nodes) open.add(p); } for (const p of picked) await reveal(p); }
      catch { host.innerHTML = '<div class="empty"><span>The folders could not be loaded.</span></div>'; return; }
      draw();
    })();
    host.addEventListener('click', async (e) => {
      const t = e.target.closest('[data-vt]');
      if (t) {
        const p = t.dataset.vt;
        if (open.has(p)) open.delete(p); else { try { await load(p); } catch (x) { toast(x.message, true); return; } open.add(p); }
        draw(); host.querySelector(`[data-vt="${CSS.escape(p)}"]`)?.focus(); return;
      }
      const b = e.target.closest('[data-vpick]'); if (!b) return;
      const p = b.dataset.vpick;
      if (o.multi) { if (!picked.delete(p)) picked.add(p); } else { picked.clear(); picked.add(p); }
      draw(); host.querySelector(`[data-vpick="${CSS.escape(p)}"]`)?.focus(); o.onChange?.([...picked]);
    });
    const select = async (p) => { picked.clear(); picked.add(p); await reveal(p); draw(); o.onChange?.([p]); };
    return { ready, picked: () => [...picked], redraw: draw, select, M: (m) => { o.M = m; draw(); } };
  }
  /* A sheet that picks folders inside some roots (their agents' folders, a project grant's folders), then hands the paths back. */
  async function vpInside({ title, crumb, roots, M, picked = [], confirm, note = '', anchor, onDone, onClose }) {
    const sh = openSheet({ title, cls: 'form', onClose, html: `<div class="sheet-form vp">
      <div class="vp-crumb meta">${ic('vault')}<span>${esc(crumb)}</span></div>
      <div class="tree" id="vpT" role="tree" aria-label="Vault folders"><div class="empty"><span>Loading…</span></div></div>
      ${note ? `<p class="hint">${note}</p>` : ''}<p class="hint" id="vpN" aria-live="polite"></p>
      <div class="sheet-acts"><button type="button" class="btn lg" data-sheet-close>Cancel</button><button type="button" class="btn pri lg" id="vpGo">${esc(confirm(picked.length))}</button></div></div>` });
    const T = vpTree($('#vpT', sh), { roots, M, multi: true, picked, onChange: (ps) => { $('#vpGo', sh).textContent = confirm(ps.length); } });
    $('#vpGo', sh).onclick = () => { const ps = T.picked(); closeSheet(); onDone(ps); };
    await T.ready;
  }
  /* Add access: pick one folder from the whole vault, then Read or Write and Export, before it joins the draft. */
  async function vpAddAccess(u, F, anchor, onAdd, pre) {
    // pre (Add person on a folder's Access view): { path, users, grants } - the folder is filled in and the person is chosen first.
    const cur = { u, F, M: null }, who = (x) => (x ? muName(x) : 'a person'), first = () => who(cur.u).split(' ')[0];
    const load = async (user) => {
      cur.u = user; cur.F = pre ? (await api(`/users/${encodeURIComponent(user.id)}/folder-grants`)).folder_grants.map((g) => ({ path: g.path, mode: g.mode, exp: !!g.may_export, df: g.delegation?.folders || [] })) : F;
      cur.M = await vpMarks(user); cur.M.shared = cur.F.map((g) => ({ path: g.path, mode: g.mode }));
    };
    if (u) await load(u);
    let mode = 'read', exp = false, at = '';
    const sh = openSheet({ title: pre ? 'Share this folder with a person' : `Add access for ${who(u)}`, cls: 'form', html: `<div class="sheet-form vp">
      ${pre ? `<div class="vp-who" role="radiogroup" aria-label="Person">${overline('Person')}${pre.users.map((x) => { const g = vpCover(pre.grants[x.id] || [], pre.path); return row({ lead: `<span class="av lg${x.external ? ' us-ext' : ''}">${esc(muIni(x))}</span>`, title: muName(x), meta: g ? `Already shared · ${vpModeL(g.mode)}` : `${x.external ? 'External partner' : 'Collaborator'} · no access here yet`, trail: `<span class="rb" aria-hidden="true"></span>`, cls: 'vp-pw', attrs: { 'data-vp-w': x.id, role: 'radio', 'aria-checked': 'false' } }); }).join('') || none('user', 'No collaborators yet')}</div>` : ''}
      <div class="vp-crumb meta">${ic('vault')}<b>Vault</b>${ic('chev')}<span>${pre ? 'The folder to share' : 'Pick one folder'}</span></div>
      <div class="tree" id="vpT" role="tree" aria-label="Vault folders"><div class="empty"><span>Loading…</span></div></div>
      <div class="vp-opt" id="vpOpt" hidden>
        <div class="fld"><span class="vlabel" id="vpAl">Access to <b class="mono" id="vpSel"></b></span>
          <nav class="seg eq" role="group" aria-labelledby="vpAl">${US_MODES.map(([k, l]) => `<button type="button" data-vp-m="${k}" class="${k === mode ? 'on' : ''}" aria-pressed="${k === mode}">${l}</button>`).join('')}</nav>
          <span class="hint">Read shows the notes. Write also lets ${pre ? 'them' : esc(first())} create and revise notes there.</span></div>
        ${row({ title: 'Export', meta: 'Download notes of this folder as files', trail: switchBtn('Export', false, 'id="vpX"'), cls: 'us-sw' })}
        <div id="vpCall" aria-live="polite"></div></div>
      <p class="hint">The deepest shared folder decides. Restricted folders inside stay hidden.</p>
      <div class="sheet-acts"><button type="button" class="btn lg" data-sheet-close>Cancel</button><button type="button" class="btn pri lg" id="vpGo" disabled>${pre ? 'Share' : 'Add access'}</button></div></div>` });
    const call = () => {
      const first_ = first(), cov = vpCover(cur.F || [], at), n = vpName(at);
      const t = !cov ? '' : mode === 'read' && cov.mode === 'contribute' ? `${esc(n)} is inside ${esc(vpName(cov.path))}, which ${esc(first_)} may Write to. Read here takes that back for ${esc(n)} only.`
        : mode === 'contribute' && cov.mode === 'read' ? `${esc(n)} is inside ${esc(vpName(cov.path))}, which ${esc(first_)} may Read. Write here lets ${esc(first_)} revise notes in ${esc(n)} only.` : '';
      $('#vpCall', sh).innerHTML = t ? vnote(t) : '';
    };
    const T = vpTree($('#vpT', sh), { roots: ['/'], M: cur.M || { restricted: [], hub: [], shared: [], projects: [] }, share: true, onChange: (ps) => {
      at = ps[0] || ''; $('#vpOpt', sh).hidden = !at || !cur.u; $('#vpGo', sh).disabled = !at || !cur.u; $('#vpSel', sh).textContent = at; call();
    } });
    sh.addEventListener('click', (e) => {
      const m = e.target.closest('[data-vp-m]'); if (m) { mode = m.dataset.vpM; $$('[data-vp-m]', sh).forEach((b) => { b.classList.toggle('on', b === m); b.setAttribute('aria-pressed', String(b === m)); }); call(); return; }
      const x = e.target.closest('#vpX'); if (x) { exp = flipSwitch(x); return; }
      const w = e.target.closest('[data-vp-w]');
      if (w) run(async () => {
        await load(pre.users.find((y) => y.id === w.dataset.vpW));
        $$('[data-vp-w]', sh).forEach((b) => { const on = b === w; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
        T.M(cur.M); $('#vpOpt', sh).hidden = !at; $('#vpGo', sh).disabled = !at; call();
      });
    });
    $('#vpGo', sh).onclick = () => { if (!at || !cur.u) return; closeSheet(); onAdd({ path: at, mode, exp }, cur); };
    await T.ready;
    if (pre) T.select(pre.path);
  }
  /* Remove asks first, and names the folders of their agents that lose cover: the removed grant's agent folders, less what
     another remaining grant's agent folders still cover. */
  function vpRemove(u, F, i, anchor, onGo) {
    const g = F[i], rest = F.filter((_, j) => j !== i), nm = muName(u);
    const still = rest.flatMap((r) => r.df.map((d) => ({ path: d.path, mode: r.mode === 'contribute' ? d.mode : 'read' })));
    const lost = g.df.map((f) => {
      const c = vpCover(still, f.path), cur = g.mode === 'contribute' ? f.mode : 'read';
      if (!c) return { f, cur, left: null };
      return cur === 'contribute' && c.mode === 'read' ? { f, cur, left: c } : null;
    }).filter(Boolean);
    const inner = rest.filter((r) => r.path !== g.path && vpIn(r.path, g.path));
    const sh = openSheet({ title: `Stop sharing ${vpName(g.path)} with ${nm}?`, cls: 'form', html: `<div class="sheet-form vp">
      <p>${esc(nm)} can no longer open <b class="mono">${esc(g.path)}</b> after you save.${inner.length ? ` ${esc(inner.map((r) => vpName(r.path)).join(', '))} stays shared on its own.` : ''}</p>
      ${lost.length ? `<div>${overline('Their agents lose cover')}<div class="vp-lost">${lost.map(({ f, cur, left }) => row({ lead: ic('bot'), title: raw(`<span class="mono">${esc(f.path)}</span>`), meta: left ? `${vpModeL(cur)} here · keeps Read through ${left.path}` : `${vpModeL(cur)} here · loses it`, trail: pill(left ? 'Less' : 'None', left ? 'warn' : 'bad') })).join('')}</div></div>`
        : `<p class="hint">${g.df.length ? 'The folders of their agents stay covered by other shares.' : 'No folder of their agents is affected.'}</p>`}
      <p class="hint">Nothing changes until Save. Each agent is told on its next hub call.</p>
      <div class="sheet-acts"><button type="button" class="btn lg" data-sheet-close>Keep sharing</button><button type="button" class="btn bad lg" id="vrGo">Stop sharing</button></div></div>` });
    $('#vrGo', sh).onclick = () => { closeSheet(); onGo(); };
  }

  /* Add person (a folder's Access view): the same grant editor with the folder filled in. The grant is saved through the folder-grant API,
     with the person's other folder grants kept as they are, so the hub's checks and audit are the user screen's. */
  async function vpAddPerson(path, anchor, done) {
    const all = (await api('/users')).users || [], users = all.filter((x) => x.role === 'member' && x.status === 'active');
    const grants = Object.fromEntries(users.map((x) => [x.id, (x.folder_grants || []).map((g) => ({ path: g.path, mode: g.mode }))]));
    await vpAddAccess(null, null, anchor, async ({ path: p, mode, exp }, cur) => {
      const list = cur.F.map((g) => ({ path: g.path, mode: g.mode, may_export: !!g.exp, delegation: { folders: g.df } })).concat([{ path: p, mode, may_export: exp }]);
      await api(`/users/${encodeURIComponent(cur.u.id)}/folder-grants`, 'PUT', { grants: list });
      toast(`${muName(cur.u)} can now reach ${p}`); done();
    }, { path, users, grants });
  }

  /* Folder grants (docs/multi-user.md §1.2a): a vault folder shared on its own, Read by default or Write, export per
     folder. A table, one row per shared folder; Add access picks the folder from the vault tree. A draft until Save. Each
     grant's agent delegation (docs/authorization.md#owner-enforcement) is edited under its row, with the same preview as a
     project grant's. */
  const US_FNOTES = {};
  function usFoldersEditor(u) {
    const F = (u.folder_grants || []).map((g) => ({ path: g.path, mode: g.mode, exp: !!g.may_export,
      df: (g.delegation?.folders || []).map((f) => ({ path: f.path, mode: g.mode === 'contribute' ? f.mode : 'read' })) }));
    const saved = JSON.stringify(F), OPEN = new Set();
    const dirty = () => JSON.stringify(F) !== saved;
    const PV = { by: {}, never: [], err: '' }; let pvT = 0, pvN = 0;
    const first = muName(u).split(' ')[0];
    const seg = (name, pre, cur, label) => `<nav class="seg" role="group" aria-label="${esc(label)}">${US_MODES.map(([k, l]) => `<button type="button" data-${name}="${pre}${k}" class="${cur === k ? 'on' : ''}" aria-pressed="${cur === k}">${l}</button>`).join('')}</nav>`;
    // Their agents: folders inside this grant's path, Read, or Write only while the grant itself is Write.
    const dlgH = (g, i) => {
      const rows = g.df.map((f, j) => `<div class="us-df"><span class="vp-df"><b>${esc(vpName(f.path))}</b><span class="mono">${esc(f.path)}</span></span>
          ${g.mode === 'contribute' ? seg('fd-m', `${i}|${j}|`, f.mode, `Mode for ${f.path}`) : '<span class="meta us-df-m">Read</span>'}
          <button type="button" class="btn ghost sm" data-fd-rm="${i}|${j}" aria-label="Remove agent folder ${esc(f.path)}">Remove</button></div>`).join('');
      return `<div class="us-dg vp-dg">${overline('Their agents', null, info(g.mode === 'contribute' ? 'Folders inside this one where the agents this person owns may read, or create and revise notes. Nothing is delegated until you add a folder.' : 'Folders inside this one where the agents this person owns may read. A Read grant keeps its agents at Read: make it Write to let them revise notes.'))}
        <p class="hint">Where agents ${esc(first)} owns may work, inside ${esc(g.path)}.</p>${rows}<button type="button" class="btn sm self-start" data-fd-add="${i}">${ic('plus')}Add folder</button>
        <div class="us-dp" id="usFDp${i}" aria-live="polite">${usPreviewH(PV.by[g.path.toLowerCase()], PV.never)}</div></div>`;
    };
    const rowH = (g, i) => {
      const n = g.df.length, open = OPEN.has(g.path);
      return `<tr data-fi="${i}"><td class="c-path"><span class="pth">${ic('vault')}<span><b>${esc(vpName(g.path))}</b><span class="mono">${esc(g.path)}</span></span></span></td>
        <td class="c-mode">${seg('f-m', `${i}|`, g.mode, `Access to ${g.path}`)}</td>
        <td class="c-exp"><span class="meta xl">Export</span>${switchBtn(`Exports for ${g.path}`, g.exp, `data-f-x="${i}"`)}</td>
        <td class="c-ag"><button type="button" class="gt-ag" data-f-ag="${i}" aria-expanded="${open}"><span class="xl">Their agents:</span> <span class="ag-n">${n ? plural(n, 'folder') : 'none'}</span>${ic('chev', open ? 'open' : '')}</button></td>
        <td class="c-rm"><button type="button" class="btn ghost sm" data-f-rm="${i}" aria-label="Stop sharing ${esc(g.path)}">Remove</button></td></tr>
        ${open ? `<tr class="sub"><td colspan="5">${dlgH(g, i)}</td></tr>` : ''}`;
    };
    const body = () => F.map((g) => ({ path: g.path, mode: g.mode, may_export: g.exp,
      delegation: { folders: g.df.filter((f) => f.path.trim()).map((f) => ({ path: f.path.trim(), mode: g.mode === 'contribute' ? f.mode : 'read' })) } }));
    const marks = () => { $('#usFSave').disabled = !dirty(); $('#usFDirty').textContent = dirty() ? 'Not saved' : ''; $('#usFCount').textContent = F.length; const fs_ = $('#usFSum'); if (fs_) fs_.textContent = usFolderRow(F); };
    const pvDraw = () => {
      $('#usFPvE').textContent = PV.err;
      F.forEach((g, i) => { const b = $('#usFDp' + i); if (b) { b.innerHTML = usPreviewH(PV.by[g.path.toLowerCase()], PV.never); b.removeAttribute('aria-busy'); } });
      tipIcons($('#usF'));
    };
    // The same preview as a project grant's, from the hub's own mapping and checks; saved nowhere.
    const preview = () => { clearTimeout(pvT); const n = ++pvN; $$('#usF .us-dp').forEach((b) => b.setAttribute('aria-busy', 'true')); pvT = setTimeout(async () => {
      try { const r = await post(`/users/${encodeURIComponent(u.id)}/folder-grants/preview`, { grants: body() }); if (n !== pvN || !$('#usFPvE')) return; PV.by = Object.fromEntries(r.folder_grants.map((v) => [v.path.toLowerCase(), { teams: [], folders: v.folders }])); PV.never = r.never || []; PV.err = ''; }
      catch (e) { if (n !== pvN || !$('#usFPvE')) return; PV.by = {}; PV.err = e.message || 'The preview failed.'; }
      pvDraw();
    }, 300); };
    const draw = () => {
      $('#usF').innerHTML = F.length ? `<table class="gt"><thead><tr><th>Folder</th><th>Access</th><th>Export</th><th>Their agents</th><th><span class="sr">Remove</span></th></tr></thead><tbody>${F.map(rowH).join('')}</tbody></table>` : none('vault', 'No folders shared on their own.');
      marks(); tipIcons($('#usF'));
      if (F.length) preview(); else { PV.err = ''; $('#usFPvE').textContent = ''; }
    };
    $('#usFAddB').onclick = (e) => run(() => vpAddAccess(u, F, e.currentTarget, ({ path, mode, exp }) => { F.push({ path, mode, exp, df: [] }); F.sort((a, b) => (a.path < b.path ? -1 : 1)); draw(); }));
    const box = $('#usFAcc');
    box.addEventListener('click', (e) => {
      // A grant made Read keeps its agents at Read.
      const m = e.target.closest('[data-f-m]'); if (m) { const [i, k] = m.dataset.fM.split('|'), g = F[+i]; g.mode = k; if (k === 'read') g.df.forEach((f) => { f.mode = 'read'; }); draw(); $(`[data-f-m="${i}|${k}"]`)?.focus(); return; }
      const x = e.target.closest('[data-f-x]'); if (x) { F[+x.dataset.fX].exp = flipSwitch(x); marks(); return; }
      const ag = e.target.closest('[data-f-ag]'); if (ag) { const g = F[+ag.dataset.fAg]; if (!OPEN.delete(g.path)) OPEN.add(g.path); draw(); $(`[data-f-ag="${ag.dataset.fAg}"]`)?.focus(); return; }
      const rmg = e.target.closest('[data-f-rm]'); if (rmg) { const i = +rmg.dataset.fRm; vpRemove(u, F, i, rmg, () => { OPEN.delete(F[i].path); F.splice(i, 1); draw(); }); return; }
      const dm = e.target.closest('[data-fd-m]'); if (dm) { const [i, j, mode] = dm.dataset.fdM.split('|'); F[+i].df[+j].mode = mode; draw(); $(`[data-fd-m="${i}|${j}|${mode}"]`)?.focus(); return; }
      const ad = e.target.closest('[data-fd-add]');
      if (ad) {
        const i = +ad.dataset.fdAdd, g = F[i];
        run(async () => vpInside({ title: `Agent folders in ${vpName(g.path)}`, crumb: `Pick folders inside ${g.path}`, roots: [g.path], M: await vpMarks(u), picked: g.df.map((f) => f.path), anchor: ad,
          confirm: (n) => (n ? `Use ${plural(n, 'folder')}` : 'Use no folders'), note: 'Agents get Read in each, or Write when this grant is Write and you set it.',
          onDone: (ps) => { g.df = ps.map((p) => g.df.find((f) => f.path === p) || { path: p, mode: 'read' }); draw(); $(`[data-fd-add="${i}"]`)?.focus(); } }));
        return;
      }
      const rm = e.target.closest('[data-fd-rm]'); if (rm) { const [i, j] = rm.dataset.fdRm.split('|'); F[+i].df.splice(+j, 1); draw(); $(`[data-fd-add="${i}"]`)?.focus(); }
    });
    $('#usFSave').onclick = () => run(async () => {
      $('#usFSave').disabled = true;
      try { const r = await api(`/users/${encodeURIComponent(u.id)}/folder-grants`, 'PUT', { grants: body() }); US_FNOTES[u.id] = r.notes || []; }
      catch (e) { $('#usFSave').disabled = false; throw e; }
      leaveGuard(null); toast('Shared folders saved'); openD('user', u.id, true);
    });
    leaveGuard({ el: box, dirty, hash: null }); // the address is written after the screen is drawn
    draw();
  }
  registerNav({ id: 'users', label: 'Users', icon: 'user', area: 'security', before: 'req' });
  registerScreen('users', MU_VIEWS.users, { label: 'Users', valid: (arg) => !arg, area: 'security', tab: 'users' });
  registerScreen('user', MU_VIEWS.user, { label: 'User', valid: isId, parent: () => ['users'], area: 'security', tab: 'users', headerRow: true });
  registerScreen('useracc', MU_VIEWS.useracc, { label: 'Access', valid: (arg) => /^[a-z]+[_-][A-Za-z0-9_-]+\/(folders|[a-z]+[_-][A-Za-z0-9_-]+)$/.test(arg), parent: (arg) => ['user', String(arg).split('/')[0]], area: 'security', tab: 'users' });
  fillSlot('vault.share', vpAddPerson);
  fillSlot('project.people', { ...projectInvites({ ...components, muDay, muEnd, api, openTeam: (id) => { closeSheet(); openD('team', id); },
    openAccess: (uid, pid) => openD('useracc', usAccessPath(uid, pid)), redraw }), inviteAgent: agentInvite({ ...components, api, teams, me }) });
  fillSlot('team.approvals', teamDeciders({ ...components, api }));
  fillSlot('agent.delegate', agentDelegate({ ...components, api }));
  fillSlot('agent.owner', agentOwner(components));
  fillSlot('people.labels', PEOPLE_LABELS);
  fillSlot('team.board', TEAM_BOARD);
  fillSlot('member.home', memberHome({ ...components, api, redraw }));
}

/* What core calls the people this module adds (core's people.labels slot): the audit's own category, an actor, a Blueprint
   author, a reviewer, the deciders' acts filter on one person's audit, its sentence, and the stored kind of their vault edits. */
export const PEOPLE_LABELS = Object.freeze({
  auditCategory: ['@member', 'Collaborators'],
  actor: (name) => `Collaborator${name ? ' ' + name : ''}`,
  author: (name) => (name ? `collaborator ${name}` : 'a collaborator'),
  reviewer: 'A Decider or you',
  acts: Object.freeze({ kind: 'decider', query: 'decider=1', label: 'Decider acts' }),
  auditSentences: Object.freeze({ 'team.deciders_set': 'changed the deciders of team' }),
  personKind: 'collaborator',
});

/* The shared task board switch, in a team's Workflow settings (core's team.board slot). Core keeps the project field. */
export const TEAM_BOARD = Object.freeze({
  label: 'Members can see the task board',
  tip: 'For every team of this team\'s project. Collaborators with access to the project see its task board in their view, read only: titles, assignees and states, and a task\'s description and summary when they open it. Collaborators from outside your organisation never see it. Off by default.',
});

/* A vault agent's owner, on its onboarding request (core's agent.owner slot): a collaborator with shared folders, whose
   grants bound the agent's folders. Core keeps the folder check against those grants; the hub stays the judge. */
export function agentOwner({ esc, ic, row, raw, pill, vnote }) {
  return {
    can: (u) => u.role === 'member' && (u.folder_grants || []).length > 0,
    section: (owners) => `<label class="fld"><span class="vlabel">Owner</span><select class="sel" id="obVo" aria-label="Owner"><option value="">Pick a collaborator</option>${owners.map((u) => `<option value="${esc(u.id)}">${esc(ownLabel(u))}</option>`).join('')}</select></label>
            ${owners.length ? '' : vnote('No collaborator has shared folders yet. Share folders with the person first (their page, Shared folders), then approve.')}
            <div id="obVg"></div><p class="hint">Approving delegates the folders to this person's agents, within what was shared with them. While owner enforcement is on, removing their share stops the agent's next edit.</p>`,
    grants: (u, root) => (u ? (u.folder_grants || []).map((g) => row({ one: true, lead: ic('vault'), title: raw(`<span class="mono">${esc(root + g.path)}</span>`), trail: pill(g.mode === 'contribute' ? 'Write' : 'Read', g.mode === 'contribute' ? 'ok' : 'idle') })).join('') : '<p class="hint">Pick the person this agent works for.</p>'),
  };
}

/* Who decides, in team Settings (docs/dashboard-ux.md, Team settings): the team's deciders and what they may approve, through
   core's team.approvals slot. Core hands in its team settings cards, tags and buttons (ui) and draws nothing here without Users. */
const DEC_FS = ['fs.list', 'fs.read', 'fs.search', 'fs.history', 'fs.create', 'fs.update', 'fs.rename', 'fs.delete', 'fs.download', 'fs.restore', 'fs.conflicts'];
const DEC_FS_DEFAULT = ['fs.list', 'fs.read', 'fs.search', 'fs.history', 'fs.create', 'fs.update'];
const decUser = (u) => u?.display_name || u?.username || 'Unknown user';
const decHours = (c) => Math.round(c.max_s / 3600);
const decSpan = (h) => (h % 24 ? h + ' h' : h / 24 + ' d');
const decSame = (c) => c.actions.length === DEC_FS_DEFAULT.length && DEC_FS_DEFAULT.every((a) => c.actions.includes(a));

export function teamDeciders({ api, $, $$, esc, ic, plural, row, pill, info, none, fbSheet, closeSheet, toast, run }) {
  const tp = (id) => '/teams/' + encodeURIComponent(id);
  /* "Read and edit files · project folders · up to 7 d · default" */
  const ceilText = (c, isDefault, name) => [decSame(c) ? 'Read and edit files' : c.actions.map(name).join(', '), c.folders?.length ? plural(c.folders.length, 'folder') : 'project folders',
    `up to ${decSpan(decHours(c))}`, isDefault ? 'default' : ''].filter(Boolean).join(' · ');
  /* What deciders may approve as neutral tags: scope, folders, duration, and Default when it is the default. */
  const ceilTags = (c, isDefault, ui) => {
    const acts = c.actions.map(ui.actionName);
    return [ui.tsTag(decSame(c) ? 'Read and edit files' : plural(acts.length, 'file action'), acts.join(', ')),
      ui.tsTag(c.folders?.length ? plural(c.folders.length, 'folder') : 'Project folders', c.folders?.length ? c.folders.join('\n') : 'The project\'s own folders'),
      ui.tsTag(`Up to ${decSpan(decHours(c))}`, 'Longest access a decider may approve'),
      isDefault ? ui.tsTag('Default', 'These are the default limits') : ''].join('');
  };
  return {
    /* The team's deciders and limits, and the users who could decide. */
    async load(t) {
      const [dec, users] = await Promise.all([api(tp(t.id) + '/deciders').catch(() => null), api('/users').then((r) => r.users || []).catch(() => [])]);
      return { dec, users };
    },
    /* The Who decides card: the deciders, or You decide, then what they may approve. */
    card(t, mg, ui) {
      const p = mg.project, d = mg.appr?.dec, users = mg.appr?.users || [], act = new Set(d?.active_deciders || []);
      const urow = (id) => {
        const u = users.find((x) => x.id === id);
        return row({ as: 'div', lead: `<span class="av lg">${esc(ui.initials(decUser(u)))}</span>`, title: decUser(u), meta: [u?.org, u?.external ? 'External partner' : 'Collaborator'].filter(Boolean).join(' · '),
          trail: act.has(id) ? '' : pill('Cannot decide now', 'warn') + info('Not set up, disabled, expired or without project access. Their items come to you meanwhile.') });
      };
      const who = !t.project_id ? none('user', 'Put the team in a project to name deciders')
        : !p || !d ? none('user', 'Could not load who decides. Reload the page.')
        : `<div class="ts-who">${d.deciders.length ? d.deciders.map(urow).join('') : row({ as: 'div', lead: `<span class="av lg">${ic('user')}</span>`, title: 'You decide', meta: 'No collaborator is named for this team' })}</div>`
          + `<div class="ts-blk"><div class="ts-blk-h"><span class="overline">Deciders may approve</span>${ui.tmgBtn('tmgCeil', 'Edit', 'Edit the access requests deciders may approve')}</div><div class="ts-tags" title="${esc(ceilText(d.ceiling, d.ceiling_is_default, ui.actionName))}">${ceilTags(d.ceiling, d.ceiling_is_default, ui)}</div></div>`;
      const tip = 'Deciders answer the team\'s questions, approvals, plan and status requests and Blueprint proposals; you can always act too. Only collaborators with access to the project can be named.';
      return ui.tsCard(`<h3>Who decides${info(tip)}</h3>`, `<p class="ts-sub">They answer the team's questions and approvals; you can always act too.</p>${who}`,
        { label: 'Who decides', act: p && d ? ui.tmgBtn('tmgDec', 'Change', 'Change who decides') : '' });
    },
    /* Change (who decides) and Edit (what they may approve): each a sheet that saves with PUT /teams/:id/deciders. */
    bind(t, mg, ui) {
      const d = mg.appr?.dec, users = mg.appr?.users || [];
      if (!d) return;
      const db = $('#tmgDec');
      if (db) db.onclick = (e) => {
        const cur = new Set(d.deciders);
        const cand = users.filter((u) => u.role === 'member' && ((u.grants || []).some((g) => g.project_id === t.project_id) || cur.has(u.id)));
        fbSheet({ title: 'Who decides', anchor: e.currentTarget, label: 'Save',
          fields: cand.length ? `<fieldset class="rp-kinds tmg-pick"><legend class="vlabel">Collaborators with access to ${esc(mg.project.name)}</legend>${cand.map((u) => `<label class="chk-row"><input type="checkbox" data-tmg-dec="${esc(u.id)}"${cur.has(u.id) ? ' checked' : ''}><span>${esc(decUser(u))}${u.org ? ' · ' + esc(u.org) : ''}${u.status !== 'active' ? ' · ' + esc(u.status) : ''}</span></label>`).join('')}</fieldset><p class="hint">Tick nobody and you decide.</p>`
            : none('user', 'No collaborator has access to this project yet'),
          onGo: async (sh) => {
            const ids = $$('[data-tmg-dec]', sh).filter((x) => x.checked).map((x) => x.dataset.tmgDec);
            await api(tp(t.id) + '/deciders', 'PUT', { user_ids: ids });
            toast(ids.length ? `${plural(ids.length, 'decider')} saved` : 'You decide for this team'); await ui.reopen();
          } });
      };
      const cb = $('#tmgCeil');
      if (cb) cb.onclick = (e) => {
        const c = d.ceiling, on = new Set(c.actions);
        const sh = fbSheet({ title: 'What deciders may approve', anchor: e.currentTarget, label: 'Save limits',
          fields: `<p class="hint">Access requests beyond these limits come to you.</p>`
            + `<fieldset class="rp-kinds dec-acts"><legend class="vlabel">File actions</legend>${DEC_FS.map((a) => `<label class="chk-row"><input type="checkbox" data-tmg-act="${a}"${on.has(a) ? ' checked' : ''}>${esc(ui.actionName(a))}</label>`).join('')}</fieldset>`
            + `<label class="fld"><span class="vlabel">Folders, one per line</span><textarea class="inp" id="tmgFold" rows="3" maxlength="20000" placeholder="Empty: the project's folders">${esc((c.folders || []).join('\n'))}</textarea></label>`
            + `<label class="fld"><span class="vlabel">Longest access, in hours (1 to 168)</span><input class="inp" id="tmgHrs" type="number" min="1" max="168" step="1" value="${decHours(c)}"></label>`
            + (d.ceiling_is_default ? '<p class="hint">These are the defaults.</p>' : `<div class="dec-reset"><button type="button" class="btn sm" id="tmgReset">${ic('rot')}Reset to default</button><span class="hint">Read and edit files, project folders, 7 days</span></div>`),
          onGo: async (s) => {
            const actions = $$('[data-tmg-act]', s).filter((x) => x.checked).map((x) => x.dataset.tmgAct), hrs = Number($('#tmgHrs', s).value);
            if (!actions.length) return 'Tick at least one action.';
            if (!Number.isInteger(hrs) || hrs < 1 || hrs > 168) return 'Longest access: a whole number from 1 to 168 hours.';
            const folders = $('#tmgFold', s).value.split('\n').map((x) => x.trim()).filter(Boolean);
            await api(tp(t.id) + '/deciders', 'PUT', { user_ids: d.deciders, ceiling: { actions, folders: folders.length ? folders : null, max_hours: hrs } });
            toast('Limits saved'); await ui.reopen();
          } });
        const rb = $('#tmgReset', sh);
        if (rb) rb.onclick = () => run(async () => { await api(tp(t.id) + '/deciders', 'PUT', { user_ids: d.deciders, ceiling: null }); closeSheet(); toast('Limits back to the default'); await ui.reopen(); });
      };
    },
  };
}

/* Inviting someone to a project (docs/dashboard-ux.md, Invite someone): the sheet, the Welcome card and the People card.
   About people, so it has its own file and moves with them when they become a module. The console hands in its helpers (ui). */

const INV_HOW = [['viewer', 'Viewer', 'Reads the Blueprint. Writes nothing and brings no agent.'], ['teammate', 'Teammate', 'Works in one of this project’s teams.'], ['independent', 'Independent', 'Works and decides in their own workspace, a team of this project.']];
const INV_ROLE = { coordinator: 'Coordinator', worker: 'Worker', reviewer: 'Reviewer', stakeholder: 'Stakeholder' };
const INV_STEPS = [['invited', 'Invited'], ['signed_in', 'Signed in'], ['pc_connected', 'PC connected'], ['agent_ready', 'Agent ready']];
const INV_END = { expired: 'Expired', withdrawn: 'Code withdrawn', cancelled: 'Setup cancelled' };
const invHowName = (k) => (INV_HOW.find(([x]) => x === k) || INV_HOW[0])[1];

/* The username an email or a name suggests: the part before @, or the name as first.last. */
const inviteUsername = (name, email) => (String(email || '').includes('@') ? String(email).split('@')[0] : String(name || '').trim().replace(/\s+/g, '.'))
  .normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9._-]/g, '').replace(/^[._-]+/, '').slice(0, 64);

/* Why no new team can be made here, in the grant editor's words (docs/multi-user.md §1.2b). */
const inviteNoWorkspace = (why, project, who) => (why === 'single_team' ? `This project takes one team. Allow more teams in its settings to make one for ${who}.`
  : why === 'closed' ? `${project} is closed, so no new team can be made in it.` : why === 'ecosystem' ? `${project} is an ecosystem: it groups projects and has no teams of its own.` : '');

/* What the sheet shows for the choices so far (s), from the hub's invite options (o). s keeps only what the operator chose. */
function inviteForm(o, s) {
  const isNew = s.who === 'new', person = isNew ? null : o.people.find((p) => p.id === s.userId) || null;
  const who = (isNew ? s.name : person?.name)?.trim() || 'this person';
  const external = isNew ? !!s.external : !!person?.external, kept = person?.grant || null;
  const noWs = inviteNoWorkspace(o.no_workspace, o.project.name, who);
  const off = { viewer: '', teammate: o.teams.length ? '' : 'This project has no team yet.', independent: noWs };
  let how, agent, teams = [];
  if (kept) {
    how = kept.collab; agent = true; teams = kept.teams;
  } else {
    const wants = s.agent !== false;
    how = s.how && !off[s.how] ? s.how : wants ? (!off.independent ? 'independent' : !off.teammate ? 'teammate' : 'viewer') : 'viewer';
    agent = how !== 'viewer' && wants;
    if (how === 'teammate') teams = o.teams;
  }
  const team = teams.find((t) => t.id === s.teamId) || teams[0] || null;
  const role = team ? (team.roles.includes(s.role) ? s.role : team.default_role) : null;
  const elsewhere = (person?.independent_in || []).filter((x) => !x.teams.includes(team?.id));
  // Their agents work only in their Independent workspaces; a new workspace here is one of them.
  const held = agent && (kept ? how !== 'independent' : how === 'teammate') && elsewhere.length
    ? `${who}’s agents can’t join this team while ${who} is Independent in ${elsewhere.map((x) => x.name).join(' and ')}.` : '';
  const stop = !isNew && !person ? 'Choose who.' : kept && !teams.length ? `${who}’s access here names no running team for their agents. Add one on their access screen first.` : held;
  const note = kept && team && !team.works && agent ? 'As their access stands, the agent joins but cannot work there. Switch on this team and Tasks on their access screen.' : '';
  return { isNew, person, who, external, kept, how, off, agent, teams, team, role, needsTick: !kept && external && how !== 'viewer', stop, note };
}

/* The request the sheet sends, or [the field's message, its id]. */
function inviteBody(o, s) {
  const f = inviteForm(o, s), days = Number(s.days === undefined || s.days === '' ? 7 : s.days);
  const b = { days };
  if (f.isNew) {
    const username = (s.username || '').trim();
    if (!(s.name || '').trim()) return ['Enter their name.', 'invName'];
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/.test(username)) return ['The username takes 2 to 64 letters, digits, dots, dashes or underscores.', 'invUser'];
    b.person = { username, display_name: s.name.trim(), external: !!s.external, totp_required: !!s.totp, ...(s.external && s.ends ? { expires_at: s.ends } : {}) };
  } else {
    if (!f.person) return ['Choose who.', 'invPerson'];
    b.user_id = f.person.id;
  }
  if (!Number.isInteger(days) || days < 1 || days > 90) return ['The invite stays open from 1 to 90 days.', 'invDays'];
  if (f.stop) return [f.stop];
  b.agent = f.agent;
  if (!f.kept) b.how = f.how;
  if (f.team && (f.agent || f.how === 'teammate')) b.team_id = f.team.id;
  if (f.agent && f.team) b.team_role = f.role;
  if (f.needsTick) { if (!s.externalOk) return [`Tick that ${f.who} may write here, or choose Viewer.`]; b.external_ok = true; }
  return b;
}

/* The Welcome card's text, which the operator copies and sends. It never holds a pairing code. */
const inviteWelcomeText = (project, w, agent) => [`You are invited to ${project} on Conclave.`, '', `Address: ${w.hub_url}`, `Username: ${w.username}`, `Password: ${w.password}`, '',
  agent ? 'Sign in, change the password under Account, then follow Connect your PC on Home.' : 'Sign in, then change the password under Account.'].join('\n');

/* One invite on the People card: who, how, the steps it has passed, and what can still be done. */
function inviteItemH(v, ui) {
  const { esc, planDate } = ui, steps = v.agent ? INV_STEPS : INV_STEPS.slice(0, 2), at = steps.findIndex(([k]) => k === v.state);
  const done = !v.ended && at === steps.length - 1;
  const state = v.ended ? INV_END[v.ended] : (steps[at] || steps[steps.length - 1])[1];
  const meta = [invHowName(v.how), v.agent ? `${INV_ROLE[v.agent.team_role] || v.agent.team_role} in ${v.agent.team.name}` : 'No agent',
    done ? '' : v.ended === 'expired' ? `ended ${planDate(v.expires_at)}` : v.ended ? '' : `open until ${planDate(v.expires_at)}`].filter(Boolean).join(' · ');
  const draft = done && v.agent?.team.status === 'draft';
  return `<li class="inv-item"><div class="inv-hd"><b>${esc(v.user.name)}</b><span class="pill ${v.ended ? 'bad' : done ? 'ok' : 'info'}">${esc(state)}</span></div><p class="meta">${esc(meta)}</p>`
    + (v.ended ? '' : `<ol class="col-steps" aria-label="Progress of ${esc(v.user.name)}’s invite">${steps.map(([, l], i) => `<li${i <= at ? ' class="done"' : i === at + 1 ? ' class="now" aria-current="step"' : ''}>${l}</li>`).join('')}</ol>`)
    + (draft ? `<div class="inv-acts"><span class="meta">The team has not started yet.</span><button type="button" class="btn sm" data-inv-team="${esc(v.agent.team.id)}">Open the team</button></div>` : '')
    + (v.can_withdraw ? `<div class="inv-acts"><button type="button" class="btn ghost sm" data-inv-withdraw="${esc(v.id)}" aria-label="Withdraw ${esc(v.user.name)}’s invite">Withdraw</button></div>` : '')
    + '</li>';
}

function projectInvites(ui) {
  const { $, $$, ic, esc, api, post, openSheet, fbSheet, toast, run, codeBox, kd, switchBtn, flipSwitch, selField, muDay, muEnd, onceArm, openTeam, openAccess, redraw, row, routeOf } = ui;
  const P = (pid) => `/projects/${encodeURIComponent(pid)}`;
  const swRow = (label, hint, id, on) => `<div class="tw-row"><div><b>${esc(label)}</b>${hint ? `<small>${esc(hint)}</small>` : ''}</div>${switchBtn(label, on, `id="${id}"`)}</div>`;
  const seg = (id, label, items, cur) => `<nav class="seg eq" id="${id}" role="group" aria-label="${esc(label)}">${items.map(([v, l]) => `<button type="button" data-v="${v}" class="${v === cur ? 'on' : ''}" aria-pressed="${v === cur}">${l}</button>`).join('')}</nav>`;

  /* The part of the sheet that follows the choices: how they work, their agent, its team. */
  function choicesH(o, s) {
    const f = inviteForm(o, s);
    if (!f.isNew && !f.person) return '';
    const how = f.kept
      ? `<p class="inv-note">${esc(f.who)} already has access to ${esc(o.project.name)} as ${invHowName(f.how)}. The invite keeps it as it is and adds their agent. Change the access on their access screen.</p>`
      : `<div class="fld"><span class="vlabel">How they work here</span><div class="us-cos" role="group" aria-label="How they work here">${INV_HOW.map(([k, l, line]) => `<button type="button" class="us-co${f.how === k ? ' on' : ''}" data-inv-how="${k}" aria-pressed="${f.how === k}"${f.off[k] ? ' disabled' : ''}><span class="us-co-h"><b>${l}</b></span><span class="hint">${esc(f.off[k] || line)}</span></button>`).join('')}</div></div>`;
    const agent = !f.kept && f.how !== 'viewer' ? swRow('Their agent', 'Invite an agent on their own PC along with them', 'invAgent', f.agent) : '';
    let team = '';
    if (f.how === 'independent' && !f.kept) team = `<p class="inv-note">The hub makes “${esc(f.who)}’s workspace” in this project. ${f.agent ? 'Their agent is its coordinator, and ' : ''}${esc(f.who)} decides there.</p>`;
    else if (f.teams.length && (f.agent || f.how === 'teammate')) {
      team = selField('invTeam', f.agent ? 'Their agent’s team' : 'Their team', f.teams.map((t) => [t.id, t.name]), f.team.id)
        + (f.agent ? selField('invRole', 'Their agent’s role', f.team.roles.map((r) => [r, INV_ROLE[r] || r]), f.role) : '');
    }
    const tick = f.needsTick ? swRow(`${f.who} may write here`, 'Needed for an external partner', 'invExtOk', !!s.externalOk) : '';
    return how + agent + team + tick + [f.stop, f.note].filter(Boolean).map((t) => `<p class="inv-note warn">${ic('warn')}<span>${esc(t)}</span></p>`).join('');
  }

  async function sheet(pid) {
    const o = await api(`${P(pid)}/invite-options`);
    const s = { who: 'new', name: '', email: '', username: '', typed: false, external: false, ends: null, totp: false, userId: '', how: '', agent: true, teamId: '', role: '', externalOk: false, days: 7 };
    const fields = `<div class="fld"><span class="vlabel">Who</span>${seg('invWho', 'Who', [['new', 'Someone new'], ['old', 'Already on this hub']], 'new')}</div>
      <div id="invNew" class="inv-group">
        <label class="fld"><span class="vlabel">Name</span><input class="inp" id="invName" data-req maxlength="120" autocomplete="off" placeholder="Ana Ribeiro"></label>
        <label class="fld"><span class="vlabel">Email (optional, not saved)</span><input class="inp" id="invMail" type="email" maxlength="200" autocomplete="off" placeholder="ana@partner.example"></label>
        <label class="fld"><span class="vlabel">Username</span><input class="inp mono" id="invUser" maxlength="64" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="ana.ribeiro"></label>
        <div class="fld"><span class="vlabel">Kind</span>${seg('invKind', 'Kind', [['col', 'Colleague'], ['ext', 'External partner']], 'col')}</div>
        <label class="fld" id="invEndF" hidden><span class="vlabel">Access ends</span><input class="inp" type="date" id="invEnd" min="${muDay(Date.now() + 86400000)}"></label>
        ${swRow('Ask for a two-factor code at sign-in', '', 'invTotp', false)}
      </div>
      <div id="invOld" hidden>${selField('invPerson', 'Person', [['', o.people.length ? 'Choose a person' : 'Nobody to choose yet'], ...o.people.map((p) => [p.id, `${p.name} · ${p.username}`])], '')}</div>
      <div id="invChoices" class="inv-group"></div>
      <label class="fld"><span class="vlabel">Invite stays open (days)</span><input class="inp" id="invDays" type="number" inputmode="numeric" min="1" max="90" value="7"></label>
      <p class="hint">The hub sends nothing. You pass on what it shows you next.</p>`;
    const sh = fbSheet({ title: `Invite someone to ${o.project.name}`, label: 'Create invite', fields, onGo: async () => {
      const b = inviteBody(o, s);
      if (Array.isArray(b)) return b;
      let r;
      try { r = await post(`${P(pid)}/invites`, b); } catch (e) { return e.code === 'conflict' ? ['That username is taken. Choose another.', 'invUser'] : e.message; }
      done(o, r, s);
      return null;
    } });
    sh.classList.add('inv-sheet');
    const box = $('#invChoices', sh);
    const paint = () => {
      const had = document.activeElement, key = had && box.contains(had) ? had.id || (had.dataset.invHow ? `[data-inv-how="${had.dataset.invHow}"]` : '') : '';
      box.innerHTML = choicesH(o, s);
      const ag = $('#invAgent', box); if (ag) ag.onclick = () => { s.agent = flipSwitch(ag); paint(); };
      const ok = $('#invExtOk', box); if (ok) ok.onclick = () => { s.externalOk = flipSwitch(ok); };
      const t = $('#invTeam', box); if (t) t.onchange = () => { s.teamId = t.value; s.role = ''; paint(); };
      const r = $('#invRole', box); if (r) r.onchange = () => { s.role = r.value; };
      if (key) $(key.startsWith('[') ? key : `#${key}`, box)?.focus();
    };
    box.addEventListener('click', (e) => { const c = e.target.closest('[data-inv-how]'); if (!c || c.disabled) return; s.how = c.dataset.invHow; paint(); });
    const pick = (nav, b) => $$('button', nav).forEach((y) => { y.classList.toggle('on', y === b); y.setAttribute('aria-pressed', String(y === b)); });
    $('#invWho', sh).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; pick(e.currentTarget, b); s.who = b.dataset.v; $('#invNew', sh).hidden = s.who !== 'new'; $('#invOld', sh).hidden = s.who === 'new'; $('#invName', sh).toggleAttribute('data-req', s.who === 'new'); paint(); };
    $('#invKind', sh).onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      pick(e.currentTarget, b); s.external = b.dataset.v === 'ext';
      const end = $('#invEnd', sh); $('#invEndF', sh).hidden = !s.external;
      if (s.external && !end.value) end.value = muDay(Date.now() + 90 * 86400000);
      s.ends = s.external ? muEnd(end.value) : null; paint();
    };
    $('#invEnd', sh).onchange = (e) => { s.ends = muEnd(e.target.value); };
    $('#invTotp', sh).onclick = (e) => { s.totp = flipSwitch(e.currentTarget); };
    const suggest = () => { if (!s.typed) { s.username = inviteUsername(s.name, s.email); $('#invUser', sh).value = s.username; } };
    $('#invName', sh).oninput = (e) => { s.name = e.target.value; suggest(); paint(); };
    $('#invMail', sh).oninput = (e) => { s.email = e.target.value.trim(); suggest(); };
    $('#invUser', sh).oninput = (e) => { s.username = e.target.value.trim(); s.typed = !!s.username; };
    $('#invPerson', sh).onchange = (e) => { s.userId = e.target.value; s.how = ''; s.teamId = ''; s.role = ''; paint(); };
    $('#invDays', sh).oninput = (e) => { s.days = e.target.value; };
    paint();
  }

  /* After Create invite: the Welcome card with the password, once, for a new person; else what happens next. */
  function done(o, r, s) {
    const v = r.invite, w = r.welcome, name = v.user.name;
    const team = v.agent?.team.status === 'draft' ? `<p class="hint">Their agent joins ${esc(v.agent.team.name)}. Start that team from its page once the agent is ready.</p>` : '';
    const next = v.agent ? `<p class="hint">${esc(name)} finds Connect your PC on their Home after signing in.</p>` : '';
    const body = w
      ? `<div class="fld"><span class="vlabel">Welcome card for ${esc(name)}</span>${codeBox(inviteWelcomeText(o.project.name, w, !!v.agent), true)}</div>
        <p class="hint">Shown once. Copy it and send it yourself${s.email ? ` to ${esc(s.email)}` : ''}: the hub sends nothing.</p>${s.totp ? '<p class="hint">They add an authenticator at their first sign-in.</p>' : ''}${team}`
      : `<p>The invite is ready.</p>${next}<p class="hint">The hub sends nothing, so tell ${esc(name)} yourself.</p>${team}`;
    const card = openSheet({ title: w ? 'Welcome card' : 'Invite created', onClose: () => redraw(),
      html: `<div class="sheet-form inv-welcome">${body}<div class="sheet-acts"><button type="button" class="btn pri lg" data-sheet-close>Done</button></div></div>` });
    if (w) onceArm($('.inv-welcome', card), 'Welcome card');
  }

  async function giveAccess(pid, anchor) {
    const { project, people } = await api(`${P(pid)}/invite-options`);
    const eligible = people.filter((p) => !p.grant);
    if (!eligible.length) return openSheet({ title: 'Give access', anchor,
      html: '<div class="sheet-form"><p>Everyone eligible on this hub already has access, or there are no eligible accounts yet.</p></div>' });
    return fbSheet({ title: `Give access to ${project.name}`, anchor, label: 'Continue',
      fields: selField('invAccessPerson', 'Person', [['', 'Choose a person'], ...eligible.map((p) => [p.id, `${p.name} · ${p.username}`])], ''),
      onGo: async (sh) => {
        const uid = $('#invAccessPerson', sh).value;
        if (!uid) return ['Choose a person.', 'invAccessPerson'];
        await openAccess(uid, pid);
        return null;
      } });
  }

  /* The project's People card shows grants and invitations only when present. */
  async function cardH(pid) {
    const r = await api(`${P(pid)}/invites`).catch(() => null);
    const current = r?.people ?? [];
    const grants = current.length ? `<section aria-label="Current access"><h4>Current access</h4>
      ${current.map(person => row({title:person.name,meta:{viewer:'Viewer',teammate:'Teammate',independent:'Independent'}[person.collab],
        href:routeOf('useracc', `${person.id}/${pid}`),chev:true})).join('')}</section>` : '';
    const invites = r?.invites.length ? `<section aria-label="Invitations"><h4>Invitations</h4><ul class="inv-list">${r.invites.map((v) => inviteItemH(v, ui)).join('')}</ul></section>` : '';
    const actions = `<div class="inv-card-actions"><button type="button" class="btn sm" data-inv-access>${ic('key')}Give access</button><button type="button" class="btn sm ghost" data-inv-new>Invite someone</button></div>`;
    return `<div class="bp-c pcard kvc inv-card" data-inv-card="${esc(pid)}">${kd('People', actions)}${r ? grants + invites : '<p class="meta">Project access and invitations could not be read.</p>'}</div>`;
  }

  function withdrawSheet(pid, v, after) {
    const used = (c) => (c.ticked ? '' : ' (they have signed in)'); // an unticked one has been used
    const line = { account: (c) => `Disable ${c.name}’s account${used(c)}`, grant: (c) => `Remove their access to ${c.name}${used(c)}`, team: (c) => `Archive ${c.name}, which is still empty${used(c)}` };
    fbSheet({ title: `Withdraw ${v.user.name}’s invite`, label: 'Withdraw', tone: 'bad', dismiss: 'Keep it',
      fields: `<p>${v.agent ? 'The code stops working.' : 'The invite leaves the list.'}${v.cleanup.length ? ' Anything else stays unless you tick it.' : ''}</p>${v.cleanup.map((c) => `<label class="chk-row inv-chk"><input type="checkbox" data-inv-undo="${c.what}"${c.ticked ? ' checked' : ''}><span>${esc(line[c.what](c))}</span></label>`).join('')}`,
      onGo: async (sh) => {
        const b = Object.fromEntries($$('[data-inv-undo]', sh).map((x) => [x.dataset.invUndo, x.checked]));
        try { await post(`${P(pid)}/invites/${encodeURIComponent(v.id)}/withdraw`, b); } catch (e) { return e.message; }
        toast('Invite withdrawn'); after();
        return null;
      } });
  }

  /* Draw the People card into a slot and wire it; it redraws itself after a withdrawal. */
  async function mount(slot, pid) {
    if (!slot) return;
    slot.innerHTML = await cardH(pid);
    wire(slot, pid, () => mount(slot, pid));
  }
  function wire(root, pid, again) {
    const grant = $('[data-inv-access]', root); if (grant) grant.onclick = () => run(() => giveAccess(pid, grant));
    const add = $('[data-inv-new]', root); if (add) add.onclick = () => run(() => sheet(pid));
    $$('[data-inv-team]', root).forEach((b) => (b.onclick = () => openTeam(b.dataset.invTeam)));
    $$('[data-inv-withdraw]', root).forEach((b) => (b.onclick = () => run(async () => {
      const v = (await api(`${P(pid)}/invites`)).invites.find((x) => x.id === b.dataset.invWithdraw);
      if (!v || !v.can_withdraw) { toast('This invite can no longer be withdrawn', true); again(); return; }
      withdrawSheet(pid, v, again);
    })));
  }

  /* Add → Someone to a project: which project first. */
  async function pickProject() {
    const L = (await api('/projects?limit=100')).projects.filter((p) => p.status !== 'closed').sort((a, b) => a.name.localeCompare(b.name));
    if (!L.length) { toast('Make a project first', true); return; }
    fbSheet({ title: 'Invite someone', label: 'Continue', fields: selField('invPrj', 'Project', L.map((p) => [p.id, `${p.name} · ${p.key}`]), L[0].id),
      onGo: async (sh) => { await sheet($('#invPrj', sh).value); return null; } });
  }

  return { sheet, mount, pickProject };
}

export { inviteBody, inviteForm, inviteItemH, inviteNoWorkspace, inviteUsername, inviteWelcomeText, projectInvites };

/* Delegate one agent to a collaborator (docs/dashboard-ux.md "Delegate an agent"), through core's agent.delegate slot: the
   agent page's Delegation row, its Delegate, Open delegation, Take back and Run on my PC actions, and the sheet. It is a
   checkout of one agent (docs/checkout.md), so the steps are the checkout's: the agent saves its work, the hub renders one
   prompt, the collaborator runs it on a PC already added with the connector, and the agent's first call on the new key ends
   it. The agent works there in contributor mode. The operator's sheet shows status only: the prompt is shown in the
   collaborator's own console (Home), never here. Core hands in its key-value row, clients, permission names and PCs (ui).
   Text from the collaborator and the PC is escaped. */
export function agentDelegate({ api, $, $$, esc, ic, pill, vnote, selField, openSheet, closeSheet, fbSheet, toast, run, post, refresh, openD }) {
  const DLG = { timer: 0 };
  const DLG_R = {
    list: (id) => `/delegations?agent_id=${encodeURIComponent(id)}`, preview: (id, u) => `/agents/${id}/delegate/preview?user_id=${encodeURIComponent(u)}`,
    start: (id) => `/agents/${id}/delegate`, take: (c) => `/delegations/${c}/take-back`,
    cancel: (c) => `/checkouts/${c}/cancel`,
  };
  /* The hub's delegation object, in the shape this block draws. A released one is 'ended'. */
  const dlgNorm = (d) => (d ? { id: d.id, status: d.released_at ? 'ended' : d.status, step: d.step || '', member: { name: d.delegate?.label || d.delegate?.name || 'the member' },
    pc: d.pc ? { name: d.pc.name } : null,
    drafts: d.drafts_folder || null } : null);
  /* The agent's delegation (the standing one) and whether "Run on my PC" applies after a take-back. Null for someone who may not delegate. */
  const dlgGet = async (id) => {
    const rows = (await api(DLG_R.list(id))).delegations || [], cur = rows.find((x) => !x.released_at), last = rows.find((x) => x.released_at);
    return { delegation: dlgNorm(cur), can_delegate: true, run_here: !cur && ['taken_back', 'back_with_admin'].includes(last?.release_reason) };
  };
  const DLG_OPEN = ['collecting', 'ready', 'rendered', 'restoring'];
  const DLG_RANK = ['plan', 'default', 'acceptEdits', 'bypassPermissions'];
  /* The step in one sentence, from the delegation's own state: what is happening, and who acts next. */
  function dlgStep(c) {
    const m = c.member?.name || 'the member', pc = c.pc?.name || 'their PC';
    if (c.status === 'restored') return { tone: 'ok', head: `Running on ${pc} · delegated to ${m}`, text: '' };
    if (c.status === 'collecting' || c.status === 'ready') return { tone: 'info', head: 'Saving work…', text: 'The agent is stopping at a safe point and writing its handout.' };
    if (c.status === 'restoring') return { tone: 'info', head: `Restored on ${pc}`, text: `${esc(m)} ran the prompt. The agent takes over when it starts on ${esc(pc)}.` };
    return { tone: 'acc', head: `Waiting for ${m} to run the prompt`, text: `${esc(m)} sees it in their own console. It runs on ${esc(pc)} and starts the agent.` };
  }
  /* The Status card's row, and the page's two actions. */
  const dlgRow = (dl, ui) => {
    const c = dl?.delegation; if (!c || !DLG_OPEN.concat('restored').includes(c.status)) return '';
    const s = dlgStep(c);
    return ui.kv('Delegation', pill(s.head, s.tone)) + (s.text ? `<p class="hint dlg-note">${s.text}</p>` : '');
  };
  const dlgActions = (a, dl, reopen, ui) => {
    const c = dl?.delegation, open = !!c && DLG_OPEN.includes(c.status), away = !!c && c.status === 'restored';
    if (!dl || dl.can_delegate === false) return [];
    if (away) return [{ label: 'Take back', icon: 'rot', bad: true, fn: () => dlgTakeBack(a, c, dl, reopen) }];
    const out = [{ label: open ? 'Open delegation' : 'Delegate', icon: 'hub', fn: () => run(() => dlgSheet(a, dl, reopen, ui)) }];
    if (dl.run_here) out.push({ label: 'Run on my PC', icon: 'pc', fn: () => openD('ses', a.id + '|keys') });
    return out;
  };
  function dlgTakeBack(a, c, dl, reopen) {
    const m = c.member?.name || 'the member';
    fbSheet({ title: 'Take back', tone: 'bad', label: 'Take back', dismiss: 'Keep delegated',
      fields: `<p class="dlg-p">${esc(a.label)} runs on ${esc(c.pc?.name || 'a PC')} for ${esc(m)}.</p>`
        + vnote(`The copy on ${esc(m)}'s PC stops working at once, and ${esc(m)} is told. Work there that is not merged or pushed is not recovered. To keep it, ask for the agent back first.`)
        + `<p class="dlg-p">Afterwards you can run it on your own PC.</p>`,
      onGo: async () => { await post(DLG_R.take(c.id), {}); toast('Taken back'); await refresh(); reopen(); } });
  }
  const dlgPerms = (cur) => { const top = Math.max(0, DLG_RANK.indexOf(cur)); return DLG_RANK.slice(0, top + 1); };
  /* The sheet's choices: the active members and the administrator's own active PCs. */
  const dlgLoad = async (ui) => ({ members: ((await api('/users')).users || []).filter((x) => x.status === 'active' && x.id !== ui.meId).map((x) => ({ id: x.id, name: (x.display_name || x.username) + (x.external ? ` · ${x.org || 'external'}` : '') })),
    pcs: ui.pcs().filter((p) => p.status === 'active') });
  const dlgPrevHtml = (p) => {
    if (!p) return '';
    const none = !p.keeps_team_work && !p.reads_project;
    return `<div class="dlg-loses">${p.sentence ? `<p class="hint">${esc(p.sentence)}</p>` : ''}${(p.loses || []).length ? `<span class="vlabel">What the agent loses while delegated</span><ul>${p.loses.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${(p.repos || []).length ? `<p class="hint">The member's git login must be able to read: ${esc(p.repos.join(', '))}. Repository access is theirs to set up.</p>` : ''}
      ${none ? vnote("The member's grant would leave the agent with no project. Give them a project first.") : ''}</div>`;
  };
  function dlgFormHtml(a, o, ui) {
    const ms = o.members || [], perms = dlgPerms('default'), pcs = o.pcs || [], hasPc = pcs.length > 0;
    return `<div class="sheet-form dlg" id="dlgForm">
      <p class="dlg-p">Lend <b>${esc(a.label)}</b> to a member. It keeps its name, team, tasks and history and works for them in contributor mode, on a PC of yours, until you take it back.</p>
      ${ms.length ? selField('dlgMember', 'Member', ms.map((m) => [m.id, m.name]), ms[0].id) : vnote('No other member can run an agent yet. Add a member first.')}
      <fieldset class="dlg-pc"><legend class="vlabel">PC</legend>
        <div class="seg eq" role="group" aria-label="PC">
          <button type="button" data-dlg-pc="have" class="${hasPc ? 'on' : ''}" aria-pressed="${hasPc}"${hasPc ? '' : ' disabled'}>Already set up</button>
          <button type="button" data-dlg-pc="new" class="${hasPc ? '' : 'on'}" aria-pressed="${!hasPc}">PC not added yet</button></div>
        <div id="dlgPcHave"${hasPc ? '' : ' hidden'}>${dlgPcSel(pcs)}<p class="hint">One of your PCs. The member never owns or sees it.</p></div>
        <div id="dlgPcNew"${hasPc ? ' hidden' : ''}>
          <p class="hint">Add this PC with the connector first (Add PC), then approve a destination on it. It then appears under Already set up.</p></div>
      </fieldset>
      <div class="dlg-run"><span class="vlabel">Run with</span>
        <div class="dlg-row">${selField('dlgProv', 'Provider', Object.entries(ui.clients()), Object.keys(ui.clients())[0])}
          <label class="fld"><span class="vlabel">Model</span><input class="inp" id="dlgModel" maxlength="80" autocomplete="off" placeholder="Agent's own" list="dlgModelList"><datalist id="dlgModelList"></datalist></label></div>
        <p class="hint" id="dlgModelHint" hidden>For Hermes, pick a model from the list that PC reports, or type a name its gateway serves. It is served by the endpoint in that PC's own Hermes config; leave it empty to keep that config's model.</p>
        ${selField('dlgPerm', 'Permissions', perms.map((p) => [p, ui.permNames[p]]), perms.at(-1))}
        <p class="hint">Permissions can be lowered for the collaborator, never raised above the agent's own.</p></div>
      <label class="fld"><span class="vlabel">Drafts folder (optional)</span><input class="inp" id="dlgDraft" maxlength="200" autocomplete="off" placeholder="/Papers/…/contrib/${esc(a.label)}/"></label>
      <p class="hint">Leave it empty for none. A folder is an explicit, audited folder grant for the member that ends at Take back. In an implementation project there is no paper folder: give a folder or leave it none. The hub checks the path.</p>
      <div id="dlgPrev"></div>
      <span class="err" id="dlgErr" role="alert"></span>
      <div class="sheet-acts"><button type="button" class="btn lg" data-sheet-close>Cancel</button><button type="button" class="btn pri lg" id="dlgGo"${ms.length ? '' : ' disabled'}>${ic('play')}Delegate</button></div></div>`;
  }
  const dlgPcSel = (pcs) => (pcs.length ? selField('dlgPc', 'Their PC', pcs.map((p) => [p.id, p.name]), pcs[0].id) : '<p class="hint">No enrolled PC.</p>');
  /* The sheet after Make the prompt: one body that follows the delegation's step. */
  function dlgProgressHtml(a, c, ui) {
    const s = dlgStep(c);
    return `<div class="sheet-form dlg" id="dlgProg">
      <div class="dlg-step ${esc(s.tone)}"><b>${esc(s.head)}</b>${s.text ? `<p>${s.text}</p>` : ''}</div>
      ${c.status === 'collecting' || c.status === 'ready' ? `<div class="sbar dlg-bar" aria-hidden="true"><i class="rest"></i></div>` : ''}
      ${c.status === 'rendered' ? vnote('The prompt is in ' + esc(c.member?.name || 'the member') + "'s own console, behind their sign-in. They open it when they are ready.") : ''}
      ${ui.kv('Member', esc(c.member?.name || '—'))}${ui.kv('PC', esc(c.pc?.name || '—'))}
      <span class="err" id="dlgErr" role="alert"></span>
      <div class="sheet-acts"><button type="button" class="btn lg bad-t" id="dlgCancel">Cancel delegation</button><button type="button" class="btn pri lg" data-sheet-close>Done</button></div></div>`;
  }
  /* Open the sheet: the form, or the open delegation where it is. The poll runs while the sheet is up. */
  async function dlgSheet(a, dl, reopen, ui) {
    const sh = openSheet({ title: `Delegate ${a.label}`, cls: 'form dlg-sheet', html: '<div id="dlgBody"></div>' });
    const body = $('#dlgBody', sh);
    const err = (m) => { const e = $('#dlgErr', sh); if (e) e.textContent = m || ''; };
    const fail = (e) => err(e?.message || 'Something went wrong. Try again.');
    const draw = (c) => {
      body.innerHTML = dlgProgressHtml(a, c, ui);
      $('#dlgCancel', sh)?.addEventListener('click', () => run(async () => { try { await post(DLG_R.cancel(c.id), {}); toast('Delegation cancelled'); closeSheet(); await refresh(); reopen(); } catch (e) { fail(e); } }));
    };
    const tick = async () => {
      const r = await dlgGet(a.id).catch(() => null); if (!r || !sh.isConnected) return stop();
      const c = r.delegation; if (!c || !DLG_OPEN.includes(c.status)) { stop(); if (c?.status === 'restored') { closeSheet(); await refresh(); reopen(); } return; }
      draw(c);
    };
    const stop = () => { clearInterval(DLG.timer); DLG.timer = 0; };
    const start = () => { stop(); DLG.timer = setInterval(() => { if (!sh.isConnected) stop(); else tick(); }, 3000); };
    const c0 = dl.delegation;
    if (c0 && DLG_OPEN.includes(c0.status)) { draw(c0); start(); return; }
    const o = await dlgLoad(ui).catch((e) => { body.innerHTML = vnote(esc(e?.message || 'Could not load the members.')); return null; }); if (!o) return;
    body.innerHTML = dlgFormHtml(a, o, ui);
    const have = () => !$('#dlgPcHave', sh).hidden;
    const setPc = (k) => { $('#dlgPcHave', sh).hidden = k !== 'have'; $('#dlgPcNew', sh).hidden = k !== 'new';
      $$('[data-dlg-pc]', sh).forEach((b) => { b.classList.toggle('on', b.dataset.dlgPc === k); b.setAttribute('aria-pressed', String(b.dataset.dlgPc === k)); }); };
    $$('[data-dlg-pc]', sh).forEach((b) => b.addEventListener('click', () => { if (!b.disabled) setPc(b.dataset.dlgPc); }));
    let seq = 0;
    const preview = async () => { const u = $('#dlgMember', sh)?.value; if (!u) return; const n = ++seq; $('#dlgPrev', sh).innerHTML = '';
      const r = await api(DLG_R.preview(a.id, u)).catch((e) => { if (n === seq) fail(e); return null; }); if (!r || n !== seq || !sh.isConnected) return;
      err(''); $('#dlgPrev', sh).innerHTML = dlgPrevHtml(r.preview); if (!r.preview.keeps_team_work && !r.preview.reads_project) $('#dlgGo', sh).disabled = true; else $('#dlgGo', sh).disabled = false; };
    $('#dlgMember', sh)?.addEventListener('change', preview); preview();
    // For Hermes the model field offers the names the chosen PC reported (what its Hermes provider lists); typing any name stays possible.
    const provHint = () => { const h = $('#dlgProv', sh).value === 'hermes', pc = (o.pcs || []).find((p) => p.id === $('#dlgPc', sh)?.value) || (o.pcs || [])[0];
      $('#dlgModelHint', sh).hidden = !h; $('#dlgModelList', sh).innerHTML = h ? (pc?.connector?.hermes_models || []).map((m) => `<option value="${esc(m)}"></option>`).join('') : ''; };
    $('#dlgProv', sh)?.addEventListener('change', provHint); $('#dlgPc', sh)?.addEventListener('change', provHint); provHint();
    $('#dlgGo', sh)?.addEventListener('click', () => run(async () => {
      err('');
      const b = { user_id: $('#dlgMember', sh).value, drafts_folder: $('#dlgDraft', sh).value.trim() || null,
        agents: { [a.id]: { provider: $('#dlgProv', sh).value, model: $('#dlgModel', sh).value.trim() || null, permissions: $('#dlgPerm', sh).value } } };
      if (have()) { b.machine_id = $('#dlgPc', sh)?.value; } else { err('Add this PC with the connector first, then approve a destination on it.'); return; }
      try { await post(DLG_R.start(a.id), b); } catch (e) { fail(e); return; }
      await refresh(); const r = await dlgGet(a.id); if (r.delegation) draw(r.delegation); start();
    }));
  }
  return {
    load: dlgGet,
    /* The agent's title tag while it runs for the collaborator. */
    badge: (dl) => (dl?.delegation?.status === 'restored' ? `<span class="tag txt" title="Delegated: it reads, adds and edits its own items, and proposes changes to other people's work">Contributor</span>` : ''),
    row: dlgRow,
    actions: dlgActions,
  };
}

/* Invite a collaborator's agent (docs/onboarding.md#an-invite-for-a-collaborator), under Add in core's console (core's
   project.people slot, inviteAgent): the operator invites a collaborator's agent to one team and role. Making the invite is
   the approval: the folders must sit inside the collaborator's own grants (write needs a Write share), and the hub checks it
   all again when their PC joins. The code is never shown here: the collaborator opens it on their own Home, behind their
   sign-in. The sheet lists the open invites with Withdraw. Text from the hub is escaped. */
export function agentInvite({ api, post, $, $$, esc, ic, row, none, vnote, overline, selField, openSheet, toast, run, teams, me }) {
  const ROLES = [['worker', 'Worker'], ['reviewer', 'Reviewer'], ['stakeholder', 'Stakeholder']];
  const state = (v) => (v.status !== 'open' ? v.status : v.paired ? 'paired' : v.code_opened_at ? 'code opened' : 'not opened yet');
  const rows = (list) => list.filter((v) => v.status === 'open').map((v) => row({ one: false, as: 'div', lead: ic('hub'), title: `${v.owner.name} · ${v.team.name} ${v.role}`,
    meta: `${state(v)} · until ${new Date(v.expires_at).toLocaleDateString()}`, trail: `<button type="button" class="btn sm" data-inv-rm="${esc(v.id)}">Withdraw</button>` })).join('')
    || none('hub', 'No open invites');
  return async function sheet() {
    const [us, iv, rl] = await Promise.all([api('/users'), api('/invites'), api('/relays').catch(() => null)]);
    const relays = rl?.relays || [];
    const members = (us.users || []).filter((x) => x.role === 'member' && x.status === 'active'), live = (teams() || []).filter((t) => !['done', 'stopped'].includes(t.status));
    const sh = openSheet({ title: "Invite a collaborator's agent", html: `<div class="sheet-form inv">
      <p class="hint">Their agent joins one team in one role. Making the invite approves it: nobody clicks again when their PC joins. They see the code in their own console, after signing in.</p>
      ${members.length && live.length ? `${selField('invUser', 'Collaborator', members.map((m) => [m.id, m.display_name || m.username]), members[0].id)}
      ${selField('invTeam', 'Team', live.map((t) => [t.id, t.project ? `${t.project} · ${t.name}` : t.name]), live[0].id)}
      ${selField('invKind', 'Kind of role', ROLES, 'worker')}
      <label class="fld"><span class="vlabel">Role name <span class="kv-sub">optional</span></span><input class="inp" id="invRole" maxlength="30" autocomplete="off" placeholder="Same as the kind, e.g. writer"></label>
      <label class="fld"><span class="vlabel">Vault folder <span class="kv-sub">optional</span></span><input class="inp" id="invPath" maxlength="400" autocomplete="off" placeholder="/${esc(me()?.vault_alias || 'vault')}/Shared/Team"></label>
      <div class="seg fit" id="invAcc" role="group" aria-label="Folder access"><button type="button" class="on" data-v="read">Read</button><button type="button" data-v="write">Write</button></div>
      <span class="hint">Only inside a folder shared with them; Write needs a Write share there.</span>
      ${relays.length ? selField('invRelay', 'Their PC reaches the hub', [['', 'Directly'], ...relays.map((r) => [r.id, `Through relay ${r.name}`])], '') : ''}
      <label class="fld"><span class="vlabel">Valid for (days)</span><input class="inp sm w-num" id="invDays" type="number" min="1" max="90" value="7"></label>
      <span class="err" id="invErr" role="alert"></span>
      <div class="sheet-acts"><button type="button" class="btn lg" data-sheet-close>Done</button><button type="button" class="btn pri lg" id="invGo">${ic('plus')}Invite</button></div>`
      : vnote(members.length ? 'No team is running to invite to.' : 'No collaborator yet. Add a member under Users first.')}
      ${overline('Open invites')}<div id="invList">${rows(iv.invites || [])}</div></div>` });
    sh.classList.add('wide');
    let acc = 'read';
    const seg = $('#invAcc', sh);
    if (seg) seg.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; $$('button', seg).forEach((x) => x.classList.remove('on')); b.classList.add('on'); acc = b.dataset.v; };
    const redraw = async () => { $('#invList', sh).innerHTML = rows((await api('/invites')).invites || []); };
    $('#invList', sh).onclick = (e) => { const b = e.target.closest('[data-inv-rm]'); if (!b) return;
      if (!b.classList.contains('armed')) { b.classList.add('armed'); b.textContent = 'Withdraw: the code stops working'; return; }
      run(async () => { await api(`/invites/${encodeURIComponent(b.dataset.invRm)}`, 'DELETE'); toast('Invite withdrawn'); await redraw(); }); };
    const go = $('#invGo', sh); if (!go) return;
    go.onclick = () => run(async () => {
      const path = $('#invPath', sh).value.trim().replace(/\/+$/, ''), days = Math.floor(+$('#invDays', sh).value), role = $('#invRole', sh).value.trim();
      const err = $('#invErr', sh); err.textContent = '';
      if (!Number.isInteger(days) || days < 1 || days > 90) { err.textContent = 'Valid for: 1 to 90 days.'; return; }
      try {
        const relay = $('#invRelay', sh)?.value || '';
        await post('/invites', { owner_id: $('#invUser', sh).value, team_id: $('#invTeam', sh).value, team_role: $('#invKind', sh).value, ...(role ? { role } : {}), folders: path ? [{ path, access: acc }] : [], days, ...(relay ? { relay_id: relay } : {}) });
      } catch (e) { err.textContent = e.message; return; }
      const who = $('#invUser', sh).selectedOptions[0]?.textContent || 'They';
      toast(`Invite made. ${who} finds it on their Home`);
      await redraw();
    });
  };
}

/* What waits on the collaborator's own Home (core's member.home slot), behind their sign-in. Text from the hub is escaped.
   - A delegation: "Run <agent> for <operator>". The prompt is made when they first open it and held in the page only
     (prompt), never stored. After a take-back the card says so until they dismiss it; a dismissed card stays gone in this browser.
   - An invite: "Join <team> as <role>". Show the code opens a code for 30 minutes and voids the one before; the prompt beside
     it is the invite's short prompt (docs/onboarding.md, "An invite gets the short prompt"). Both are held in the page only (code). */
export function memberHome({ api, post, esc, ic, codeBox, toast, redraw }) {
  const prompt = {}, code = {};
  const R = { mine: '/me/delegations', prompt: (c) => `/me/delegations/${encodeURIComponent(c)}/prompt`, invites: '/me/invites', code: (v) => `/me/invites/${encodeURIComponent(v)}/code` };
  const END = ['taken_back', 'ended'];
  const seen = () => { try { return JSON.parse(localStorage.getItem('dlgSeen') || '[]'); } catch { return []; } };
  const dismiss = (id) => { try { localStorage.setItem('dlgSeen', JSON.stringify([...seen(), id].slice(-50))); } catch { /* the card comes back on reload, which is harmless */ } };
  /* How long the prompt still works, as core's checkout says it (its countdown updates spans marked data-co-cd). */
  const leftTxt = (at) => { const s = Math.round((at - Date.now()) / 1000); if (!at || s <= 0) return 'Expired'; const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return 'Expires in ' + (h >= 2 ? `${h} h` : h ? `${h} h ${m} min` : m ? `${m} min` : `${s} s`); };
  /* Delegations first, then invites, each as { kind, item }; a list that cannot be read waits with nothing. */
  const load = async () => {
    const done = seen();
    const [dl, iv] = await Promise.all([api(R.mine).catch(() => null), api(R.invites).catch(() => null)]);
    return [...(dl?.delegations || []).filter((d) => !(END.includes(d.state) && done.includes(d.id))).map((item) => ({ kind: 'dlg', item })),
      ...(iv?.invites || []).map((item) => ({ kind: 'inv', item }))];
  };
  function invCard(v) {
    const C = code[v.id], what = `<div class="overline">Connect your PC</div><b>Join ${esc(v.team.name)} as ${esc(v.role)}</b><p class="hint">Your agent joins ${esc(v.project ? `${v.project} · ` : '')}${esc(v.team.name)} with what the operator approved. Paste the prompt into the agent on your PC; it asks you for the code.</p>`;
    if (v.paired) return `<div class="card dlg-mu ok"><b>Your PC joined with this invite</b><p class="hint">The connector on your PC sets up the agent for ${esc(v.team.name)}.</p></div>`;
    if (!C) return `<div class="card dlg-mu acc">${what}<div class="dlg-mu-acts"><button type="button" class="btn pri" data-mu-home="code" data-id="${esc(v.id)}">${ic('play')}Show the code</button></div><p class="hint">The code works for 30 minutes from when you open it.</p></div>`;
    return `<div class="card dlg-mu acc">${what}<span class="vlabel">Prompt</span><div class="co-prompt">${codeBox(C.prompt || '', true)}</div>
      <span class="vlabel">Code</span>${codeBox(C.code, true)}<p class="hint">Works once, until ${esc(new Date(C.expires_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}. Pass it only to the installer; don't share it.</p>
      <div class="dlg-mu-acts"><button type="button" class="btn" data-mu-home="code" data-id="${esc(v.id)}">${ic('rot')}New code</button></div></div>`;
  }
  function card(d) {
    const who = esc(d.for || 'The administrator'), ag = esc(d.agent || 'an agent'), pc = esc(d.pc || 'a PC'), P = prompt[d.id], text = d.text ? `<p class="hint">${esc(d.text)}</p>` : '';
    let tone = 'acc', body = '';
    if (END.includes(d.state)) { tone = 'idle'; body = `<b>${d.state === 'taken_back' ? `${who} took ${ag} back` : esc(d.text || `${ag} is no longer lent to you`)}</b><div class="dlg-mu-acts"><button type="button" class="btn" data-mu-home="dismiss" data-id="${esc(d.id)}">Dismiss</button></div>`; }
    else if (d.state === 'running') { tone = 'ok'; body = `<b>You run ${ag} for ${who}${d.pc ? ` on ${pc}` : ''}</b><p class="hint">It works in contributor mode: it reads, adds and edits its own items, and proposes changes to other people's work.</p>`; }
    else if (P) body = `<b>Run ${ag} for ${who}</b><p class="co-warn">${ic('warn')}<span><b>It holds no key</b>, but it names your hub and folders. Paste it into Claude Code on ${pc}. Do not share it.</span></p>
      <div class="co-prompt">${codeBox(P.text, true)}</div><p class="hint">Prompt: <span data-co-cd="${esc(P.expires_at || '')}">${leftTxt(P.expires_at)}</span></p>`;
    else if (d.prompt_available) body = `<b>Run ${ag} for ${who}</b>${text}<div class="dlg-mu-acts"><button type="button" class="btn pri" data-mu-home="show" data-id="${esc(d.id)}">${ic('play')}Show the prompt</button></div><p class="hint">The prompt is made when you open it.</p>`;
    else { tone = 'info'; body = `<b>Run ${ag} for ${who}</b>${text}`; }
    return `<div class="card dlg-mu ${esc(tone)}">${body}</div>`;
  }
  async function act(kind, id) {
    try {
      if (kind === 'show') { const r = await post(R.prompt(id), {}), at = r.expires_at; prompt[id] = { text: r.prompt?.text ?? r.prompt ?? '', expires_at: typeof at === 'string' ? Date.parse(at) : at ?? null }; }
      else if (kind === 'dismiss') dismiss(id);
      else if (kind === 'code') { const r = await post(R.code(id), {}); code[id] = { code: r.code, prompt: r.connector_prompt, expires_at: r.pairing?.code_expires_at ?? Date.now() + 30 * 60_000 }; }
      else return;
    } catch (e) { toast(e.message, true); }
    await redraw();
  }
  return { load, html: (list) => (list || []).map((x) => (x.kind === 'inv' ? invCard(x.item) : card(x.item))).join(''), act };
}
