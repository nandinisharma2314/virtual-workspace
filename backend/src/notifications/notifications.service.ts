import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { notifications, workspaceMembers } from '../database/schema.js';
import { eq, desc, and, or, isNull, ne } from 'drizzle-orm';
import { NotificationsGateway } from './notifications.gateway.js';

const MAX_NOTIFICATIONS = 200;

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly notificationsGateway: NotificationsGateway,
  ) {}

  /** Notifications for one workspace plus personal ones that belong to no workspace. */
  private scope(userId: number, workspaceId?: number) {
    return workspaceId
      ? and(
          eq(notifications.userId, userId),
          or(
            eq(notifications.workspaceId, workspaceId),
            isNull(notifications.workspaceId),
          ),
        )
      : eq(notifications.userId, userId);
  }

  async getUserNotifications(userId: number, workspaceId?: number) {
    try {
      return await this.databaseService.db
        .select()
        .from(notifications)
        .where(this.scope(userId, workspaceId))
        .orderBy(desc(notifications.createdAt))
        .limit(MAX_NOTIFICATIONS);
    } catch (e) {
      this.logger.error('Failed to get notifications', e);
      return [];
    }
  }

  /** Marks one of the caller's notifications; someone else's id is a 404. */
  private async setRead(id: number, userId: number, isRead: boolean) {
    const updated = await this.databaseService.db
      .update(notifications)
      .set({ isRead })
      .where(and(eq(notifications.id, id), eq(notifications.userId, userId)))
      .returning();
    if (updated.length === 0) {
      throw new NotFoundException('Notification not found');
    }
    return updated;
  }

  markAsRead(id: number, userId: number) {
    return this.setRead(id, userId, true);
  }

  markAsUnread(id: number, userId: number) {
    return this.setRead(id, userId, false);
  }

  async markAllAsRead(userId: number, workspaceId?: number) {
    return await this.databaseService.db
      .update(notifications)
      .set({ isRead: true })
      .where(
        and(this.scope(userId, workspaceId), eq(notifications.isRead, false)),
      )
      .returning({ id: notifications.id });
  }

  async createNotification(
    userId: number,
    content: string,
    type: string = 'system',
    workspaceId?: number | null,
  ) {
    try {
      const [notification] = await this.databaseService.db
        .insert(notifications)
        .values({
          userId,
          content,
          type,
          workspaceId: workspaceId || null,
        })
        .returning();

      this.notificationsGateway.sendNotificationToUser(userId, notification);
      return notification;
    } catch (e) {
      this.logger.error('Failed to create notification', e);
      return null;
    }
  }

  /** Notifies every active member of a workspace except the person who triggered the event. */
  async notifyWorkspaceMembers(
    workspaceId: number,
    content: string,
    type: string = 'system',
    excludeUserId?: number,
  ) {
    try {
      const members = await this.databaseService.db
        .select({ userId: workspaceMembers.userId })
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, workspaceId),
            eq(workspaceMembers.status, 'active'),
            ...(excludeUserId
              ? [ne(workspaceMembers.userId, excludeUserId)]
              : []),
          ),
        );

      await this.notifyUsers(
        members.map((m) => m.userId),
        content,
        type,
        workspaceId,
      );
    } catch (e) {
      this.logger.error(
        `Failed to notify workspace members: ${e instanceof Error ? e.message : 'Unknown notification error'}`,
      );
    }
  }

  /** Creates one notification per user in a single insert and pushes them in real time. */
  async notifyUsers(
    userIds: number[],
    content: string,
    type: string = 'system',
    workspaceId?: number | null,
  ) {
    const recipients = [...new Set(userIds)];
    if (recipients.length === 0) return;
    try {
      const created = await this.databaseService.db
        .insert(notifications)
        .values(
          recipients.map((userId) => ({
            userId,
            content,
            type,
            workspaceId: workspaceId || null,
          })),
        )
        .returning();
      for (const notification of created) {
        if (notification.userId) {
          this.notificationsGateway.sendNotificationToUser(
            notification.userId,
            notification,
          );
        }
      }
    } catch (e) {
      this.logger.error(
        `Failed to create notifications: ${e instanceof Error ? e.message : 'Unknown notification error'}`,
      );
    }
  }

  async remove(id: number, userId: number) {
    const [deleted] = await this.databaseService.db
      .delete(notifications)
      .where(and(eq(notifications.id, id), eq(notifications.userId, userId)))
      .returning();
    if (!deleted) {
      throw new NotFoundException('Notification not found');
    }
    return { success: true, deleted };
  }
}
