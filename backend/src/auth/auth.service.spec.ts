import * as bcrypt from 'bcrypt';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AuthService } from './auth.service.js';
import type { UsersService } from '../users/users.service.js';
import type { JwtService } from '@nestjs/jwt';
import type { WorkspacesService } from '../workspaces/workspaces.service.js';
import type { DatabaseService } from '../database/database.service.js';
import type { MailService } from '../mail/mail.service.js';

const future = () => new Date(Date.now() + 60_000);

function makeService(overrides: {
  users?: Record<string, jest.Mock>;
  workspaces?: Record<string, jest.Mock>;
  mail?: Record<string, jest.Mock>;
  jwt?: Record<string, jest.Mock>;
  db?: Record<string, jest.Mock>;
}) {
  const users = overrides.users ?? {};
  const workspaces = overrides.workspaces ?? {};
  const mail = overrides.mail ?? {};
  const jwt = overrides.jwt ?? {};
  const db = overrides.db ?? {};
  const service = new AuthService(
    users as unknown as UsersService,
    jwt as unknown as JwtService,
    workspaces as unknown as WorkspacesService,
    mail as unknown as MailService,
    db as unknown as DatabaseService,
  );
  return { service, users, workspaces, mail, jwt, db };
}

describe('AuthService email-first flow', () => {
  it('sends a 6-digit signup code and stores only its hash via UsersService', async () => {
    const saveSignupCode = jest.fn().mockResolvedValue(undefined);
    const sendSignupCode = jest.fn().mockResolvedValue({ success: true });
    const { service } = makeService({
      users: { saveSignupCode },
      mail: { sendSignupCode },
    });

    const result = await service.sendSignupCode('  Alice@Acme.test ');

    expect(saveSignupCode).toHaveBeenCalledWith(
      'alice@acme.test',
      expect.stringMatching(/^\d{6}$/),
      expect.any(Date),
    );
    expect(result.expiresInMinutes).toBe(15);
  });

  it('rejects a wrong signup code and records the failed attempt', async () => {
    const recordFailedSignupCode = jest.fn().mockResolvedValue(1);
    const { service } = makeService({
      users: {
        findSignupVerification: jest.fn().mockResolvedValue({
          codeHash: 'stored-hash',
          attempts: 0,
          expiresAt: future(),
        }),
        hashSignupCode: jest.fn().mockReturnValue('candidate-hash'),
        recordFailedSignupCode,
      },
    });

    await expect(
      service.verifySignupCode('alice@acme.test', '123456'),
    ).rejects.toThrow('isn\u2019t right');
    expect(recordFailedSignupCode).toHaveBeenCalledWith('alice@acme.test');
  });

  it('rejects an expired signup code without comparing hashes', async () => {
    const hashSignupCode = jest.fn();
    const { service } = makeService({
      users: {
        findSignupVerification: jest.fn().mockResolvedValue({
          codeHash: 'stored-hash',
          attempts: 0,
          expiresAt: new Date(Date.now() - 1000),
        }),
        hashSignupCode,
      },
    });

    await expect(
      service.verifySignupCode('alice@acme.test', '123456'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(hashSignupCode).not.toHaveBeenCalled();
  });

  it('exchanges a correct code for a token and returns the email directory', async () => {
    const { service } = makeService({
      users: {
        findSignupVerification: jest.fn().mockResolvedValue({
          codeHash: 'same-hash',
          attempts: 2,
          expiresAt: future(),
        }),
        hashSignupCode: jest.fn().mockReturnValue('same-hash'),
        saveSignupVerificationToken: jest.fn().mockResolvedValue(true),
      },
      workspaces: {
        findDirectoryForEmail: jest.fn().mockResolvedValue({
          accountExists: false,
          workspaces: [],
          pendingInvites: [],
          suggestedWorkspaces: [],
        }),
      },
    });

    const result = await service.verifySignupCode('alice@acme.test', '123456');

    expect(result.accountExists).toBe(false);
    expect(result.verificationToken).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses registration when the email verification token is invalid', async () => {
    const create = jest.fn();
    const { service } = makeService({
      users: {
        consumeSignupVerificationToken: jest.fn().mockResolvedValue(false),
        create,
      },
    });

    await expect(
      service.register({
        name: 'Alice',
        email: 'alice@acme.test',
        password: 'password123',
        emailVerificationToken: 'bogus-token',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects workspace-specific login when the user is not a member', async () => {
    const password = await bcrypt.hash('password123', 4);
    const { service } = makeService({
      users: {
        findByEmail: jest.fn().mockResolvedValue({
          id: 1,
          email: 'alice@acme.test',
          name: 'Alice',
          password,
          role: 'Member',
          status: 'Active',
          failedLoginCount: 0,
          lockedUntil: null,
        }),
        clearFailedLogins: jest.fn().mockResolvedValue(undefined),
      },
      workspaces: {
        getUserWorkspaces: jest
          .fn()
          .mockResolvedValue([
            { id: 9, name: 'Acme', slug: 'acme', logo: null },
          ]),
      },
    });

    await expect(
      service.login({
        email: 'alice@acme.test',
        password: 'password123',
        workspaceSlug: 'other-ws',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lands in the chosen workspace on workspace-specific login', async () => {
    const password = await bcrypt.hash('password123', 4);
    const userRow = {
      id: 1,
      email: 'alice@acme.test',
      name: 'Alice',
      password,
      role: 'Member',
      status: 'Active',
      failedLoginCount: 0,
      lockedUntil: null,
    };
    const tx = {
      select: () => ({
        from: () => ({
          where: () => ({
            for: () => Promise.resolve([userRow]),
          }),
        }),
      }),
      delete: () => ({ where: () => Promise.resolve([]) }),
      insert: () => ({ values: () => Promise.resolve([]) }),
    };
    const { service, jwt } = makeService({
      users: {
        findByEmail: jest.fn().mockResolvedValue(userRow),
        clearFailedLogins: jest.fn().mockResolvedValue(undefined),
      },
      workspaces: {
        getUserWorkspaces: jest.fn().mockResolvedValue([
          { id: 9, name: 'Acme', slug: 'acme', logo: null },
          { id: 10, name: 'Other', slug: 'other-ws', logo: null },
        ]),
      },
      jwt: { signAsync: jest.fn().mockResolvedValue('signed-token') },
      db: {
        db: {
          transaction: jest.fn((cb: (tx: unknown) => unknown) => cb(tx)),
        },
      } as never,
    });
    jwt.signAsync.mockResolvedValue('signed-token');

    const result = await service.login({
      email: 'alice@acme.test',
      password: 'password123',
      workspaceSlug: 'other-ws',
    });

    expect(result.activeWorkspaceId).toBe(10);
    expect(result.access_token).toBe('signed-token');
  });

  it('passwordless login fails helpfully for an email without an account', async () => {
    const findSignupVerification = jest.fn();
    const { service } = makeService({
      users: {
        findByEmail: jest.fn().mockResolvedValue(undefined),
        findSignupVerification,
      },
    });

    await expect(
      service.loginWithCode('nobody@acme.test', '123456'),
    ).rejects.toThrow('find an account');
    expect(findSignupVerification).not.toHaveBeenCalled();
  });

  it('passwordless login reports remaining attempts on a wrong code', async () => {
    const password = await bcrypt.hash('password123', 4);
    const { service } = makeService({
      users: {
        findByEmail: jest.fn().mockResolvedValue({
          id: 1,
          email: 'alice@acme.test',
          name: 'Alice',
          password,
          role: 'Member',
          status: 'Active',
          failedLoginCount: 0,
          lockedUntil: null,
        }),
        findSignupVerification: jest.fn().mockResolvedValue({
          codeHash: 'stored-hash',
          attempts: 0,
          expiresAt: future(),
        }),
        hashSignupCode: jest.fn().mockReturnValue('candidate-hash'),
        recordFailedSignupCode: jest.fn().mockResolvedValue(1),
      },
    });

    await expect(
      service.loginWithCode('alice@acme.test', '123456'),
    ).rejects.toThrow(/4 attempts remaining/);
  });

  it('passwordless login consumes the code and issues a session', async () => {
    const password = await bcrypt.hash('password123', 4);
    const userRow = {
      id: 1,
      email: 'alice@acme.test',
      name: 'Alice',
      password,
      role: 'Member',
      status: 'Active',
      failedLoginCount: 0,
      lockedUntil: null,
    };
    const tx = {
      select: () => ({
        from: () => ({
          where: () => ({
            for: () => Promise.resolve([userRow]),
          }),
        }),
      }),
      delete: () => ({ where: () => Promise.resolve([]) }),
      insert: () => ({ values: () => Promise.resolve([]) }),
    };
    const clearSignupCode = jest.fn().mockResolvedValue(undefined);
    const { service } = makeService({
      users: {
        findByEmail: jest.fn().mockResolvedValue(userRow),
        findSignupVerification: jest.fn().mockResolvedValue({
          codeHash: 'same-hash',
          attempts: 0,
          expiresAt: future(),
        }),
        hashSignupCode: jest.fn().mockReturnValue('same-hash'),
        clearSignupCode,
        clearFailedLogins: jest.fn().mockResolvedValue(undefined),
      },
      workspaces: {
        getUserWorkspaces: jest
          .fn()
          .mockResolvedValue([
            { id: 9, name: 'Acme', slug: 'acme', logo: null },
          ]),
      },
      jwt: { signAsync: jest.fn().mockResolvedValue('code-token') },
      db: {
        db: {
          transaction: jest.fn((cb: (tx: unknown) => unknown) => cb(tx)),
        },
      } as never,
    });

    const result = await service.loginWithCode(
      'alice@acme.test',
      '123456',
      'acme',
    );

    expect(clearSignupCode).toHaveBeenCalledWith('alice@acme.test');
    expect(result.activeWorkspaceId).toBe(9);
    expect(result.access_token).toBe('code-token');
  });
});
