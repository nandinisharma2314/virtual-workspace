import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Request,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { ParseIdPipe } from '../common/parse-id.pipe.js';
import { AdminUpdateUserDto, CreateUserDto } from './dto/create-user.dto.js';
import { UsersService } from './users.service.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { Roles } from '../auth/decorators/roles.decorator.js';

/** Platform-wide account management, restricted to platform admins. */
@Controller('users')
@UseGuards(AuthGuard, RolesGuard)
@Roles('Admin')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  findAll() {
    return this.usersService.findAll();
  }

  @Post()
  create(@Body() createUserDto: CreateUserDto) {
    return this.usersService.create(createUserDto);
  }

  @Put(':id')
  async updateUser(
    @Request() req: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: AdminUpdateUserDto,
  ) {
    if (
      id === req.user.sub &&
      (dto.role !== undefined || dto.status !== undefined)
    ) {
      throw new BadRequestException(
        'You cannot change your own role or status',
      );
    }
    await this.usersService.updateProfile(id, dto);
    return { message: 'Member updated successfully' };
  }

  @Delete(':id')
  async deleteUser(
    @Request() req: AuthenticatedRequest,
    @Param('id', ParseIdPipe) id: number,
  ) {
    if (id === req.user.sub) {
      throw new BadRequestException('You cannot delete your own account here');
    }
    await this.usersService.deleteUser(id);
    return { message: 'Member deleted successfully' };
  }
}

/**
 * Profile photos. Public so they work in <img> tags; URLs carry a content version, so they can
 * be cached for a long time.
 */
@Controller('users')
export class AvatarsController {
  constructor(private readonly usersService: UsersService) {}

  @Get(':id/avatar')
  async getAvatar(@Param('id', ParseIdPipe) id: number, @Res() res: Response) {
    const avatar = await this.usersService.getAvatar(id);
    if (!avatar) {
      throw new NotFoundException('No profile photo');
    }
    res.set({
      'Content-Type': avatar.contentType,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    });
    res.send(Buffer.from(avatar.data, 'base64'));
  }
}
