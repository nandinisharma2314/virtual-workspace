import { PartialType } from '@nestjs/mapped-types';
import { CreateMeetingDto } from './create-meeting.dto.js';

export class UpdateMeetingDto extends PartialType(CreateMeetingDto) {}
