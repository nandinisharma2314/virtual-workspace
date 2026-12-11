import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseService } from './database/database.service.js';

@Injectable()
export class AppService {
  constructor(private readonly database: DatabaseService) {}

  getHello(): string {
    return 'Hello World!';
  }

  /** Load balancers and Docker use this; it fails when the database can't be reached. */
  async checkHealth() {
    const timestamp = new Date().toISOString();
    try {
      await this.database.queryWithDeadline({
        sql: 'select 1 from auth_sessions cross join realtime_user_versions limit 0',
        params: [],
      });
      return { status: 'ok', database: 'up', timestamp };
    } catch {
      throw new ServiceUnavailableException({
        status: 'error',
        database: 'down',
        timestamp,
      });
    }
  }
}
