import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Client } from 'pg';
import request from 'supertest';
import { AppModule, configureApp } from '../src/app';
import { hashPassword } from '../src/auth/auth.service';
import { CONFIG, Config } from '../src/config';
import { Db, migrate, Role } from '../src/db';
import { Mail } from '../src/mail';
import { Courier } from '../src/notifications/courier';

export const PASSWORD = 'floodlight-kickoff';

/** Boots the real app on its own fresh database. Only outgoing mail is captured. */
export async function startAcademy(slug = 'titan', overrides: Partial<Config> = {}) {
  const base = process.env.TEST_PG!;
  const name = `t_${randomBytes(6).toString('hex')}`;
  const admin = new Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();

  const config: Config = {
    academySlug: slug,
    academyName: `${slug} academy`,
    databaseUrl: `${base}/${name}`,
    accessSecret: randomBytes(32).toString('hex'),
    refreshSecret: randomBytes(32).toString('hex'),
    mailFrom: 'x@test.invalid',
    mailConnections: 10,
    appUrl: 'http://app.test',
    webOrigins: [],
    port: 0,
    timeZone: 'Africa/Cairo',
    weekStart: 6,
    pushUrl: 'http://127.0.0.1:9',
    courierSeconds: 0,
    ...overrides,
  };
  const outbox: { to: string; token: string; kind: string }[] = [];
  const letters: { to: string; subject: string; text: string }[] = [];
  const mail: { down: boolean; refuses?: string; /** The mail server refuses the academy's own sign-in. */ login?: boolean; /** A slow mail server: every email waits for this. */ until?: Promise<void> } = { down: false };
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CONFIG).useValue(config)
    .overrideProvider(Mail).useValue({ passwordLink: async (to: string, token: string, kind: string) => {
      if (mail.down) throw new Error('mail server is down');
      outbox.push({ to, token, kind });
    }, send: async (to: string, subject: string, text: string) => {
      await mail.until;
      if (mail.down) throw new Error('mail server is down');
      if (mail.refuses === to) throw Object.assign(new Error('no such user'), { code: 'EENVELOPE', command: 'RCPT TO', responseCode: 550 });
      if (mail.login) throw Object.assign(new Error('bad credentials'), { code: 'EAUTH', command: 'AUTH PLAIN', responseCode: 535 });
      letters.push({ to, subject, text });
    } })
    .compile();
  const app = module.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(app);
  const db = app.get(Db);
  await migrate(db.pool);
  await app.init();
  const http = () => request(app.getHttpServer());

  return {
    config, db, outbox, letters, mail, http, courier: app.get(Courier),
    async addUser(role: Role, email = `${role}-${randomBytes(3).toString('hex')}@test.invalid`) {
      const row = await db.insertInto('users')
        .values({ full_name: `Test ${role}`, email, username: null, role, password_hash: await hashPassword(PASSWORD) })
        .returning(['id', 'email']).executeTakeFirstOrThrow();
      return row;
    },
    login: (identifier: string, password = PASSWORD, remember = false) =>
      http().post('/v1/auth/login').send({ identifier, password, remember }),
    async signIn(role: Role, remember = false) {
      const user = await this.addUser(role);
      const { body } = await this.login(user.email, PASSWORD, remember).expect(200);
      return { ...user, ...(body as { accessToken: string; refreshToken: string }) };
    },
    async mailTo(to: string) {
      for (let i = 0; i < 50; i++) {
        const found = outbox.findLast((m) => m.to === to);
        if (found) return found;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error(`No mail to ${to}`);
    },
    close: () => app.close(),
  };
}
export type Academy = Awaited<ReturnType<typeof startAcademy>>;
export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
