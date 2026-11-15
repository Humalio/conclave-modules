import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Actor } from '../audit/audit.js';
import { KeyError } from '../keys/keys.js';
import type { ThroughRelay } from '../relay/relays.js';
import { onboardingPairing, type OnboardingApiDeps } from '../admin/onboardingApi.js';

const folder = z.object({ path: z.string(), access: z.enum(['read', 'write']) });

export function registerInviteRoutes(api: FastifyInstance, d: OnboardingApiDeps, actor: (req: FastifyRequest) => Actor) {
  const { onboarding: ob } = d;
  const { relayOf, pairing } = onboardingPairing(d);
  const idOf = (req: FastifyRequest) => (req.params as { id: string }).id;
  const body = <T extends z.ZodType>(s: T, req: FastifyRequest): z.infer<T> => s.parse(req.body ?? {});
  // Collaborator invites (docs/onboarding.md#an-invite-for-a-collaborator): the operator makes one for a team and role; creating
  // it is the approval. The collaborator opens its code in their own console (self routes); each opening voids the one before.
  const inviteIn = z.object({ team_id: z.string().min(1), role: z.string().nullable().optional(), team_role: z.enum(['coordinator', 'worker', 'reviewer', 'stakeholder', 'curator']),
    owner_id: z.string().min(1), folders: z.array(folder).max(20).optional(), template_id: z.string().nullable().optional(), bound: z.boolean().optional(), days: z.number().int().optional(),
    relay_id: z.string().nullable().optional() }).strict();
  // relay_id: the collaborator's PC reaches the hub through that relay; checked here, as in Add PC.
  api.post('/api/invites', async (req) => { const b = body(inviteIn, req); relayOf(b.relay_id); return { invite: ob.createInvite(b, actor(req)) }; });
  api.get('/api/invites', async () => ({ invites: ob.invites() }));
  api.delete('/api/invites/:id', async (req) => ({ invite: ob.revokeInvite(idOf(req), actor(req)) }));
  const userId = (req: FastifyRequest) => (req as unknown as { admin: { id: string } }).admin.id;
  api.get('/api/me/invites', async (req) => ({ invites: ob.myInvites(userId(req)) }));
  api.post('/api/me/invites/:id/code', async (req) => {
    // The invite's relay, checked before a code is made: a removed relay refuses with a plain reason instead of a code that cannot reach the hub.
    const relayId = ob.myInvites(userId(req)).find((v) => v.id === idOf(req))?.relay_id ?? null;
    let relay: ThroughRelay | null = null;
    try { relay = relayOf(relayId); } catch { throw new KeyError('invalid_state', 'The relay this invite goes through was removed. Ask the operator for a new invite.'); }
    await d.hubCertificate?.ensure();
    await d.releases?.ensure();
    const r = ob.openInviteCode(idOf(req), userId(req));
    // The short prompt: it names the invite's team and role and leaves out the setup questions (docs/onboarding.md, "An invite gets the short prompt").
    return { invite: r.invite, pc: { id: r.pc.id, name: r.pc.name }, code: r.code, ...pairing(r.code, relay, { id: r.invite.id, hubId: ob.hubInfo().id, team: r.invite.team.name, project: r.invite.project, role: r.invite.role }) };
  });
}
