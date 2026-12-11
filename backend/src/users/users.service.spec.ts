import { Test, TestingModule } from '@nestjs/testing';
import { UsersService } from './users.service.js';
import { DatabaseService } from '../database/database.service.js';
import { WorkspacesService } from '../workspaces/workspaces.service.js';
import { StorageService } from '../storage/storage.service.js';
import { RealtimeService } from '../common/realtime.js';

describe('UsersService', () => {
  let service: UsersService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: DatabaseService, useValue: {} },
        { provide: WorkspacesService, useValue: {} },
        { provide: StorageService, useValue: {} },
        { provide: RealtimeService, useValue: {} },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
