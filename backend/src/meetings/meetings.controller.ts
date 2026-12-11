import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  UseGuards,
  Request,
  Query,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ParseIdPipe } from '../common/parse-id.pipe.js';
import { MeetingsService } from './meetings.service.js';
import { CreateMeetingDto, RsvpDto } from './dto/create-meeting.dto.js';
import { UpdateMeetingDto } from './dto/update-meeting.dto.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { WorkspaceGuard } from '../workspaces/guards/workspace.guard.js';
import { RequireWorkspace } from '../workspaces/decorators/require-workspace.decorator.js';
import { CurrentWorkspace } from '../workspaces/decorators/current-workspace.decorator.js';
import type { WorkspaceAccess } from '../workspaces/workspace-access.js';

function optionalDate(value?: string) {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

@Controller('meetings')
@UseGuards(AuthGuard, WorkspaceGuard)
export class MeetingsController {
  constructor(private readonly meetingsService: MeetingsService) {}

  @Post()
  @RequireWorkspace()
  create(
    @Body() dto: CreateMeetingDto,
    @Request() req: AuthenticatedRequest,
    @CurrentWorkspace() workspace: WorkspaceAccess,
  ) {
    return this.meetingsService.create(dto, req.user.sub, workspace);
  }

  /** Optional ?from= / ?to= (ISO dates) limit the list to meetings overlapping that range. */
  @Get()
  @RequireWorkspace()
  findAll(
    @Request() req: AuthenticatedRequest,
    @CurrentWorkspace() workspace: WorkspaceAccess,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.meetingsService.findAll(req.user.sub, workspace, {
      from: optionalDate(from),
      to: optionalDate(to),
    });
  }

  @Get(':id')
  findOne(
    @Param('id', ParseIdPipe) id: number,
    @Request() req: AuthenticatedRequest,
  ) {
    return this.meetingsService.getMeeting(id, req.user.sub);
  }

  @HttpCode(HttpStatus.OK)
  @Post(':id/rsvp')
  respondRSVP(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: RsvpDto,
    @Request() req: AuthenticatedRequest,
  ) {
    return this.meetingsService.respondRSVP(
      id,
      req.user.sub,
      dto.status || 'accepted',
    );
  }

  @Patch(':id')
  update(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: UpdateMeetingDto,
    @Request() req: AuthenticatedRequest,
  ) {
    return this.meetingsService.update(id, dto, req.user.sub);
  }

  @Delete(':id')
  remove(
    @Param('id', ParseIdPipe) id: number,
    @Request() req: AuthenticatedRequest,
  ) {
    return this.meetingsService.remove(id, req.user.sub);
  }
}
