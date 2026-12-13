import type { AuthenticatedRequest } from './authenticated-request.js';
import {
  Controller,
  Post,
  Body,
  HttpCode,
  HttpStatus,
  Headers,
  Get,
  Put,
  Delete,
  UseGuards,
  Request,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { LoginDto } from './dto/login-dto.js';
import {
  EmailLookupDto,
  LoginCodeDto,
  SendSignupCodeDto,
  VerifySignupCodeDto,
} from './dto/email-flow.dto.js';
import { CreateUserDto } from '../users/dto/create-user.dto.js';
import {
  ResetPasswordDto,
  ForgotPasswordDto,
} from './dto/reset-password.dto.js';
import {
  ChangeEmailDto,
  ChangePasswordDto,
  UpdateProfileDto,
  VerifyEmailDto,
} from './dto/profile.dto.js';
import { UserThrottlerGuard } from '../common/user-throttler.guard.js';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('register')
  register(@Body() createUserDto: CreateUserDto) {
    return this.authService.register(createUserDto);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @Post('login')
  login(@Body() loginDto: LoginDto) {
    return this.authService.login(loginDto);
  }

  /** Passwordless sign-in with the emailed 6-digit code. */
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @Post('login/code')
  loginWithCode(@Body() body: LoginCodeDto) {
    return this.authService.loginWithCode(
      body.email,
      body.code,
      body.workspaceSlug,
    );
  }

  /** Slack's "find your workspaces" step: directory for an email, before any sign-in. */
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @Post('email/lookup')
  lookupEmail(@Body() body: EmailLookupDto) {
    return this.authService.lookupEmail(body.email);
  }

  /** Emails a 6-digit pre-signup code (plus a magic continue-link) to this address. */
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @Post('signup-code')
  sendSignupCode(@Body() body: SendSignupCodeDto) {
    return this.authService.sendSignupCode(
      body.email,
      body.purpose ?? 'signup',
    );
  }

  /** Exchanges the emailed code for a registration token + the email directory. */
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @Post('signup-code/verify')
  verifySignupCode(@Body() body: VerifySignupCodeDto) {
    return this.authService.verifySignupCode(body.email, body.code);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @Post('forgot-password')
  forgotPassword(@Body() body: ForgotPasswordDto) {
    return this.authService.forgotPassword(body.email, body.workspaceSlug);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @Post('reset-password')
  resetPassword(@Body() body: ResetPasswordDto) {
    return this.authService.resetPassword(body.token, body.password);
  }

  /** Opened from the link in a verification or email-change email. */
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @Post('verify-email')
  verifyEmail(@Body() body: VerifyEmailDto) {
    return this.authService.verifyEmail(body.token, body.confirmChange);
  }

  @UseGuards(AuthGuard, UserThrottlerGuard)
  @Throttle({ default: { limit: 3, ttl: 3_600_000 } })
  @HttpCode(HttpStatus.OK)
  @Post('resend-verification')
  resendVerification(@Request() req: AuthenticatedRequest) {
    return this.authService.resendVerification(req.user.sub);
  }

  /** Exchanges a valid session token for a new one, so active users aren't signed out. */
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.OK)
  @Post('refresh')
  refresh(@Request() req: AuthenticatedRequest) {
    return this.authService.refreshSession(req.user);
  }

  @UseGuards(ThrottlerGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  @Post('logout')
  logout(@Headers('authorization') authorization?: string) {
    return this.authService.logout(authorization);
  }

  @UseGuards(AuthGuard)
  @Get('me')
  async getProfile(@Request() req: AuthenticatedRequest) {
    return this.authService.getProfile(req.user.sub);
  }

  @UseGuards(AuthGuard)
  @Put('me')
  async updateProfile(
    @Request() req: AuthenticatedRequest,
    @Body() body: UpdateProfileDto,
  ) {
    return this.authService.updateProfile(req.user.sub, body);
  }

  @UseGuards(AuthGuard)
  @Delete('me')
  async deleteAccount(@Request() req: AuthenticatedRequest) {
    return this.authService.deleteAccount(req.user.sub);
  }

  @UseGuards(AuthGuard, ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Put('password')
  async changePassword(
    @Request() req: AuthenticatedRequest,
    @Body() body: ChangePasswordDto,
  ) {
    return this.authService.changePassword(
      req.user.sub,
      body.currentPassword,
      body.newPassword,
    );
  }

  @UseGuards(AuthGuard, ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Put('email')
  async changeEmail(
    @Request() req: AuthenticatedRequest,
    @Body() body: ChangeEmailDto,
  ) {
    return this.authService.changeEmail(
      req.user.sub,
      body.email,
      body.currentPassword,
    );
  }
}
