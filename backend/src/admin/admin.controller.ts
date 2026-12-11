import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  UseGuards,
  Req,
  Query,
} from '@nestjs/common';
import { ParseIdPipe } from '../common/parse-id.pipe.js';
import { AdminService } from './admin.service.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import {
  AddTemplateDto,
  AddThemeDto,
  AddWallpaperDto,
  AdminUpdateUserDto,
  SystemSettingsDto,
} from './dto/admin.dto.js';

/**
 * Platform administration. Catalog reads (themes, wallpapers, templates, categories)
 * are public because the apps load them before sign-in; everything else requires a
 * platform admin.
 */
@Controller('admin')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('stats')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('Admin')
  getStats() {
    return this.adminService.getOverviewStats();
  }

  /** ?search=&page=&pageSize= (pages start at 1, at most 200 per page). */
  @Get('users')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('Admin')
  getUsers(
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.adminService.getUsers({
      search,
      page: Number(page) || undefined,
      pageSize: Number(pageSize) || undefined,
    });
  }

  @Patch('users/:id')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('Admin')
  updateUser(
    @Param('id', ParseIdPipe) id: number,
    @Body() body: AdminUpdateUserDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.adminService.updateUser(id, req.user.sub, body);
  }

  @Get('themes')
  getThemes() {
    return this.adminService.getThemes();
  }

  @Post('themes')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('Admin')
  addTheme(@Body() body: AddThemeDto) {
    return this.adminService.addTheme(body);
  }

  @Delete('themes/:id')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('Admin')
  deleteTheme(@Param('id') id: string) {
    return this.adminService.deleteTheme(id);
  }

  @Get('wallpapers')
  getWallpapers() {
    return this.adminService.getWallpapers();
  }

  @Post('wallpapers')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('Admin')
  addWallpaper(@Body() body: AddWallpaperDto) {
    return this.adminService.addWallpaper(body);
  }

  @Delete('wallpapers/:id')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('Admin')
  deleteWallpaper(@Param('id') id: string) {
    return this.adminService.deleteWallpaper(id);
  }

  @Get('templates')
  getTemplates() {
    return this.adminService.getTemplates();
  }

  @Post('templates')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('Admin')
  addTemplate(@Body() body: AddTemplateDto) {
    return this.adminService.addTemplate(body);
  }

  @Delete('templates/:id')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('Admin')
  deleteTemplate(@Param('id') id: string) {
    return this.adminService.deleteTemplate(id);
  }

  @Get('categories')
  getCategories() {
    return this.adminService.getTemplateCategories();
  }

  @Get('settings')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('Admin')
  getSettings() {
    return this.adminService.getSystemSettings();
  }

  @Post('settings')
  @UseGuards(AuthGuard, RolesGuard)
  @Roles('Admin')
  updateSettings(@Body() body: SystemSettingsDto) {
    return this.adminService.updateSystemSettings(body);
  }
}
