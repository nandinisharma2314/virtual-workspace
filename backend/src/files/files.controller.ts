import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import {
  Controller,
  Get,
  Post,
  Put,
  Body,
  Patch,
  Param,
  Delete,
  UseGuards,
  Req,
  Res,
  Query,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { NEXT_CURSOR_HEADER, parseListPage } from '../common/list-page.js';
import { ParseIdPipe } from '../common/parse-id.pipe.js';
import { Type } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import type { Request, Response } from 'express';
import * as fs from 'fs';
import * as path from 'path';
import { FilesService } from './files.service.js';
import {
  CreateFileDto,
  UpdateFileDto,
  UploadUrlQueryDto,
} from './dto/create-file.dto.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { WorkspaceGuard } from '../workspaces/guards/workspace.guard.js';
import { RequireWorkspace } from '../workspaces/decorators/require-workspace.decorator.js';
import { CurrentWorkspace } from '../workspaces/decorators/current-workspace.decorator.js';
import type { WorkspaceAccess } from '../workspaces/workspace-access.js';
import {
  StorageService,
  contentDisposition,
} from '../storage/storage.service.js';

/**
 * Content types the local store may send, so browsers can play voice notes and show images.
 * Anything else (HTML, SVG, scripts, ...) is sent as a plain download.
 */
const LOCAL_CONTENT_TYPES: Record<string, string> = {
  webm: 'audio/webm',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
};

class UploadUrlQuery extends UploadUrlQueryDto {
  @Type(() => Number)
  declare size: number;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  channelId?: string;
}

@Controller('files')
@UseGuards(AuthGuard, WorkspaceGuard)
export class FilesController {
  constructor(private readonly filesService: FilesService) {}

  @Get('storage-status')
  getStorageStatus() {
    return this.filesService.getStorageStatus();
  }

  @Get('upload-url')
  @RequireWorkspace()
  getUploadUrl(
    @Query() query: UploadUrlQuery,
    @Req() req: AuthenticatedRequest,
    @CurrentWorkspace() workspace: WorkspaceAccess,
  ) {
    return this.filesService.generateUploadUrl(
      query,
      workspace,
      req.user.sub,
      query.channelId,
    );
  }

  @Post()
  @RequireWorkspace()
  create(
    @Body() dto: CreateFileDto,
    @Req() req: AuthenticatedRequest,
    @CurrentWorkspace() workspace: WorkspaceAccess,
  ) {
    return this.filesService.create(dto, req.user.sub, workspace);
  }

  @Get()
  @RequireWorkspace()
  async findAll(
    @CurrentWorkspace() workspace: WorkspaceAccess,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: Response,
  ) {
    const page = await this.filesService.findAll(
      workspace.id,
      parseListPage(query),
    );
    if (page.nextCursor)
      response.setHeader(NEXT_CURSOR_HEADER, page.nextCursor);
    return page.items;
  }

  @Get(':id/download-url')
  getDownloadUrl(
    @Param('id', ParseIdPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.filesService.generateDownloadUrl(id, req.user.sub);
  }

  @Get(':id')
  findOne(
    @Param('id', ParseIdPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.filesService.findOne(id, req.user.sub);
  }

  @Patch(':id')
  update(
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: UpdateFileDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.filesService.update(id, req.user.sub, dto);
  }

  @Delete(':id')
  remove(
    @Param('id', ParseIdPipe) id: number,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.filesService.remove(id, req.user.sub);
  }
}

/**
 * Local file store for development when no R2/S3 bucket is configured. Requests are
 * authorised by the HMAC-signed URLs issued by the API (like S3 presigned URLs).
 */
@Controller('files')
export class FilesDevController {
  constructor(private readonly storage: StorageService) {}

  @Put('dev-upload')
  async upload(
    @Query('key') key: string,
    @Query('size') size: string,
    @Query('expires') expires: string,
    @Query('sig') sig: string,
    @Req() req: Request,
  ) {
    if (!this.storage.localStorageEnabled) throw new NotFoundException();
    if (!this.storage.verifyLocalSignature('upload', key, expires, sig, size)) {
      throw new ForbiddenException('Invalid or expired upload URL');
    }

    const maxBytes = Number(size);
    const filePath = this.storage.localPathFor(key);
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });

    try {
      await new Promise<void>((resolve, reject) => {
        let received = 0;
        const out = fs.createWriteStream(filePath);
        req.on('data', (chunk: Buffer) => {
          received += chunk.length;
          if (received > maxBytes) {
            req.unpipe(out);
            out.destroy();
            reject(
              new BadRequestException(
                'Upload is larger than the declared size',
              ),
            );
          }
        });
        req.on('error', reject);
        out.on('error', reject);
        out.on('finish', resolve);
        req.pipe(out);
      });
    } catch (err) {
      await fs.promises.rm(filePath, { force: true });
      throw err;
    }

    return { success: true, key };
  }

  @Get('dev-download')
  async download(
    @Query('key') key: string,
    @Query('name') name: string,
    @Query('expires') expires: string,
    @Query('sig') sig: string,
    @Res() res: Response,
  ) {
    if (!this.storage.localStorageEnabled) throw new NotFoundException();
    if (
      !this.storage.verifyLocalSignature('download', key, expires, sig, name)
    ) {
      throw new ForbiddenException('Invalid or expired download URL');
    }

    const filePath = this.storage.localPathFor(key);
    try {
      await fs.promises.access(filePath);
    } catch {
      throw new NotFoundException('File not found');
    }

    res.setHeader(
      'Content-Disposition',
      contentDisposition(name || 'download'),
    );
    const extension = (name || key).split('.').pop()?.toLowerCase() ?? '';
    res.setHeader(
      'Content-Type',
      LOCAL_CONTENT_TYPES[extension] ?? 'application/octet-stream',
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    fs.createReadStream(filePath).pipe(res);
  }
}
