/**
 * Multi-tenant security and behaviour tests.
 *
 * Run against a dedicated database only:
 *   DATABASE_URL=postgresql://user:pass@localhost:5432/workflow_test npm run test:e2e
 */
import { Test, TestingModule } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { io, Socket } from 'socket.io-client';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';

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

interface TestUser {
  id: number;
  email: string;
  token: string;
  workspaceId: number;
}

const run = Date.now().toString(36);
const password = 'Password123!';

describe('Multi-tenant isolation (e2e)', () => {
  let app: NestExpressApplication;
  let baseUrl: string;
  let alice: TestUser; // owns workspace A
  let bob: TestUser; // owns workspace B (the "other tenant")
  let carol: TestUser; // member of workspace A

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

  // Workspaces no longer seed built-in roles; tests create the roles they need on demand.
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
  async function roleId(owner: TestUser, name: string) {
    const key = `${owner.workspaceId}:${name}`;
    const cached = roleCreations.get(key);
    if (cached) return cached;
    const pending = (async () => {
      const res = await api()
        .get(`/workspaces/${owner.workspaceId}/roles`)
        .set(auth(owner))
        .expect(200);
      const existing = responseObjects(res.body).find((role) => role.name === name)?.id;
      if (existing !== undefined) return responseId(existing);
      const permissions =
        name === 'Admin'
          ? responseObjects(
              (await api().get('/workspaces/permissions').set(auth(owner)).expect(200)).body,
            ).map((p) => responseText(p.key))
          : (roleFixtures[name] ?? []);
      const created = await api()
        .post(`/workspaces/${owner.workspaceId}/roles`)
        .set(auth(owner))
        .send({ name, permissions })
        .expect(201);
      return responseId(responseObject(created.body).id);
    })();
    roleCreations.set(key, pending);
    return pending;
  }

  function connect(user: TestUser): Promise<Socket> {
    return new Promise((resolve, reject) => {
      const socket = io(baseUrl, {
        auth: { token: user.token },
        transports: ['websocket'],
        forceNew: true,
      });
      socket.once('presence_snapshot', () => resolve(socket));
      socket.once('connect_error', reject);
    });
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });
    configureApp(app);
    await app.listen(0);
    const address = app.getHttpServer().address();
    baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;

    alice = await register('alice');
    bob = await register('bob');
    carol = await register('carol');

    // Carol joins workspace A as a Normal Employee by accepting the invitation link.
    const invite = await api()
      .post(`/workspaces/${alice.workspaceId}/invites`)
      .set(auth(alice))
      .send({
        email: carol.email,
        roleId: await roleId(alice, 'Normal Employee'),
      })
      .expect(201);
    await api()
      .post('/workspaces/invites/accept')
      .set(auth(carol))
      .send({ token: responseText(responseObject(invite.body).token) })
      .expect(201);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('workspaces & invitations', () => {
    it('hides another workspace, its roles, members and invites', async () => {
      await api()
        .get(`/workspaces/${alice.workspaceId}`)
        .set(auth(bob))
        .expect(403);
      await api()
        .get(`/workspaces/${alice.workspaceId}/roles`)
        .set(auth(bob))
        .expect(403);
      await api()
        .get(`/workspaces/${alice.workspaceId}/members`)
        .set(auth(bob))
        .expect(403);
      await api()
        .get(`/workspaces/${alice.workspaceId}/invites`)
        .set(auth(bob))
        .expect(403);
      await api()
        .patch(`/workspaces/${alice.workspaceId}`)
        .set(auth(bob))
        .send({ name: 'pwned' })
        .expect(403);
    });

    it('only lets the invited email address accept an invitation', async () => {
      const inviteeEmail = `dave_${run}@e2e.test`;
      const invite = await api()
        .post(`/workspaces/${alice.workspaceId}/invites`)
        .set(auth(alice))
        .send({ email: inviteeEmail, roleId: await roleId(alice, 'Admin') })
        .expect(201);
      expect(responseObject(invite.body).token).toBeDefined();

      // Someone else holding the token cannot use it.
      await api()
        .post('/workspaces/invites/accept')
        .set(auth(bob))
        .send({ token: responseText(responseObject(invite.body).token) })
        .expect(403);

      const dave = await api()
        .post('/auth/register')
        .send({
          name: 'Dave',
          email: inviteeEmail,
          password,
          inviteToken: responseObject(invite.body).token,
        })
        .expect(201);
      expect(responseObject(dave.body).activeWorkspaceId).toBe(
        alice.workspaceId,
      );
    });

    it('previews an invitation without exposing the address and lets the invitee decline', async () => {
      const inviteeEmail = `fiona_${run}@e2e.test`;
      const invite = await api()
        .post(`/workspaces/${alice.workspaceId}/invites`)
        .set(auth(alice))
        .send({
          email: inviteeEmail,
          roleId: await roleId(alice, 'Normal Employee'),
        })
        .expect(201);
      const token = responseText(responseObject(invite.body).token);

      const asBob = await api()
        .get(`/workspaces/invites/${token}/preview`)
        .set(auth(bob))
        .expect(200);
      expect(responseObject(asBob.body).email).toBe(`f***@e2e.test`);
      expect(responseObject(asBob.body).emailMatches).toBe(false);
      expect(responseObject(asBob.body).status).toBe('pending');
      await api()
        .post('/workspaces/invites/decline')
        .set(auth(bob))
        .send({ token })
        .expect(403);

      // Fiona signs up on her own, then turns the invitation down.
      const fiona = await register('fiona');
      const asFiona = await api()
        .get(`/workspaces/invites/${token}/preview`)
        .set(auth(fiona))
        .expect(200);
      expect(responseObject(asFiona.body).emailMatches).toBe(true);
      await api()
        .post('/workspaces/invites/decline')
        .set(auth(fiona))
        .send({ token })
        .expect(201);
      await api()
        .post('/workspaces/invites/accept')
        .set(auth(fiona))
        .send({ token })
        .expect(400);
      const after = await api()
        .get(`/workspaces/invites/${token}/preview`)
        .set(auth(fiona))
        .expect(200);
      expect(responseObject(after.body).status).toBe('declined');
    });

    it('stops members from granting permissions they do not have', async () => {
      const inviterRole = await api()
        .post(`/workspaces/${alice.workspaceId}/roles`)
        .set(auth(alice))
        .send({ name: 'Inviter', permissions: ['members:invite'] })
        .expect(201);
      const erin = await register('erin');
      await api()
        .post(`/workspaces/${alice.workspaceId}/invites`)
        .set(auth(alice))
        .send({
          email: erin.email,
          roleId: responseObject(inviterRole.body).id,
        })
        .expect(201);

      await api()
        .post(`/workspaces/${alice.workspaceId}/invites`)
        .set(auth(erin))
        .send({
          email: `frank_${run}@e2e.test`,
          roleId: await roleId(alice, 'Admin'),
        })
        .expect(403);
      // Roles from another workspace are rejected outright.
      await api()
        .post(`/workspaces/${alice.workspaceId}/invites`)
        .set(auth(alice))
        .send({
          email: `gina_${run}@e2e.test`,
          roleId: await roleId(bob, 'Admin'),
        })
        .expect(400);
    });

    it('rejects unknown permission names', async () => {
      await api()
        .post(`/workspaces/${alice.workspaceId}/roles`)
        .set(auth(alice))
        .send({ name: 'Bogus', permissions: ['chat:read'] })
        .expect(400);
    });

    it("protects the owner's membership", async () => {
      const adminRole = await roleId(alice, 'Admin');
      await api()
        .patch(`/workspaces/${alice.workspaceId}/members/${carol.id}`)
        .set(auth(alice))
        .send({ roleId: adminRole })
        .expect(200);
      await api()
        .patch(`/workspaces/${alice.workspaceId}/members/${alice.id}`)
        .set(auth(carol))
        .send({ status: 'suspended' })
        .expect(403);
      // Put Carol back to a normal member for the remaining tests.
      await api()
        .patch(`/workspaces/${alice.workspaceId}/members/${carol.id}`)
        .set(auth(alice))
        .send({ roleId: await roleId(alice, 'Normal Employee') })
        .expect(200);
    });
  });

  describe('account security', () => {
    it('ignores privileged fields in profile updates', async () => {
      await api()
        .put('/auth/me')
        .set(auth(bob))
        .send({
          name: 'Bob Renamed',
          password: 'hijack',
          role: 'Admin',
          status: 'Suspended',
          resetPasswordToken: 'x',
        })
        .expect(200);
      const me = await api().get('/auth/me').set(auth(bob)).expect(200);
      expect(responseObject(me.body).name).toBe('Bob Renamed');
      expect(responseObject(me.body).role).not.toBe('Admin');
      expect(responseObject(me.body).password).toBeUndefined();
      await api()
        .post('/auth/login')
        .send({ email: bob.email, password })
        .expect(200);
    });

    it('treats emails case-insensitively and gives one error for bad credentials', async () => {
      await api()
        .post('/auth/login')
        .send({ email: bob.email.toUpperCase(), password })
        .expect(200);
      const wrong = await api()
        .post('/auth/login')
        .send({ email: bob.email, password: 'nope' })
        .expect(401);
      const unknown = await api()
        .post('/auth/login')
        .send({ email: `nobody_${run}@e2e.test`, password })
        .expect(401);
      expect(responseObject(wrong.body).message).toBe(
        responseObject(unknown.body).message,
      );
    });

    it('keeps platform user management for admins only', async () => {
      await api().get('/users').set(auth(bob)).expect(403);
      await api()
        .post('/users')
        .set(auth(bob))
        .send({ name: 'x', email: `x_${run}@e2e.test`, password })
        .expect(403);
    });

    it('signs out older sessions when the password changes', async () => {
      const henry = await register('henry');
      await new Promise((r) => setTimeout(r, 1100)); // tokens carry second-resolution timestamps
      const res = await api()
        .put('/auth/password')
        .set(auth(henry))
        .send({ currentPassword: password, newPassword: 'NewPassword456!' })
        .expect(200);
      await api().get('/auth/me').set(auth(henry)).expect(401);
      await api()
        .get('/auth/me')
        .set({
          Authorization: `Bearer ${responseText(responseObject(res.body).access_token)}`,
        })
        .expect(200);
    });
  });

  describe('tasks', () => {
    let aliceTaskId: number;
    let aliceChecklistId: number;

    beforeAll(async () => {
      const task = await api()
        .post('/tasks')
        .set(inWs(alice))
        .send({ title: 'Secret roadmap' })
        .expect(201);
      aliceTaskId = responseId(responseObject(task.body).id);
      const checklist = await api()
        .post(`/tasks/${aliceTaskId}/checklists`)
        .set(auth(alice))
        .send({})
        .expect(201);
      aliceChecklistId = responseId(responseObject(checklist.body).id);
    });

    it('stores due dates as calendar days', async () => {
      // Late evening west of UTC is still the 5th for the person who picked it.
      const task = await api()
        .post('/tasks')
        .set(inWs(alice))
        .send({ title: 'Due on the 5th', dueDate: '2026-03-05T23:30:00-08:00' })
        .expect(201);
      expect(responseObject(task.body).dueDate).toBe(
        '2026-03-05T00:00:00.000Z',
      );

      const moved = await api()
        .patch(`/tasks/${responseId(responseObject(task.body).id)}`)
        .set(inWs(alice))
        .send({ dueDate: '2026-03-09' })
        .expect(200);
      expect(responseObject(moved.body).dueDate).toBe(
        '2026-03-09T00:00:00.000Z',
      );

      await api()
        .post('/tasks')
        .set(inWs(alice))
        .send({ title: 'Impossible day', dueDate: '2026-02-31' })
        .expect(400);
    });

    it('requires a workspace and never lists other tenants', async () => {
      await api().get('/tasks').set(auth(bob)).expect(400);
      await api().get('/tasks').set(inWs(bob, alice.workspaceId)).expect(403);
      const own = await api().get('/tasks').set(inWs(bob)).expect(200);
      expect(responseObjects(own.body).some((t) => t.id === aliceTaskId)).toBe(
        false,
      );
    });

    it("blocks reading or changing another tenant's task", async () => {
      await api().get(`/tasks/${aliceTaskId}`).set(inWs(bob)).expect(403);
      await api()
        .patch(`/tasks/${aliceTaskId}`)
        .set(inWs(bob))
        .send({ title: 'x' })
        .expect(403);
      await api().delete(`/tasks/${aliceTaskId}`).set(inWs(bob)).expect(403);
      await api()
        .post(`/tasks/${aliceTaskId}/comments`)
        .set(inWs(bob))
        .send({ content: 'x' })
        .expect(403);
    });

    it('ignores a workspaceId smuggled in the body', async () => {
      const res = await api()
        .post('/tasks')
        .set(inWs(bob))
        .send({ title: 'Mine', workspaceId: alice.workspaceId })
        .expect(201);
      expect(responseObject(res.body).workspaceId).toBe(bob.workspaceId);
    });

    it('keeps checklist ids bound to their task', async () => {
      const bobTask = await api()
        .post('/tasks')
        .set(inWs(bob))
        .send({ title: 'Bob task' })
        .expect(201);
      await api()
        .delete(
          `/tasks/${responseId(responseObject(bobTask.body).id)}/checklists/${aliceChecklistId}`,
        )
        .set(auth(bob))
        .expect(404);
    });

    it('rejects references to another workspace', async () => {
      const bobProject = await api()
        .post('/projects')
        .set(inWs(bob))
        .send({ name: 'Bob project' })
        .expect(201);
      await api()
        .post('/tasks')
        .set(inWs(alice))
        .send({
          title: 'Cross link',
          projectId: responseObject(bobProject.body).id,
        })
        .expect(400);
    });

    it('normalises legacy statuses and tracks completion', async () => {
      const res = await api()
        .patch(`/tasks/${aliceTaskId}`)
        .set(auth(alice))
        .send({ status: 'completed' })
        .expect(200);
      expect(responseObject(res.body).status).toBe('done');
      expect(responseObject(res.body).completedAt).toBeTruthy();
      const reopened = await api()
        .patch(`/tasks/${aliceTaskId}`)
        .set(auth(alice))
        .send({ status: 'in-progress' })
        .expect(200);
      expect(responseObject(reopened.body).status).toBe('in_progress');
      expect(responseObject(reopened.body).completedAt).toBeNull();
    });

    it('only shows members their own tasks without tasks:read_all', async () => {
      await api().get(`/tasks/${aliceTaskId}`).set(auth(carol)).expect(404);
      const list = await api()
        .get('/tasks')
        .set(inWs(carol, alice.workspaceId))
        .expect(200);
      expect(
        responseObjects(list.body).every((t) => t.assigneeId === carol.id),
      ).toBe(true);
    });
  });

  describe('boards & sprints', () => {
    it("cannot move another tenant's card onto your board", async () => {
      const aliceTask = await api()
        .post('/tasks')
        .set(inWs(alice))
        .send({ title: 'A card' })
        .expect(201);
      const bobBoard = await api()
        .post('/boards')
        .set(inWs(bob))
        .send({ title: 'Bob board' })
        .expect(201);
      await api()
        .patch(
          `/boards/${responseId(responseObject(bobBoard.body).id)}/cards/move`,
        )
        .set(auth(bob))
        .send({
          taskId: responseObject(aliceTask.body).id,
          targetListId: responseObject(
            responseObjects(responseObject(bobBoard.body).lists)[0],
          ).id,
        })
        .expect(404);
    });

    it('creates boards with the columns of a template', async () => {
      const board = await api()
        .post('/boards')
        .set(inWs(alice))
        .send({
          title: 'Release train',
          lists: [
            { title: 'Backlog' },
            { title: 'Building' },
            { title: 'Shipped' },
          ],
        })
        .expect(201);
      expect(
        responseObjects(responseObject(board.body).lists).map((l) => l.title),
      ).toEqual(['Backlog', 'Building', 'Shipped']);

      const plain = await api()
        .post('/boards')
        .set(inWs(alice))
        .send({ title: 'Plain' })
        .expect(201);
      expect(
        responseObjects(responseObject(plain.body).lists).length,
      ).toBeGreaterThan(0);

      await api()
        .post('/boards')
        .set(inWs(alice))
        .send({ title: 'Broken', lists: [{ title: '' }] })
        .expect(400);
    });

    it('hides private boards and deletes boards that still have cards', async () => {
      const board = await api()
        .post('/boards')
        .set(inWs(alice))
        .send({ title: 'Private', isPrivate: true })
        .expect(201);
      await api()
        .get(`/boards/${responseId(responseObject(board.body).id)}`)
        .set(auth(bob))
        .expect(403);
      await api()
        .post('/tasks')
        .set(inWs(alice))
        .send({
          title: 'On board',
          boardId: responseObject(board.body).id,
          boardListId: responseObject(
            responseObjects(responseObject(board.body).lists)[0],
          ).id,
        })
        .expect(201);
      await api()
        .delete(`/boards/${responseId(responseObject(board.body).id)}`)
        .set(auth(alice))
        .expect(200);
    });

    it('saves the sprint goal and refuses foreign tasks', async () => {
      const sprint = await api()
        .post('/sprints')
        .set(inWs(bob))
        .send({ name: 'S1', goal: 'Ship it' })
        .expect(201);
      expect(responseObject(sprint.body).goal).toBe('Ship it');
      const aliceTask = await api()
        .post('/tasks')
        .set(inWs(alice))
        .send({ title: 'Not yours' })
        .expect(201);
      await api()
        .post(`/sprints/${responseId(responseObject(sprint.body).id)}/tasks`)
        .set(auth(bob))
        .send({ taskIds: [responseObject(aliceTask.body).id] })
        .expect(400);
      const bobTask = await api()
        .post('/tasks')
        .set(inWs(bob))
        .send({ title: 'Move between sprint and backlog' })
        .expect(201);
      const bobTaskId = responseId(responseObject(bobTask.body).id);
      await api()
        .post(`/sprints/${responseId(responseObject(sprint.body).id)}/tasks`)
        .set(inWs(bob))
        .send({ taskIds: [bobTaskId] })
        .expect(201);
      await api()
        .post('/sprints/backlog/tasks')
        .set(inWs(bob))
        .send({ taskIds: [bobTaskId] })
        .expect(201);
      const backlog = await api()
        .get('/sprints/backlog')
        .set(inWs(bob))
        .expect(200);
      expect(
        responseObjects(backlog.body).some(
          (task) => Number(task.id) === bobTaskId,
        ),
      ).toBe(true);
      const started = await api()
        .post(`/sprints/${responseId(responseObject(sprint.body).id)}/start`)
        .set(auth(bob))
        .send({})
        .expect(200);
      expect(responseObject(started.body).goal).toBe('Ship it');
    });
  });

  describe('documents, files, meetings', () => {
    it('persists document edits and hides documents from other tenants', async () => {
      const doc = await api()
        .post('/documents')
        .set(inWs(alice))
        .send({ title: 'Plan', content: 'v1' })
        .expect(201);
      expect(responseObject(doc.body).content).toBe('v1');
      await api()
        .patch(`/documents/${responseId(responseObject(doc.body).id)}`)
        .set(auth(alice))
        .send({ content: 'v2' })
        .expect(200);
      const reread = await api()
        .get(`/documents/${responseId(responseObject(doc.body).id)}`)
        .set(auth(alice))
        .expect(200);
      expect(responseObject(reread.body).content).toBe('v2');
      await api()
        .get(`/documents/${responseId(responseObject(doc.body).id)}`)
        .set(auth(bob))
        .expect(403);
      await api().get('/documents').set(auth(bob)).expect(400);
    });

    it('protects file records, download links and edits', async () => {
      const file = await api()
        .post('/files')
        .set(inWs(alice))
        .send({ name: 'contract.pdf', url: 'https://example.com/contract.pdf' })
        .expect(201);
      await api()
        .get(`/files/${responseId(responseObject(file.body).id)}`)
        .set(auth(bob))
        .expect(403);
      await api()
        .get(`/files/${responseId(responseObject(file.body).id)}/download-url`)
        .set(auth(bob))
        .expect(403);
      await api()
        .patch(`/files/${responseId(responseObject(file.body).id)}`)
        .set(auth(bob))
        .send({ name: 'x' })
        .expect(403);
      await api().get('/files').set(auth(bob)).expect(400);
      // Storage keys issued for another workspace cannot be registered.
      await api()
        .post('/files')
        .set(inWs(bob))
        .send({
          name: 'x.pdf',
          storageKey: `ws-${alice.workspaceId}/00000000-0000-0000-0000-000000000000-x.pdf`,
        })
        .expect(400);
    });

    it('saves meeting attendees and limits who can see the meeting', async () => {
      const start = new Date(Date.now() + 3600_000);
      const meeting = await api()
        .post('/meetings')
        .set(inWs(alice))
        .send({
          title: 'Planning',
          startTime: start.toISOString(),
          endTime: new Date(start.getTime() + 1800_000).toISOString(),
          attendeeIds: [carol.id],
        })
        .expect(201);
      expect(
        responseObjects(responseObject(meeting.body).attendees).map(
          (a) => a.userId,
        ),
      ).toEqual(expect.arrayContaining([alice.id, carol.id]));
      await api()
        .get(`/meetings/${responseId(responseObject(meeting.body).id)}`)
        .set(auth(bob))
        .expect(403);
      await api()
        .post(`/meetings/${responseId(responseObject(meeting.body).id)}/rsvp`)
        .set(auth(bob))
        .send({ status: 'accepted' })
        .expect(403);
      // Outsiders cannot be invited.
      await api()
        .post('/meetings')
        .set(inWs(alice))
        .send({
          title: 'x',
          startTime: start.toISOString(),
          endTime: new Date(start.getTime() + 60_000).toISOString(),
          attendeeIds: [bob.id],
        })
        .expect(400);
    });
  });

  describe('projects, teams, dashboard, reports', () => {
    it("hides another tenant's projects and teams", async () => {
      const project = await api()
        .post('/projects')
        .set(inWs(alice))
        .send({ name: 'Apollo' })
        .expect(201);
      const team = await api()
        .post('/teams')
        .set(inWs(alice))
        .send({ name: 'Core' })
        .expect(201);
      await api()
        .get(`/projects/${responseId(responseObject(project.body).id)}`)
        .set(auth(bob))
        .expect(403);
      await api()
        .get(`/teams/${responseId(responseObject(team.body).id)}`)
        .set(auth(bob))
        .expect(403);
      await api()
        .post(
          `/projects/${responseId(responseObject(project.body).id)}/members`,
        )
        .set(auth(alice))
        .send({ userId: bob.id })
        .expect(400);
      await api()
        .post(`/teams/${responseId(responseObject(team.body).id)}/members`)
        .set(auth(alice))
        .send({ userId: carol.id })
        .expect(201);
    });

    it('scopes the dashboard and reports to members', async () => {
      await api()
        .get('/dashboard')
        .set(inWs(bob, alice.workspaceId))
        .expect(403);
      await api().get('/dashboard').set(inWs(alice)).expect(200);
      await api()
        .get('/reports/dashboard')
        .set(inWs(bob, alice.workspaceId))
        .expect(403);
      await api().get('/reports/dashboard').set(inWs(alice)).expect(200);
    });

    it('deletes a workspace with content in one go', async () => {
      const ws = await api()
        .post('/workspaces')
        .set(auth(alice))
        .send({ name: 'Disposable' })
        .expect(201);
      const headers = inWs(alice, responseId(responseObject(ws.body).id));
      const project = await api()
        .post('/projects')
        .set(headers)
        .send({ name: 'P' })
        .expect(201);
      await api()
        .post('/tasks')
        .set(headers)
        .send({ title: 'T', projectId: responseObject(project.body).id })
        .expect(201);
      await api().post('/boards').set(headers).send({ title: 'B' }).expect(201);
      await api()
        .post('/documents')
        .set(headers)
        .send({ title: 'D' })
        .expect(201);
      await api()
        .post('/chat/channels')
        .set(headers)
        .send({ name: 'random' })
        .expect(201);
      await api()
        .delete(`/workspaces/${responseId(responseObject(ws.body).id)}`)
        .set(auth(alice))
        .expect(200);
      await api()
        .get(`/workspaces/${responseId(responseObject(ws.body).id)}`)
        .set(auth(alice))
        .expect(404);
    });
  });

  describe('chat', () => {
    const generalA = () => `c-general-ws-${alice.workspaceId}`;

    it("hides another tenant's channels and direct messages", async () => {
      await api()
        .get(`/chat/messages/${generalA()}`)
        .set(auth(bob))
        .expect(404);
      await api().get(`/chat/info/${generalA()}`).set(auth(bob)).expect(404);
      await api()
        .get(`/chat/messages/dm-${alice.id}-${carol.id}`)
        .set(auth(bob))
        .expect(404);
      await api()
        .get('/chat/direct-message-users')
        .set(inWs(bob, alice.workspaceId))
        .expect(403);
      await api()
        .patch(`/chat/info/c-made-up-${run}`)
        .set(auth(bob))
        .send({ name: 'x' })
        .expect(404);
    });

    it('authorises socket rooms and messages', async () => {
      const bobSocket = await connect(bob);
      const aliceSocket = await connect(alice);
      try {
        expect(
          await bobSocket.emitWithAck('join_channel', {
            channelId: generalA(),
          }),
        ).toMatchObject({ ok: false });
        expect(
          await bobSocket.emitWithAck('send_message', {
            text: 'spam',
            channelId: generalA(),
          }),
        ).toMatchObject({ ok: false });
        expect(
          await bobSocket.emitWithAck('send_message', {
            text: 'psst',
            channelId: `dm-${alice.id}-${carol.id}`,
          }),
        ).toMatchObject({ ok: false });

        expect(
          await aliceSocket.emitWithAck('join_channel', {
            channelId: generalA(),
          }),
        ).toMatchObject({ ok: true });
        const received = new Promise((resolve) =>
          aliceSocket.once('chat_message', resolve),
        );
        await aliceSocket.emitWithAck('send_message', {
          text: 'hello team',
          channelId: generalA(),
        });
        expect(await received).toMatchObject({
          text: 'hello team',
          senderId: alice.id,
        });

        // Attachments must be real uploads, not script URLs.
        expect(
          await aliceSocket.emitWithAck('send_message', {
            text: 'x',
            channelId: generalA(),
            attachment: { name: 'x', url: 'javascript:alert(1)' },
          }),
        ).toMatchObject({ ok: false });
      } finally {
        bobSocket.disconnect();
        aliceSocket.disconnect();
      }
    });

    it('rejects sockets without a valid session', async () => {
      await expect(
        new Promise((resolve, reject) => {
          const socket = io(baseUrl, {
            auth: { token: 'garbage' },
            transports: ['websocket'],
            forceNew: true,
          });
          socket.once('connect', () => resolve(socket.disconnect()));
          socket.once('connect_error', (err) => reject(err));
        }),
      ).rejects.toThrow('Unauthorized');
    });
  });
});
