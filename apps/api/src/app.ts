import { ArgumentsHost, Catch, Controller, ExceptionFilter, Get, HttpException, INestApplication, Logger, Module, PipeTransform, ValidationError, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import type { Request, Response } from 'express';
import helmet from 'helmet';
import { Pool } from 'pg';
import { AuthController } from './auth/auth.controller';
import { AuthGuard, Public } from './auth/auth.guard';
import { AuthService } from './auth/auth.service';
import { AttendanceController } from './calendar/attendance.controller';
import { EventsController } from './calendar/events.controller';
import { VenuesController } from './calendar/venues.controller';
import { CONFIG, Config, loadConfig } from './config';
import { Db } from './db';
import { Mail } from './mail';
import { isMessageKey, languageOf, Problem, say } from './messages';
import { Courier } from './notifications/courier';
import { NotificationsController } from './notifications/notifications.controller';
import { PlayersController } from './players/players.controller';
import { SportsController } from './sports/sports.controller';
import { TeamsController } from './teams/teams.controller';
import { UsersController } from './users/users.controller';

@Controller()
class HealthController {
  constructor(private readonly db: Db) {}
  @Public() @Get('health')
  async health() {
    await this.db.pool.query('SELECT 1');
    return { ok: true };
  }
}

/** One error shape everywhere: { message }, in the caller's language. Unexpected errors are logged, never returned. */
@Catch()
class ErrorFilter implements ExceptionFilter {
  private readonly log = new Logger('Error');
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    const language = languageOf(host.switchToHttp().getRequest<Request>().headers['accept-language']);
    if (error instanceof Problem) {
      response.status(error.getStatus()).json({ message: say(language, error.key, error.value), ...error.details });
      return;
    }
    // Raised by Nest (an unknown route, a malformed id) or by its body parser, whose errors are not HttpExceptions (too large, broken JSON).
    const status = error instanceof HttpException ? error.getStatus() : ((error as { status?: number } | null)?.status ?? 500);
    if (status >= 400 && status < 500) {
      response.status(status).json({ message: say(language, status === 404 ? 'notFound' : 'invalid') });
      return;
    }
    this.log.error(error instanceof Error ? error.stack : String(error));
    response.status(500).json({ message: say(language, 'serverProblem') });
  }
}

@Module({
  imports: [JwtModule.register({})],
  controllers: [HealthController, AuthController, UsersController, SportsController, TeamsController, PlayersController, VenuesController, EventsController, AttendanceController, NotificationsController],
  providers: [
    { provide: CONFIG, useFactory: () => loadConfig() },
    { provide: Db, inject: [CONFIG], useFactory: (c: Config) => new Db(new Pool({ connectionString: c.databaseUrl, max: 10 })) },
    Mail,
    AuthService,
    Courier,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}

/** PostgreSQL cannot store the NUL character, so no text that reaches a query may contain one. */
class NoNul implements PipeTransform {
  transform(value: unknown): unknown {
    const bad = (v: unknown): boolean => (typeof v === 'string' ? v.includes('\0') : v !== null && typeof v === 'object' && Object.values(v).some(bad));
    if (bad(value)) throw new Problem(400, 'invalid');
    return value;
  }
}

/** A DTO names the message to show. Anything it does not name is a mistake in the app, not something a person typed. */
function refuse(errors: ValidationError[]): Problem {
  const said = errors.flatMap((e) => Object.values(e.constraints ?? {})).find(isMessageKey);
  return new Problem(400, said ?? 'invalid');
}

/** Shared by main.ts and the tests, so tests exercise the production pipeline. */
export function configureApp(app: INestApplication): void {
  const config = app.get<Config>(CONFIG);
  app.use(helmet());
  app.enableCors({ origin: config.webOrigins });
  app.useGlobalPipes(new NoNul(), new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, exceptionFactory: refuse }));
  app.useGlobalFilters(new ErrorFilter());
  app.enableShutdownHooks();
}
