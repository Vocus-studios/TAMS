import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { IsBoolean, IsEmail, IsString, Length, MaxLength } from 'class-validator';
import { Me, Public } from './auth.guard';
import { AuthService, Caller } from './auth.service';

class LoginDto {
  @IsString() @Length(1, 254) identifier!: string;
  @IsString() @Length(1, 128) password!: string;
  @IsBoolean() remember!: boolean;
}
class RefreshDto {
  @IsString() @MaxLength(2000) refreshToken!: string;
}
class ForgotDto {
  @IsEmail({}, { message: 'emailShape' }) @MaxLength(254, { message: 'emailShape' }) email!: string;
}
class SetPasswordDto {
  @IsString() @Length(20, 100) token!: string;
  @IsString() @Length(10, 128, { message: 'passwordLength' }) password!: string;
}

@Controller('v1/auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public() @Post('login') @HttpCode(200)
  login(@Body() body: LoginDto, @Headers('user-agent') agent = 'Unknown device') {
    return this.auth.login(body.identifier.trim(), body.password, body.remember, agent.slice(0, 200));
  }

  @Public() @Post('refresh') @HttpCode(200)
  refresh(@Body() body: RefreshDto) {
    return this.auth.refresh(body.refreshToken);
  }

  @Public() @Post('forgot-password') @HttpCode(202)
  forgot(@Body() body: ForgotDto) {
    return this.auth.forgotPassword(body.email);
  }

  @Public() @Post('set-password') @HttpCode(204)
  setPassword(@Body() body: SetPasswordDto) {
    return this.auth.setPassword(body.token, body.password);
  }

  @Post('logout') @HttpCode(204)
  logout(@Me() me: Caller) {
    return this.auth.endSession(me.id, me.sessionId);
  }

  @Get('sessions')
  async sessions(@Me() me: Caller) {
    const rows = await this.auth.listSessions(me.id);
    return rows.map((s) => ({ id: s.id, device: s.device, lastUsedAt: s.last_used_at, current: s.id === me.sessionId }));
  }

  @Delete('sessions/:id') @HttpCode(204)
  end(@Me() me: Caller, @Param('id', ParseUUIDPipe) id: string) {
    return this.auth.endSession(me.id, id);
  }
}
