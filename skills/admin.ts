/** Admin routes for Skills (docs/skills.md, "Admin API"): the library of a project, its versions, who gets each skill, Copy to project, Restore, and agents' suggestions. */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Actor } from '../modules/api.js';
import type { Skills } from './skills.js';
import { packageFromBody } from './package.js';
import { SUGGEST_LIMITS } from './suggestions.js';

export interface SkillsApiDeps { skills: Skills }
/** Package bodies are JSON with base64 file data: 5 MB unpacked is about 6.7 MB of base64. */
const BODY_LIMIT = 8 * 1024 * 1024;
const FILE = z.object({ path: z.string().min(1).max(600), text: z.string().max(2_000_000).optional(), base64: z.string().max(1_500_000).optional() }).strict()
  .refine((f) => (f.text === undefined) !== (f.base64 === undefined), { message: 'each file has text or base64' });
const PKG = { files: z.array(FILE).max(1000).optional(), zip: z.string().max(BODY_LIMIT).optional() };
const ver = z.coerce.number().int().min(1).max(1_000_000);
const ids = z.array(z.string().min(1).max(100)).max(200);

/** A file of a package, served as data, never run: images are shown, everything else is a download. */
function sendFile(reply: FastifyReply, path: string, f: { bytes: Buffer; kind: string; sha256: string }) {
  const type = f.kind === 'image' ? ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' } as Record<string, string>)[path.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream' : 'application/octet-stream';
  return reply.code(200).type(type).header('Cache-Control', 'private, no-cache').header('X-Content-Type-Options', 'nosniff')
    .header('Content-Security-Policy', "sandbox; default-src 'none'").header('x-conclave-sha256', f.sha256).send(f.bytes);
}

export function registerSkillsApi(api: FastifyInstance, d: SkillsApiDeps, actor: (req: FastifyRequest) => Actor): void {
  const { skills } = d;
  const p = (req: FastifyRequest) => req.params as { id: string; v: string };
  const v = (req: FastifyRequest) => ver.parse(p(req).v);

  api.get('/api/skills', async (req) => {
    const q = z.object({ project: z.string().min(1).max(100), archived: z.enum(['0', '1']).optional() }).parse(req.query ?? {});
    return skills.list(q.project === 'all' ? undefined : q.project === 'hub' ? null : q.project, q.archived === '1');
  });
  api.get('/api/skills/:id', async (req) => skills.get(p(req).id));
  // Suggestions (part 4): agents propose through skill_suggest; only these admin routes decide.
  api.get('/api/skills/suggestions', async (req) => {
    const q = z.object({ project: z.string().min(1).max(100), status: z.enum(['open', 'accepted', 'declined', 'withdrawn']).optional() }).parse(req.query ?? {});
    return skills.suggestions.list(q.project, q.status);
  });
  api.get('/api/skills/suggestions/:id', async (req) => skills.suggestions.get(p(req).id));
  api.get('/api/skills/suggestions/:id/file', async (req, reply) => {
    const q = z.object({ path: z.string().min(1).max(600) }).parse(req.query ?? {});
    return sendFile(reply, q.path, await skills.suggestions.fileBytes(p(req).id, q.path));
  });
  api.post('/api/skills/suggestions/:id/decide', async (req) => {
    const b = z.object({ decision: z.enum(['accept', 'decline']), note: z.string().max(SUGGEST_LIMITS.note).optional() }).strict().parse(req.body ?? {});
    return skills.suggestions.decide(actor(req), p(req).id, b);
  });
  api.post('/api/skills', { bodyLimit: BODY_LIMIT }, async (req) => {
    const b = z.object({ project_id: z.string().min(1).max(100).nullable(), name: z.string().min(1).max(48), note: z.string().max(2000).optional(), ...PKG }).strict().parse(req.body ?? {});
    return skills.create(actor(req), { project_id: b.project_id, name: b.name, note: b.note, pkg: packageFromBody(b, b.name), origin: 'upload' });
  });
  api.post('/api/skills/:id/versions', { bodyLimit: BODY_LIMIT }, async (req) => {
    const b = z.object({ note: z.string().max(2000).optional(), origin: z.enum(['upload', 'console']).optional(), ...PKG }).strict().parse(req.body ?? {});
    const s = skills.get(p(req).id);
    return skills.addVersion(actor(req), s.id, { note: b.note, origin: b.origin ?? 'upload', pkg: packageFromBody(b, s.name) });
  });
  api.get('/api/skills/:id/versions/:v', async (req) => {
    const q = z.object({ against: ver.optional() }).parse(req.query ?? {});
    return skills.version(p(req).id, v(req), q.against);
  });
  api.get('/api/skills/:id/versions/:v/file', async (req, reply) => {
    const q = z.object({ path: z.string().min(1).max(600) }).parse(req.query ?? {});
    return sendFile(reply, q.path, await skills.fileBytes(p(req).id, v(req), q.path));
  });
  api.post('/api/skills/:id/versions/:v/approve', async (req) => {
    const b = z.object({ package_hash: z.string().min(1).max(100) }).strict().parse(req.body ?? {});
    return skills.approve(actor(req), p(req).id, v(req), b.package_hash);
  });
  api.post('/api/skills/:id/versions/:v/discard', async (req) => skills.discard(actor(req), p(req).id, v(req)));
  api.post('/api/skills/:id/current', async (req) => {
    const b = z.object({ version: ver }).strict().parse(req.body ?? {});
    return skills.setCurrent(actor(req), p(req).id, b.version);
  });
  api.put('/api/skills/:id/assignments', async (req) => {
    const b = z.object({ mode: z.enum(['off', 'all', 'some']), teams: ids.optional(), agents: ids.optional(), base_version: z.number().int().min(0) }).strict().parse(req.body ?? {});
    return skills.setAssignments(actor(req), p(req).id, b);
  });
  api.post('/api/skills/:id/copy', async (req) => {
    const b = z.object({ project_id: z.string().min(1).max(100) }).strict().parse(req.body ?? {});
    return skills.copy(actor(req), p(req).id, b.project_id);
  });
  api.post('/api/skills/:id/archive', async (req) => skills.archive(actor(req), p(req).id));
  api.post('/api/skills/:id/installs/restore', async (req) => {
    const b = z.object({ machine_id: z.string().min(1).max(100), agent_id: z.string().min(1).max(100) }).strict().parse(req.body ?? {});
    return skills.restoreInstall(actor(req), p(req).id, b.machine_id, b.agent_id);
  });
}
