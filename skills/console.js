export default function register(mount) {
  const { api } = mount;
  const { $, $$, cap, closeSheet, dt, esc, fbArea, fbSheet, fbVal, flipSwitch, ic, kd, moreBtn, none,
    openD, openSheet, overline, pill, plural, post, refresh, row, run, selField, switchBtn, toast, undo, usProjects } = mount.components;
  const VIEWS = {};
/* ---------- Skills (docs/skills.md; docs/design-guidelines.md, Skills screens) ----------
   Work → Skills: one library per project. A skill reaches agents only when a version is approved and the operator turns it
   on. Every file name and file text comes from an upload or an agent, so all of it is shown as inert text. */
const SK = { view: '' };
const SK_LIMIT = { files: 64, file: 1 << 20, total: 5 << 20 };
const SK_SCRIPT = /\.(sh|bash|zsh|ps1|psm1|bat|cmd|py|js|mjs|cjs|ts|rb|pl|php)$/i;
const SK_IMAGE = /\.(png|jpe?g|gif|webp)$/i;
/* Characters a model reads but a person does not see, or that change what a line looks like: every control, format and
   default-ignorable character (bidirectional and zero-width controls, Unicode tag characters, variation selectors,
   fillers) and the line and paragraph separators. Left alone: tab, line breaks, and the one U+FE0F that makes an emoji. */
const SK_HIDDEN = /(?![\t\n\r])(?!(?<=\p{Extended_Pictographic})\uFE0F)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;
const skSafe = (text) => esc(String(text ?? '').replace(/\r$/, '')).replace(SK_HIDDEN, (c) => `<span class="sk-hid">U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}</span>`);
const skHasHidden = (text) => String(text ?? '').replace(/\r\n/g, '\n').replace(/^\uFEFF/, '').search(SK_HIDDEN) >= 0;
/* On: someone gets an approved version. To decide: a draft waits for approval. Off: nobody gets it. */
const skOn = (s) => (s.assigned?.mode || 'off') !== 'off';
const skState = (s) => (s.latest_draft ? ['To decide', 'warn'] : skOn(s) && s.current_version ? ['On', 'ok'] : ['Off', 'idle']);
/* Who gets it: by name where the skill's own page has the names, else how many teams and agents were chosen. Nothing when
   nobody does: the Off chip says so, and a line shows only what happened. */
// True when a draft waits, the skill is set to some agents and nobody is picked yet: Approve stays off until someone is.
const skNeedsPick = (s, v) => v.status === 'draft' && s.status !== 'archived' && skOn(s) && !skWho(s);
function skWho(s) {
  const a = s.assigned || { mode: 'off' };
  if (a.mode === 'all') return s.project_id === null ? 'Every agent' : 'Every team in the project';
  if (a.mode !== 'some') return '';
  const names = (s.assignments || []).filter((x) => x.scope !== 'all').map((x) => x.label);
  return names.join(', ') || [a.teams ? plural(a.teams, 'team') : '', a.agents ? plural(a.agents, 'agent') : ''].filter(Boolean).join(' and ');
}
/* Usage is known only where a PC's user opted in to usage reports; the hub answers null until then. Uses show only when there
   were some: no line says a skill was not used or that its use is not known. */
const skUse = (u) => (u && Number.isFinite(u.week) && u.week > 0 ? `${plural(u.week, 'use')} this week` : '');
/* Uses this week by agent, only for agents with some: "Ada: 3 uses this week · Bo: 1 use this week". */
const skAgentUse = (u) => (u?.by_agent || []).filter((x) => x.week > 0).map((x) => `${x.label}: ${plural(x.week, 'use')} this week`).join(' · ');
const skRowMeta = (s) => [`v${s.current_version || s.latest_draft?.version || 1}`, skWho(s), skOn(s) && s.current_version ? `reaches ${plural(s.reach || 0, 'agent')}` : '', s.quarantined ? 'changed on a PC' : '', skUse(s.usage)].filter(Boolean).join(' · ');
/* The top block of SKILL.md ("---" name, description "---"). */
function skFrontMatter(text) {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(String(text || '')), out = {};
  for (const l of m ? m[1].split(/\r?\n/) : []) { const k = /^([a-z_-]+):\s*(.*)$/i.exec(l); if (k) out[k[1].toLowerCase()] = k[2].trim().replace(/^(["'])(.*)\1$/, '$2'); }
  return out;
}
/* SKILL.md for a skill written in the console. The description is a folded block, so quotes, backslashes, # and colons
   stay as typed, for the hub's header reader and for YAML. */
function skSkillMd(name, description, body) {
  const d = String(description || '').replace(/\s+/g, ' ').trim();
  return `---\nname: ${name}\ndescription: >-\n  ${d}\n---\n\n${String(body || '').trim()}\n`;
}
/* A line diff that keeps the whole file: [' ' | '-' | '+', line]. Very large changed middles show as removed then added. */
function skDiff(before, after) {
  const A = String(before).split('\n'), B = String(after).split('\n');
  let s = 0, ea = A.length, eb = B.length;
  while (s < ea && s < eb && A[s] === B[s]) s++;
  while (ea > s && eb > s && A[ea - 1] === B[eb - 1]) { ea--; eb--; }
  const out = A.slice(0, s).map((l) => [' ', l]), M = A.slice(s, ea), N = B.slice(s, eb);
  if (M.length * N.length > 4e6) { for (const l of M) out.push(['-', l]); for (const l of N) out.push(['+', l]); }
  else {
    const W = N.length + 1, t = new Uint32Array((M.length + 1) * W);
    for (let i = M.length - 1; i >= 0; i--) for (let j = N.length - 1; j >= 0; j--) t[i * W + j] = M[i] === N[j] ? t[(i + 1) * W + j + 1] + 1 : Math.max(t[(i + 1) * W + j], t[i * W + j + 1]);
    let i = 0, j = 0;
    while (i < M.length || j < N.length) {
      if (i < M.length && j < N.length && M[i] === N[j]) { out.push([' ', M[i]]); i++; j++; }
      else if (i < M.length && (j >= N.length || t[(i + 1) * W + j] >= t[i * W + j + 1])) out.push(['-', M[i++]]);
      else out.push(['+', N[j++]]);
    }
  }
  return out.concat(A.slice(ea).map((l) => [' ', l]));
}
/* Who gets it after one change on the skill page: the body of PUT /api/skills/:id/assignments. live: the ids of the
   project's live teams; members: the agents in them. A team or agent that left is dropped, since the hub refuses it.
   change: { all: bool } | { team: id, on: bool } | { agent: id, on: bool }. */
function skAssignBody(s, live, members, change) {
  const mode = s.assigned?.mode || 'off', of = (scope) => (mode === 'some' ? (s.assignments || []).filter((x) => x.scope === scope).map((x) => x.target_id) : []);
  const teams = new Set(mode === 'all' ? live : of('team').filter((t) => live.includes(t)));
  const agents = new Set(of('agent').filter((a) => members.includes(a)));
  const base = { base_version: s.assign_version };
  if (change.all === true) return { mode: 'all', ...base };
  if (change.all === false) teams.clear();
  if (change.team) { if (change.on) teams.add(change.team); else teams.delete(change.team); }
  if (change.agent) { if (change.on) agents.add(change.agent); else agents.delete(change.agent); }
  return teams.size || agents.size ? { mode: 'some', teams: [...teams], agents: [...agents], ...base } : { mode: 'off', ...base };
}
/* One team's line: how many of its PCs have the skill, and how many hold it back (changed there, or could not install). */
function skTeamLine(team, installs, pcOf) {
  const ids = new Set(team.agent_ids || []), mine = (installs || []).filter((i) => ids.has(i.agent_id));
  const pcs = new Set([...[...ids].map(pcOf).filter(Boolean), ...mine.map((i) => i.machine_id)]);
  const at = (state) => new Set(mine.filter((i) => i.state === state).map((i) => i.machine_id)).size;
  if (!pcs.size) return ''; // no PC to install on yet: nothing has happened to say
  const bad = at('quarantined'), no = at('refused');
  return [`Installed on ${at('installed')} of ${plural(pcs.size, 'PC')}`, bad ? `changed on ${plural(bad, 'PC')}` : '', no ? `not installed on ${plural(no, 'PC')}` : ''].filter(Boolean).join(' · ');
}
const SK_BY = { upload: 'Uploaded by', console: 'Written by', copy: 'Copied by' };
/* Who made a version. Only the operator approves, so an approval without a name is the operator's. */
const skAuthor = (v, label) => (v.suggested_by ? `Suggested by ${v.suggested_by.label}` : v.origin === 'suggestion' ? 'Suggested by an agent'
  : `${SK_BY[v.origin] || 'Added by'} ${v.created_by?.label || (v.created_by?.kind === 'agent' && label ? label(v.created_by.id) : 'the operator')}`);
const skVersionLine = (v, label) => [
  skAuthor(v, label),
  v.approved_at ? `approved by ${v.approved_by?.label || 'the operator'}` : v.status === 'draft' ? 'waits for approval' : v.status === 'discarded' ? 'rejected' : '',
  dt(v.approved_at || v.created_at),
].filter(Boolean).join(' · ');
const skVersionPill = (v, s) => (v.version === s.current_version ? pill('Current', 'ok') : v.status === 'draft' ? pill('To decide', 'warn') : v.status === 'discarded' ? pill('Rejected', 'idle') : '');
/* ----- packages: a folder, a .zip, or files written here ----- */
const skJunk = (p) => /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(p) || /(^|\/)__MACOSX\//.test(p);
const skRel = (f) => String(f.webkitRelativePath || f.name).replace(f.webkitRelativePath ? /^[^/]+\// : /^$/, '');
const skSize = (n) => (n < 1024 ? `${n} B` : n < 1 << 20 ? `${Math.round(n / 1024)} KB` : `${(n / (1 << 20)).toFixed(1)} MB`);
/* Said before the files are read; the hub checks the same limits and the file types. */
function skPickProblem(files, zip) {
  if (!files.length) return 'The folder is empty.';
  const total = files.reduce((n, f) => n + f.size, 0);
  if (total > SK_LIMIT.total) return `A skill holds at most 5 MB; this is ${skSize(total)}.`;
  if (zip) return '';
  if (files.length > SK_LIMIT.files) return `A skill holds at most ${SK_LIMIT.files} files; this folder has ${files.length}.`;
  const big = files.find((f) => f.size > SK_LIMIT.file);
  if (big) return `Each file is at most 1 MB; ${skRel(big)} is ${skSize(big.size)}.`;
  return files.some((f) => skRel(f) === 'SKILL.md') ? '' : 'The folder needs a SKILL.md at its top.';
}
async function skBase64(file) {
  const u = new Uint8Array(await file.arrayBuffer());
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
/* The hub's refusal, with every problem it listed (a single problem is already the message). */
const skRefusal = (e) => [e.message, ...(e.problems || []).filter((p) => p !== e.message)].join(' · ');
/* New skill (no skill given) or a new version of one: upload a folder or .zip, or write SKILL.md here. Either way the result
   is a draft, opened on its approval view. */
async function skAdd(anchor, project, skill) {
  const P = skill ? [] : await usProjects().catch(() => []);
  let how = 'up', files = null, zip = null, busy = false;
  const name = skill ? '' : `<label class="fld"><span class="vlabel">Name (small letters, digits and hyphens)</span><input class="inp mono" id="skName" maxlength="48" autocomplete="off" spellcheck="false" autocapitalize="off" data-req></label>`;
  const html = `<div class="sheet-form sk-form">`
    + (skill ? '' : selField('skProj', 'Library', [['hub','Hub library'],...P.map((p) => [p.id, p.name || p.key])], project ?? 'hub'))
    + `<div class="seg eq" id="skHow" role="group" aria-label="How"><button type="button" data-v="up" class="on" aria-pressed="true">Upload</button><button type="button" data-v="write" aria-pressed="false">Write it here</button></div>`
    + `<div id="skUp" class="sk-up"><div class="sk-picks"><button type="button" class="btn" id="skDirB">${ic('up')}Choose a folder</button><button type="button" class="btn" id="skZipB">${ic('file')}Choose a .zip</button></div>`
    + `<input type="file" id="skDir" webkitdirectory multiple hidden><input type="file" id="skZip" accept=".zip,application/zip" hidden><p class="meta" id="skPicked" aria-live="polite">A folder with SKILL.md at its top: at most 64 files, 1 MB each, 5 MB in all.</p></div>`
    + name
    + `<div id="skWrite" class="sk-write" hidden><label class="fld"><span class="vlabel">When should an agent use it? (one line)</span><input class="inp" id="skDesc" maxlength="500" autocomplete="off"></label>`
    + `<label class="fld"><span class="vlabel">Instructions</span><textarea class="inp mono" id="skBody" rows="10" spellcheck="false"></textarea></label></div>`
    + `<label class="fld"><span class="vlabel">Note about this version (optional)</span><input class="inp" id="skNote" maxlength="500" autocomplete="off"></label>`
    + `<span class="err" id="fbErr" role="alert"></span><div class="sheet-acts"><button type="button" class="btn lg" data-sheet-close>Cancel</button><button type="button" class="btn pri lg" id="skGo">Save for approval</button></div></div>`;
  const sh = openSheet({ title: skill ? `New version of ${skill.name}` : 'New skill', anchor: null, cls: 'form wide', html });
  const err = $('#fbErr', sh), say = (m) => { err.textContent = m; };
  $$('#skHow [data-v]', sh).forEach((b) => (b.onclick = () => {
    how = b.dataset.v; say('');
    $$('#skHow [data-v]', sh).forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
    $('#skUp', sh).hidden = how !== 'up'; $('#skWrite', sh).hidden = how !== 'write';
  }));
  const fill = (v) => { const el = $('#skName', sh); if (el && !el.value && v) el.value = v.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48); };
  $('#skDirB', sh).onclick = () => $('#skDir', sh).click();
  $('#skZipB', sh).onclick = () => $('#skZip', sh).click();
  $('#skDir', sh).onchange = (e) => run(async () => {
    const all = [...e.target.files].filter((f) => !skJunk(skRel(f))), bad = skPickProblem(all);
    files = bad ? null : all; zip = null; say(bad);
    $('#skPicked', sh).textContent = bad ? 'No folder chosen.' : `${plural(all.length, 'file')}, ${skSize(all.reduce((n, f) => n + f.size, 0))}`;
    if (files) { const md = files.find((f) => skRel(f) === 'SKILL.md'); fill(skFrontMatter(await md.text()).name || String(md.webkitRelativePath || '').split('/')[0]); }
  });
  $('#skZip', sh).onchange = (e) => {
    const f = e.target.files[0]; if (!f) return;
    const bad = skPickProblem([f], true);
    zip = bad ? null : f; files = null; say(bad);
    $('#skPicked', sh).textContent = bad ? 'No .zip chosen.' : `${f.name}, ${skSize(f.size)}`;
    if (zip) fill(f.name.replace(/\.zip$/i, ''));
  };
  $('#skGo', sh).onclick = () => run(async () => {
    say('');
    const nm = skill ? skill.name : $('#skName', sh).value.trim();
    if (!skill && !/^[a-z0-9][a-z0-9-]{0,47}$/.test(nm)) { say('Give the skill a name of small letters, digits and hyphens.'); $('#skName', sh).focus(); return; }
    let pack;
    if (how === 'write') {
      const desc = $('#skDesc', sh).value.trim(), text = $('#skBody', sh).value.trim();
      if (!desc || !text) { say('Say when to use it and write the instructions.'); $(desc ? '#skBody' : '#skDesc', sh).focus(); return; }
      pack = { files: [{ path: 'SKILL.md', text: skSkillMd(nm, desc, text) }] };
    } else if (!files && !zip) { say('Choose a folder or a .zip first.'); $('#skDirB', sh).focus(); return; }
    if (busy) return; busy = true;
    try {
      if (!pack) pack = zip ? { zip: await skBase64(zip) } : { files: await Promise.all(files.map(async (f) => ({ path: skRel(f), base64: await skBase64(f) }))) };
      const note = $('#skNote', sh).value.trim() || undefined;
      const r = skill
        ? await post(`/skills/${encodeURIComponent(skill.id)}/versions`, { ...pack, note, origin: how === 'write' ? 'console' : 'upload' })
        : await post('/skills', { project_id: $('#skProj', sh).value === 'hub' ? null : $('#skProj', sh).value, name: nm, note, ...pack });
      closeSheet(true); toast('Saved. It waits for your approval'); await openD('skillv', `${r.id}|${r.added_version || r.versions[0].version}`);
    } catch (e) { if (e.status === 401) throw e; say(skRefusal(e)); } finally { busy = false; }
  });
}
/* Edit: the text files of the newest version in a text box, files added or removed; saving makes a new draft. Other files
   (images) are carried over as they are. */
async function skEdit(s, version) {
  const sp = `/skills/${encodeURIComponent(s.id)}`, F = await api(`${sp}/versions/${version}`);
  const files = new Map(await Promise.all(F.files.map(async (f) => {
    if (typeof f.text === 'string') return [f.path, { text: f.text }];
    const r = await fetch(`/api${sp}/versions/${version}/file?path=${encodeURIComponent(f.path)}`, { credentials: 'same-origin' });
    if (!r.ok) throw new Error(`Could not read ${f.path}`);
    return [f.path, { base64: await skBase64(await r.blob()) }];
  })));
  const was = JSON.stringify([...files]);
  let at = files.has('SKILL.md') ? 'SKILL.md' : [...files.keys()][0], saved = false, busy = false;
  const sh = openSheet({ title: `Edit ${s.name}`, anchor: null, cls: 'form wide sk-edit', html: `<div class="sheet-form sk-form">`
    + `<label class="fld"><span class="vlabel">File</span><select class="sel" id="skFile" aria-label="File"></select></label>`
    + `<label class="fld" id="skTextF"><span class="vlabel sr">File text</span><textarea class="inp mono" id="skText" rows="14" spellcheck="false" aria-label="File text"></textarea></label>`
    + `<p class="meta" id="skBin" hidden>This file is not text. It stays as it is unless you remove it.</p>`
    + `<div class="sk-picks"><input class="inp mono" id="skNewP" maxlength="200" placeholder="scripts/check.sh" aria-label="Path of a new file" autocomplete="off" spellcheck="false"><button type="button" class="btn" id="skNewB">${ic('plus')}Add file</button><button type="button" class="btn ghost" id="skDel">${ic('trash')}Remove file</button></div>`
    + `<label class="fld"><span class="vlabel">What changed (optional)</span><input class="inp" id="skNote" maxlength="500" autocomplete="off"></label>`
    + `<div class="vnote" id="skDisc" role="alert" hidden><span>Close without saving? Your changes will be lost.</span> <button type="button" class="btn sm" id="skKeep">Keep editing</button> <button type="button" class="btn sm bad" id="skDrop">Discard</button></div>`
    + `<span class="err" id="fbErr" role="alert"></span><div class="sheet-acts"><button type="button" class="btn lg" data-sheet-close>Cancel</button><button type="button" class="btn pri lg" id="skGo">Save for approval</button></div></div>` });
  const sel = $('#skFile', sh), box = $('#skText', sh), err = $('#fbErr', sh);
  const keep = () => { const f = files.get(at); if (f && 'text' in f && box.value !== f.text.replace(/\r\n/g, '\n')) f.text = box.value; };
  const show = (path) => {
    at = path;
    sel.innerHTML = [...files.keys()].map((p) => `<option value="${esc(p)}"${p === at ? ' selected' : ''}>${esc(p)}</option>`).join('');
    const f = files.get(at), text = !!f && 'text' in f;
    $('#skTextF', sh).hidden = !text; $('#skBin', sh).hidden = text; box.value = text ? f.text : '';
    $('#skDel', sh).disabled = at === 'SKILL.md';
  };
  show(at);
  sel.onchange = () => { keep(); show(sel.value); };
  $('#skNewB', sh).onclick = () => {
    const p = $('#skNewP', sh).value.trim(); err.textContent = '';
    if (!p || files.has(p)) { err.textContent = p ? 'That file is already there.' : 'Give the new file a path.'; $('#skNewP', sh).focus(); return; }
    keep(); files.set(p, { text: '' }); $('#skNewP', sh).value = ''; show(p); box.focus();
  };
  $('#skDel', sh).onclick = () => { if (at === 'SKILL.md') return; files.delete(at); show(files.has('SKILL.md') ? 'SKILL.md' : [...files.keys()][0]); };
  mount.guardSheet(() => { keep(); if (saved || JSON.stringify([...files]) === was) return false; $('#skDisc', sh).hidden = false; $('#skDrop', sh).focus(); return true; });
  $('#skKeep', sh).onclick = () => { $('#skDisc', sh).hidden = true; box.focus(); };
  $('#skDrop', sh).onclick = () => closeSheet(true);
  $('#skGo', sh).onclick = () => run(async () => {
    keep(); err.textContent = '';
    if (JSON.stringify([...files]) === was) { err.textContent = 'Nothing changed yet.'; return; }
    if (busy) return; busy = true;
    try {
      const r = await post(`${sp}/versions`, { origin: 'console', note: $('#skNote', sh).value.trim() || undefined, files: [...files].map(([path, f]) => ({ path, ...f })) });
      saved = true; closeSheet(true); toast('Saved. It waits for your approval'); await openD('skillv', `${s.id}|${r.added_version}`);
    } catch (e) { if (e.status === 401) throw e; err.textContent = skRefusal(e); } finally { busy = false; }
  });
}
async function skCopy(anchor, s) {
  const P = (await usProjects()).filter((p) => p.id !== s.project_id);
  if (!P.length) return toast('There is no other project to copy it to', true);
  fbSheet({ title: `Copy ${s.name}`, anchor, label: 'Copy', fields: selField('skTo', 'Project', P.map((p) => [p.id, p.name || p.key]), P[0].id)
    + '<p class="meta">The copy is its own skill there: its current version, approved, and off until you turn it on.</p>',
    onGo: async (sh) => {
      let r;
      try { r = await post(`/skills/${encodeURIComponent(s.id)}/copy`, { project_id: $('#skTo', sh).value }); } catch (e) { if (e.status === 401) throw e; return skRefusal(e); }
      toast('Copied', false, { label: 'Open', fn: () => openD('skill', r.id) });
    } });
}
const skArchive = (anchor, s) => fbSheet({ title: `Archive ${s.name}`, anchor, label: 'Archive', tone: 'bad',
  fields: '<p class="meta">Nobody gets it any more, and the copies on the PCs are removed. Its versions stay on the hub.</p>',
  onGo: async () => { await post(`/skills/${encodeURIComponent(s.id)}/archive`); toast('Archived'); await refresh(); await openD('skills', '', true); } });
/* ----- Library ----- */
VIEWS.skills = async (arg) => {
  const [d, projects] = await Promise.all([api('/skills?project=all'), usProjects()]);
  const names = new Map([['hub', 'Hub library'], ...projects.map((p) => [p.id, p.name || p.key])]);
  const libraryOf = (s) => s.project_id ?? 'hub';
  const counts = new Map();
  for (const s of d.skills) {
    const id = libraryOf(s);
    counts.set(id, (counts.get(id) || 0) + 1);
  }
  const libraries = [...names].filter(([id]) => counts.has(id));
  const selected = libraries.some(([id]) => id === arg) ? arg : '';
  const L = selected ? d.skills.filter((s) => libraryOf(s) === selected) : d.skills;
  const list = L.length ? `<div class="pcard">${L.map((s) => row({ lead: ic('book'), title: s.name, meta: [selected ? '' : names.get(libraryOf(s)), skRowMeta(s)].filter(Boolean).join(' · '), trail: pill(...skState(s)), chev: true, cls: 'sk-row', attrs: { 'data-skill': s.id } })).join('')}</div>`
    + '<p class="hint">Uses count Claude Code agents only: Codex and Hermes agents cannot report skill uses.</p>'
    : `<div class="pcard">${none('book', 'No skills yet.')}</div>`;
  const add = (anchor) => run(() => skAdd(anchor, selected || 'hub'));
  return {
    t: `${ic('book')}Skills`,
    skillCount: d.skills.length,
    a: (libraries.length ? `<select class="sel" id="skPj" aria-label="Library"><option value="">All libraries (${d.skills.length})</option>${libraries.map(([id, name]) => `<option value="${esc(id)}"${id === selected ? ' selected' : ''}>${esc(name)} (${counts.get(id)})</option>`).join('')}</select>` : '')
      + `<button type="button" class="btn sm pri" id="skNew">${ic('plus')}New skill</button>`,
    pmenu: [{ label: 'New skill', icon: 'plus', fn: () => add(null) }],
    b: list,
    after() {
      const filter = $('#skPj');
      if (filter) filter.onchange = (e) => openD('skills', e.target.value, true);
      $('#skNew').onclick = (e) => add(e.currentTarget);
    },
  };
};
/* ----- One skill ----- */
VIEWS.skill = async (id) => {
  const sp = `/skills/${encodeURIComponent(id)}`, s = await api(sp), V = [...s.versions].sort((a, b) => b.version - a.version), I = s.installs || [];
  const [P, tm, ag, ks] = await Promise.all([usProjects().catch(() => []), api('/teams'), api('/agents'), api('/keys')]);
  const hub = s.project_id === null;
  const teams = (tm.teams || []).filter((t) => (hub || t.project_id === s.project_id) && t.status !== 'done' && t.status !== 'stopped');
  const pcOf = (aid) => (ks.keys || []).find((k) => k.agent_id === aid && k.pc && k.effective_status !== 'revoked')?.pc.id;
  const label = (aid) => (ag.agents || []).find((a) => a.id === aid)?.label || aid;
  const proj = P.find((p) => p.id === s.project_id), projName = hub ? 'Hub library' : proj?.name || proj?.key || '';
  const live = !!s.current_version, archived = s.status === 'archived';
  const draft = V.find((v) => v.status === 'draft'), shown = s.current_version || V[0]?.version;
  const F = shown ? await api(`${sp}/versions/${shown}`) : { files: [] };
  const md = F.files.find((f) => f.path === 'SKILL.md'), others = F.files.filter((f) => f !== md);
  mount.name(s.id, s.name);
  const warns = I.filter((i) => i.state === 'quarantined').map((i) => `<div class="sk-warn" role="alert">${ic('warn')}<div class="sk-warn-t"><p><b>${esc(i.pc || 'A PC')} changed this skill's files.</b> ${esc(i.agent || label(i.agent_id))} does not load it there until you restore it.</p>`
    + ((i.files || []).length ? `<p class="meta mono">${i.files.map((f) => skSafe(f)).join(', ')}</p>` : '') + '</div>'
    + (i.restore_at ? '<span class="meta">Restores at the PC\'s next check-in</span>' : `<button type="button" class="btn" data-sk-restore="${esc(`${i.machine_id}|${i.agent_id}`)}">Restore</button>`) + '</div>').join('')
    + I.filter((i) => i.state === 'refused').map((i) => `<div class="sk-warn">${ic('warn')}<div class="sk-warn-t"><p><b>Not installed on ${esc(i.pc || 'a PC')}</b> for ${esc(i.agent || label(i.agent_id))}.</p>${i.reason ? `<p class="meta">${esc(i.reason)}</p>` : ''}</div></div>`).join('');
  const todo = draft ? `<div class="pcard sk-todo">${row({ lead: ic('dec'), title: `v${draft.version} waits for your approval`, meta: skVersionLine(draft, label), trail: `<button type="button" class="btn pri" data-skv="${esc(`${s.id}|${draft.version}`)}">Review v${draft.version}</button>`, as: 'div' })}</div>` : '';
  const doc = shown ? `<div class="pcard sk-doc">${kd('SKILL.md', `<button type="button" class="btn sm" data-skv="${esc(`${s.id}|${shown}`)}">All files</button>`)}`
    + (typeof md?.text === 'string' ? `<pre class="sk-pre">${skSafe(md.text.replace(/\r\n/g, '\n'))}</pre>` : '<p class="meta">No SKILL.md in this version.</p>')
    + (others.length ? `<p class="meta">${plural(others.length, 'other file')}: ${others.map((f) => `<span class="mono">${skSafe(f.path)}</span>`).join(', ')}</p>` : '') + '</div>' : '';
  const versions = `<div class="pcard">${kd('Versions')}${V.map((v) => row({ title: { html: `v${v.version} ${skVersionPill(v, s)}` }, meta: [skVersionLine(v, label), v.note].filter(Boolean).join(' · '), chev: true, attrs: { 'data-skv': `${s.id}|${v.version}` } })).join('')}</div>`;
  const mode = s.assigned?.mode || 'off', can = live && !archived, all = mode === 'all';
  const chosen = (scope) => (mode === 'some' ? (s.assignments || []).filter((x) => x.scope === scope) : []);
  const inTeam = new Set(chosen('team').map((x) => x.target_id));
  const sw = (name, on, attrs) => switchBtn(name, on, `${attrs}${can ? '' : ' disabled'}`);
  const teamRows = teams.map((t) => { const on = all || inTeam.has(t.id); return row({ title: t.name, meta: on && live ? skTeamLine(t, I, pcOf) : 'Off', trail: sw(t.name, on, `data-sk-team="${esc(t.id)}"`), as: 'div' }); }).join('');
  const who = `<div class="pcard">${kd('Who gets it')}`
    + (live ? '' : '<p class="meta">Approve a version first; then turn it on here.</p>')
    + (hub ? row({ title: 'Every agent', meta: 'Agents added later get it too', trail: sw('Every agent', all, 'data-sk-all'), as: 'div' }) + teamRows
      : teams.length ? row({ title: 'Every team', meta: 'Teams added to the project later get it too', trail: sw('Every team', all, 'data-sk-all'), as: 'div' }) + teamRows : `<p class="meta">No team works on ${esc(projName || 'this project')} yet.</p>`)
    + [...new Set((s.left_out || []).map((a) => a.reason))].map((why) => `<p class="meta">No copy for ${esc(s.left_out.filter((a) => a.reason === why).map((a) => a.label).join(', '))}. ${esc(why)}</p>`).join('')
    + (s.codex_left_out?.length ? `<p class="meta">Codex agents have no place for skills yet: ${esc(s.codex_left_out.map((a) => a.label).join(', '))}.</p>` : '') + '</div>';
  const single = chosen('agent').map((x) => ({ id: x.target_id, label: x.label }));
  const agentRows = single.map((a) => { const i = I.find((x) => x.agent_id === a.id);
    return row({ title: a.label, meta: i ? [cap(i.state === 'quarantined' ? 'changed on its PC' : i.state === 'refused' ? 'not installed' : i.state), i.pc, `v${i.version}`].filter(Boolean).join(' · ') : 'Installs at its next check-in', trail: `<button type="button" class="btn sm" data-sk-drop="${esc(a.id)}"${can ? '' : ' disabled'} aria-label="${esc(`Remove ${a.label}`)}">Remove</button>`, as: 'div' }); }).join('');
  const members = new Set(hub ? (ag.agents || []).filter((a) => a.status === 'active').map((a) => a.id) : teams.flatMap((t) => t.agent_ids || []));
  const free = [...members].filter((x) => !single.some((a) => a.id === x));
  const agents = `<div class="pcard">${kd('Single agents', can && !all && free.length ? `<button type="button" class="btn sm" id="skAddAg">${ic('plus')}Add agent</button>` : '')}`
    + (all ? `<p class="meta">${hub ? 'Every agent gets this skill.' : 'Every team gets this skill.'}</p>`
      : agentRows || '<p class="meta">No single agent. Add one to give the skill to it without its whole team.</p>') + '</div>';
  const from = s.source ? P.find((p) => p.id === s.source.project_id) : null;
  const copies = s.source ? `<p class="hint">Copied from ${esc(from?.name || from?.key || 'another project')}, v${esc(s.source.version)}.</p>` : '';
  const newest = V.find((v) => v.status !== 'discarded')?.version;
  const acts = archived ? [] : [
    newest ? { label: 'Edit', icon: 'edit', fn: () => run(() => skEdit(s, newest)) } : null,
    { label: 'Upload a new version', icon: 'up', fn: () => run(() => skAdd(null, s.project_id, s)) },
    live ? { label: 'Copy to project', icon: 'copy', fn: () => run(() => skCopy(null, s)) } : null,
    { label: 'Archive', icon: 'trash', bad: true, fn: () => skArchive(null, s) },
  ].filter(Boolean);
  const assign = (change, undo) => run(async () => {
    try { await api(`${sp}/assignments`, 'PUT', skAssignBody(s, teams.map((t) => t.id), [...members], change)); toast('Saved. Its agents are told at their next turn'); }
    catch (e) {
      undo?.(); // a switch must not read Off while the skill is still on, also when the hub cannot be read again
      if (e.code !== 'conflict') { await openD('skill', id, true); throw e; }
      toast('Someone changed who gets it meanwhile. Here it is now', true);
    }
    await openD('skill', id, true);
  });
  const flip = (b, change) => assign(change(flipSwitch(b)), () => flipSwitch(b));
  return {
    t: `${ic('book')}<span class="ellip">${esc(s.name)}</span> ${archived ? pill('Archived', 'idle') : pill(...skState(s))}`,
    here: { label: s.name, meta: projName },
    dbar: { title: s.name, menu: acts },
    a: archived ? '' : `<button type="button" class="btn sm" id="skEditB"${newest ? '' : ' disabled'}>${ic('edit')}Edit</button><button type="button" class="btn sm" id="skCopyB"${live ? '' : ' disabled'}>${ic('copy')}Copy to project</button>${moreBtn()}`,
    b: `<p class="sk-desc">${skSafe(s.description || '')}</p><p class="hint">${esc([projName, s.current_version ? `v${s.current_version} is current` : '', skUse(s.usage)].filter(Boolean).join(' · '))}</p>${skAgentUse(s.usage) ? `<p class="hint">${esc(skAgentUse(s.usage))}</p>` : ''}${copies}${warns}<div class="sk-cols"><div class="sk-col">${todo}${doc}${versions}</div><div class="sk-col">${who}${agents}</div></div>`,
    after() {
      const on = (sel, fn) => { const el = $(sel); if (el) el.onclick = fn; };
      on('#skEditB', () => run(() => skEdit(s, newest)));
      on('#skCopyB', (e) => run(() => skCopy(e.currentTarget, s)));
      $$('#dB [data-sk-team]').forEach((b) => (b.onclick = () => flip(b, (v) => ({ team: b.dataset.skTeam, on: v }))));
      on('#dB [data-sk-all]', (e) => flip(e.currentTarget, (v) => ({ all: v })));
      $$('#dB [data-sk-drop]').forEach((b) => (b.onclick = () => assign({ agent: b.dataset.skDrop, on: false })));
      on('#skAddAg', (e) => fbSheet({ title: 'Add an agent', anchor: e.currentTarget, label: 'Add', fields: selField('skAg', 'Agent', free.map((x) => [x, label(x)]), free[0]),
        onGo: async (sh) => { await assign({ agent: $('#skAg', sh).value, on: true }); } }));
      $$('#dB [data-sk-restore]').forEach((b) => (b.onclick = () => run(async () => {
        const [machine_id, agent_id] = b.dataset.skRestore.split('|');
        await post(`${sp}/installs/restore`, { machine_id, agent_id }); toast('The PC restores it at its next check-in'); await openD('skill', id, true);
      })));
    },
  };
};
/* ----- One version: the approval view. Every file is shown in full; against the current version a change is marked line by
   line. Approving sends the package hash this screen showed. ----- */
const SK_CHANGE = { added: ['New', 'ok'], changed: ['Changed', 'warn'], removed: ['Removed', 'bad'], same: ['Unchanged', 'idle'] };
function skFileH(f, marked, base) {
  const change = marked ? f.change : '', gone = f.change === 'removed';
  if (gone && !marked) return '';
  const lf = (t) => (typeof t === 'string' ? t.replace(/\r\n/g, '\n').replace(/\n$/, '') : null), was = lf(f.before_text), now = lf(f.text);
  const lines = change === 'changed' && was !== null && now !== null ? skDiff(was, now) : change === 'removed' && was !== null ? was.split('\n').map((l) => ['-', l]) : change === 'added' && now !== null ? now.split('\n').map((l) => ['+', l]) : null;
  const n = (k) => (lines ? lines.filter(([x]) => x === k).length : 0);
  const body = SK_IMAGE.test(f.path) ? `<img class="sk-img" src="${esc(`${base(gone)}/file?path=${encodeURIComponent(f.path)}`)}" alt="${esc(f.path)}">`
    : lines ? `<pre class="df">${lines.map(([k, l]) => `<div class="${k === '+' ? 'a' : k === '-' ? 'd' : ''}">${k} ${skSafe(l)}</div>`).join('')}</pre>`
    : (now ?? was) !== null ? `<pre class="sk-pre">${skSafe(now ?? was)}</pre>` : '<p class="meta sk-none">This file is not text and cannot be shown.</p>';
  return `<section class="sk-file" aria-label="${esc(f.path)}"><header><h3 class="mono">${skSafe(f.path)}</h3>${SK_SCRIPT.test(f.path) ? pill('Script', 'info') : ''}${change && SK_CHANGE[change] ? pill(...SK_CHANGE[change]) : ''}`
    + (change === 'changed' && lines ? `<span class="meta">+${n('+')} −${n('-')}</span>` : '') + `<span class="meta sk-bytes">${f.size || f.size === 0 ? skSize(f.size) : ''}</span></header>`
    + (skHasHidden(f.text) ? `<p class="sk-hidnote">${ic('warn')}<span>This file has characters that do not show. They are written out as codes below.</span></p>` : '') + body + '</section>';
}
/* A version's files against an earlier one: the earlier text beside each file, and the files that went. */
function skWithBase(F, B) {
  if (!B) return F.files || [];
  const was = new Map((B.files || []).map((f) => [f.path, f]));
  return (F.files || []).map((f) => ({ ...f, before_text: was.get(f.path)?.text ?? null }))
    .concat((F.removed || []).map((path) => ({ ...(was.get(path) || {}), path, change: 'removed', text: null, before_text: was.get(path)?.text ?? null })));
}
/* SKILL.md first, then scripts, then the rest, each group by path. */
const skOrder = (F) => [...F].sort((a, b) => (b.path === 'SKILL.md') - (a.path === 'SKILL.md') || SK_SCRIPT.test(b.path) - SK_SCRIPT.test(a.path) || a.path.localeCompare(b.path));
VIEWS.skillv = async (arg) => {
  const [id, vs] = String(arg).split('|'), n = Number(vs), sp = `/skills/${encodeURIComponent(id)}`;
  const s = await api(sp), v = s.versions.find((x) => x.version === n);
  mount.name(s.id, s.name);
  if (!v) return { t: `${ic('book')}${esc(s.name)}`, dbar: { title: s.name }, b: none('warn', 'This version is not there any more.') };
  const against = s.current_version && s.current_version !== n ? s.current_version : null;
  const [F, B, ag] = await Promise.all([api(`${sp}/versions/${n}${against ? '?against=' + against : ''}`), against ? api(`${sp}/versions/${against}`) : null, api('/agents').catch(() => ({}))]);
  const files = skOrder(skWithBase(F, B)), hash = F.package_hash, label = (aid) => (ag.agents || []).find((a) => a.id === aid)?.label || 'an agent';
  const key = `${id}|${n}`; if (SK.view !== key) { SK.view = key; SK.full = false; }
  const base = (gone) => `/api${sp}/versions/${gone ? against : n}`;
  const draw = () => files.map((f) => skFileH(f, !!against && !SK.full, base)).join('');
  const count = (k) => files.filter((f) => f.change === k).length;
  const sum = against ? [['changed', 'changed'], ['added', 'new'], ['removed', 'removed'], ['same', 'unchanged']].filter(([k]) => count(k)).map(([k, w]) => `${count(k)} ${w}`).join(', ') + ` (against v${against})` : plural(files.length, 'file');
  const will = skWho(s), draft = v.status === 'draft' && s.status !== 'archived', older = v.status === 'approved' && n !== s.current_version && s.status !== 'archived';
  const pick = skNeedsPick(s, v);
  const foot = draft ? `<span class="meta">${esc(!skOn(s) ? `Nobody gets this skill yet. After approving, turn it on under Who gets it.` : pick ? `Pick the agents who get it.` : `Approving makes v${n} current for ${will === 'Every team in the project' ? 'every team in the project' : will}, at their next turn.`)}</span><button type="button" class="btn" id="skReject">Reject</button><button type="button" class="btn pri" id="skApprove"${pick ? ' disabled' : ''}>Approve v${n}</button>`
    : older ? `<span class="meta">${esc(`v${s.current_version} is current.`)}</span><button type="button" class="btn" id="skBack">Use v${n} again</button>` : '';
  return {
    t: `${ic('book')}<span class="ellip">${esc(s.name)} v${n}</span> ${skVersionPill(v, s)}`,
    here: { label: `v${n}` },
    dbar: { title: `${s.name} v${n}` },
    b: `<p class="hint">${esc([skVersionLine(v, label), v.note].filter(Boolean).join(' · '))}</p>`
      + `<div class="sk-intro"><p>A skill is instructions to your agents, and its scripts are code. Read every file${draft ? ' before you approve' : ''}. <b>${esc(sum)}.</b></p>`
      + (against ? `<div class="seg" id="skMode" role="group" aria-label="Show"><button type="button" data-v="diff" class="${SK.full ? '' : 'on'}" aria-pressed="${!SK.full}">Changes</button><button type="button" data-v="full" class="${SK.full ? 'on' : ''}" aria-pressed="${!!SK.full}">Full files</button></div>` : '') + '</div>'
      + `<div id="skFiles">${draw()}</div>` + (foot ? `<div class="sk-foot">${foot}</div>` : ''),
    after() {
      $$('#skMode [data-v]').forEach((b) => (b.onclick = () => {
        SK.full = b.dataset.v === 'full'; $('#skFiles').innerHTML = draw();
        $$('#skMode [data-v]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
      }));
      const ap = $('#skApprove');
      if (ap) ap.onclick = () => run(async () => {
        ap.disabled = true;
        try { await post(`${sp}/versions/${n}/approve`, { package_hash: hash }); }
        catch (e) { ap.disabled = false; if (e.code !== 'conflict') throw e; toast('This version changed since you opened it. Read it again', true); await openD('skillv', arg, true); return; }
        toast(`v${n} approved`); await refresh(); await openD('skill', id, true);
      });
      const no = $('#skReject');
      if (no) no.onclick = (e) => fbSheet({ title: `Reject v${n}`, anchor: e.currentTarget, label: 'Reject', tone: 'bad', fields: '<p class="meta">Nobody gets this version. It stays in the list as rejected.</p>',
        onGo: async () => { await post(`${sp}/versions/${n}/discard`); toast(`v${n} rejected`); await refresh(); await openD('skill', id, true); } });
      const back = $('#skBack');
      if (back) back.onclick = (e) => fbSheet({ title: `Use v${n} again`, anchor: e.currentTarget, label: `Use v${n}`, fields: `<p class="meta">${esc(`v${n} becomes current in place of v${s.current_version}. Agents that get the skill are told at their next turn.`)}</p>`,
        onGo: async () => { await post(`${sp}/current`, { version: n }); toast(`v${n} is current again`); await openD('skill', id, true); } });
    },
  };
};

/* ----- One agent's suggestion: its reason, then every file of the package against the version it changes. Accept saves a
   draft, which still needs the ordinary approval; Decline asks why, and the agent is told. ----- */
const SKS_STATE = { open: ['To decide', 'warn'], accepted: ['Accepted', 'ok'], declined: ['Declined', 'idle'], withdrawn: ['Replaced', 'idle'] };
VIEWS.sksug = async (id) => {
  const sp = `/skills/suggestions/${encodeURIComponent(id)}`, s = await api(sp);
  const files = skOrder(skWithBase(s, s.base)), open = s.status === 'open', marked = !!s.base;
  const key = `sug|${id}`; if (SK.view !== key) { SK.view = key; SK.full = false; }
  const base = (gone) => (gone ? `/api/skills/${encodeURIComponent(s.skill_id)}/versions/${s.base.version}` : `/api${sp}`);
  const draw = () => files.map((f) => skFileH(f, marked && !SK.full, base)).join('');
  const count = (k) => files.filter((f) => f.change === k).length;
  const sum = marked ? [['changed', 'changed'], ['added', 'new'], ['removed', 'removed'], ['same', 'unchanged']].filter(([k]) => count(k)).map(([k, w]) => `${count(k)} ${w}`).join(', ') + ` (against v${s.base.version})` : plural(files.length, 'file');
  const archived = s.skill_status === 'archived', moved = open && marked && s.current_version && s.current_version !== s.base_version;
  const warn = (text) => `<div class="sk-warn" role="alert">${ic('warn')}<div class="sk-warn-t"><p>${esc(text)}</p></div></div>`;
  const foot = open ? `<span class="meta">${esc('Accepting saves a draft. Nobody gets it until you approve it.')}</span><button type="button" class="btn" id="sksNo">Decline</button><button type="button" class="btn pri" id="sksYes"${archived ? ' disabled' : ''}>Accept as a draft</button>`
    : s.status === 'accepted' ? `<span class="meta">${esc(`Accepted as v${s.result_version}.`)}</span><button type="button" class="btn" data-skv="${esc(s.skill_id)}|${esc(s.result_version)}">Open v${esc(s.result_version)}</button>`
      : `<span class="meta">${esc(s.status === 'declined' ? 'Declined. The agent was told why.' : 'The agent replaced it with a newer suggestion.')}</span>`;
  return {
    t: `${ic('book')}<span class="ellip">${esc(s.name)}</span> ${pill(...SKS_STATE[s.status])}`,
    here: { label: s.name, meta: s.project },
    dbar: { title: s.name },
    b: `<p class="hint">${esc([`${s.new_skill ? 'A new skill' : 'A change'} suggested by ${s.agent.label}`, s.project, dt(s.created_at)].join(' · '))}</p>`
      + `<div class="pcard">${overline('Their reason')}<p class="sk-desc">${skSafe(s.note)}</p>`
      + (s.task ? row({ lead: ic('note'), title: s.task.title, meta: 'The task it came from', chev: true, attrs: { 'data-task': `${s.task.team_id}|${s.task.id}` } }) : '') + '</div>'
      + (s.decision_note ? `<div class="pcard">${overline(s.status === 'declined' ? 'Why it was declined' : 'Your note')}<p class="sk-desc">${skSafe(s.decision_note)}</p></div>` : '')
      + (open && archived ? warn('This skill was archived since the suggestion, so it can only be declined.') : '')
      + (moved ? warn(`The skill moved on to v${s.current_version} after this was suggested. Accepting saves the whole suggested package as a draft; read it against v${s.current_version} before you approve it.`) : '')
      + `<div class="sk-intro"><p>A skill is instructions to your agents, and its scripts are code. Read every file${open ? ' before you decide' : ''}. <b>${esc(sum)}.</b></p>`
      + (marked ? `<div class="seg" id="skMode" role="group" aria-label="Show"><button type="button" data-v="diff" class="${SK.full ? '' : 'on'}" aria-pressed="${!SK.full}">Changes</button><button type="button" data-v="full" class="${SK.full ? 'on' : ''}" aria-pressed="${!!SK.full}">Full files</button></div>` : '') + '</div>'
      + `<div id="skFiles">${draw()}</div><div class="sk-foot">${foot}</div>`,
    after() {
      $$('#skMode [data-v]').forEach((b) => (b.onclick = () => {
        SK.full = b.dataset.v === 'full'; $('#skFiles').innerHTML = draw();
        $$('#skMode [data-v]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
      }));
      const yes = $('#sksYes');
      if (yes) yes.onclick = () => run(async () => {
        yes.disabled = true;
        let r;
        try { r = await post(`${sp}/decide`, { decision: 'accept' }); }
        catch (e) { yes.disabled = false; throw e; }
        toast('Saved as a draft. It waits for your approval'); await refresh(); await openD('skillv', `${r.skill_id}|${r.result_version}`, true);
      });
      const no = $('#sksNo');
      if (no) no.onclick = (e) => fbSheet({ title: 'Decline the suggestion', anchor: e.currentTarget, label: 'Decline', tone: 'bad', fields: fbArea('sksWhy', 'Why (the agent is told this)', 1000, 3),
        onGo: async (sh) => { await post(`${sp}/decide`, { decision: 'decline', note: fbVal(sh, 'sksWhy') || undefined }); toast('Declined. The agent is told why'); await refresh(); await openD('sksug', id, true); } });
    },
  };
};

  mount.registerNav({ id: 'skills', label: 'Skills', icon: 'book', area: 'agents', before: 'usage' });
  mount.registerScreen('skills', VIEWS.skills, { label: 'Skills', refresh: true, tab: 'skills', valid: (a) => !a || a === 'hub' || mount.isId(a) });
  mount.registerScreen('skill', VIEWS.skill, { label: 'Skill', parent: () => ['skills'], refresh: true, tab: 'skills', valid: mount.isId });
  mount.registerScreen('sksug', VIEWS.sksug, { label: 'Suggestion', parent: () => ['skills'], tab: 'skills', valid: mount.isId });
  mount.registerScreen('skillv', VIEWS.skillv, { label: (a) => 'v' + String(a).split('|')[1], parent: (a) => ['skill', String(a).split('|')[0]], tab: 'skills',
    valid: (a) => { const [id, version, more] = String(a).split('|'); return mount.isId(id) && /^[1-9]\d{0,5}$/.test(version || '') && more === undefined; } });
  mount.registerAssistantKinds({ skill: 'Skill', skill_suggestion: 'Skill suggestion' });
  mount.registerNeedsKinds({ skill_quarantine: ['Skill changed on a PC', 'warn'], skill_suggestion: ['Skill suggestion', 'book'] });
  mount.registerRecordLink('skill_suggestion', (record) => ['sksug', record.id]);
  mount.registerRecordLink('skill', (record) => record.version ? ['skillv', record.id + '|' + record.version] : ['skill', record.id]);
  document.addEventListener('click', (event) => {
    for (const [attribute, route] of [['data-skv', 'skillv'], ['data-sks', 'sksug'], ['data-skill', 'skill']]) {
      const link = event.target.closest('[' + attribute + ']');
      if (!link) continue;
      event.preventDefault();
      closeSheet();
      openD(route, link.getAttribute(attribute));
      return;
    }
  });
  mount.registerHelpLink('Skills', 'skills');
}
