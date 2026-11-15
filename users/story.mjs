import { randomBytes } from 'node:crypto';

export default function story({ Admin, skipped: SKIPPED, projects: PROJECT_NAMES, vaultPrefix: V }) {
  const s = (id, title, run) => ({ id, title, run });
async function prepareCollaborator(c, project, team) {
  const username = 'echo-guest';
  const { user, password } = await c.op.post('/api/users', { username, display_name: 'Ellis Vale', org: 'Corvel Station' });
  await c.op.put(`/api/users/${user.id}/grants`, { grants: [{ project_id: project, components: ['tasks', 'feed', 'messages', 'topology'] }] });
  await c.op.put(`/api/users/${user.id}/folder-grants`, { grants: ['Case Command', 'Captures'].map((folder) => ({ path: `/${folder}/`, mode: 'read' })) });
  const guest = new Admin(c.hub.base, c.rec);
  await guest.login(username, password);
  try {
    // Complete the first-sign-in gate without publishing a password. The operator can reset it from Users.
    await guest.post('/api/me/password', { current: password, new: randomBytes(24).toString('base64url') });
    c.expect((await guest.get(`/api/teams/${team}`)).team.board.length > 0, 'the collaborator sees the Case Command board');
    c.expect((await guest.get('/api/topology')).teams.some((t) => t.id === team && t.agents.length > 0), 'the collaborator has project topology');
    c.expect((await guest.get(`/api/vault/preview?path=${encodeURIComponent(`${V}/Case Command/Case board.md`)}`)).preview?.content.includes('# Case board'), 'the collaborator reads the granted case board');
  } finally {
    await guest.post('/api/logout', {});
  }
}
  const step = s('5.12b', 'The operator adds a colleague: Grant access gives a generated password once, she picks her own, gets a project grant, no admin areas, and one team she decides for', async (c) => {
    if (!c.enabledModules.has('users')) return SKIPPED;
    // Collaborators (docs/multi-user.md §1.4, §2): the hub generates the first password and shows it to the operator once;
    // she replaces it with her own. A collaborator reaches their own data and the project views their grants open.
    const username = `nadia-${Date.now() % 1e6}`, password = 'a long story password 13';
    const made = await c.op.post('/api/users', { username, display_name: 'Nadia Okafor', org: 'Halcyon Relay Authority' });
    c.eq(made.user.role, 'member', 'a new user is a collaborator (role member)');
    c.expect(typeof made.password === 'string' && made.password.length >= 20, 'Grant access hands the operator a generated password, once');
    c.expect(!JSON.stringify(await c.op.get(`/api/users/${made.user.id}`)).includes(made.password), 'the hub never shows that password again');
    const project = (await c.op.get('/api/projects')).projects?.[0];
    const g = await c.op.put(`/api/users/${made.user.id}/grants`, { grants: [{ project_id: project.id, components: ['tasks', 'feed'] }] });
    c.eq(g.user.grants[0].components, ['blueprint', 'tasks', 'feed'], 'the grant is stored as a component list, Blueprint always on');
    c.expect((await c.op.get('/api/users')).users.some((u) => u.username === username), 'the operator lists the user');
    const nadia = new Admin(c.op.base, c.op.rec);
    await nadia.login(username, made.password);
    await nadia.post('/api/me/password', { current: made.password, new: password });
    const stale = new Admin(c.op.base, c.op.rec);
    c.eq(await stale.refused('POST', '/api/login', { username, password: made.password }), 'invalid_credentials', 'once she picks her own, the generated one stops working');
    const me = await nadia.get('/api/me');
    c.eq([me.role, me.grants.length, 'public_url' in me], ['member', 1, false], 'her /api/me has her role and grant, and no hub URL');
    c.eq(await nadia.refused('GET', '/api/keys'), 'admin_only', 'keys are admin only');
    c.eq(await nadia.refused('GET', '/api/users'), 'admin_only', 'users are admin only');
    // Scoped reads: she sees the granted project's teams and its Work in motion, nothing of other projects.
    const mine = (await nadia.get('/api/teams')).teams;
    c.expect(mine.length > 0 && mine.every((t) => t.project_id === project.id), 'her team list holds only the granted project');
    c.expect((await nadia.get('/api/work/recent')).events.every((e) => !e.project || e.project.id === project.id), 'her Work in motion holds only the granted project');
    // Decider routing: the operator names her decider of one team; its items reach her Needs you, and she acts on them.
    const team = mine[0];
    const set = await c.op.put(`/api/teams/${team.id}/deciders`, { user_ids: [made.user.id] });
    c.eq([set.deciders, set.active_deciders, set.ceiling_is_default], [[made.user.id], [made.user.id], true], 'she decides for the team, inside the default ceiling');
    c.eq((await c.op.get(`/api/teams/${team.id}/deciders`)).ceiling.max_s, 7 * 86400, 'the default ceiling allows at most 7 days');
    const needs = await nadia.get('/api/needs-you');
    c.expect(Array.isArray(needs.items) && needs.items.every((d) => d.scope.team_id === team.id) && needs.total === needs.items.length, 'her Needs you holds only her team');
    await nadia.post(`/api/teams/${team.id}/status-request`, { note: 'A status for the partner review, please.' });
    // Blueprint scoping: the granted project's Blueprint only; proposals routed to her team; project-level changes stay the operator's.
    c.eq((await nadia.get('/api/projects')).projects.map((p) => p.id), [project.id], 'her project list holds only the granted project');
    c.eq((await nadia.get(`/api/projects/${project.id}/blueprint`)).project.id, project.id, 'she reads its Blueprint');
    c.expect(Array.isArray((await nadia.get(`/api/projects/${project.id}/proposals`)).proposals) && needs.items.filter((r) => r.kind === 'proposal').every((r) => r.scope.team_id === team.id), 'she lists the proposals routed to her team');
    c.eq(await nadia.refused('GET', `/api/projects/${project.id}/export.md`), 'export_denied', 'exports are not part of her grant');
    c.eq(await nadia.refused('POST', `/api/projects/${project.id}/ops`, { version: 0, ops: [{ op: 'remove', key: 'SUM' }] }), 'not_decider', 'project-level changes stay with the operator');
    await c.op.put(`/api/teams/${team.id}/deciders`, { user_ids: [] });
    // She forgot it: the operator resets it, which signs her out everywhere and gives a new generated password once.
    const reset = await c.op.post(`/api/users/${made.user.id}/reset-password`);
    c.eq(await nadia.refused('GET', '/api/me'), 'unauthenticated', 'a reset ends her sessions');
    await nadia.login(username, reset.password);
    c.eq((await nadia.get('/api/me')).role, 'member', 'she signs in with the new generated password');
    await c.op.patch(`/api/users/${made.user.id}`, { org: 'Halcyon Relay Authority, signals' });
    await c.op.post(`/api/users/${made.user.id}/disable`);
    c.eq((await c.op.get(`/api/users/${made.user.id}`)).user.status, 'disabled', 'the operator disables her at the end');
  });
  const coverage = {
    Deciders: ['GET /api/teams/:id/deciders', 'PUT /api/teams/:id/deciders'],
    Users: ['GET /api/users', 'POST /api/users', 'PATCH /api/users/:id', 'PUT /api/users/:id/grants', 'POST /api/users/:id/reset-password', 'POST /api/users/:id/disable'],
  };
  async function seed(c, { log, warn }) {
    const op = c.op, users = [];
    const code = (e) => e?.code ?? e?.error ?? (/\b(conflict|not_found)\b/.exec(e?.message ?? '') ?? [])[1];
  let projects = [], teams = [];
  try { projects = (await op.get('/api/projects?limit=100')).projects ?? []; teams = (await op.get('/api/teams')).teams ?? []; }
  catch (e) { warn(`could not list projects or teams: ${e.message}`); }
  const research = projects.find((p) => p.key === 'EMR') ?? projects.find((p) => p.kind === 'research');
  // The story's case teams may each sit in a project of their own (named after the team); then Case Command's project stands in.
  const drive = projects.find((p) => p.name === PROJECT_NAMES.drive) ?? projects.find((p) => p.id === teams.find((t) => t.name === 'Case Command')?.project_id);
  const live = (t) => t.status !== 'done' && t.status !== 'stopped';
  const decideFor = teams.find((t) => t.project_id === drive?.id && live(t) && t.name === 'Signals Lab') ?? teams.find((t) => t.project_id === drive?.id && live(t));

  /** Create (or, on a re-seed, reset) a user and return how to sign in as them. */
  const makeUser = async (spec) => {
    const out = { username: spec.username };
    let made;
    try { made = await op.post('/api/users', spec); }
    catch (e) {
      if (code(e) !== 'conflict') { warn(`could not create ${spec.username}: ${e.message}`); return null; }
      const u = ((await op.get('/api/users').catch(() => ({ users: [] }))).users ?? []).find((x) => x.username.toLowerCase() === spec.username.toLowerCase());
      if (!u) { warn(`${spec.username} exists but is not listed`); return null; }
      made = { user: u };
      try { out.password = (await op.post(`/api/users/${u.id}/reset-password`)).password; out.note = 'existed; password reset'; }
      catch (e2) { out.note = `existed; password unchanged (reset-password: ${e2.message})`; }
    }
    if (made.password) out.password = made.password;
    else if (made.setup_link?.url && !out.password) {
      // Older hub: no generated password yet. Finish the setup link with a seed password; a 2FA user may need the page.
      const url = made.setup_link.url, token = url.slice(url.indexOf('#setup/') + 7);
      const pw = randomBytes(15).toString('base64url');
      try { await op.post(`/api/setup/${token}`, { password: pw }); out.password = pw; out.note = 'set through the setup link (older hub)'; }
      catch (e) { out.setup_url = url; out.note = `open the setup link to finish (${e.message})`; }
    }
    out.id = made.user?.id;
    users.push(out);
    log(`  ✓ user ${spec.username}${out.note ? ` (${out.note})` : ''}`);
    return out;
  };

  const lena = await makeUser({ username: 'lena', display_name: 'Lena Hartmann', org: 'Corvel Station, Signals Lab' });
  if (lena?.id) {
    const grants = [];
    if (research) grants.push({ project_id: research.id, components: ['tasks', 'feed', 'messages'] });
    if (drive) grants.push({ project_id: drive.id, components: ['tasks', 'feed'] });
    if (!research) warn('no research project (EMR) to grant lena');
    try { if (grants.length) await op.put(`/api/users/${lena.id}/grants`, { grants }); } catch (e) { warn(`lena's grants: ${e.message}`); }
    if (decideFor && drive) {
      try {
        const cur = (await op.get(`/api/teams/${decideFor.id}/deciders`)).deciders ?? [];
        await op.put(`/api/teams/${decideFor.id}/deciders`, { user_ids: [...new Set([...cur, lena.id])] });
        log(`  ✓ lena decides for ${decideFor.name}`);
      } catch (e) { warn(`lena as decider of ${decideFor.name}: ${e.message}`); }
    } else warn('no live team in the case project (or Case Command’s) for lena to decide for');
  }
  const omar = await makeUser({ username: 'omar', display_name: 'Omar Haddad', org: 'Northwind Lab', external: true, totp_required: true });
  if (omar?.id) {
    // One project, read-only: the Blueprint (always on) and the feed, nothing that acts.
    const p = research ?? drive;
    try { if (p) await op.put(`/api/users/${omar.id}/grants`, { grants: [{ project_id: p.id, components: ['feed'] }] }); else warn('no project to grant omar'); }
    catch (e) { warn(`omar's grant: ${e.message}`); }
  }
    return users;
  }
  return { step, insertBefore: '5.13', coverage, handoff: prepareCollaborator, seed };
}
