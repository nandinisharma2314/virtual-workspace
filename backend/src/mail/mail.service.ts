import { Injectable, Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';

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

  private escapeHtml(str: string): string {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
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

  /**
   * Send a password reset email
   */
  async sendPasswordReset(email: string, resetLink: string) {
    const safeEmail = this.escapeHtml(email);

    if (!this.isConfigured || !this.transporter) {
      this.logUnsentEmail('PASSWORD RESET', email, `Reset Link: ${resetLink}`);
      return { success: true, devMode: true };
    }

    try {
      await this.transporter.sendMail({
        from: this.fromAddress,
        to: email,
        subject: 'Reset your nannex password',
        html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; padding: 40px; background-color: #F8FAFC;">
            <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 6px rgba(0, 0, 0, 0.05);">
              <div style="background: linear-gradient(135deg, #7c3aed 0%, #a855f7 100%); padding: 30px; text-align: center;">
                <h1 style="color: #ffffff; margin: 0; font-size: 24px; letter-spacing: -0.5px;">nannex</h1>
                <p style="color: rgba(255,255,255,0.8); margin: 6px 0 0; font-size: 14px;">Secure. Reliable. Built for teams.</p>
              </div>
              <div style="padding: 40px;">
                <h2 style="color: #1e293b; font-size: 22px; margin-top: 0; font-weight: 700;">Reset your password</h2>
                <p style="color: #475569; font-size: 16px; line-height: 1.6;">
                  We received a request to reset the password for your account associated with <strong>${safeEmail}</strong>.
                </p>
                <p style="color: #475569; font-size: 16px; line-height: 1.6; margin-bottom: 30px;">
                  Click the button below to choose a new password. This link will expire in <strong>1 hour</strong>.
                </p>
                <div style="text-align: center; margin-bottom: 30px;">
                  <a href="${resetLink}" style="display: inline-block; background: linear-gradient(135deg, #7c3aed 0%, #a855f7 100%); color: #ffffff; text-decoration: none; padding: 14px 32px; border-radius: 8px; font-weight: 700; font-size: 16px; letter-spacing: 0.2px;">Reset Password</a>
                </div>
                <p style="color: #94a3b8; font-size: 13px; line-height: 1.6; margin-bottom: 0;">
                  If you didn't request a password reset, you can safely ignore this email — your password will remain unchanged.<br><br>
                  Or copy and paste this URL into your browser:<br>
                  <a href="${resetLink}" style="color: #7c3aed; word-break: break-all;">${resetLink}</a>
                </p>
              </div>
              <div style="background-color: #f1f5f9; padding: 20px; text-align: center; border-top: 1px solid #e2e8f0;">
                <p style="color: #94a3b8; font-size: 12px; margin: 0;">
                  Sent from nannex.
                </p>
              </div>
            </div>
          </div>
        `,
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

  /** Light, single-button email in the same style as the password reset. */
  private renderActionEmail(options: {
    heading: string;
    paragraphs: string[];
    buttonText?: string;
    link?: string;
    note: string;
  }) {
    const button =
      options.link && options.buttonText
        ? `<div style="text-align: center; margin-bottom: 30px;">
                  <a href="${options.link}" style="display: inline-block; background: linear-gradient(135deg, #7c3aed 0%, #a855f7 100%); color: #ffffff; text-decoration: none; padding: 14px 32px; border-radius: 8px; font-weight: 700; font-size: 16px; letter-spacing: 0.2px;">${options.buttonText}</a>
                </div>`
        : '';
    const copyLink = options.link
      ? `<br><br>Or copy and paste this URL into your browser:<br>
                  <a href="${options.link}" style="color: #7c3aed; word-break: break-all;">${options.link}</a>`
      : '';
    return `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; padding: 40px; background-color: #F8FAFC;">
            <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 6px rgba(0, 0, 0, 0.05);">
              <div style="background: linear-gradient(135deg, #7c3aed 0%, #a855f7 100%); padding: 30px; text-align: center;">
                <h1 style="color: #ffffff; margin: 0; font-size: 24px; letter-spacing: -0.5px;">nannex</h1>
              </div>
              <div style="padding: 40px;">
                <h2 style="color: #1e293b; font-size: 22px; margin-top: 0; font-weight: 700;">${options.heading}</h2>
                ${options.paragraphs
                  .map(
                    (p) =>
                      `<p style="color: #475569; font-size: 16px; line-height: 1.6;">${p}</p>`,
                  )
                  .join('\n                ')}
                ${button}
                <p style="color: #94a3b8; font-size: 13px; line-height: 1.6; margin-bottom: 0;">
                  ${options.note}${copyLink}
                </p>
              </div>
              <div style="background-color: #f1f5f9; padding: 20px; text-align: center; border-top: 1px solid #e2e8f0;">
                <p style="color: #94a3b8; font-size: 12px; margin: 0;">
                  Sent from nannex.
                </p>
              </div>
            </div>
          </div>
        `;
  }

  /**
   * Asks the owner of an address to confirm it: after sign-up (`verify`) or when a user wants
   * to switch their sign-in email to it (`change`).
   */
  async sendEmailVerification(
    email: string,
    link: string,
    purpose: 'verify' | 'change',
  ) {
    const safeEmail = this.escapeHtml(email);
    const kind =
      purpose === 'change' ? 'EMAIL CHANGE CONFIRMATION' : 'EMAIL VERIFICATION';

    if (!this.isConfigured || !this.transporter) {
      this.logUnsentEmail(kind, email, `Verification Link: ${link}`);
      return { success: true, devMode: true };
    }

    const html =
      purpose === 'change'
        ? this.renderActionEmail({
            heading: 'Confirm your new email address',
            paragraphs: [
              `Someone asked to use <strong>${safeEmail}</strong> as the sign-in email for a nannex account.`,
              'Open the link below to review and confirm the change. The link expires in <strong>48 hours</strong>.',
            ],
            buttonText: 'Review Email Change',
            link,
            note: "If you didn't ask for this, ignore this email and nothing will change.",
          })
        : this.renderActionEmail({
            heading: 'Verify your email address',
            paragraphs: [
              `Welcome to nannex! Please confirm that <strong>${safeEmail}</strong> is your email address.`,
              'Verified addresses can be invited to other workspaces. The link expires in <strong>48 hours</strong>.',
            ],
            buttonText: 'Verify Email Address',
            link,
            note: "If you didn't create a nannex account, you can ignore this email.",
          });

    await this.transporter.sendMail({
      from: this.fromAddress,
      to: email,
      subject:
        purpose === 'change'
          ? 'Confirm your new email address'
          : 'Verify your nannex email address',
      html,
    });
    return { success: true };
  }

  /** Tells the current address that the account's sign-in email is about to change. */
  async sendEmailChangeNotice(currentEmail: string, newEmail: string) {
    const safeNew = this.escapeHtml(newEmail);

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
        html: this.renderActionEmail({
          heading: 'Email change requested',
          paragraphs: [
            `A request was made to change the sign-in email of your nannex account to <strong>${safeNew}</strong>.`,
            'The change only happens once the new address is confirmed.',
          ],
          note: "If this wasn't you, reset your password straight away.",
        }),
      });
      return { success: true };
    } catch (error) {
      this.logger.error(
        `Failed to send email change notice to ${currentEmail}`,
        error,
      );
      throw error;
    }
  }

  /** Slack-style pre-signup code: entered on the get-started page, or followed as a magic link. */
  async sendSignupCode(email: string, code: string, continueLink: string) {
    if (!this.isConfigured || !this.transporter) {
      this.logUnsentEmail(
        'SIGNUP CODE',
        email,
        `Code: ${code}\nContinue Link: ${continueLink}`,
      );
      return { success: true, devMode: true };
    }

    await this.transporter.sendMail({
      from: this.fromAddress,
      to: email,
      subject: 'Your nannex sign-up code',
      html: this.renderActionEmail({
        heading: 'Confirm your email address',
        paragraphs: [
          `Enter this code on the nannex sign-up page: <strong style="font-size: 28px; letter-spacing: 6px; color: #7c3aed;">${this.escapeHtml(code)}</strong>`,
          'The code expires in <strong>15 minutes</strong>. You can also click the button below to continue.',
        ],
        buttonText: 'Continue sign-up',
        link: continueLink,
        note: "If you didn't ask for this code, you can ignore this email.",
      }),
    });
    return { success: true };
  }

  /**
   * Send a workspace invitation email
   */
  async sendWorkspaceInvitation(options: WorkspaceInvitationOptions) {
    const {
      email,
      inviterName,
      workspaceName,
      roleName,
      inviteLink,
      isNewUser,
    } = options;
    const safeInviter = this.escapeHtml(inviterName || 'A teammate');
    const safeWorkspace = this.escapeHtml(workspaceName || 'nannex');
    const safeRole = this.escapeHtml(roleName || 'Member');

    if (!this.isConfigured || !this.transporter) {
      this.logUnsentEmail(
        'WORKSPACE INVITATION',
        email,
        `Inviter: ${inviterName}\nWorkspace: ${workspaceName}\nRole: ${roleName}\nAccount: ${
          isNewUser ? 'new' : 'existing'
        }\nLink: ${inviteLink}`,
      );
      return { success: true, devMode: true };
    }

    try {
      const subject = subjectLine(
        `${inviterName || 'A teammate'} invited you to join "${workspaceName}" on nannex`,
      );
      const buttonText = 'Review Invitation';
      const nextStep = isNewUser
        ? 'Create a nannex account with this email address to accept.'
        : 'Sign in with this email address to accept or decline.';

      await this.transporter.sendMail({
        from: this.fromAddress,
        to: email,
        subject,
        html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; padding: 40px; background-color: #0F172A; color: #F8FAFC;">
            <div style="max-width: 600px; margin: 0 auto; background-color: #1E293B; border-radius: 16px; overflow: hidden; border: 1px solid rgba(255, 255, 255, 0.1); box-shadow: 0 10px 25px rgba(0, 0, 0, 0.5);">
              <div style="background: linear-gradient(135deg, #6366F1 0%, #A855F7 100%); padding: 36px 30px; text-align: center;">
                <h1 style="color: #ffffff; margin: 0; font-size: 26px; font-weight: 800; letter-spacing: -0.5px;">nannex</h1>
                <p style="color: rgba(255,255,255,0.9); margin: 6px 0 0; font-size: 14px; font-weight: 500;">Unified Multi-Tenant Workspace & Team Collaboration</p>
              </div>
              <div style="padding: 36px 32px;">
                <h2 style="color: #F8FAFC; font-size: 22px; margin-top: 0; font-weight: 700;">
                  You've been invited!
                </h2>
                <p style="color: #CBD5E1; font-size: 16px; line-height: 1.6;">
                  <strong>${safeInviter}</strong> has invited you to collaborate in the <strong>${safeWorkspace}</strong> workspace as <strong>${safeRole}</strong>.
                </p>
                <p style="color: #CBD5E1; font-size: 15px; line-height: 1.6;">${nextStep}</p>
                <div style="background-color: #0F172A; border-radius: 12px; padding: 20px; margin: 24px 0; border: 1px solid #334155;">
                  <div style="display: flex; margin-bottom: 8px;">
                    <span style="color: #94A3B8; font-size: 14px; width: 100px;">Workspace:</span>
                    <strong style="color: #E2E8F0; font-size: 14px;">${safeWorkspace}</strong>
                  </div>
                  <div style="display: flex; margin-bottom: 8px;">
                    <span style="color: #94A3B8; font-size: 14px; width: 100px;">Assigned Role:</span>
                    <span style="background-color: #312E81; color: #C7D2FE; font-size: 12px; font-weight: 600; padding: 2px 10px; border-radius: 9999px;">${safeRole}</span>
                  </div>
                  <div style="display: flex;">
                    <span style="color: #94A3B8; font-size: 14px; width: 100px;">Invited By:</span>
                    <strong style="color: #E2E8F0; font-size: 14px;">${safeInviter}</strong>
                  </div>
                </div>
                <div style="text-align: center; margin: 32px 0;">
                  <a href="${inviteLink}" style="display: inline-block; background: linear-gradient(135deg, #6366F1 0%, #A855F7 100%); color: #ffffff; text-decoration: none; padding: 14px 36px; border-radius: 10px; font-weight: 700; font-size: 16px; box-shadow: 0 4px 12px rgba(99, 102, 241, 0.4);">${buttonText}</a>
                </div>
                <p style="color: #64748B; font-size: 13px; line-height: 1.6; margin-bottom: 0;">
                  Button not working? Copy and paste the link below directly into your browser:<br>
                  <a href="${inviteLink}" style="color: #818CF8; word-break: break-all;">${inviteLink}</a>
                </p>
              </div>
              <div style="background-color: #0F172A; padding: 20px; text-align: center; border-top: 1px solid #334155;">
                <p style="color: #64748B; font-size: 12px; margin: 0;">
                  Sent from nannex.
                </p>
              </div>
            </div>
          </div>
        `,
      });
      this.logger.log(
        `Workspace invitation email sent to ${email} for workspace "${workspaceName}"`,
      );
      return { success: true };
    } catch (error) {
      this.logger.error(
        `Failed to send workspace invitation email to ${email}`,
        error,
      );
      throw error;
    }
  }

  /**
   * Email a registered user about a pending channel invitation. The links open the app,
   * where the signed-in user accepts or declines; they carry no credentials.
   */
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
    const safeRecipient = this.escapeHtml(recipientName);
    const safeInviter = this.escapeHtml(inviterName || 'A teammate');
    const safeChannel = this.escapeHtml(channelName);
    const safeDescription = channelDescription
      ? this.escapeHtml(channelDescription)
      : '';
    const safeAcceptUrl = this.escapeHtml(acceptUrl);
    const safeDeclineUrl = this.escapeHtml(declineUrl);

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
        subject: subjectLine(
          `${inviterName || 'A teammate'} invited you to join #${channelName}`,
        ),
        text: `Hello ${recipientName},\n\n${inviterName} has invited you to join the channel #${channelName}.\n\nAccept: ${acceptUrl}\nDecline: ${declineUrl}\n\nYou can also accept or decline this invitation inside the app.`,
        html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; padding: 40px 16px; background-color: #F8FAFC; color: #1e293b;">
            <div style="max-width: 540px; margin: 0 auto; background-color: #ffffff; border-radius: 16px; overflow: hidden; border: 1px solid #E2E8F0;">
              <div style="background: linear-gradient(135deg, #4F46E5 0%, #7C3AED 100%); padding: 32px 28px; text-align: center;">
                <h1 style="color: #ffffff; font-size: 22px; font-weight: 700; margin: 0;">You're Invited to Collaborate</h1>
              </div>
              <div style="padding: 32px 28px;">
                <p style="font-size: 15px; line-height: 22px; color: #334155; margin: 0 0 16px 0;">Hello <strong>${safeRecipient}</strong>,</p>
                <p style="font-size: 15px; line-height: 23px; color: #475569; margin: 0 0 22px 0;">
                  <strong style="color: #4F46E5;">${safeInviter}</strong> has invited you to join the <strong>#${safeChannel}</strong> channel.
                </p>
                ${safeDescription ? `<p style="font-size: 13px; color: #64748B; margin: 0 0 22px 0;">${safeDescription}</p>` : ''}
                <div style="text-align: center; margin-bottom: 18px;">
                  <a href="${safeAcceptUrl}" style="display: inline-block; background-color: #4F46E5; color: #ffffff; font-size: 15px; font-weight: 700; text-decoration: none; padding: 13px 32px; border-radius: 8px;">Accept Invitation &amp; Join &rarr;</a>
                </div>
                <p style="text-align: center; margin: 0 0 20px 0;">
                  <a href="${safeDeclineUrl}" style="font-size: 12.5px; color: #94a3b8; text-decoration: none;">Decline invitation</a>
                </p>
                <p style="font-size: 11.5px; line-height: 16px; color: #94A3B8; margin: 0; text-align: center;">
                  If you did not expect this invitation, you can safely ignore this email.
                </p>
              </div>
            </div>
          </div>
        `,
      });
      this.logger.log(`Channel invitation email sent to ${email}`);
      return { success: true };
    } catch (error) {
      this.logger.error(
        `Failed to send channel invitation email to ${email}`,
        error,
      );
      throw error;
    }
  }
}
