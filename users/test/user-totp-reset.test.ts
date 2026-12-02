/**
 * Reset two-factor (docs/multi-user.md §1.4): the operator takes a person's two-factor away, proven with their own
 * password and code; the person's sessions end, the requirement stays as saved, and it is audited.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp, type App, totp, testConfig, ADMIN_PASSWORD } from './moduleTestApi.js';
const ROLE = "(CASE WHEN actor_kind<>'admin' THEN NULL WHEN EXISTS (SELECT 1 FROM user_member_events WHERE event_id=audit_events.id) THEN 'member' ELSE 'admin' END) AS actor_role";

let app: App, base = '';
type Who = { cookie: string; csrf: string };
let admin: Who, adminId = '', adminSecret = '';
const call = async (who: Who | null, method: string, path: string, body?: unknown) => {
  const r = await fetch(`${base}/api${path}`, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as any };
};
const login = async (username: string, password: string, code?: string) => {
  const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password, ...(code ? { totp: code } : {}) }) });
  const b = (await r.json()) as any;
  return { status: r.status, body: b, who: r.ok ? { cookie: r.headers.get('set-cookie')!.split(';')[0]!, csrf: b.csrf as string } : null };
};
const enrol = async (who: Who) => {
  const secret = (await call(who, 'POST', '/totp/enroll', {})).body.secret as string;
  expect((await call(who, 'POST', '/totp/confirm', { code: totp(secret, Date.now()) })).status).toBe(200);
  return secret;
};
/** The admin's proof. A code works once, so the last step used is forgotten before the next one. */
const proof = (over: Record<string, unknown> = {}) => {
  app.db.prepare('UPDATE admin_users SET totp_last_step=NULL WHERE id=?').run(adminId);
  return { password: ADMIN_PASSWORD, totp: totp(adminSecret, Date.now()), ...over };
};
let n = 0;
/** A person who has set two-factor up and is signed in twice. */
async function enrolled(over: Record<string, unknown> = {}) {
  const username = `person${++n}`;
  const c = await call(admin, 'POST', '/users', { username, ...over });
  expect(c.status).toBe(200);
  const password = c.body.password as string, first = (await login(username, password)).who!;
  const secret = await enrol(first);
  const second = (await login(username, password, totp(secret, Date.now(), 1))).who!;
  return { id: c.body.user.id as string, username, password, secret, sessions: [first, second] };
}
const row = (id: string) => ({ ...app.db.prepare('SELECT totp_secret secret, totp_required required, (SELECT COUNT(*) FROM admin_sessions WHERE admin_id=admin_users.id) sessions FROM admin_users WHERE id=?').get(id) }) as { secret: string | null; required: number; sessions: number };
const resets = (id: string) => app.db.prepare(`SELECT actor_id, ${ROLE}, target_kind FROM audit_events WHERE action='user.totp_reset' AND target_id=?`).all(id).map((x) => ({ ...x }));

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ahtfr-'));
  mkdirSync(join(dir, 'vault'), { recursive: true });
  app = await buildApp(testConfig(dir));
  await app.fastify.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(app.fastify.server.address() as { port: number }).port}`;
  admin = (await login('admin', ADMIN_PASSWORD)).who!;
  adminId = (app.db.prepare("SELECT id FROM admin_users WHERE username='admin'").get() as { id: string }).id;
  adminSecret = await enrol(admin);
});
afterAll(async () => { await app?.close(); });

describe('reset two-factor (POST /api/users/:id/reset-totp)', () => {
  it('ends their sessions and lets them sign in with the password only', async () => {
    const p = await enrolled();
    expect((await login(p.username, p.password)).body.error).toBe('mfa_required');
    const r = await call(admin, 'POST', `/users/${p.id}/reset-totp`, proof());
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.user).toMatchObject({ totp_enrolled: false, totp_required: false });
    expect(row(p.id)).toEqual({ secret: null, required: 0, sessions: 0 });
    for (const s of p.sessions) expect((await call(s, 'GET', '/me')).status).toBe(401);
    expect((await login(p.username, p.password)).body).toMatchObject({ setup_needed: false, totp_enrolled: false });
    expect(resets(p.id)).toEqual([{ actor_id: adminId, actor_role: 'admin', target_kind: 'user' }]);
    expect(JSON.stringify(app.db.prepare('SELECT * FROM audit_events').all()).toLowerCase()).not.toContain(p.secret.toLowerCase());
  });

  it('has a person who is asked for two-factor set it up again at the next sign-in', async () => {
    const p = await enrolled({ external: true, org: 'Partner Lab', totp_required: true });
    expect((await call(admin, 'POST', `/users/${p.id}/reset-totp`, proof())).body.user).toMatchObject({ totp_enrolled: false, totp_required: true });
    const l = await login(p.username, p.password);
    expect(l.body).toMatchObject({ setup_needed: true, totp_required: true });
    expect((await call(l.who, 'GET', '/projects')).body.error).toBe('totp_required');
    const secret = await enrol(l.who!);
    expect(secret).not.toBe(p.secret);
    expect((await call(l.who, 'GET', '/projects')).status).toBe(200);
  });

  it('changes nothing without the admin\'s password and code', async () => {
    const p = await enrolled();
    const before = row(p.id);
    const right = proof();
    const wrongCode = right.totp === '000000' ? '111111' : '000000';
    for (const bad of [{ ...right, totp: wrongCode }, { password: ADMIN_PASSWORD }, { ...right, password: 'not the password' }]) {
      const r = await call(admin, 'POST', `/users/${p.id}/reset-totp`, bad);
      expect(r.body.error, JSON.stringify(r.body)).toBe('invalid_credentials');
    }
    expect((await call(admin, 'POST', `/users/${p.id}/reset-totp`, {})).status).toBe(400);
    expect(row(p.id)).toEqual(before);
    expect((await call(p.sessions[0]!, 'GET', '/me')).status).toBe(200);
    expect(resets(p.id)).toEqual([]);
  });

  it('is never the admin\'s own, and needs a two-factor to take away', async () => {
    const own = await call(admin, 'POST', `/users/${adminId}/reset-totp`, proof());
    expect([own.status, own.body.error]).toEqual([409, 'invalid_state']);
    expect(row(adminId).secret).not.toBeNull();
    expect((await call(admin, 'GET', '/me')).status).toBe(200);
    const plain = await call(admin, 'POST', '/users', { username: `plain${++n}` });
    expect((await call(admin, 'POST', `/users/${plain.body.user.id}/reset-totp`, proof())).body.error).toBe('invalid_state');
    expect((await call(admin, 'POST', '/users/nope/reset-totp', proof())).status).toBe(404);
    expect(resets(adminId)).toEqual([]);
  });

  it('lets an admin reset another admin\'s, and no member anyone\'s', async () => {
    const other = await enrolled({ role: 'admin' });
    expect((await call(admin, 'POST', `/users/${other.id}/reset-totp`, proof())).status).toBe(200);
    expect(row(other.id)).toMatchObject({ secret: null, sessions: 0 });
    const target = await enrolled(), member = await enrolled();
    const r = await call(member.sessions[0]!, 'POST', `/users/${target.id}/reset-totp`, { password: member.password });
    expect([r.status, r.body.error]).toEqual([403, 'admin_only']);
    expect(row(target.id).secret).not.toBeNull();
  });
});
