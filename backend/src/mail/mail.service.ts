import { Injectable, Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { renderMail } from './mail-template.js';

export interface WorkspaceInvitationOptions {
  email: string;
  inviterName: string;
  workspaceName: string;
  roleName: string;
  inviteLink: string;
  isNewUser?: boolean;
}

export interface ChannelInvitationOptions {
  email: string;
  recipientName: string;
  inviterName: string;
  channelName: string;
  channelDescription?: string;
  acceptUrl: string;
  declineUrl: string;
}

/** Subjects are plain-text headers: never HTML-escape them, but strip line breaks. */
function subjectLine(text: string) {
  return text.replace(/[\r\n]+/g, ' ').trim();
}

@Injectable()
export class MailService {
  private transporter: nodemailer.Transporter | null = null;
  private readonly logger = new Logger(MailService.name);
  private isConfigured = false;
  private fromAddress: string;

  constructor() {
    const host = process.env.SMTP_HOST;
    const port = process.env.SMTP_PORT
      ? parseInt(process.env.SMTP_PORT, 10)
      : 587;
    const secure = process.env.SMTP_SECURE === 'true' || port === 465;
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;
    const service = process.env.SMTP_SERVICE;
    const timeouts = {
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    };

    this.fromAddress =
      process.env.SMTP_FROM ||
      (user ? `"nannex" <${user}>` : '"nannex" <no-reply@workflow.local>');

    if (host && user && pass) {
      // Custom SMTP configuration (e.g. Resend, SendGrid, Postmark, Mailpit, Amazon SES)
      this.transporter = nodemailer.createTransport({
        ...timeouts,
        host,
        port,
        secure,
        auth: { user, pass },
      });
      this.isConfigured = true;
      this.logger.log(
        `MailService initialized with SMTP host: ${host}:${port} (secure: ${secure})`,
      );
    } else if (service && user && pass) {
      // Well-known service configuration (e.g. Gmail)
      this.transporter = nodemailer.createTransport({
        ...timeouts,
        service,
        auth: { user, pass },
      });
      this.isConfigured = true;
      this.logger.log(
        `MailService initialized with service provider: ${service}`,
      );
    } else if (user && pass) {
      // Default to Gmail if user/pass are provided without explicit host
      this.transporter = nodemailer.createTransport({
        ...timeouts,
        service: 'gmail',
        auth: { user, pass },
      });
      this.isConfigured = true;
      this.logger.log('MailService initialized with default Gmail transport');
    } else {
      this.logger.warn(
        'MailService is running in DEVELOPMENT mode (SMTP credentials not configured). Emails will be logged to the console.',
      );
      this.isConfigured = false;
    }
  }

  /**
   * Without SMTP, emails are printed for local development. Links in them can be secrets
   * (password resets, invitations), so they are never printed in production.
   */
  private logUnsentEmail(kind: string, to: string, details: string) {
    if (process.env.NODE_ENV === 'production') {
      this.logger.warn(
        `SMTP is not configured; ${kind} email to ${to} was not sent.`,
      );
      return;
    }
    this.logger.log(`\n======================================================
[DEV EMAIL PREVIEW - ${kind}]
To: ${to}
${details}
======================================================\n`);
  }

  async sendPasswordReset(email: string, resetLink: string) {
    if (!this.isConfigured || !this.transporter) {
      this.logUnsentEmail('PASSWORD RESET', email, `Reset Link: ${resetLink}`);
      return { success: true, devMode: true };
    }

    try {
      await this.transporter.sendMail({
        from: this.fromAddress,
        to: email,
        subject: 'Reset your nannex password',
        ...renderMail({
          category: 'Account security',
          title: 'Reset your password',
          preheader:
            'Use this link within one hour to reset your nannex password.',
          paragraphs: [
            `A password reset was requested for ${email}.`,
            'Choose a new password using the link below. The link expires in one hour.',
          ],
          primary: { label: 'Reset password', url: resetLink },
          note: 'If you did not request a reset, you can ignore this email.',
        }),
      });
      this.logger.log('Password reset email accepted by the provider');
      return { success: true };
    } catch {
      this.logger.error(
        'Password reset email was not accepted by the provider',
      );
      return { success: false };
    }
  }

  async sendEmailVerification(
    email: string,
    link: string,
    purpose: 'verify' | 'change',
  ) {
    const changing = purpose === 'change';
    const kind = changing ? 'EMAIL CHANGE CONFIRMATION' : 'EMAIL VERIFICATION';
    if (!this.isConfigured || !this.transporter) {
      this.logUnsentEmail(kind, email, `Verification Link: ${link}`);
      return { success: true, devMode: true };
    }

    const title = changing
      ? 'Confirm your new email address'
      : 'Verify your email address';
    await this.transporter.sendMail({
      from: this.fromAddress,
      to: email,
      subject: changing ? title : 'Verify your nannex email address',
      ...renderMail({
        category: 'Account security',
        title,
        preheader: 'Confirm this email address for your nannex account.',
        paragraphs: [
          changing
            ? `Confirm ${email} as the new sign-in address for your nannex account.`
            : `Confirm that ${email} is the address for your nannex account.`,
          'The confirmation link expires in 48 hours.',
        ],
        primary: {
          label: changing ? 'Review email change' : 'Verify email address',
          url: link,
        },
        note: 'If you did not request this, you can ignore this email.',
      }),
    });
    return { success: true };
  }

  async sendEmailChangeNotice(currentEmail: string, newEmail: string) {
    if (!this.isConfigured || !this.transporter) {
      this.logUnsentEmail(
        'EMAIL CHANGE NOTICE',
        currentEmail,
        `Requested new address: ${newEmail}`,
      );
      return { success: true, devMode: true };
    }

    try {
      await this.transporter.sendMail({
        from: this.fromAddress,
        to: currentEmail,
        subject: 'Your nannex sign-in email is being changed',
        ...renderMail({
          category: 'Account security',
          title: 'Email change requested',
          preheader:
            'A new sign-in address was requested for your nannex account.',
          paragraphs: [
            `A request was made to change your nannex sign-in address to ${newEmail}.`,
            'The change takes effect after that address is confirmed.',
          ],
          note: 'If this was not you, reset your password.',
        }),
      });
      return { success: true };
    } catch (error) {
      this.logger.error('Failed to send email change notice', error);
      throw error;
    }
  }

  async sendSignupCode(email: string, code: string, continueLink: string) {
    if (!this.isConfigured || !this.transporter) {
      this.logUnsentEmail(
        'SIGNUP CODE',
        email,
        `Code: ${code}\nContinue Link: ${continueLink}`,
      );
      return { success: true, devMode: true };
    }

    const signingIn =
      URL.canParse(continueLink) &&
      new URL(continueLink).searchParams.get('intent') === 'login';
    await this.transporter.sendMail({
      from: this.fromAddress,
      to: email,
      subject: 'Your nannex verification code',
      ...renderMail({
        category: 'Account security',
        title: 'Your verification code',
        preheader: 'Use your one-time code to continue to nannex.',
        code,
        paragraphs: [
          signingIn
            ? 'Use this code to sign in to nannex.'
            : 'Use this code to confirm your email address.',
          'This code expires in 15 minutes. Keep it private.',
        ],
        primary: {
          label: signingIn ? 'Continue sign-in' : 'Continue sign-up',
          url: continueLink,
        },
        note: 'If you did not request a code, you can ignore this email.',
      }),
    });
    return { success: true };
  }

  async sendWorkspaceInvitation(options: WorkspaceInvitationOptions) {
    const {
      email,
      inviterName,
      workspaceName,
      roleName,
      inviteLink,
      isNewUser,
    } = options;
    const inviter = inviterName || 'A teammate';
    const workspace = workspaceName || 'nannex';
    const role = roleName || 'Member';
    if (!this.isConfigured || !this.transporter) {
      this.logUnsentEmail(
        'WORKSPACE INVITATION',
        email,
        `Inviter: ${inviterName}\nWorkspace: ${workspaceName}\nRole: ${roleName}\nAccount: ${isNewUser ? 'new' : 'existing'}\nLink: ${inviteLink}`,
      );
      return { success: true, devMode: true };
    }

    try {
      await this.transporter.sendMail({
        from: this.fromAddress,
        to: email,
        subject: subjectLine(
          `${inviter} invited you to join "${workspace}" on nannex`,
        ),
        ...renderMail({
          category: 'Workspace invitation',
          title: `You’re invited to ${workspace}`,
          preheader: `${inviter} sent you a workspace invitation on nannex.`,
          paragraphs: [
            isNewUser
              ? 'Create a nannex account with this email address to review your invitation.'
              : 'Sign in with this email address to review your invitation.',
          ],
          details: [
            { label: 'Invited by', value: inviter },
            { label: 'Workspace role', value: role },
          ],
          primary: { label: 'Review invitation', url: inviteLink },
          note: 'This invitation was sent to this email address.',
        }),
      });
      this.logger.log('Workspace invitation email accepted by the provider');
      return { success: true };
    } catch (error) {
      this.logger.error('Failed to send workspace invitation email', error);
      throw error;
    }
  }

  async sendChannelInvitation(options: ChannelInvitationOptions) {
    const {
      email,
      recipientName,
      inviterName,
      channelName,
      channelDescription,
      acceptUrl,
      declineUrl,
    } = options;
    const inviter = inviterName || 'A teammate';
    if (!this.isConfigured || !this.transporter) {
      this.logUnsentEmail(
        'CHANNEL INVITATION',
        email,
        `Inviter: ${inviterName}\nChannel: #${channelName}\nAccept: ${acceptUrl}\nDecline: ${declineUrl}`,
      );
      return { success: true, devMode: true };
    }

    try {
      await this.transporter.sendMail({
        from: this.fromAddress,
        to: email,
        subject: subjectLine(`${inviter} invited you to join #${channelName}`),
        ...renderMail({
          category: 'Channel invitation',
          title: `You’re invited to #${channelName}`,
          preheader: `${inviter} sent you a channel invitation on nannex.`,
          paragraphs: [
            recipientName
              ? `Hi ${recipientName}, ${inviter} invited you to this channel.`
              : `${inviter} invited you to this channel.`,
            ...(channelDescription ? [channelDescription] : []),
          ],
          primary: { label: 'Accept invitation', url: acceptUrl },
          secondary: { label: 'Decline invitation', url: declineUrl },
          note: 'You can also respond to the invitation in nannex.',
        }),
      });
      this.logger.log('Channel invitation email accepted by the provider');
      return { success: true };
    } catch (error) {
      this.logger.error('Failed to send channel invitation email', error);
      throw error;
    }
  }
}
