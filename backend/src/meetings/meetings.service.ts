import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CreateMeetingDto } from './dto/create-meeting.dto.js';
import { UpdateMeetingDto } from './dto/update-meeting.dto.js';
import { DatabaseService } from '../database/database.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { WorkspacesService } from '../workspaces/workspaces.service.js';
import {
  WorkspaceAccess,
  hasAnyPermission,
  hasPermission,
} from '../workspaces/workspace-access.js';
import { meetings, users, meetingAttendees } from '../database/schema.js';
import { eq, and, inArray, gte, lte, notInArray, or } from 'drizzle-orm';

type MeetingRow = typeof meetings.$inferSelect;

function parseTimes(
  startTime?: string,
  endTime?: string,
  current?: MeetingRow,
) {
  const start = startTime ? new Date(startTime) : current?.startTime;
  const end = endTime ? new Date(endTime) : current?.endTime;
  if (
    !start ||
    !end ||
    Number.isNaN(start.getTime()) ||
    Number.isNaN(end.getTime())
  ) {
    throw new BadRequestException('Valid start and end times are required');
  }
  if (end <= start) {
    throw new BadRequestException('The meeting must end after it starts');
  }
  return { start, end };
}

@Injectable()
export class MeetingsService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly notificationsService: NotificationsService,
    private readonly workspacesService: WorkspacesService,
  ) {}

  private attendeeColumns() {
    return {
      id: meetingAttendees.id,
      meetingId: meetingAttendees.meetingId,
      userId: meetingAttendees.userId,
      status: meetingAttendees.status,
      respondedAt: meetingAttendees.respondedAt,
      name: users.name,
      email: users.email,
      avatar: users.avatar,
    };
  }

  /**
   * A meeting is visible to its organizer, its invitees and the workspace's admins
   * (workspace:manage). Everyone else gets a 404.
   */
  async getMeetingAccess(id: number, userId: number) {
    const [meeting] = await this.dbService.db
      .select()
      .from(meetings)
      .where(eq(meetings.id, id))
      .limit(1);
    if (!meeting) {
      throw new NotFoundException(`Meeting with ID ${id} not found`);
    }

    const access = meeting.workspaceId
      ? await this.workspacesService.requireAccess(userId, meeting.workspaceId)
      : null;
    const isOrganizer = meeting.organizerId === userId;
    const isAdmin = Boolean(
      access && hasPermission(access, 'workspace:manage'),
    );
    if (!isOrganizer && !isAdmin && !(await this.isAttendee(id, userId))) {
      throw new NotFoundException(`Meeting with ID ${id} not found`);
    }

    const canManage =
      isOrganizer ||
      Boolean(access && hasPermission(access, 'meetings:manage'));
    return { meeting, access, canManage };
  }

  private async isAttendee(meetingId: number, userId: number) {
    const [attendee] = await this.dbService.db
      .select({ id: meetingAttendees.id })
      .from(meetingAttendees)
      .where(
        and(
          eq(meetingAttendees.meetingId, meetingId),
          eq(meetingAttendees.userId, userId),
        ),
      )
      .limit(1);
    return Boolean(attendee);
  }

  private async getManageableMeeting(id: number, userId: number) {
    const result = await this.getMeetingAccess(id, userId);
    if (!result.canManage) {
      throw new ForbiddenException(
        'Only the organizer or someone who manages meetings can change this meeting',
      );
    }
    return result;
  }

  async create(dto: CreateMeetingDto, userId: number, access: WorkspaceAccess) {
    // meetings:manage (every meeting) includes scheduling your own.
    if (!hasAnyPermission(access, 'meetings:create', 'meetings:manage')) {
      throw new ForbiddenException(
        'You do not have permission to schedule meetings',
      );
    }
    const { start, end } = parseTimes(dto.startTime, dto.endTime);
    const attendeeIds = [
      ...new Set((dto.attendeeIds ?? []).filter((id) => id !== userId)),
    ];
    await this.workspacesService.assertReferencesInWorkspace(access.id, {
      teamId: dto.teamId,
    });
    await this.workspacesService.assertMembers(access.id, attendeeIds);

    const meetingId = await this.dbService.db.transaction(async (tx) => {
      const [newMeeting] = await tx
        .insert(meetings)
        .values({
          title: dto.title.trim(),
          description: dto.description || null,
          startTime: start,
          endTime: end,
          organizerId: userId,
          teamId: dto.teamId || null,
          workspaceId: access.id,
        })
        .returning();

      await tx.insert(meetingAttendees).values([
        {
          meetingId: newMeeting.id,
          userId,
          status: 'accepted',
          respondedAt: new Date(),
        },
        ...attendeeIds.map((attendeeId) => ({
          meetingId: newMeeting.id,
          userId: attendeeId,
          status: 'pending',
        })),
      ]);
      return newMeeting.id;
    });

    await this.notifyInvitees(attendeeIds, userId, dto.title, access.id);
    return this.findOne(meetingId);
  }

  private async notifyInvitees(
    attendeeIds: number[],
    organizerId: number,
    title: string,
    workspaceId: number,
  ) {
    if (attendeeIds.length === 0) return;
    const [organizer] = await this.dbService.db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, organizerId));
    await this.notificationsService.notifyUsers(
      attendeeIds,
      `${organizer?.name || 'Someone'} invited you to a meeting: "${title}"`,
      'Meeting',
      workspaceId,
    );
  }

  async findAll(
    userId: number,
    access: WorkspaceAccess,
    range: { from?: Date; to?: Date } = {},
  ) {
    const invitedTo = this.dbService.db
      .select({ id: meetingAttendees.meetingId })
      .from(meetingAttendees)
      .where(eq(meetingAttendees.userId, userId));
    const seesAll = hasPermission(access, 'workspace:manage');
    const meetingList = await this.dbService.db
      .select()
      .from(meetings)
      .where(
        and(
          eq(meetings.workspaceId, access.id),
          seesAll
            ? undefined
            : or(
                eq(meetings.organizerId, userId),
                inArray(meetings.id, invitedTo),
              ),
          range.from ? gte(meetings.endTime, range.from) : undefined,
          range.to ? lte(meetings.startTime, range.to) : undefined,
        ),
      )
      .orderBy(meetings.startTime);

    const allAttendees = await this.dbService.db
      .select(this.attendeeColumns())
      .from(meetingAttendees)
      .innerJoin(users, eq(meetingAttendees.userId, users.id))
      .where(
        inArray(
          meetingAttendees.meetingId,
          meetingList.map((m) => m.id),
        ),
      );

    return meetingList.map((m) => {
      const attendees = allAttendees.filter((a) => a.meetingId === m.id);
      const userRsvp = attendees.find((a) => a.userId === userId);
      return {
        ...m,
        attendees,
        myRsvp:
          userRsvp?.status || (m.organizerId === userId ? 'accepted' : null),
        canManage:
          m.organizerId === userId || hasPermission(access, 'meetings:manage'),
      };
    });
  }

  async findOne(id: number) {
    const [meeting] = await this.dbService.db
      .select()
      .from(meetings)
      .where(eq(meetings.id, id))
      .limit(1);
    if (!meeting) {
      throw new NotFoundException(`Meeting with ID ${id} not found`);
    }

    const attendees = await this.dbService.db
      .select(this.attendeeColumns())
      .from(meetingAttendees)
      .innerJoin(users, eq(meetingAttendees.userId, users.id))
      .where(eq(meetingAttendees.meetingId, id));

    return {
      ...meeting,
      attendees,
    };
  }

  async getMeeting(id: number, userId: number) {
    const { canManage } = await this.getMeetingAccess(id, userId);
    const meeting = await this.findOne(id);
    const myRsvp =
      meeting.attendees.find((a) => a.userId === userId)?.status ?? null;
    return { ...meeting, myRsvp, canManage };
  }

  /** Only invited people can answer; nobody can add themselves to a meeting. */
  async respondRSVP(meetingId: number, userId: number, status: string) {
    await this.getMeetingAccess(meetingId, userId);

    const [existing] = await this.dbService.db
      .select()
      .from(meetingAttendees)
      .where(
        and(
          eq(meetingAttendees.meetingId, meetingId),
          eq(meetingAttendees.userId, userId),
        ),
      );
    if (!existing) {
      throw new ForbiddenException('You are not invited to this meeting');
    }

    const [updated] = await this.dbService.db
      .update(meetingAttendees)
      .set({ status, respondedAt: new Date() })
      .where(eq(meetingAttendees.id, existing.id))
      .returning();
    return updated;
  }

  async update(id: number, dto: UpdateMeetingDto, userId: number) {
    const { meeting } = await this.getManageableMeeting(id, userId);
    const { start, end } = parseTimes(dto.startTime, dto.endTime, meeting);

    let newAttendeeIds: number[] = [];
    if (dto.attendeeIds) {
      if (!meeting.workspaceId) {
        throw new BadRequestException(
          'Attendees can only be changed on workspace meetings',
        );
      }
      const wanted = [
        ...new Set(dto.attendeeIds.filter((a) => a !== meeting.organizerId)),
      ];
      await this.workspacesService.assertMembers(meeting.workspaceId, wanted);
      const current = await this.dbService.db
        .select({ userId: meetingAttendees.userId })
        .from(meetingAttendees)
        .where(eq(meetingAttendees.meetingId, id));
      const currentIds = new Set(current.map((a) => a.userId));
      newAttendeeIds = wanted.filter((a) => !currentIds.has(a));

      await this.dbService.db.transaction(async (tx) => {
        // Keep the organizer and existing responses; drop people no longer invited.
        await tx
          .delete(meetingAttendees)
          .where(
            and(
              eq(meetingAttendees.meetingId, id),
              notInArray(meetingAttendees.userId, [
                ...wanted,
                meeting.organizerId ?? 0,
              ]),
            ),
          );
        if (newAttendeeIds.length > 0) {
          await tx.insert(meetingAttendees).values(
            newAttendeeIds.map((attendeeId) => ({
              meetingId: id,
              userId: attendeeId,
              status: 'pending',
            })),
          );
        }
      });
    }
    if (dto.teamId !== undefined && meeting.workspaceId) {
      await this.workspacesService.assertReferencesInWorkspace(
        meeting.workspaceId,
        { teamId: dto.teamId },
      );
    }

    await this.dbService.db
      .update(meetings)
      .set({
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description || null }
          : {}),
        ...(dto.teamId !== undefined ? { teamId: dto.teamId || null } : {}),
        startTime: start,
        endTime: end,
      })
      .where(eq(meetings.id, id));

    if (meeting.workspaceId) {
      await this.notifyInvitees(
        newAttendeeIds,
        userId,
        dto.title ?? meeting.title,
        meeting.workspaceId,
      );
    }
    return this.findOne(id);
  }

  async remove(id: number, userId: number) {
    await this.getManageableMeeting(id, userId);
    // attendees cascade
    const [deleted] = await this.dbService.db
      .delete(meetings)
      .where(eq(meetings.id, id))
      .returning();
    return deleted;
  }
}
