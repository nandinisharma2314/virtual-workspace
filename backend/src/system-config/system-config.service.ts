import { Injectable, Logger } from '@nestjs/common';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../database/database.service.js';
import { settings } from '../database/schema.js';

export interface SystemWorkspaceConfig {
  workspaceName: string;
  logoInitial: string;
  defaultTimezone: string;
  defaultLanguage: string;
  maxUploadSizeMB: number;
  allowedExtensions: string[];
}

export const DEFAULT_SYSTEM_CONFIG: SystemWorkspaceConfig = {
  workspaceName: 'Workspace',
  logoInitial: 'W',
  defaultTimezone: 'UTC',
  defaultLanguage: 'English (US)',
  maxUploadSizeMB: 25,
  allowedExtensions: [
    'pdf',
    'fig',
    'png',
    'jpg',
    'jpeg',
    'gif',
    'webp',
    'doc',
    'docx',
    'xls',
    'xlsx',
    'ppt',
    'pptx',
    'txt',
    'md',
    'csv',
    'zip',
    'mp4',
    'mov',
    'webm',
    'mp3',
    'm4a',
    'ogg',
    'wav',
  ],
};

/**
 * Platform-wide JSON settings (rows in `settings` with no user). Reads and writes always use
 * the oldest row for a key, so duplicates created by older versions can't hide updates.
 */
@Injectable()
export class SystemConfigService {
  private readonly logger = new Logger(SystemConfigService.name);

  constructor(private readonly dbService: DatabaseService) {}

  private async findRow(key: string) {
    const [row] = await this.dbService.db
      .select()
      .from(settings)
      .where(and(eq(settings.key, key), isNull(settings.userId)))
      .orderBy(asc(settings.id))
      .limit(1);
    return row;
  }

  /** Returns the stored value, seeding the default the first time it is read. */
  async get<T>(key: string, defaultPayload: T): Promise<T> {
    const row = await this.findRow(key);
    if (row?.value) {
      try {
        return JSON.parse(row.value) as T;
      } catch (err) {
        this.logger.error(
          `Setting ${key} contains invalid JSON; using defaults`,
          err as Error,
        );
        return defaultPayload;
      }
    }
    if (!row) {
      await this.dbService.db
        .insert(settings)
        .values({ key, value: JSON.stringify(defaultPayload), userId: null })
        .onConflictDoNothing();
    }
    return defaultPayload;
  }

  async set<T>(key: string, payload: T): Promise<T> {
    const row = await this.findRow(key);
    if (row) {
      await this.dbService.db
        .update(settings)
        .set({ value: JSON.stringify(payload), updatedAt: new Date() })
        .where(eq(settings.id, row.id));
    } else {
      await this.dbService.db
        .insert(settings)
        .values({ key, value: JSON.stringify(payload), userId: null })
        .onConflictDoNothing();
    }
    return payload;
  }

  async getWorkspaceConfig(): Promise<SystemWorkspaceConfig> {
    const stored = await this.get<Partial<SystemWorkspaceConfig>>(
      'system_workspace_config',
      DEFAULT_SYSTEM_CONFIG,
    );
    return { ...DEFAULT_SYSTEM_CONFIG, ...stored };
  }

  /** Upload limits configured in the admin console. */
  async getUploadPolicy() {
    const config = await this.getWorkspaceConfig();
    const maxMB =
      Number(config.maxUploadSizeMB) > 0
        ? Number(config.maxUploadSizeMB)
        : DEFAULT_SYSTEM_CONFIG.maxUploadSizeMB;
    return {
      maxBytes: Math.round(maxMB * 1024 * 1024),
      maxUploadSizeMB: maxMB,
      allowedExtensions: (config.allowedExtensions || [])
        .map((ext) => String(ext).trim().toLowerCase().replace(/^\./, ''))
        .filter(Boolean),
    };
  }
}
