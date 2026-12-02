import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { buildApp, BUILTIN_MODULES, ModuleRegistry, adminLogin, testConfig } from './moduleTestApi.js';

// CR1 6.5: a hub without Users (and Meeting brief, which needs it) creates no account tables and serves no account
// routes. The same checks with the modules loaded show that each name is real.
const ids = ['users', 'meetings'];
const routes = ['/api/users'];

async function surface(modules?: ModuleRegistry) {
  const dir = mkdtempSync(join(tmpdir(), 'users-absent-'));
  const config = testConfig(dir);
  mkdirSync(config.vaultDir);
  const app = await buildApp(config, modules ? { modules } : undefined);
  try {
    await app.fastify.listen({ port: 0, host: '127.0.0.1' });
    const base = `http://127.0.0.1:${(app.fastify.server.address() as { port: number }).port}`;
    const { cookie } = await adminLogin(base);
    const status = await Promise.all(routes.map(async (route) => (await fetch(base + route, { headers: { cookie } })).status));
    const tables = (app.db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all() as { name: string }[]).map(({ name }) => name);
    return { status, tables };
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

it('a hub without Users has no account tables or routes', async () => {
  const owned = BUILTIN_MODULES.filter(({ id }) => ids.includes(id)).flatMap((module) => [...module.tables]);
  expect(owned).toContain('user_project_grants');
  const loaded = await surface();
  expect(loaded.tables).toEqual(expect.arrayContaining(owned));
  expect(loaded.status).toEqual([200]);
  const absent = await surface(new ModuleRegistry(BUILTIN_MODULES.filter(({ id }) => !ids.includes(id))));
  expect(absent.tables.filter((name) => owned.includes(name))).toEqual([]);
  expect(absent.status).toEqual([404]);
}, 120_000);
