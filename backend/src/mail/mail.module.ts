import { Module } from '@nestjs/common';
import { MailService } from './mail.service.js';

// Emails are only sent by the API itself (invitations, password resets); there is no public
// endpoint that sends arbitrary mail.
@Module({
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
