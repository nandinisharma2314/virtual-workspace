/**
 * Run against a dedicated database only:
 *   DATABASE_URL=postgresql://user:pass@localhost:5432/workflow_test npm run test:e2e
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer, type Socket as NetSocket } from 'node:net';
import { Server } from 'node:http';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { Test, TestingModule } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerGuard } from '@nestjs/throttler';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { io, Socket } from 'socket.io-client';
import { and, eq, sql } from 'drizzle-orm';
import { postgresPartition } from './postgres-partition.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import {
  RealtimeService,
  REVOCATION_LISTENER_NAME,
} from '../src/common/realtime.js';
import { MailService } from '../src/mail/mail.service.js';
import { DatabaseService } from '../src/database/database.service.js';
import * as schema from '../src/database/schema.js';

import {
  responseId,
  responseObject,
  responseObjects,
  responseText,
} from './response-shape.js';

if (!/_test(\?|$)/.test(process.env.DATABASE_URL ?? '')) {
  throw new Error(
    'Refusing to run e2e tests: DATABASE_URL must point at a database whose name ends in _test',
  );
}
process.env.JWT_SECRET ||= 'e2e-test-secret';
// Files uploaded by these tests go to a temporary folder, not backend/uploads.
process.env.LOCAL_UPLOAD_DIR ||= fs.mkdtempSync(
  path.join(os.tmpdir(), 'lr-uploads-'),
);

interface TestUser {
  id: number;
  email: string;
  token: string;
  workspaceId: number;
}

const run = `lr${Date.now().toString(36)}`;
const password = 'Password123!';

// Several tests wait for socket events or a password-change clock tick.
jest.setTimeout(30_000);

describe('Launch readiness (e2e)', () => {
  let app: NestExpressApplication;
  let baseUrl: string;
  let db: DatabaseService['db'];

  const api = () => request(app.getHttpServer());
  const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });
  const inWs = (u: TestUser, workspaceId = u.workspaceId) => ({
    ...auth(u),
    'x-workspace-id': String(workspaceId),
  });

  async function register(
    name: string,
    extra: Record<string, unknown> = {},
  ): Promise<TestUser> {
    const email = `${name}_${run}@e2e.test`;
    const res = await api()
      .post('/auth/register')
      .send({ name, email, password, ...extra })
      .expect(201);
    const body = responseObject(res.body);
    return {
      id: responseId(responseObject(body.user).id),
      email,
      token: responseText(body.access_token),
      workspaceId: responseId(body.activeWorkspaceId),
    };
  }

  // Each test workspace provisions the roles it needs.
  const roleFixtures: Record<string, string[]> = {
    Manager: [
      'members:invite', 'members:assign_role', 'projects:create', 'projects:read_all',
      'projects:edit', 'projects:assign', 'boards:create', 'boards:read_all',
      'boards:edit', 'boards:delete', 'tasks:create', 'tasks:read_all',
      'tasks:edit_all', 'tasks:assign', 'sprints:manage', 'teams:manage',
      'channels:create', 'files:manage', 'files:delete_any', 'documents:manage',
      'documents:delete_any', 'meetings:create', 'meetings:manage', 'reports:view',
    ],
    'Team Lead': [
      'projects:read_all', 'projects:assign', 'boards:create', 'boards:read_all',
      'boards:edit', 'tasks:create', 'tasks:read_all', 'tasks:edit_all',
      'tasks:assign', 'sprints:manage', 'channels:create', 'files:manage',
      'documents:manage', 'meetings:create', 'meetings:manage', 'reports:view',
    ],
    'Normal Employee': [
      'projects:read_assigned', 'boards:read_all', 'tasks:create',
      'tasks:read_assigned', 'tasks:edit_assigned', 'files:manage',
      'documents:manage', 'meetings:create',
    ],
  };
  const roleCreations = new Map<string, Promise<number>>();
  async function roleId(owner: TestUser, name: string, ws = owner.workspaceId) {
    const key = `${ws}:${name}`;
    const cached = roleCreations.get(key);
    if (cached) return cached;
    const pending = (async () => {
      const res = await api().get(`/workspaces/${ws}/roles`).set(auth(owner)).expect(200);
      const existing = responseObjects(res.body).find((role) => role.name === name)?.id;
      if (existing !== undefined) return responseId(existing);
      const permissions =
        name === 'Admin'
          ? responseObjects(
              (await api().get('/workspaces/permissions').set(auth(owner)).expect(200)).body,
            ).map((p) => responseText(p.key))
          : (roleFixtures[name] ?? []);
      const created = await api()
        .post(`/workspaces/${ws}/roles`)
        .set(auth(owner))
        .send({ name, permissions })
        .expect(201);
      return responseId(responseObject(created.body).id);
    })();
    roleCreations.set(key, pending);
    return pending;
  }

  /** Invites `member` and accepts with the emailed token. */
  async function join(
    owner: TestUser,
    member: TestUser,
    role = 'Normal Employee',
  ) {
    const invite = await api()
      .post(`/workspaces/${owner.workspaceId}/invites`)
      .set(auth(owner))
      .send({ email: member.email, roleId: await roleId(owner, role) })
      .expect(201);
    await api()
      .post('/workspaces/invites/accept')
      .set(auth(member))
      .send({ token: responseText(responseObject(invite.body).token) })
      .expect(201);
  }

  function connect(user: TestUser, url = baseUrl): Promise<Socket> {
    return new Promise((resolve, reject) => {
      const socket = io(url, {
        auth: { token: user.token },
        transports: ['websocket'],
        forceNew: true,
        reconnection: false,
      });
      socket.once('presence_snapshot', () => resolve(socket));
      socket.once('connect_error', (error) => {
        socket.disconnect();
        reject(error);
      });
    });
  }

  /** Resolves with the first matching event, or null after `ms`. */
  function next<T>(
    socket: Socket,
    event: string,
    match: (payload: T) => boolean = () => true,
    ms = 1500,
  ): Promise<T | null> {
    return new Promise((resolve) => {
      const handler = (payload: T) => {
        if (!match(payload)) return;
        clearTimeout(timer);
        socket.off(event, handler);
        resolve(payload);
      };
      const timer = setTimeout(() => {
        socket.off(event, handler);
        resolve(null);
      }, ms);
      socket.on(event, handler);
    });
  }

  const general = (u: TestUser) => `c-general-ws-${u.workspaceId}`;

  async function startInstance() {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      // Per-IP limits would trip on the many sign-ups here; per-user limits stay on.
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    const instance =
      moduleFixture.createNestApplication<NestExpressApplication>({
        bodyParser: false,
      });
    configureApp(instance);
    await instance.listen(0);
    return instance;
  }

  function httpServer(instance: NestExpressApplication) {
    const server: unknown = instance.getHttpServer();
    if (!(server instanceof Server)) throw new Error('Expected an HTTP server');
    return server;
  }

  function instanceUrl(instance: NestExpressApplication) {
    const address = httpServer(instance).address();
    if (!address || typeof address !== 'object') {
      throw new Error('Expected an HTTP listening port');
    }
    return `http://127.0.0.1:${address.port}`;
  }

  beforeAll(async () => {
    app = await startInstance();
    baseUrl = instanceUrl(app);
    db = app.get(DatabaseService).db;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('invitations', () => {
    it('never adds an existing account without the emailed link', async () => {
      const company = await register('acme');
      // Someone registers the address the company will invite, without owning that inbox.
      const squatter = await register('newhire');
      const invite = await api()
        .post(`/workspaces/${company.workspaceId}/invites`)
        .set(auth(company))
        .send({
          email: squatter.email,
          roleId: await roleId(company, 'Admin'),
        })
        .expect(201);
      expect(responseObject(invite.body).status).toBe('pending');

      const workspaces = await api()
        .get('/workspaces')
        .set(auth(squatter))
        .expect(200);
      expect(
        responseObjects(workspaces.body).some(
          (w) => w.id === company.workspaceId,
        ),
      ).toBe(false);
      // Unverified accounts don't see invitations in the app either.
      const mine = await api()
        .get('/workspaces/invites/mine')
        .set(auth(squatter))
        .expect(200);
      expect(mine.body).toEqual([]);
    });

    it('signs up through a valid link, verifying the address', async () => {
      const owner = await register('inviter');
      const email = `invitee_${run}@e2e.test`;
      const invite = await api()
        .post(`/workspaces/${owner.workspaceId}/invites`)
        .set(auth(owner))
        .send({ email, roleId: await roleId(owner, 'Normal Employee') })
        .expect(201);
      const summary = await api()
        .get(
          `/workspaces/invites/${responseText(responseObject(invite.body).token)}/summary`,
        )
        .expect(200);
      expect(responseObject(summary.body).workspaceName).toBeTruthy();
      expect(responseObject(summary.body).invitedEmail).toBe(email);
      expect(responseObject(summary.body).status).toBe('pending');

      const res = await api()
        .post('/auth/register')
        .send({
          name: 'Invitee',
          email,
          password,
          inviteToken: responseObject(invite.body).token,
        })
        .expect(201);
      expect(responseObject(res.body).activeWorkspaceId).toBe(
        owner.workspaceId,
      );
      expect(responseObject(responseObject(res.body).user).emailVerified).toBe(
        true,
      );
      const token = responseText(responseObject(invite.body).token);
      const accessToken = responseText(responseObject(res.body).access_token);
      const preview = await api()
        .get(`/workspaces/invites/${token}/preview`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(responseObject(preview.body)).toMatchObject({
        status: 'accepted',
        isMember: true,
        signedInEmail: email,
        invitedEmail: email,
        slug: responseObject(summary.body).slug,
      });
    });

    it('keeps an expired invitation unavailable to decline', async () => {
      const owner = await register('expiryowner');
      const recipient = await register('expiryrecipient');
      const role = await roleId(owner, 'Normal Employee');
      const issued = await api()
        .post(`/workspaces/${owner.workspaceId}/invites`)
        .set(auth(owner))
        .send({ email: recipient.email, roleId: role })
        .expect(201);
      const token = responseText(responseObject(issued.body).token);

      const wrongAccount = await api()
        .get(`/workspaces/invites/${token}/preview`)
        .set(auth(owner))
        .expect(200);
      expect(responseObject(wrongAccount.body)).toMatchObject({
        emailMatches: false,
        isMember: true,
        signedInEmail: owner.email,
        invitedEmail: recipient.email,
      });

      await db
        .update(schema.workspaceInvites)
        .set({ expiresAt: new Date(0) })
        .where(eq(schema.workspaceInvites.token, token));
      await api()
        .post('/workspaces/invites/decline')
        .set(auth(recipient))
        .send({ token })
        .expect(404);
      const expired = await api()
        .get(`/workspaces/invites/${token}/preview`)
        .set(auth(recipient))
        .expect(200);
      expect(responseObject(expired.body)).toMatchObject({
        status: 'expired',
        isMember: false,
      });
    });

    it('removes workspace access requests and preserves email invitations', async () => {
      const owner = await register('invitationowner');
      const recipient = await register('invitationrecipient');
      const [workspace] = await db.select({ slug: schema.workspaces.slug })
        .from(schema.workspaces).where(eq(schema.workspaces.id, owner.workspaceId));
      await api().post(`/workspaces/public/${workspace.slug}/join-requests`)
        .send({ email: recipient.email }).expect(404);
      await api().get(`/workspaces/${owner.workspaceId}/join-requests`)
        .set(auth(owner)).expect(404);
      await join(owner, recipient);
    });

    it('separates channel invitations from workspace invitations in the overview', async () => {
      const owner = await register('channeloverviewowner');
      const member = await register('channeloverviewmember');
      const outsider = await register('channeloverviewoutsider');
      await join(owner, member);
      const created = await api().post('/chat/channels').set(inWs(owner)).send({ name: 'Overview channel' }).expect(201);
      const channelId = responseText(responseObject(created.body).id);
      const listed = await api().get('/chat/channels').set(inWs(owner)).expect(200);
      expect(responseObjects(listed.body)).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: channelId, canInvite: true }),
        expect.objectContaining({ id: general(owner), canInvite: false }),
      ]));
      await api().post(`/chat/members/${channelId}`).set(inWs(owner))
        .send({ email: outsider.email, workspaceMembersOnly: true }).expect(400);
      const pendingWorkspaceInvites = await db.select().from(schema.workspaceInvites).where(eq(schema.workspaceInvites.email, outsider.email));
      expect(pendingWorkspaceInvites).toEqual([]);
      await api().post(`/chat/members/${channelId}`).set(inWs(owner))
        .send({ email: member.email, workspaceMembersOnly: true }).expect(201);
      await api().post(`/chat/invitations/${channelId}/accept`).set(inWs(member, owner.workspaceId)).expect(201);
      const memberChannels = await api().get('/chat/channels').set(inWs(member, owner.workspaceId)).expect(200);
      expect(responseObjects(memberChannels.body)).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: channelId, canInvite: false }),
      ]));
    });

    it('refuses a bad link before creating the account', async () => {
      const email = `badlink_${run}@e2e.test`;
      await api()
        .post('/auth/register')
        .send({ name: 'Bad', email, password, inviteToken: 'nope' })
        .expect(404);
      const [user] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.email, email));
      expect(user).toBeUndefined();
    });

    it('keeps the first link working when an invitation is resent', async () => {
      const owner = await register('resender');
      const body = {
        email: `twice_${run}@e2e.test`,
        roleId: await roleId(owner, 'Normal Employee'),
      };
      const first = await api()
        .post(`/workspaces/${owner.workspaceId}/invites`)
        .set(auth(owner))
        .send(body)
        .expect(201);
      const second = await api()
        .post(`/workspaces/${owner.workspaceId}/invites`)
        .set(auth(owner))
        .send(body)
        .expect(201);
      expect(responseObject(second.body).token).toBe(
        responseObject(first.body).token,
      );
    });
  });

  describe('live chat access', () => {
    it('rotates and revokes one durable session across two replicas', async () => {
      let replica = await startInstance();
      const remote = () => request(httpServer(replica));
      const sockets: Socket[] = [];
      try {
        const account = await register('durablesession');
        const login = () =>
          api()
            .post('/auth/login')
            .send({ email: account.email, password })
            .expect(200);
        const current = {
          ...account,
          token: responseText(
            responseObject((await login()).body).access_token,
          ),
        };
        const other = {
          ...account,
          token: responseText(
            responseObject((await login()).body).access_token,
          ),
        };
        await remote().get('/auth/me').set(auth(current)).expect(200);
        const local = await connect(current);
        sockets.push(local);
        const remoteSocket = await connect(current, instanceUrl(replica));
        sockets.push(remoteSocket);
        const independent = await connect(other, instanceUrl(replica));
        sockets.push(independent);

        const results = await Promise.all([
          api().post('/auth/refresh').set(auth(current)),
          remote().post('/auth/refresh').set(auth(current)),
        ]);
        expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
        const rotated = {
          ...current,
          token: responseText(
            responseObject(results.find(({ status }) => status === 200)?.body)
              .access_token,
          ),
        };
        await remote().post('/auth/refresh').set(auth(current)).expect(409);
        await remote().get('/auth/me').set(auth(rotated)).expect(200);

        const closed = [local, remoteSocket].map((socket) =>
          next(socket, 'disconnect', undefined, 5_000),
        );
        await api().post('/auth/logout').set(auth(current)).expect(204);
        expect(await Promise.all(closed)).toEqual([
          'io server disconnect',
          'io server disconnect',
        ]);
        await api().post('/auth/logout').set(auth(rotated)).expect(204);
        await remote().get('/auth/me').set(auth(rotated)).expect(401);
        await remote().post('/auth/refresh').set(auth(rotated)).expect(401);
        await expect(connect(rotated, instanceUrl(replica))).rejects.toThrow(
          'Unauthorized',
        );
        expect(independent.connected).toBe(true);
        await remote().get('/auth/me').set(auth(other)).expect(200);

        const [renewedDuringLogout, logout] = await Promise.all([
          remote().post('/auth/refresh').set(auth(other)),
          api().post('/auth/logout').set(auth(other)),
        ]);
        expect(logout.status).toBe(204);
        expect([200, 401, 409]).toContain(renewedDuringLogout.status);
        if (renewedDuringLogout.status === 200) {
          const credential = responseText(
            responseObject(renewedDuringLogout.body).access_token,
          );
          await remote()
            .get('/auth/me')
            .set(auth({ ...other, token: credential }))
            .expect(401);
        }
        await remote().get('/auth/me').set(auth(other)).expect(401);

        const passwordUpdate = await api()
          .put('/auth/password')
          .set(auth(account))
          .send({
            currentPassword: password,
            newPassword: 'Updated-Password-123!',
          })
          .expect(200);
        const newToken = responseText(
          responseObject(passwordUpdate.body).access_token,
        );
        await remote().get('/auth/me').set(auth(account)).expect(401);
        await remote()
          .get('/auth/me')
          .set(auth({ ...account, token: newToken }))
          .expect(200);

        await replica.close();
        replica = await startInstance();
        await remote().get('/auth/me').set(auth(rotated)).expect(401);
        await remote()
          .get('/auth/me')
          .set(auth({ ...account, token: newToken }))
          .expect(200);
      } finally {
        sockets.forEach((socket) => socket.disconnect());
        await replica.close();
      }
    });

    it('reconciles a durable session revocation without a notification', async () => {
      const url = new URL(process.env.DATABASE_URL ?? '');
      if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
        throw new Error(
          'Revocation recovery tests require disposable loopback PostgreSQL',
        );
      }
      const user = await register('missedrevocation');
      const claims = await app
        .get(JwtService)
        .verifyAsync<Record<string, unknown>>(user.token);
      const socket = await connect(user);
      try {
        const disconnected = next(socket, 'disconnect', undefined, 12_000);
        await db.transaction(async (tx) => {
          await tx.execute(
            sql`alter table auth_sessions disable trigger auth_sessions_realtime_delete`,
          );
          await tx
            .delete(schema.authSessions)
            .where(eq(schema.authSessions.id, responseText(claims.sid)));
          await tx.execute(
            sql`alter table auth_sessions enable trigger auth_sessions_realtime_delete`,
          );
        });
        await api().get('/auth/me').set(auth(user)).expect(401);
        expect(await disconnected).toBe('io server disconnect');
      } finally {
        socket.disconnect();
      }
    });

    it.each(['both', 'to-database', 'from-database'] as const)(
      'fails closed and recovers across a silent PostgreSQL TCP partition (%s)',
      async (direction) => {
        const source = process.env.DATABASE_URL ?? '';
        const relay = await postgresPartition(source);
        let replica: NestExpressApplication | undefined;
        const sockets: Socket[] = [];
        let probes: ReturnType<typeof setInterval> | undefined;
        const startProxiedReplica = async () => {
          process.env.DATABASE_URL = relay.url;
          try {
            return await startInstance();
          } finally {
            process.env.DATABASE_URL = source;
          }
        };
        try {
          replica = await startProxiedReplica();
          let remoteUrl = instanceUrl(replica);
          let remote = request(remoteUrl);
          const revoked = await register(`partitionrevoked_${direction}`);
          const retained = await register(`partitionretained_${direction}`);
          const suspended = await register(`partitionsuspended_${direction}`);
          const changed = await register(`partitionpassword_${direction}`);
          await join(revoked, retained);
          const logged = await api()
            .post('/auth/login')
            .send({ email: revoked.email, password })
            .expect(200);
          const independent = {
            ...revoked,
            token: responseText(responseObject(logged.body).access_token),
          };
          for (const user of [
            revoked,
            revoked,
            independent,
            retained,
            suspended,
            changed,
          ]) {
            const direct = await api().get('/auth/me').set(auth(user));
            const proxied = await remote.get('/auth/me').set(auth(user));
            expect({ direct: direct.status, proxied: proxied.status }).toEqual({
              direct: 200,
              proxied: 200,
            });
            sockets.push(
              await connect(user, remoteUrl).catch((error: unknown) => {
                throw new Error('Baseline socket admission failed', {
                  cause: error,
                });
              }),
            );
          }
          await remote.get('/auth/me').set(auth(revoked)).expect(200);
          let realtime = replica.get(RealtimeService);
          const localRealtime = app.get(RealtimeService);
          expect(relay.connections()).toBeGreaterThanOrEqual(2);
          const healthyDelivery = next(sockets[0], 'partition_probe');
          realtime.emitToUsers([revoked.id], 'partition_probe', {
            phase: 'before',
          });
          expect(await healthyDelivery).toEqual({ phase: 'before' });

          const closed = sockets.map((socket) =>
            next(socket, 'disconnect', undefined, 13_000),
          );
          const started = performance.now();
          relay.setMode(direction);
          let resourceDelivery = false;
          sockets[0].on('task_changed', () => {
            resourceDelivery = true;
          });
          let lastObservedDelivery: number | undefined;
          sockets[0].on('partition_probe', () => {
            lastObservedDelivery = performance.now() - started;
          });
          expect(sockets.every((socket) => socket.connected)).toBe(true);
          const denyHealth = remote.get('/health').expect(503);
          const denyHttp = remote
            .get('/auth/me')
            .set(auth(revoked))
            .expect(503);
          const denyRefresh = remote
            .post('/auth/refresh')
            .set(auth(retained))
            .expect(503);
          const denyAdmission = expect(
            connect(retained, remoteUrl),
          ).rejects.toThrow('Unauthorized');
          await api().post('/auth/logout').set(auth(revoked)).expect(204);
          const revocationConfirmed = performance.now();
          await api()
            .post('/tasks')
            .set(inWs(independent))
            .send({ title: 'Post-logout resource probe' })
            .expect(201);

          probes = setInterval(
            () => realtime.emitToUsers([revoked.id], 'partition_probe', {}),
            200,
          );
          await api()
            .delete(`/workspaces/${revoked.workspaceId}/members/${retained.id}`)
            .set(auth(independent))
            .expect(200);
          const passwordChange = await api()
            .put('/auth/password')
            .set(auth(changed))
            .send({
              currentPassword: password,
              newPassword: 'Partition-Password-123!',
            })
            .expect(200);
          const replacement = {
            ...changed,
            token: responseText(
              responseObject(passwordChange.body).access_token,
            ),
          };
          await db
            .update(schema.users)
            .set({ status: 'Suspended' })
            .where(eq(schema.users.id, suspended.id));
          const [reasons] = await Promise.all([
            Promise.all(closed),
            denyHttp,
            denyRefresh,
            denyHealth,
            denyAdmission,
          ]);
          const elapsed = performance.now() - started;
          expect(reasons).toEqual(
            Array.from(
              { length: sockets.length },
              () => 'io server disconnect',
            ),
          );
          expect(elapsed).toBeLessThan(12_000);
          if (direction !== 'from-database')
            expect(relay.dropped.requests).toBeGreaterThan(0);
          if (direction !== 'to-database')
            expect(relay.dropped.responses).toBeGreaterThan(0);
          expect(resourceDelivery).toBe(false);
          expect(lastObservedDelivery).toBeUndefined();
          clearInterval(probes);
          expect(realtime.admissionGeneration()).toBeNull();
          expect(localRealtime.admissionGeneration()).not.toBeNull();

          const restart = direction === 'both';
          if (restart) {
            await replica.close();
            replica = await startProxiedReplica();
            remoteUrl = instanceUrl(replica);
            remote = request(remoteUrl);
            realtime = replica.get(RealtimeService);
            expect(realtime.admissionGeneration()).toBeNull();
            await remote.get('/health').expect(503);
          }

          relay.setMode('none');
          const recovering = performance.now();
          const deadline = recovering + 8_000;
          while (
            realtime.admissionGeneration() === null &&
            performance.now() < deadline
          ) {
            await delay(50);
          }
          expect(realtime.admissionGeneration()).not.toBeNull();
          await remote.get('/auth/me').set(auth(revoked)).expect(401);
          await remote.get('/auth/me').set(auth(suspended)).expect(401);
          await remote.get('/auth/me').set(auth(changed)).expect(401);
          await remote
            .get(`/workspaces/${revoked.workspaceId}`)
            .set(auth(retained))
            .expect(403);
          await expect(connect(revoked, remoteUrl)).rejects.toThrow(
            /Unauthorized|Realtime unavailable/,
          );
          await expect(connect(suspended, remoteUrl)).rejects.toThrow(
            'Unauthorized',
          );
          for (const user of [retained, independent, replacement]) {
            await remote.get('/auth/me').set(auth(user)).expect(200);
            sockets.push(
              await connect(user, remoteUrl).catch((error: unknown) => {
                throw new Error('Recovered valid socket admission failed', {
                  cause: error,
                });
              }),
            );
          }
          console.info(
            `PostgreSQL blackhole (${direction}): disconnect observed within ${Math.round(elapsed)} ms; valid access restored within ${Math.round(performance.now() - recovering)} ms${restart ? ' after restarting during the fault' : ''}; dropped ${relay.dropped.requests} request and ${relay.dropped.responses} response bytes; cutoff after committed logout confirmed ${Math.round(started + elapsed - revocationConfirmed)} ms; post-commit probe ${lastObservedDelivery === undefined ? 'not received' : `${Math.round(lastObservedDelivery)} ms`}`,
          );
        } finally {
          clearInterval(probes);
          process.env.DATABASE_URL = source;
          relay.setMode('none');
          sockets.forEach((socket) => socket.disconnect());
          await relay.close();
          await replica?.close();
        }
      },
    );

    it('fences a post-commit broadcast when notification delivery is missed', async () => {
      const url = new URL(process.env.DATABASE_URL ?? '');
      if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
        throw new Error(
          'The missed-notification fixture requires disposable loopback PostgreSQL',
        );
      }
      const replica = await startInstance();
      const sockets: Socket[] = [];
      try {
        const user = await register('deliveryrevoke');
        const signedIn = await api()
          .post('/auth/login')
          .send({ email: user.email, password })
          .expect(200);
        const current = {
          ...user,
          token: responseText(responseObject(signedIn.body).access_token),
        };
        const address = instanceUrl(replica);
        sockets.push(
          await connect(user, address),
          await connect(current, address),
        );
        const [revoked, valid] = sockets;
        const realtime = replica.get(RealtimeService);

        const jwt = await app
          .get(JwtService)
          .verifyAsync<Record<string, unknown>>(user.token);
        await db.transaction(async (tx) => {
          await tx.execute(
            sql`alter table auth_sessions disable trigger auth_sessions_realtime_delete`,
          );
          await tx
            .delete(schema.authSessions)
            .where(eq(schema.authSessions.id, responseText(jwt.sid)));
          await tx.execute(
            sql`alter table auth_sessions enable trigger auth_sessions_realtime_delete`,
          );
        });
        const closed = next(revoked, 'disconnect', undefined, 2_000);
        const staleDelivery = next(
          revoked,
          'fenced_broadcast',
          undefined,
          1_000,
        );
        const healthyDelivery = next(valid, 'fenced_broadcast');
        realtime.emitToUsers([user.id], 'fenced_broadcast', {
          private: 'test notification',
        });
        expect(await healthyDelivery).toEqual({ private: 'test notification' });
        expect(await closed).toBe('io server disconnect');
        expect(await staleDelivery).toBeNull();
        expect(valid.connected).toBe(true);
      } finally {
        sockets.forEach((socket) => socket.disconnect());
        await replica.close();
      }
    });

    it('invalidates a socket when its workspace role definition changes', async () => {
      const owner = await register('socketroleowner');
      const member = await register('socketroleviewer');
      await join(owner, member, 'Manager');
      const sockets: Socket[] = [];
      try {
        sockets.push(await connect(owner), await connect(member));
        const [ownerSocket, memberSocket] = sockets;
        const scope = owner.workspaceId;
        const realtime = app.get(RealtimeService);
        const admitted = next(memberSocket, 'workspace_fence');
        realtime.emitToWorkspace(scope, 'workspace_fence', { phase: 'before' });
        expect(await admitted).toEqual({ phase: 'before' });

        const closed = next(memberSocket, 'disconnect', undefined, 2_000);
        const stale = next(memberSocket, 'workspace_fence', undefined, 1_000);
        const allowed = next(ownerSocket, 'workspace_fence');
        const manager = await roleId(owner, 'Manager');
        await db
          .update(schema.workspaceRoles)
          .set({ permissions: [] })
          .where(eq(schema.workspaceRoles.id, manager));
        realtime.emitToWorkspace(scope, 'workspace_fence', { phase: 'after' });
        expect(await allowed).toEqual({ phase: 'after' });
        expect(await closed).toBe('io server disconnect');
        expect(await stale).toBeNull();
      } finally {
        sockets.forEach((socket) => socket.disconnect());
      }
    });

    it('bounds delegated managers by the permissions they hold, not by role names', async () => {
      const owner = await register('adminboundaryowner');
      const manager = await register('adminboundarymanager');
      const target = await register('adminboundarytarget');
      await join(owner, manager, 'Manager');
      await join(owner, target, 'Normal Employee');

      const adminRoleId = await roleId(owner, 'Admin');
      const managerRoleId = await roleId(owner, 'Manager');
      const [adminRole] = await db
        .select({ permissions: schema.workspaceRoles.permissions })
        .from(schema.workspaceRoles)
        .where(eq(schema.workspaceRoles.id, adminRoleId));

      // There are no built-in roles: once the delegated Manager role is given the
      // full permission set, the manager may assign that same full-permission
      // role — authority is the permission subset, not the role's name.
      await db
        .update(schema.workspaceRoles)
        .set({ permissions: adminRole.permissions })
        .where(eq(schema.workspaceRoles.id, managerRoleId));

      await api()
        .patch(`/workspaces/${owner.workspaceId}/members/${target.id}`)
        .set(auth(manager))
        .send({ roleId: adminRoleId })
        .expect(200);

      await api()
        .post(`/workspaces/${owner.workspaceId}/invites`)
        .set(auth(manager))
        .send({
          email: `adminboundaryinvite_${run}@e2e.test`,
          roleId: adminRoleId,
        })
        .expect(201);

      await api()
        .patch(`/admin/users/${target.id}`)
        .set(auth(manager))
        .send({ role: 'Admin' })
        .expect(403);

      await api()
        .patch(`/workspaces/${owner.workspaceId}/members/${target.id}`)
        .set(auth(owner))
        .send({ roleId: adminRoleId })
        .expect(200);

      const [targetMembership] = await db
        .select({ roleId: schema.workspaceMembers.roleId })
        .from(schema.workspaceMembers)
        .where(
          and(
            eq(schema.workspaceMembers.workspaceId, owner.workspaceId),
            eq(schema.workspaceMembers.userId, target.id),
          ),
        );
      const [targetAccount] = await db
        .select({ role: schema.users.role })
        .from(schema.users)
        .where(eq(schema.users.id, target.id));
      expect(targetMembership?.roleId).toBe(adminRoleId);
      expect(targetAccount?.role).toBe('Member');
    });

    it('refreshes the calendar for meeting changes across replicas', async () => {
      const owner = await register('calendarowner');
      const previous = await register('calendarprevious');
      const invited = await register('calendarinvited');
      await join(owner, previous);
      await join(owner, invited);
      const workspaceId = owner.workspaceId;
      const replica = await startInstance();
      const sockets: Socket[] = [];
      const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
      const calendar = async (user: TestUser, selectedDay?: string) => {
        const { body } = await api()
          .get('/dashboard/calendar')
          .set(inWs(user, workspaceId))
          .query(selectedDay ? { day: selectedDay } : {})
          .expect(200);
        return responseObjects(responseObject(body).events).map(({ title }) => title);
      };
      try {
        const address = instanceUrl(replica);
        const previousSocket = await connect(previous, address);
        sockets.push(previousSocket);
        const invitedSocket = await connect(invited, address);
        sockets.push(invitedSocket);
        const created = next(previousSocket, 'meeting_changed');
        const hidden = next(invitedSocket, 'meeting_changed');
        const meeting = await api()
          .post('/meetings')
          .set(inWs(owner))
          .send({
            title: 'Planning',
            startTime: `${day}T00:00:00Z`,
            endTime: `${day}T00:30:00Z`,
            attendeeIds: [previous.id],
          })
          .expect(201);
        const meetingPath = `/meetings/${responseId(responseObject(meeting.body).id)}`;
        expect(await created).toEqual({ workspaceId });
        expect(await hidden).toBeNull();
        expect(await calendar(previous, day)).toContain('Planning');
        expect(await calendar(invited)).not.toContain('Planning');

        const lost = next(previousSocket, 'disconnect');
        const gained = next(invitedSocket, 'meeting_changed');
        await api()
          .patch(meetingPath)
          .set(inWs(owner))
          .send({ title: 'Planning updated', attendeeIds: [invited.id] })
          .expect(200);
        expect(await lost).toBe('io server disconnect');
        expect(await gained).toEqual({ workspaceId });
        sockets.push(await connect(previous, address));
        expect(await calendar(previous, day)).not.toContain('Planning updated');
        expect(await calendar(invited, day)).toContain('Planning updated');
        expect(await calendar(invited)).toContain('Planning updated');

        const deleted = next(invitedSocket, 'disconnect');
        await api().delete(meetingPath).set(inWs(owner)).expect(200);
        expect(await deleted).toBe('io server disconnect');
        sockets.push(await connect(invited, address));
        expect(await calendar(invited)).not.toContain('Planning updated');
      } finally {
        sockets.forEach((socket) => socket.disconnect());
        await replica.close();
      }
    });

    it('scopes task and board events across replicas, including access loss', async () => {
      const owner = await register('resourceowner');
      const previous = await register('resourceprevious');
      const assigned = await register('resourceassigned');
      const outsider = await register('resourceoutsider');
      await join(owner, previous);
      await join(owner, assigned);
      const role = await roleId(owner, 'Normal Employee');
      await db
        .update(schema.workspaceRoles)
        .set({ permissions: [] })
        .where(eq(schema.workspaceRoles.id, role));
      const replica = await startInstance();
      const sockets: Socket[] = [];
      const reads = jest.spyOn(
        replica.get(DatabaseService),
        'queryWithDeadline',
      );
      const workspaceId = owner.workspaceId;
      const ownerHeaders = inWs(owner, workspaceId);
      const withinWorkspace = (event: { workspaceId?: number }) =>
        event.workspaceId === workspaceId;
      try {
        const address = instanceUrl(replica);
        sockets.push(
          await connect(owner),
          await connect(previous, address),
          await connect(assigned, address),
          await connect(outsider, address),
        );
        const [ownerSocket, previousSocket, assignedSocket, outsiderSocket] =
          sockets;
        const created = next(previousSocket, 'task_changed', withinWorkspace);
        const hidden = next(assignedSocket, 'task_changed', withinWorkspace);
        const outside = next(outsiderSocket, 'task_changed', withinWorkspace);
        const task = await api()
          .post('/tasks')
          .set(ownerHeaders)
          .send({ title: 'Scoped task', assigneeId: previous.id })
          .expect(201);
        const taskId = responseId(responseObject(task.body).id);
        const taskUrl = `/tasks/${taskId}`;
        expect(await created).toEqual({
          workspaceId,
          taskId,
          action: 'created',
        });
        expect(await hidden).toBeNull();
        expect(await outside).toBeNull();
        await api().get(taskUrl).set(inWs(assigned, workspaceId)).expect(404);

        const lost = next(previousSocket, 'task_changed', withinWorkspace);
        const gained = next(assignedSocket, 'task_changed', withinWorkspace);
        await api()
          .patch(taskUrl)
          .set(ownerHeaders)
          .send({ assigneeId: assigned.id })
          .expect(200);
        expect(await lost).toEqual({ workspaceId });
        expect(await gained).toEqual({
          workspaceId,
          taskId,
          action: 'updated',
        });
        await api().get(taskUrl).set(inWs(previous, workspaceId)).expect(404);
        await api().get(taskUrl).set(inWs(assigned, workspaceId)).expect(200);

        const unassigned = next(
          assignedSocket,
          'task_changed',
          withinWorkspace,
        );
        await api()
          .patch(taskUrl)
          .set(ownerHeaders)
          .send({ assigneeId: null })
          .expect(200);
        expect(await unassigned).toEqual({ workspaceId });
        await api().get(taskUrl).set(inWs(assigned, workspaceId)).expect(404);
        const restored = next(assignedSocket, 'task_changed', withinWorkspace);
        await api()
          .patch(taskUrl)
          .set(ownerHeaders)
          .send({ assigneeId: assigned.id })
          .expect(200);
        expect(await restored).toEqual({
          workspaceId,
          taskId,
          action: 'updated',
        });

        const removed = next(assignedSocket, 'task_changed', withinWorkspace);
        const previouslyRemoved = next(
          previousSocket,
          'task_changed',
          withinWorkspace,
        );
        await api().delete(taskUrl).set(ownerHeaders).expect(200);
        expect(await removed).toEqual({
          workspaceId,
          taskId,
          action: 'deleted',
        });
        expect(await previouslyRemoved).toBeNull();

        const publicBoard = next(
          previousSocket,
          'board_changed',
          withinWorkspace,
        );
        const board = await api()
          .post('/boards')
          .set(ownerHeaders)
          .send({ title: 'Scoped board' })
          .expect(201);
        const boardId = responseId(responseObject(board.body).id);
        const boardUrl = `/boards/${boardId}`;
        expect(await publicBoard).toEqual({
          workspaceId,
          boardId,
          action: 'created',
        });
        await db
          .insert(schema.boardMembers)
          .values({ boardId, userId: assigned.id });
        const revokedBoard = next(
          previousSocket,
          'board_changed',
          withinWorkspace,
        );
        const allowedBoard = next(
          assignedSocket,
          'board_changed',
          withinWorkspace,
        );
        await api()
          .patch(boardUrl)
          .set(ownerHeaders)
          .send({ isPrivate: true })
          .expect(200);
        expect(await revokedBoard).toEqual({ workspaceId });
        expect(await allowedBoard).toEqual({
          workspaceId,
          boardId,
          action: 'updated',
        });
        await api().get(boardUrl).set(inWs(previous, workspaceId)).expect(404);
        await api().get(boardUrl).set(inWs(assigned, workspaceId)).expect(200);

        const ownerDeletion = next(
          ownerSocket,
          'board_changed',
          withinWorkspace,
        );
        const memberDeletion = next(
          assignedSocket,
          'board_changed',
          withinWorkspace,
        );
        const deniedDeletion = next(
          previousSocket,
          'board_changed',
          withinWorkspace,
        );
        await api().delete(boardUrl).set(ownerHeaders).expect(200);
        expect(await ownerDeletion).toEqual({
          workspaceId,
          boardId,
          action: 'deleted',
        });
        expect(await memberDeletion).toEqual({
          workspaceId,
          boardId,
          action: 'deleted',
        });
        expect(await deniedDeletion).toBeNull();
        expect(
          reads.mock.calls.filter(([query]) =>
            query.sql.includes('with audience as'),
          ).length,
        ).toBeGreaterThan(0);
      } finally {
        reads.mockRestore();
        sockets.forEach((socket) => socket.disconnect());
        await replica.close();
      }
    });

    it('batches a protected broadcast across multiple sockets using one database read', async () => {
      const user = await register('deliverybatch');
      const task = await api()
        .post('/tasks')
        .set(inWs(user))
        .send({ title: 'Fanout task' })
        .expect(201);
      const taskId = responseId(responseObject(task.body).id);
      const sockets: Socket[] = [];
      const realtime = app.get(RealtimeService);
      const reads = jest.spyOn(app.get(DatabaseService), 'queryWithDeadline');
      try {
        for (let index = 0; index < 40; index++) {
          sockets.push(await connect(user));
        }
        const receipts = sockets.map((socket) => next(socket, 'fenced_fanout'));
        reads.mockClear();
        const usage = process.cpuUsage();
        const heap = process.memoryUsage().heapUsed;
        const started = performance.now();
        realtime.emitToUsers([user.id], 'fenced_fanout', { ok: true });
        expect(await Promise.all(receipts)).toEqual(
          sockets.map(() => ({ ok: true })),
        );
        const admissionReads = reads.mock.calls.filter(([query]) =>
          query.sql.includes('where session.id = any'),
        );
        expect(admissionReads).toHaveLength(1);
        expect(admissionReads[0][0].params[0]).toHaveLength(1);
        const cost = process.cpuUsage(usage);
        console.info(
          `Protected fanout: ${sockets.length} sockets, ${admissionReads.length} read, ${Math.round(performance.now() - started)} ms, process CPU ${cost.user + cost.system} µs, heap delta ${process.memoryUsage().heapUsed - heap} bytes`,
        );
        const resourceReceipts = sockets.map((socket) =>
          next(socket, 'task_changed'),
        );
        reads.mockClear();
        const resourceUsage = process.cpuUsage();
        const resourceHeap = process.memoryUsage().heapUsed;
        const resourceStart = performance.now();
        realtime.emitResourceChange({
          kind: 'task',
          action: 'updated',
          id: taskId,
          workspaceId: user.workspaceId,
        });
        expect(await Promise.all(resourceReceipts)).toEqual(
          sockets.map(() => ({
            action: 'updated',
            taskId,
            workspaceId: user.workspaceId,
          })),
        );
        const resourceReads = reads.mock.calls.filter(([query]) =>
          query.sql.includes('with audience as'),
        );
        expect(resourceReads).toHaveLength(1);
        const resourceCost = process.cpuUsage(resourceUsage);
        console.info(
          `Resource fanout: ${sockets.length} sockets, ${resourceReads.length} authorization read, ${Math.round(performance.now() - resourceStart)} ms, process CPU ${resourceCost.user + resourceCost.system} µs, heap delta ${process.memoryUsage().heapUsed - resourceHeap} bytes`,
        );
      } finally {
        reads.mockRestore();
        sockets.forEach((socket) => socket.disconnect());
      }
    });

    it('fails closed when a session reconciliation query stalls', async () => {
      const url = new URL(process.env.DATABASE_URL ?? '');
      if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
        throw new Error(
          'Session stall tests require disposable loopback PostgreSQL',
        );
      }
      const user = await register('stalledsession');
      const socket = await connect(user);
      try {
        await db.transaction(async (tx) => {
          await tx.execute(
            sql`lock table auth_sessions in access exclusive mode`,
          );
          expect(await next(socket, 'disconnect', undefined, 12_000)).toBe(
            'io server disconnect',
          );
        });
        const deadline = Date.now() + 5_000;
        const realtime = app.get(RealtimeService);
        while (
          realtime.admissionGeneration() === null &&
          Date.now() < deadline
        ) {
          await delay(50);
        }
        expect(realtime.admissionGeneration()).not.toBeNull();
        const replacement = await connect(user);
        replacement.disconnect();
      } finally {
        socket.disconnect();
      }
    });

    it('closes admitted sockets on revocation listener loss and rechecks access after recovery', async () => {
      const url = new URL(process.env.DATABASE_URL ?? '');
      if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
        throw new Error(
          'Listener failure tests require a disposable loopback PostgreSQL instance',
        );
      }
      const listenerPids = async () =>
        (
          await db.execute<{ pid: number }>(sql`
        select pid from pg_stat_activity
        where datname = current_database() and application_name = ${REVOCATION_LISTENER_NAME}
      `)
        ).rows.map(({ pid }) => pid);
      const previous = new Set(await listenerPids());
      const replica = await startInstance();
      const sockets: Socket[] = [];
      try {
        const address = instanceUrl(replica);
        const revoked = await register('listenerrevoked');
        const allowed = await register('listenerallowed');
        sockets.push(
          await connect(revoked, address),
          await connect(allowed, address),
        );
        const listener = (await listenerPids()).filter(
          (pid) => !previous.has(pid),
        );
        expect(listener).toHaveLength(1);
        const closed = sockets.map((socket) =>
          next(socket, 'disconnect', undefined, 5_000),
        );
        const result = await db.execute<{ terminated: boolean }>(sql`
          select pg_terminate_backend(pid) as terminated from pg_stat_activity
          where pid = ${listener[0]} and datname = current_database()
            and application_name = ${REVOCATION_LISTENER_NAME}
        `);
        expect(result.rows).toEqual([{ terminated: true }]);
        expect(await Promise.all(closed)).toEqual([
          'io server disconnect',
          'io server disconnect',
        ]);

        // The state persists even if the replacement listener misses the notification.
        await db
          .update(schema.users)
          .set({ status: 'Suspended' })
          .where(eq(schema.users.id, revoked.id));
        const realtime = replica.get(RealtimeService);
        const deadline = Date.now() + 5_000;
        while (
          realtime.admissionGeneration() === null &&
          Date.now() < deadline
        ) {
          await delay(50);
        }
        expect(realtime.admissionGeneration()).not.toBeNull();
        expect(
          (await listenerPids()).filter((pid) => !previous.has(pid)),
        ).toHaveLength(1);
        await expect(connect(revoked, address)).rejects.toThrow('Unauthorized');
        sockets.push(await connect(allowed, address));
        expect(sockets.at(-1)?.connected).toBe(true);
      } finally {
        sockets.forEach((socket) => socket.disconnect());
        await replica.close();
      }
    });

    it('revokes sockets on a second instance after membership removal and suspension', async () => {
      const replica = await startInstance();
      const sockets: Socket[] = [];
      try {
        const owner = await register('replicahost');
        const member = await register('replicamember');
        await join(owner, member, 'Manager');
        const url = instanceUrl(replica);
        sockets.push(await connect(member, url));
        sockets.push(await connect(member, url));
        const disconnected = sockets.map((socket) =>
          next(socket, 'disconnect', undefined, 5_000),
        );

        await api()
          .delete(`/workspaces/${owner.workspaceId}/members/${member.id}`)
          .set(auth(owner))
          .expect(200);
        expect(await Promise.all(disconnected)).toEqual([
          'io server disconnect',
          'io server disconnect',
        ]);

        const restored = await connect(member, url);
        sockets.push(restored);
        const suspended = next(restored, 'disconnect', undefined, 5_000);
        await db
          .update(schema.users)
          .set({ status: 'Suspended' })
          .where(eq(schema.users.id, member.id));
        expect(await suspended).toBe('io server disconnect');
        await request(httpServer(replica))
          .get('/auth/me')
          .set(auth(member))
          .expect(401);
        await expect(connect(member, url)).rejects.toThrow('Unauthorized');
      } finally {
        sockets.forEach((socket) => socket.disconnect());
        await replica.close();
      }
    });

    it('stops live messages for removed, suspended and deleted users', async () => {
      const owner = await register('host');
      const removed = await register('removed');
      const changed = await register('changed');
      const deleted = await register('deleted');
      for (const u of [removed, changed, deleted])
        await join(owner, u, 'Manager');

      const sockets = await Promise.all(
        [owner, removed, changed, deleted].map((u) => connect(u)),
      );
      const [ownerSocket, removedSocket, changedSocket, deletedSocket] =
        sockets;
      for (const s of sockets) {
        await s.emitWithAck('join_channel', { channelId: general(owner) });
      }

      await api()
        .delete(`/workspaces/${owner.workspaceId}/members/${removed.id}`)
        .set(auth(owner))
        .expect(200);
      await new Promise((r) => setTimeout(r, 2100));
      await api()
        .put('/auth/password')
        .set(auth(changed))
        .send({ currentPassword: password, newPassword: 'NewPassword456!' })
        .expect(200);
      await api().delete('/auth/me').set(auth(deleted)).expect(200);

      const waits = [removedSocket, changedSocket, deletedSocket].map((s) =>
        next<{ text: string }>(s, 'chat_message', (m) => m.text === 'after'),
      );
      await ownerSocket.emitWithAck('send_message', {
        text: 'after',
        channelId: general(owner),
      });
      expect(await Promise.all(waits)).toEqual([null, null, null]);
      expect(changedSocket.connected).toBe(false);
      expect(deletedSocket.connected).toBe(false);
      sockets.forEach((s) => s.disconnect());
    });

    it('tells a DM recipient about new messages and counts them as unread', async () => {
      const a = await register('dmsender');
      const b = await register('dmreader');
      await join(a, b, 'Manager');
      const dmId = `dm-${Math.min(a.id, b.id)}-${Math.max(a.id, b.id)}`;
      const sa = await connect(a);
      const sb = await connect(b);
      const activity = next<{ channelId: string }>(sb, 'conversation_activity');
      await sa.emitWithAck('send_message', { text: 'ping', channelId: dmId });
      expect((await activity)?.channelId).toBe(dmId);

      const people = await api()
        .get('/chat/direct-message-users')
        .set(inWs(b, a.workspaceId))
        .expect(200);
      const fromA = responseObjects(people.body).find((p) => p.id === a.id);
      expect(fromA?.unreadCount).toBe(1);
      await api()
        .post(`/chat/channels/${dmId}/read`)
        .set(inWs(b, a.workspaceId))
        .expect(201);
      const after = await api()
        .get('/chat/direct-message-users')
        .set(inWs(b, a.workspaceId))
        .expect(200);
      expect(
        responseObjects(after.body).find((p) => p.id === a.id)?.unreadCount,
      ).toBe(0);

      // An offline recipient gets a notification.
      sb.disconnect();
      await new Promise((r) => setTimeout(r, 300));
      await sa.emitWithAck('send_message', {
        text: 'are you there?',
        channelId: dmId,
      });
      await new Promise((r) => setTimeout(r, 300));
      const notes = await api()
        .get('/user-notifications')
        .set(inWs(b, a.workspaceId))
        .expect(200);
      expect(
        responseObjects(notes.body).some((n) =>
          responseText(n.content).includes('are you there?'),
        ),
      ).toBe(true);
      sa.disconnect();
    });

    it('pages channel history 50 messages at a time', async () => {
      const u = await register('pager');
      const s = await connect(u);
      for (let i = 0; i < 60; i++) {
        await s.emitWithAck('send_message', {
          text: `m${i}`,
          channelId: general(u),
        });
      }
      const first = await api()
        .get(`/chat/messages/${general(u)}`)
        .set(inWs(u))
        .expect(200);
      expect(first.body).toHaveLength(50);
      expect(responseObject(responseObjects(first.body)[49]).text).toBe('m59');
      const older = await api()
        .get(
          `/chat/messages/${general(u)}?before=${responseText(responseObject(responseObjects(first.body)[0]).id)}`,
        )
        .set(inWs(u))
        .expect(200);
      expect(responseObjects(older.body).map((m) => m.text)).toEqual(
        Array.from({ length: 10 }, (_, i) => `m${i}`),
      );
      s.disconnect();
    });

    it('refuses in-call files that were not uploaded', async () => {
      const u = await register('caller');
      const s = await connect(u);
      await s.emitWithAck('join_channel', { channelId: general(u) });
      await s.emitWithAck('join_video_call', { channelId: general(u) });
      const ack: unknown = await s.emitWithAck('in_call_file', {
        channelId: general(u),
        file: { name: 'x.png', data: 'data:image/png;base64,AAAA' },
      });
      expect(responseObject(ack).ok).toBe(false);
      s.disconnect();
    });
  });

  describe('profile photos and times', () => {
    it('serves photos from a URL instead of embedding them', async () => {
      const u = await register('photo');
      const pixel =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
      const res = await api()
        .put('/auth/me')
        .set(auth(u))
        .send({ avatar: pixel })
        .expect(200);
      expect(responseObject(res.body).avatar).toMatch(
        new RegExp(`^/users/${u.id}/avatar\\?v=`),
      );
      const image = await api().get(`/users/${u.id}/avatar`).expect(200);
      expect(image.headers['content-type']).toBe('image/png');

      const s = await connect(u);
      const saved: unknown = await s.emitWithAck('send_message', {
        text: 'with photo',
        channelId: general(u),
      });
      expect(responseObject(saved).senderAvatar).toBe(
        responseObject(res.body).avatar,
      );
      s.disconnect();
    });

    it('stores creation times in UTC', async () => {
      const u = await register('clock');
      const task = await api()
        .post('/tasks')
        .set(inWs(u))
        .send({ title: 'now' })
        .expect(201);
      expect(
        Math.abs(
          new Date(
            responseText(responseObject(task.body).createdAt),
          ).getTime() - Date.now(),
        ),
      ).toBeLessThan(60_000);
    });
  });

  describe('input validation', () => {
    it('answers bad ids and bodies with 4xx', async () => {
      const u = await register('inputs');
      await api().get('/tasks/99999999999').set(inWs(u)).expect(400);
      await api()
        .get('/tasks')
        .set({ ...auth(u), 'x-workspace-id': '99999999999' })
        .expect(400);
      await api()
        .post('/tasks')
        .set(inWs(u))
        .send({ title: 'x', storyPoints: 1e40 })
        .expect(400);
      await api()
        .post('/tasks')
        .set(inWs(u))
        .send({ title: 'x', projectId: 99999999999 })
        .expect(400);
      await api()
        .post('/tasks')
        .set(inWs(u))
        .send({ title: 'a\u0000b' })
        .expect(400);
      await api()
        .post('/tasks')
        .set({ ...inWs(u), 'Content-Type': 'application/json' })
        .send(
          `{"title":"x","description":${'['.repeat(100)}${']'.repeat(100)}}`,
        )
        .expect(400);
      const role = await api()
        .post(`/workspaces/${u.workspaceId}/roles`)
        .set(auth(u))
        .send({ name: 'Empty', permissions: [] })
        .expect(201);
      await api()
        .patch(
          `/workspaces/${u.workspaceId}/roles/${responseId(responseObject(role.body).id)}`,
        )
        .set(auth(u))
        .send({})
        .expect(200);
      await api()
        .post(`/workspaces/${u.workspaceId}/roles`)
        .set(auth(u))
        .send({ name: 'EMPTY', permissions: [] })
        .expect(409);
    });

    it('refuses names that are only spaces', async () => {
      const u = await register('spaces');
      await api()
        .post('/tasks')
        .set(inWs(u))
        .send({ title: '   ' })
        .expect(400);
      await api()
        .post('/projects')
        .set(inWs(u))
        .send({ name: '  ' })
        .expect(400);
      await api()
        .put('/auth/me')
        .set(auth(u))
        .send({ name: '   ' })
        .expect(400);
      await api()
        .post('/auth/register')
        .send({ name: '   ', email: `blank_${run}@e2e.test`, password })
        .expect(400);
    });
  });

  describe('accounts', () => {
    it('locks an account after repeated wrong passwords', async () => {
      const u = await register('locked');
      for (let i = 0; i < 10; i++) {
        await api()
          .post('/auth/login')
          .send({ email: u.email, password: 'wrong' })
          .expect(401);
      }
      await api()
        .post('/auth/login')
        .send({ email: u.email, password })
        .expect(429);
    });

    it('changes the sign-in email only after the new address confirms it', async () => {
      const u = await register('mover');
      const newEmail = `moved_${run}@e2e.test`;
      await api()
        .put('/auth/email')
        .set(auth(u))
        .send({ email: newEmail, currentPassword: password })
        .expect(200);
      let me = await api().get('/auth/me').set(auth(u)).expect(200);
      expect(responseObject(me.body).email).toBe(u.email);
      expect(responseObject(me.body).pendingEmail).toBe(newEmail);

      const [row] = await db
        .select({ token: schema.users.emailVerificationToken })
        .from(schema.users)
        .where(eq(schema.users.id, u.id));
      const preview = await api()
        .post('/auth/verify-email')
        .send({ token: row.token })
        .expect(200);
      expect(responseObject(preview.body)).toMatchObject({
        state: 'confirm-change',
        email: newEmail,
      });
      me = await api().get('/auth/me').set(auth(u)).expect(200);
      expect(responseObject(me.body).email).toBe(u.email);
      const confirmed = await api()
        .post('/auth/verify-email')
        .send({ token: row.token, confirmChange: true })
        .expect(200);
      expect(responseObject(confirmed.body)).toMatchObject({
        state: 'changed',
        email: newEmail,
      });
      me = await api().get('/auth/me').set(auth(u)).expect(200);
      expect(responseObject(me.body).email).toBe(newEmail);
    });

    it('distinguishes expired links and recovers ordinary verification through resend', async () => {
      const u = await register('expiredverification');
      const expireLink = async () => {
        const [row] = await db
          .update(schema.users)
          .set({ emailVerificationExpires: new Date(0) })
          .where(eq(schema.users.id, u.id))
          .returning({ token: schema.users.emailVerificationToken });
        return row.token;
      };
      const expiredToken = await expireLink();
      const expired = await api()
        .post('/auth/verify-email')
        .send({ token: expiredToken })
        .expect(400);
      expect(responseObject(expired.body).code).toBe(
        'EXPIRED_VERIFICATION_LINK',
      );
      await api().post('/auth/resend-verification').expect(401);
      const failedDelivery = jest
        .spyOn(app.get(MailService), 'sendEmailVerification')
        .mockRejectedValue(new Error('mail delivery failed'));
      try {
        await api().post('/auth/resend-verification').set(auth(u)).expect(503);
      } finally {
        failedDelivery.mockRestore();
      }
      await api().post('/auth/resend-verification').set(auth(u)).expect(200);
      const [row] = await db
        .select({ token: schema.users.emailVerificationToken })
        .from(schema.users)
        .where(eq(schema.users.id, u.id));
      expect(row.token).not.toBe(expiredToken);
      const verified = await api()
        .post('/auth/verify-email')
        .send({ token: row.token })
        .expect(200);
      expect(responseObject(verified.body)).toMatchObject({
        state: 'verified',
        email: u.email,
      });

      const pendingEmail = `pending_${run}@e2e.test`;
      await api()
        .put('/auth/email')
        .set(auth(u))
        .send({ email: pendingEmail, currentPassword: password })
        .expect(200);
      const expiredChange = await api()
        .post('/auth/verify-email')
        .send({ token: await expireLink(), confirmChange: true })
        .expect(400);
      expect(responseObject(expiredChange.body).code).toBe(
        'EXPIRED_EMAIL_CHANGE_LINK',
      );
      await api().post('/auth/resend-verification').set(auth(u)).expect(409);
      const profile = await api().get('/auth/me').set(auth(u)).expect(200);
      expect(responseObject(profile.body)).toMatchObject({
        email: u.email,
        pendingEmail,
      });
    });

    it('lets an owner transfer the workspace and a member leave', async () => {
      const owner = await register('oldowner');
      const heir = await register('heir');
      const leaver = await register('leaver');
      await join(owner, heir, 'Manager');
      await join(owner, leaver);
      await api()
        .post(`/workspaces/${owner.workspaceId}/transfer-ownership`)
        .set(auth(owner))
        .send({ userId: heir.id })
        .expect(201);
      const ws = await api()
        .get(`/workspaces/${owner.workspaceId}`)
        .set(auth(heir))
        .expect(200);
      expect(responseObject(ws.body).ownerId).toBe(heir.id);
      await api()
        .post(`/workspaces/${owner.workspaceId}/leave`)
        .set(auth(leaver))
        .expect(201);
      await api()
        .get('/tasks')
        .set(inWs(leaver, owner.workspaceId))
        .expect(403);
    });
  });

  describe('work rules', () => {
    it('keeps sprints in order', async () => {
      const u = await register('sprinter');
      await api()
        .post('/sprints')
        .set(inWs(u))
        .send({
          name: 'Backwards',
          startDate: '2026-11-10',
          endDate: '2026-11-01',
        })
        .expect(400);
      const sprint = await api()
        .post('/sprints')
        .set(inWs(u))
        .send({ name: 'S' })
        .expect(201);
      await api()
        .post(`/sprints/${responseId(responseObject(sprint.body).id)}/complete`)
        .set(inWs(u))
        .send({})
        .expect(409);
      await api()
        .post(`/sprints/${responseId(responseObject(sprint.body).id)}/start`)
        .set(inWs(u))
        .send({})
        .expect(200);
      await api()
        .post(`/sprints/${responseId(responseObject(sprint.body).id)}/complete`)
        .set(inWs(u))
        .send({})
        .expect(200);
      await api()
        .post(`/sprints/${responseId(responseObject(sprint.body).id)}/start`)
        .set(inWs(u))
        .send({})
        .expect(409);
    });

    it('shows meetings only to the people invited', async () => {
      const owner = await register('organizer');
      const guest = await register('guest');
      const other = await register('uninvited');
      await join(owner, guest, 'Manager');
      await join(owner, other);
      const meeting = await api()
        .post('/meetings')
        .set(inWs(owner))
        .send({
          title: 'Private sync',
          startTime: '2026-11-03T10:00:00Z',
          endTime: '2026-11-03T11:00:00Z',
          attendeeIds: [guest.id],
        })
        .expect(201);
      await api()
        .get(`/meetings/${responseId(responseObject(meeting.body).id)}`)
        .set(inWs(other, owner.workspaceId))
        .expect(404);
      await api()
        .post(`/meetings/${responseId(responseObject(meeting.body).id)}/rsvp`)
        .set(inWs(other, owner.workspaceId))
        .send({ status: 'accepted' })
        .expect(404);
      const list = await api()
        .get('/meetings')
        .set(inWs(other, owner.workspaceId))
        .expect(200);
      expect(list.body).toEqual([]);
      await api()
        .post(`/meetings/${responseId(responseObject(meeting.body).id)}/rsvp`)
        .set(inWs(guest, owner.workspaceId))
        .send({ status: 'accepted' })
        .expect(200);
    });

    it('lets people who manage meetings schedule them', async () => {
      const owner = await register('coordowner');
      const coordinator = await register('coordinator');
      await join(owner, coordinator);
      const role = await api()
        .post(`/workspaces/${owner.workspaceId}/roles`)
        .set(auth(owner))
        .send({ name: `Coordinator ${run}`, permissions: ['meetings:manage'] })
        .expect(201);
      await api()
        .patch(`/workspaces/${owner.workspaceId}/members/${coordinator.id}`)
        .set(auth(owner))
        .send({ roleId: responseObject(role.body).id })
        .expect(200);
      await api()
        .post('/meetings')
        .set(inWs(coordinator, owner.workspaceId))
        .send({
          title: 'Planning',
          startTime: '2026-11-05T10:00:00Z',
          endTime: '2026-11-05T11:00:00Z',
        })
        .expect(201);
    });

    it('lets meeting invitees share files in the call, and nobody else', async () => {
      const host = await register('callhost');
      const guest = await register('callguest');
      const outsider = await register('calloutsider');
      await join(host, guest);
      await join(host, outsider);
      const meeting = await api()
        .post('/meetings')
        .set(inWs(host))
        .send({
          title: 'Call with files',
          startTime: '2026-11-04T10:00:00Z',
          endTime: '2026-11-04T11:00:00Z',
          attendeeIds: [guest.id],
        })
        .expect(201);
      const room = `meeting_${responseId(responseObject(meeting.body).id)}`;
      const bytes = Buffer.from('%PDF-1.4 agenda');
      const query = new URLSearchParams({
        filename: 'agenda.pdf',
        contentType: 'application/pdf',
        size: String(bytes.length),
        channelId: room,
      }).toString();

      const issued = await api()
        .get(`/files/upload-url?${query}`)
        .set(inWs(guest, host.workspaceId))
        .expect(200);
      const target = new URL(
        responseText(responseObject(issued.body).uploadUrl),
      );
      expect(target.pathname).toBe('/files/dev-upload');
      await api()
        .put(target.pathname + target.search)
        .set('Content-Type', 'application/pdf')
        .send(bytes)
        .expect(200);
      const file = await api()
        .post('/files')
        .set(inWs(guest, host.workspaceId))
        .send({
          name: 'agenda.pdf',
          type: 'application/pdf',
          storageKey: responseObject(issued.body).storageKey,
          channelId: room,
        })
        .expect(201);
      expect(responseObject(file.body).size).toBe(bytes.length);

      await api()
        .get(`/files/${responseId(responseObject(file.body).id)}/download-url`)
        .set(inWs(host))
        .expect(200);
      await api()
        .get(`/files/${responseId(responseObject(file.body).id)}/download-url`)
        .set(inWs(outsider, host.workspaceId))
        .expect(404);
      await api()
        .get(`/files/upload-url?${query}`)
        .set(inWs(outsider, host.workspaceId))
        .expect(403);
    });

    it('lets employees create tasks and delete only their own', async () => {
      const owner = await register('lead');
      const employee = await register('employee');
      await join(owner, employee);
      const own = await api()
        .post('/tasks')
        .set(inWs(employee, owner.workspaceId))
        .send({ title: 'My idea' })
        .expect(201);
      const others = await api()
        .post('/tasks')
        .set(inWs(owner))
        .send({ title: 'Lead task', assigneeId: employee.id })
        .expect(201);
      await api()
        .delete(`/tasks/${responseId(responseObject(others.body).id)}`)
        .set(inWs(employee, owner.workspaceId))
        .expect(403);
      await api()
        .delete(`/tasks/${responseId(responseObject(own.body).id)}`)
        .set(inWs(employee, owner.workspaceId))
        .expect(200);
    });

    it('protects files and documents from other people deleting them', async () => {
      const owner = await register('docowner');
      const employee = await register('docemployee');
      await join(owner, employee);
      const doc = await api()
        .post('/documents')
        .set(inWs(owner))
        .send({ title: 'Plan', content: 'v1' })
        .expect(201);
      await api()
        .delete(`/documents/${responseId(responseObject(doc.body).id)}`)
        .set(inWs(employee, owner.workspaceId))
        .expect(403);

      // Edits based on an old version are reported instead of overwriting.
      const saved = await api()
        .patch(`/documents/${responseId(responseObject(doc.body).id)}`)
        .set(inWs(owner))
        .send({
          content: 'v2',
          baseUpdatedAt: responseObject(doc.body).updatedAt,
        })
        .expect(200);
      await api()
        .patch(`/documents/${responseId(responseObject(doc.body).id)}`)
        .set(inWs(employee, owner.workspaceId))
        .send({
          content: 'stale',
          baseUpdatedAt: responseObject(doc.body).updatedAt,
        })
        .expect(409);
      expect(responseObject(saved.body).content).toBe('v2');

      const file = await api()
        .post('/files')
        .set(inWs(owner))
        .send({ name: 'link.pdf', url: 'https://example.com/link.pdf' })
        .expect(201);
      await api()
        .delete(`/files/${responseId(responseObject(file.body).id)}`)
        .set(inWs(employee, owner.workspaceId))
        .expect(403);
      await api()
        .post('/files')
        .set(inWs(owner))
        .send({
          name: 'ghost.pdf',
          storageKey: `ws-${owner.workspaceId}/00000000-0000-0000-0000-000000000000-ghost.pdf`,
          size: 10,
        })
        .expect(400);
    });

    it("returns 404 for someone else's notification", async () => {
      const a = await register('notea');
      const b = await register('noteb');
      await join(a, b, 'Manager');
      await api()
        .post('/tasks')
        .set(inWs(a))
        .send({ title: 'for b', assigneeId: b.id })
        .expect(201);
      const notes = await api()
        .get('/user-notifications')
        .set(inWs(b, a.workspaceId))
        .expect(200);
      await api()
        .patch(
          `/user-notifications/${responseId(responseObject(responseObjects(notes.body)[0]).id)}/read`,
        )
        .set(inWs(a))
        .expect(404);
      await api()
        .delete(
          `/user-notifications/${responseId(responseObject(responseObjects(notes.body)[0]).id)}`,
        )
        .set(inWs(a))
        .expect(404);
    });
  });

  it('reports real numbers, in the viewer’s calendar', async () => {
    const owner = await register('reporter');
    await api()
      .post('/projects')
      .set(inWs(owner))
      .send({ name: 'Empty project' })
      .expect(201);
    await api()
      .post('/tasks')
      .set(inWs(owner))
      .send({ title: 'Report task', assigneeId: owner.id })
      .expect(201);
    const res = await api()
      .get('/reports/dashboard?range=Last%2030%20Days&tzOffset=330')
      .set(inWs(owner))
      .expect(200);
    expect(responseObject(res.body).kpis).toMatchObject({
      completionRate: 0,
      avgCompletionDays: null,
      previous: { tasksCompleted: 0 },
    });
    expect(
      responseObject(responseObject(res.body).kpis).teamUtilization,
    ).toBeUndefined();
    expect(responseObject(res.body).projectPerformance).toEqual([
      expect.objectContaining({ name: 'Empty project', status: 'No tasks' }),
    ]);
    expect(responseObject(res.body).teamPerformanceData).toEqual([
      expect.objectContaining({ id: owner.id, tasks: 1, completed: 0 }),
    ]);
    expect(
      responseObject(
        responseObjects(responseObject(res.body).teamPerformanceData)[0],
      ).capacity,
    ).toBeUndefined();
  });

  it('pages roadmap columns across mutations using scoped ID cursors', async () => {
    const owner = await register('roadmappages');
    const employee = await register('roadmapreader');
    await join(owner, employee);
    const workspaceId = owner.workspaceId;
    const assigned = { workspaceId, assigneeId: owner.id, creatorId: owner.id };
    const legacyDeadline = new Date(Date.now() - 2 * 86_400_000);
    legacyDeadline.setUTCHours(23, 59, 0, 0);
    const created = await db
      .insert(schema.tasks)
      .values([
        ...Array.from({ length: 21 }, (_, i) => ({
          ...assigned,
          title: i === 20 ? 'Needle %_ card' : `Roadmap card ${i}`,
          status: null,
          dueDate: i === 0 ? legacyDeadline : null,
        })),
        { ...assigned, title: 'Review card', status: ' In Review ' },
        { ...assigned, title: 'Employee card', assigneeId: employee.id },
      ])
      .returning({ id: schema.tasks.id, createdAt: schema.tasks.createdAt });
    const get = (path: string, user = owner, ws = workspaceId) =>
      api().get(path).set(inWs(user, ws));
    const initial = responseObject(
      (await get('/dashboard?roadmap=paged').expect(200)).body,
    );
    const original = responseObject((await get('/dashboard').expect(200)).body);
    for (const key of [
      'stats',
      'projectProgress',
      'tasksOverview',
      'teamWorkload',
      'calendarData',
      'upcomingEventsCard',
    ]) {
      expect(initial[key]).toEqual(original[key]);
    }
    const columns = responseObjects(initial.roadmap);
    expect(columns.map(({ count, hasMore }) => ({ count, hasMore }))).toEqual([
      { count: 21, hasMore: true },
      { count: 1, hasMore: false },
      { count: 0, hasMore: false },
    ]);
    const firstCards = responseObjects(columns[0].tasks);
    const firstIds = firstCards.map(({ id }) => id);
    expect(firstIds).toEqual(created.slice(0, 20).map(({ id }) => id));
    expect(firstCards[0]).toMatchObject({
      createdAt: created[0].createdAt?.toISOString(),
      dueDate: legacyDeadline.toISOString(),
    });
    expect(firstCards[1].dueDate).toBeNull();
    const cursor = responseText(columns[0].nextCursor);
    await get('/dashboard/roadmap')
      .query({ column: 'done', cursor })
      .expect(400);
    await get('/dashboard/roadmap')
      .query({ column: 'todo', cursor, q: 'changed' })
      .expect(400);
    await get('/dashboard/roadmap')
      .query({ column: 'todo', cursor: 'bad!' })
      .expect(400);
    await get('/dashboard/roadmap').query({ limit: 51 }).expect(400);
    await get('/dashboard/roadmap', employee)
      .query({ column: 'todo', cursor })
      .expect(400);
    await get('/dashboard/roadmap', employee, employee.workspaceId)
      .query({ column: 'todo', cursor })
      .expect(400);
    await get('/dashboard/roadmap', owner, employee.workspaceId).expect(403);

    const searched = await get('/dashboard/roadmap')
      .query({ q: 'NEEDLE %_' })
      .expect(200);
    expect(responseObjects(responseObjects(searched.body)[0].tasks)).toEqual([
      expect.objectContaining({ id: created[20].id, title: 'Needle %_ card' }),
    ]);
    const exact = await get('/dashboard/roadmap')
      .query({ q: 'roadmap card' })
      .expect(200);
    expect(responseObjects(exact.body)[0]).toMatchObject({
      count: 20,
      hasMore: false,
    });
    const mine = await get('/dashboard/roadmap', employee).expect(200);
    expect(
      responseObjects(responseObjects(mine.body)[0].tasks).map(({ id }) => id),
    ).toEqual([created[22].id]);

    await db.delete(schema.tasks).where(eq(schema.tasks.id, created[19].id));
    const [inserted] = await db
      .insert(schema.tasks)
      .values({ ...assigned, title: 'New card' })
      .returning({ id: schema.tasks.id });
    const rest = await get('/dashboard/roadmap')
      .query({ column: 'todo', cursor })
      .expect(200);
    const column = responseObjects(rest.body)[0];
    expect(column).toMatchObject({
      count: 21,
      hasMore: false,
      nextCursor: null,
    });
    expect(responseObjects(column.tasks).map(({ id }) => id)).toEqual([
      created[20].id,
      inserted.id,
    ]);

    await db
      .update(schema.tasks)
      .set({ status: 'done' })
      .where(eq(schema.tasks.id, inserted.id));
    const moved = await get('/dashboard/roadmap')
      .query({ column: 'todo', cursor })
      .expect(200);
    expect(
      responseObjects(responseObjects(moved.body)[0].tasks).map(({ id }) => id),
    ).toEqual([created[20].id]);
    const done = await get('/dashboard/roadmap')
      .query({ column: 'done' })
      .expect(200);
    expect(
      responseObjects(responseObjects(done.body)[0].tasks).map(({ id }) => id),
    ).toEqual([inserted.id]);
  });

  it('matches dashboard task totals to scoped lists and protects workspace-wide queries', async () => {
    const owner = await register('dashboardfilters');
    const member = await register('dashboardassigned');
    await join(owner, member);
    const workspaceId = owner.workspaceId;
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const yesterday = new Date(today.getTime() - 86_400_000);
    const task = { workspaceId, creatorId: owner.id, assigneeId: owner.id };
    await db.insert(schema.tasks).values([
      ...Array.from({ length: 27 }, (_, index) => ({ ...task, title: `Due today ${index}`, dueDate: today })),
      { ...task, title: 'Overdue', status: ' In Review ', dueDate: yesterday },
      { ...task, title: 'Completed yesterday', status: ' CLOSED ', dueDate: yesterday },
      { ...task, title: 'Member task', assigneeId: member.id, dueDate: today },
    ]);
    const check = async (scope: 'mine' | 'workspace', todayTotal: number) => {
      const summary = await api().get('/dashboard').query({ roadmap: 'paged', scope }).set(inWs(owner)).expect(200);
      const stats = responseObjects(responseObject(summary.body).stats);
      expect(stats).toEqual(expect.arrayContaining([
        expect.objectContaining({ filter: 'today', value: String(todayTotal) }),
        expect.objectContaining({ filter: 'overdue', value: '1' }),
        expect.objectContaining({ filter: 'inProgress', value: '1' }),
        expect.objectContaining({ filter: 'completed', value: '1' }),
      ]));
      const section = await api().get('/dashboard/sections/stats').query({ scope }).set(inWs(owner)).expect(200);
      expect(section.body).toEqual({ stats, taskCount: todayTotal + 2 });
      const list = (filter: string, before?: number) => api().get('/dashboard/tasks')
        .query({ filter, scope, ...(before ? { before } : {}) }).set(inWs(owner)).expect(200);
      const first = responseObject((await list('today')).body);
      const second = responseObject((await list('today', responseId(first.nextCursor))).body);
      expect(responseObjects(first.items)).toHaveLength(25);
      expect(responseObjects(second.items)).toHaveLength(todayTotal - 25);
      expect(second.nextCursor).toBeNull();
      expect(responseObjects(responseObject((await list('overdue')).body).items).map(({ title }) => title)).toEqual(['Overdue']);
      expect(responseObjects(responseObject((await list('inProgress')).body).items).map(({ title }) => title)).toEqual(['Overdue']);
      expect(responseObjects(responseObject((await list('completed')).body).items).map(({ title }) => title)).toEqual(['Completed yesterday']);
    };
    await check('mine', 27);
    await check('workspace', 28);
    for (const path of ['/dashboard', '/dashboard/roadmap', '/dashboard/tasks', '/dashboard/sections/stats', '/dashboard/calendar']) {
      await api().get(path).query({ filter: 'today', scope: 'workspace' }).set(inWs(member, workspaceId)).expect(403);
    }
  });

  it('bounds dashboard schedules by a local day and pages identical task deadlines', async () => {
    const owner = await register('calendardayowner');
    const member = await register('calendardaymember');
    await join(owner, member);
    const workspaceId = owner.workspaceId;
    const day = '2028-02-29';
    const dueDate = new Date(`${day}T00:00:00.000Z`);
    const [first] = await db
      .insert(schema.tasks)
      .values(
        Array.from({ length: 23 }, (_, index) => ({
          workspaceId,
          title: `Leap deadline ${index}`,
          dueDate,
          creatorId: owner.id,
          assigneeId: index === 0 ? member.id : owner.id,
        })),
      )
      .returning({ id: schema.tasks.id });
    await db.insert(schema.meetings).values([
      {
        workspaceId,
        organizerId: owner.id,
        title: 'Local start boundary',
        startTime: new Date('2028-02-28T10:00:00Z'),
        endTime: new Date('2028-02-28T10:15:00Z'),
      },
      {
        workspaceId,
        organizerId: owner.id,
        title: 'Local end boundary',
        startTime: new Date('2028-02-29T10:00:00Z'),
        endTime: new Date('2028-02-29T10:15:00Z'),
      },
    ]);
    const get = (user = owner, ws = workspaceId) =>
      api().get('/dashboard/calendar').set(inWs(user, ws));
    const query = { day, tzOffset: 840 };
    const initial = responseObject((await get().query(query).expect(200)).body);
    const firstPage = responseObjects(initial.events);
    expect(firstPage).toHaveLength(20);
    expect(firstPage[0]).toMatchObject({
      title: 'Local start boundary',
      time: '12:00 AM - 12:15 AM',
      startsAt: '2028-02-28T10:00:00.000Z',
      endsAt: '2028-02-28T10:15:00.000Z',
    });
    const cursor = responseText(initial.nextCursor);
    const next = responseObject(
      (
        await get()
          .query({ ...query, cursor })
          .expect(200)
      ).body,
    );
    const merged = [...firstPage, ...responseObjects(next.events)];
    expect(new Set(merged.map(({ id }) => id)).size).toBe(24);
    expect(merged.map(({ title }) => title)).not.toContain(
      'Local end boundary',
    );
    expect(next.nextCursor).toBeNull();
    const restricted = responseObject(
      (await get(member).query(query).expect(200)).body,
    );
    expect(responseObjects(restricted.events)).toEqual([
      expect.objectContaining({ id: `1:${first.id}` }),
    ]);
    const upcomingDay = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    const [upcomingTask] = await db.insert(schema.tasks).values({
      workspaceId,
      title: 'Upcoming deadline',
      dueDate: new Date(`${upcomingDay}T00:00:00Z`),
      creatorId: member.id,
      assigneeId: member.id,
    }).returning({ id: schema.tasks.id });
    const [upcomingMeeting] = await db.insert(schema.meetings).values({
      workspaceId,
      title: 'Upcoming planning',
      organizerId: member.id,
      startTime: new Date(`${upcomingDay}T10:00:00Z`),
      endTime: new Date(`${upcomingDay}T10:30:00Z`),
    }).returning({ id: schema.meetings.id });
    const upcoming = responseObject((await get(member).query({ scope: 'mine' }).expect(200)).body);
    const dayEvents = responseObjects(upcoming.events).filter((event) => event.day === upcomingDay);
    expect(dayEvents).toEqual([
      expect.objectContaining({ entityId: upcomingMeeting.id, kind: 'meeting', day: upcomingDay }),
      expect.objectContaining({ entityId: upcomingTask.id, kind: 'task', day: upcomingDay }),
    ]);
    const scoped = responseObject((await get().query({ ...query, scope: 'mine' }).expect(200)).body);
    expect(responseObjects(scoped.events)).not.toContainEqual(expect.objectContaining({ entityId: first.id, kind: 'task' }));
    await get().query({ ...query, scope: 'mine', cursor }).expect(400);
    await get(member)
      .query({ ...query, cursor })
      .expect(400);
    await get(owner, member.workspaceId).query(query).expect(403);
    await get().query({ day: '2027-02-29' }).expect(400);
    await get().query({ day, tzOffset: 841 }).expect(400);
    await get()
      .query({ ...query, day: '2028-03-01', cursor })
      .expect(400);
    await get()
      .query({ ...query, cursor: '<invalid>' })
      .expect(400);
    const dashboard = responseObject(
      (
        await api()
          .get('/dashboard?roadmap=paged&calendar=day')
          .set(inWs(owner))
          .expect(200)
      ).body,
    );
    expect(dashboard.calendarData).toEqual([]);
    expect(
      responseObjects(dashboard.upcomingEventsCard).length,
    ).toBeGreaterThan(0);
  });

  it('keeps dashboard workload and deadline details scoped to task visibility', async () => {
    const owner = await register('dashworkload');
    const employee = await register('dashemployee');
    await join(owner, employee);
    const dueDate = new Date(Date.now() + 3 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    await db.insert(schema.tasks).values([
      {
        title: 'Owner deadline',
        workspaceId: owner.workspaceId,
        creatorId: owner.id,
        assigneeId: owner.id,
        status: 'todo',
        dueDate: new Date(dueDate),
      },
      {
        title: 'Employee open without deadline',
        workspaceId: owner.workspaceId,
        creatorId: owner.id,
        assigneeId: employee.id,
        status: 'todo',
      },
      {
        title: 'Employee completed deadline',
        workspaceId: owner.workspaceId,
        creatorId: owner.id,
        assigneeId: employee.id,
        status: 'completed',
        dueDate: new Date(dueDate),
      },
    ]);

    const dashboard = async (viewer: TestUser) => {
      const response = await api()
        .get('/dashboard')
        .set(inWs(viewer, owner.workspaceId))
        .expect(200);
      const body = responseObject(response.body);
      return {
        workload: responseObjects(body.teamWorkload).map(
          ({ id, openTasks }) => ({
            id,
            openTasks,
          }),
        ),
        titles: responseObjects(body.calendarData).map(({ title }) => title),
      };
    };

    const ownerDashboard = await dashboard(owner);
    expect(ownerDashboard.workload).toHaveLength(2);
    expect(ownerDashboard.workload).toEqual(
      expect.arrayContaining([
        { id: owner.id, openTasks: 1 },
        { id: employee.id, openTasks: 1 },
      ]),
    );
    expect(ownerDashboard.titles).toHaveLength(2);
    expect(ownerDashboard.titles).toEqual(
      expect.arrayContaining([
        'Due: Owner deadline',
        'Due: Employee completed deadline',
      ]),
    );
    expect(await dashboard(employee)).toEqual({
      workload: [{ id: employee.id, openTasks: 1 }],
      titles: ['Due: Employee completed deadline'],
    });
  });

  it('reuses the latest channel message and sorts deadlines by the viewer’s date', async () => {
    const owner = await register('dashboard');
    const list = () => api().get('/chat/channels').set(inWs(owner)).expect(200);
    const general = responseObject(
      responseObjects((await list()).body).find((channel) => channel.isGeneral),
    );
    expect(general.latestMessage).toBeNull();

    const sentAt = new Date('2026-01-01T00:00:00.000Z');
    await db.insert(schema.messages).values([
      {
        channelId: responseText(general.id),
        content: 'first',
        senderId: owner.id,
        createdAt: sentAt,
      },
      {
        channelId: responseText(general.id),
        content: 'second',
        senderId: owner.id,
        createdAt: sentAt,
      },
    ]);
    expect(
      responseObjects((await list()).body).find(
        (channel) => channel.id === general.id,
      )?.latestMessage,
    ).toMatchObject({ text: 'second', senderName: 'dashboard' });

    const dueDate = new Date(Date.now() + 3 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    await api()
      .post('/tasks')
      .set(inWs(owner))
      .send({ title: 'International deadline', assigneeId: owner.id, dueDate })
      .expect(201);
    const response = await api()
      .get('/dashboard?tzOffset=840')
      .set(inWs(owner))
      .expect(200);
    expect(
      responseObject(responseObject(response.body).upNextChannel).latestMessage,
    ).toMatchObject({
      text: 'second',
    });
    const endOfLocalDay = new Date(Date.parse(`${dueDate}T09:59:59.999Z`));
    expect(responseObject(response.body).upcomingEventsCard).toEqual([
      expect.objectContaining({
        title: 'Due: International deadline',
        startTime: endOfLocalDay.toISOString(),
      }),
    ]);
  });

  it('paginates files and documents without skipping equal or sub-millisecond timestamps', async () => {
    const owner = await register('pagination');
    const other = await register('paginationother');
    const stamps = ['123001', '123002', '123002'];
    const fileRows = await db
      .insert(schema.files)
      .values(
        stamps.map((fragment, index) => ({
          workspaceId: owner.workspaceId,
          name: `File ${index}`,
          createdAt: sql`${`2026-01-01T00:00:00.${fragment}Z`}::timestamptz`,
        })),
      )
      .returning();
    const documentRows = await db
      .insert(schema.documents)
      .values(
        stamps.map((fragment, index) => ({
          workspaceId: owner.workspaceId,
          title: `Document ${index}`,
          updatedAt: sql`${`2026-01-01T00:00:00.${fragment}Z`}::timestamptz`,
        })),
      )
      .returning();
    await db.insert(schema.files).values({
      workspaceId: owner.workspaceId,
      name: 'Attachment',
      channelId: general(owner),
    });

    for (const [path, sample] of [
      ['/files', fileRows],
      ['/documents', documentRows],
    ] as const) {
      const first = await api()
        .get(path)
        .query({ limit: 1 })
        .set(inWs(owner))
        .expect(200);
      expect(responseObjects(first.body).map((row) => row.id)).toEqual([
        sample[2].id,
      ]);
      expect(first.headers['x-next-cursor']).toBeTruthy();
      const rest = await api()
        .get(path)
        .query({ cursor: first.headers['x-next-cursor'] })
        .set(inWs(owner))
        .expect(200);
      expect(responseObjects(rest.body).map((row) => row.id)).toEqual([
        sample[1].id,
        sample[0].id,
      ]);
      expect(rest.headers['x-next-cursor']).toBeUndefined();
      await api()
        .get(path)
        .query({ cursor: first.headers['x-next-cursor'] })
        .set(inWs(other))
        .expect(200, []);
      await api()
        .get(path)
        .query({ cursor: 'invalid' })
        .set(inWs(owner))
        .expect(400);
      await api().get(path).query({ limit: 101 }).set(inWs(owner)).expect(400);
      await api()
        .get(path)
        .query({ projectId: 'invalid' })
        .set(inWs(owner))
        .expect(400);
    }
  });

  it('allows only one concurrent save based on the same document version', async () => {
    const owner = await register('docconcurrency');
    const created = await api()
      .post('/documents')
      .set(inWs(owner))
      .send({ title: 'Concurrent' })
      .expect(201);
    await api()
      .patch(`/documents/${responseId(responseObject(created.body).id)}`)
      .set(inWs(owner))
      .send({ content: 'invalid date', baseUpdatedAt: '20260101' })
      .expect(400);
    const save = (content: string) =>
      api()
        .patch(`/documents/${responseId(responseObject(created.body).id)}`)
        .set(inWs(owner))
        .send({
          content,
          baseUpdatedAt: responseObject(created.body).updatedAt,
        });
    const results = await Promise.all([save('first'), save('second')]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(
      responseObject(
        responseObject(results.find(({ status }) => status === 409)?.body)
          .document,
      ).content,
    ).toBe(
      responseObject(results.find(({ status }) => status === 200)?.body)
        .content,
    );
  });

  it('keeps recovery responses generic and revokes sessions on a cross-replica reset', async () => {
    const owner = await register('recoveryboundaries');
    const held = await register('recoverysuspended');
    const replica = await startInstance();
    const delivery = jest
      .spyOn(app.get(MailService), 'sendPasswordReset')
      .mockResolvedValue({ success: false });
    try {
      const recover = (email: string) =>
        api().post('/auth/forgot-password').send({ email }).expect(200);
      const remote = request(httpServer(replica));
      const reset = (token: string) =>
        remote
          .post('/auth/reset-password')
          .send({ token, password: 'Recovered-Password-123!' });
      const tokenFor = async () => {
        const [row] = await db
          .select({ token: schema.users.resetPasswordToken })
          .from(schema.users)
          .where(eq(schema.users.id, owner.id));
        return responseText(row.token);
      };
      await db
        .update(schema.users)
        .set({ status: 'Suspended' })
        .where(eq(schema.users.id, held.id));
      const unknown = await recover('missing-recovery@example.test');
      const suspended = await recover(held.email);
      const first = await recover(owner.email);
      expect(responseObject(first.body)).toEqual(responseObject(unknown.body));
      expect(responseObject(first.body)).toEqual(
        responseObject(suspended.body),
      );
      expect(delivery).toHaveBeenCalledTimes(1);
      const suspendedToken = 'fixture-token-issued-before-suspension';
      await db
        .update(schema.users)
        .set({
          resetPasswordToken: suspendedToken,
          resetPasswordExpires: new Date(Date.now() + 60_000),
        })
        .where(eq(schema.users.id, held.id));
      await reset(suspendedToken).expect(401);
      const old = await tokenFor();
      await recover(owner.email);
      const replacement = await tokenFor();
      expect(replacement).not.toBe(old);
      await reset(old).expect(401);
      await db
        .update(schema.users)
        .set({ resetPasswordExpires: null })
        .where(eq(schema.users.id, owner.id));
      await reset(replacement).expect(401);
      await db
        .update(schema.users)
        .set({ resetPasswordExpires: new Date(Date.now() - 60_000) })
        .where(eq(schema.users.id, owner.id));
      await reset(replacement).expect(401);
      await recover(owner.email);
      const valid = await tokenFor();
      const legacy = await app.get(JwtService).signAsync({ sub: owner.id });
      await remote
        .get('/auth/me')
        .set(auth({ ...owner, token: legacy }))
        .expect(401);
      await reset(valid).expect(200);
      await reset(valid).expect(401);
      await api().get('/auth/me').set(auth(owner)).expect(401);
      await api().post('/auth/refresh').set(auth(owner)).expect(401);
      await remote
        .post('/auth/login')
        .send({ email: owner.email, password: 'Recovered-Password-123!' })
        .expect(200);
    } finally {
      delivery.mockRestore();
      await replica.close();
    }
  });

  it('consumes a password reset token exactly once across concurrent requests', async () => {
    const owner = await register('resetconcurrency');
    const token = 'example-reset-token-for-concurrent-saves';
    await db
      .update(schema.users)
      .set({
        resetPasswordToken: token,
        resetPasswordExpires: new Date(Date.now() + 60_000),
      })
      .where(eq(schema.users.id, owner.id));
    const reset = () =>
      api()
        .post('/auth/reset-password')
        .send({ token, password: 'New-Password-123!' });
    const results = await Promise.all([reset(), reset()]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 401]);
  });

  it('admits a valid short-lived socket and disconnects it at session expiry', async () => {
    const user = await register('socketexpiry');
    const jwt = app.get(JwtService);
    const original = await jwt.verifyAsync<Record<string, unknown>>(user.token);
    const token = await jwt.signAsync(
      { sub: user.id, sid: original.sid, generation: original.generation },
      { expiresIn: 3 },
    );
    const socket = await connect({ ...user, token });
    try {
      const reason = await next<string>(socket, 'disconnect', () => true, 4500);
      expect(reason).toBe('io server disconnect');
      expect(socket.connected).toBe(false);
    } finally {
      socket.disconnect();
    }
  });

  it('rejects an unapproved origin for WebSocket-only handshakes', async () => {
    const user = await register('socketorigin');
    const socket = io(baseUrl, {
      auth: { token: user.token },
      extraHeaders: { Origin: 'https://unapproved.example.test' },
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
    });
    try {
      expect(await next(socket, 'connect_error')).not.toBeNull();
      expect(socket.connected).toBe(false);
    } finally {
      socket.disconnect();
    }
  });

  it('consumes a workspace invitation once across concurrent accept requests', async () => {
    const owner = await register('inviteowner');
    const invited = await register('inviteguest');
    const issued = await api()
      .post(`/workspaces/${owner.workspaceId}/invites`)
      .set(auth(owner))
      .send({
        email: invited.email,
        roleId: await roleId(owner, 'Normal Employee'),
      })
      .expect(201);
    const accept = () =>
      api()
        .post('/workspaces/invites/accept')
        .set(auth(invited))
        .send({ token: responseObject(issued.body).token });
    const results = await Promise.all([accept(), accept()]);
    expect(results.map(({ status }) => status).sort()).toEqual([201, 400]);
    const memberships = await db
      .select({ id: schema.workspaceMembers.id })
      .from(schema.workspaceMembers)
      .where(
        sql`${schema.workspaceMembers.workspaceId} = ${owner.workspaceId} and ${schema.workspaceMembers.userId} = ${invited.id}`,
      );
    expect(memberships).toHaveLength(1);
    await api()
      .get('/documents')
      .set(inWs(invited, owner.workspaceId))
      .expect(200);
  });

  it('retains an unverified registration and redacts verification provider failures', async () => {
    const delivery = jest
      .spyOn(app.get(MailService), 'sendEmailVerification')
      .mockRejectedValue(new Error('sensitive-provider-diagnostic'));
    const logging = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    try {
      const account = await register('registrationmailfailure');
      const profile = await api()
        .get('/auth/me')
        .set(auth(account))
        .expect(200);
      expect(responseObject(profile.body).emailVerified).toBe(false);
      expect(delivery).toHaveBeenCalledTimes(1);
      expect(logging).toHaveBeenCalledWith(
        'Verification email could not be sent',
      );
      expect(JSON.stringify(logging.mock.calls)).not.toContain(
        'sensitive-provider-diagnostic',
      );
      await api()
        .post('/auth/register')
        .send({
          name: 'Duplicate registration',
          email: account.email,
          password,
        })
        .expect(409);
    } finally {
      logging.mockRestore();
      delivery.mockRestore();
    }
  });

  it('consumes an email verification link once across concurrent requests', async () => {
    const user = await register('emailverificationrace');
    const [account] = await db
      .select({ verification: schema.users.emailVerificationToken })
      .from(schema.users)
      .where(eq(schema.users.id, user.id));
    expect(account.verification).toBeTruthy();
    const verify = () =>
      api().post('/auth/verify-email').send({ token: account.verification });
    const results = await Promise.all([verify(), verify()]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 400]);
  });

  it('sends a recovery message through an authenticated localhost SMTP transport', async () => {
    const messages: string[] = [];
    const server = createServer((socket) => {
      const lines = createInterface({ input: socket });
      let message: string[] | null = null;
      let authenticated = false;
      socket.write('220 localhost fixture ready\r\n');
      lines.on('line', (line) => {
        if (message) {
          if (line === '.') {
            messages.push(message.join('\n'));
            message = null;
            socket.write('250 queued\r\n');
          } else {
            message.push(line);
          }
        } else if (/^EHLO /i.test(line)) {
          socket.write('250-localhost\r\n250 AUTH PLAIN\r\n');
        } else if (/^AUTH PLAIN /i.test(line)) {
          authenticated = true;
          socket.write('235 authenticated\r\n');
        } else if (!authenticated) {
          socket.write('530 authentication required\r\n');
        } else if (/^(MAIL FROM|RCPT TO):/i.test(line)) {
          socket.write('250 ok\r\n');
        } else if (line === 'DATA') {
          message = [];
          socket.write('354 enter message\r\n');
        } else if (line === 'QUIT') {
          socket.end('221 closing\r\n');
        } else {
          socket.write('500 unexpected command\r\n');
        }
      });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('SMTP fixture did not bind a port');
    const environment = jest.replaceProperty(process, 'env', {
      ...process.env,
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(address.port),
      SMTP_SECURE: 'false',
      SMTP_USER: 'sender@example.test',
      SMTP_PASS: 'fixture-only',
      SMTP_FROM: 'sender@example.test',
    });
    try {
      const result = await new MailService().sendPasswordReset(
        'recipient@example.test',
        'https://example.test/reset-password',
      );
      expect(result).toEqual({ success: true });
      expect(messages).toHaveLength(1);
      expect(messages[0]).toContain('To: recipient@example.test');
      expect(messages[0]).toContain('Subject: Reset your nannex password');
    } finally {
      environment.restore();
      const closed = once(server, 'close');
      server.close();
      await closed;
    }
  });

  it('times out a silent localhost SMTP greeting without waiting indefinitely', async () => {
    const peers = new Set<NetSocket>();
    const server = createServer((socket) => {
      peers.add(socket);
      socket.once('close', () => peers.delete(socket));
      // TCP stays open. The fixture deliberately never sends an SMTP greeting.
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Expected SMTP fixture port');
    const environment = jest.replaceProperty(process, 'env', {
      ...process.env,
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(address.port),
      SMTP_SECURE: 'false',
      SMTP_USER: 'sender@example.test',
      SMTP_PASS: 'fixture-only',
      SMTP_FROM: 'sender@example.test',
    });
    try {
      const accepted = once(server, 'connection', {
        signal: AbortSignal.timeout(5_000),
      });
      const started = performance.now();
      const result = new MailService().sendPasswordReset(
        'recipient@example.test',
        'https://example.test/reset-password',
      );
      await accepted;
      expect(await result).toEqual({ success: false });
      const elapsed = performance.now() - started;
      expect(elapsed).toBeGreaterThanOrEqual(9_000);
      expect(elapsed).toBeLessThan(16_000);
    } finally {
      environment.restore();
      const closed = once(server, 'close');
      server.close();
      peers.forEach((socket) => socket.destroy());
      await closed;
    }
  });

  it('keeps task changes consistent across boards, projects, reports and notifications', async () => {
    const owner = await register('taskflowowner');
    const member = await register('taskflowmember');
    const outsider = await register('taskflowoutsider');
    await join(owner, member);
    const project = await api()
      .post('/projects')
      .set(inWs(owner))
      .send({ name: 'Task flow', memberIds: [member.id] })
      .expect(201);
    const board = await api()
      .post('/boards')
      .set(inWs(owner))
      .send({ title: 'Task flow board' })
      .expect(201);
    const projectId = responseId(responseObject(project.body).id);
    const boardBody = responseObject(board.body);
    const boardId = responseId(boardBody.id);
    const lists = responseObjects(boardBody.lists);
    const toDoListId = responseId(
      lists.find((list) => list.title === 'To Do')?.id,
    );
    const doneListId = responseId(
      lists.find((list) => list.title === 'Done')?.id,
    );
    const task = await api()
      .post('/tasks')
      .set(inWs(owner))
      .send({
        title: 'Follow the task',
        projectId: projectId,
        assigneeId: member.id,
        boardId: boardId,
        boardListId: toDoListId,
      })
      .expect(201);
    const id = responseId(responseObject(task.body).id);
    await api()
      .post('/tasks')
      .set(inWs(owner))
      .send({ title: 'Private task', projectId: projectId })
      .expect(201);
    const notes = await api()
      .get('/user-notifications')
      .set(inWs(member, owner.workspaceId))
      .expect(200);
    expect(
      responseObjects(notes.body).some(
        (note) =>
          typeof note.content === 'string' &&
          note.content.includes('Follow the task'),
      ),
    ).toBe(true);

    const complete = () =>
      api()
        .patch(`/tasks/${id}`)
        .set(inWs(owner))
        .send({ status: 'done' })
        .expect(200);
    await Promise.all([complete(), complete()]);
    const cardBoard = await api()
      .get(`/boards/${boardId}`)
      .set(inWs(owner))
      .expect(200);
    const columns = responseObjects(responseObject(cardBoard.body).lists);
    const completed = responseObjects(
      columns.find((list) => list.id === doneListId)?.tasks,
    );
    expect(
      completed.some(
        (card) => card.id === id && typeof card.completedAt === 'string',
      ),
    ).toBe(true);
    const detail = await api()
      .get(`/tasks/${id}/full`)
      .set(inWs(owner))
      .expect(200);
    const activities = responseObjects(responseObject(detail.body).activities);
    expect(
      activities.filter((row) => row.action === 'status_changed'),
    ).toHaveLength(1);

    const allowed = await api()
      .get(`/projects/${projectId}`)
      .set(inWs(member, owner.workspaceId))
      .expect(200);
    expect(allowed.body).toMatchObject({
      totalTasks: 1,
      completedTasks: 1,
      progress: 100,
    });
    const all = await api()
      .get(`/projects/${projectId}`)
      .set(inWs(owner))
      .expect(200);
    expect(all.body).toMatchObject({
      totalTasks: 2,
      completedTasks: 1,
      progress: 50,
    });
    await api().get(`/tasks/${id}`).set(auth(outsider)).expect(403);
    const report = await api()
      .get('/reports/dashboard')
      .set(inWs(owner))
      .expect(200);
    expect(responseObject(report.body).kpis).toMatchObject({
      completionRate: 50,
      tasksCompleted: 1,
    });

    await api()
      .patch(`/tasks/${id}`)
      .set(inWs(owner))
      .send({ status: 'todo' })
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          boardListId: toDoListId,
          completedAt: null,
        });
      });
    await api().delete(`/tasks/${id}`).set(inWs(owner)).expect(200);
    await api().get(`/tasks/${id}`).set(inWs(owner)).expect(404);
    const after = await api()
      .get(`/projects/${projectId}`)
      .set(inWs(member, owner.workspaceId))
      .expect(200);
    expect(after.body).toMatchObject({
      totalTasks: 0,
      completedTasks: 0,
      progress: 0,
    });
  });

  it('reports database health', async () => {
    const res = await api().get('/health').expect(200);
    expect(responseObject(res.body).database).toBe('up');
  });
});
