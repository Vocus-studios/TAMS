export interface Config {
  academySlug: string;
  academyName: string;
  databaseUrl: string;
  accessSecret: string;
  refreshSecret: string;
  smtpUrl?: string;
  mailFrom: string;
  /** How many emails go out at the same time. Mail providers limit it. */
  mailConnections: number;
  appUrl: string;
  webOrigins: string[];
  port: number;
  /** The clock on the academy's wall, such as Africa/Cairo. */
  timeZone: string;
  /** 0 is Sunday, 6 is Saturday. */
  weekStart: number;
  /** Where pushes are handed over: Expo passes them to Apple and Google. */
  pushUrl: string;
  pushToken?: string;
  /** How often the courier looks for something to send. 0 leaves it to whoever calls it, as the tests do. */
  courierSeconds: number;
}

const WEEK_STARTS: Record<string, number> = { sunday: 0, monday: 1, saturday: 6 };

export const CONFIG = Symbol('CONFIG');

/** Reads the environment once at boot and refuses to start on a bad value. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const need = (name: string, minLength = 1) => {
    const value = env[name];
    if (!value || value.length < minLength) {
      throw new Error(`${name} is missing or shorter than ${minLength} characters`);
    }
    return value;
  };
  const config: Config = {
    academySlug: need('ACADEMY_SLUG'),
    academyName: need('ACADEMY_NAME'),
    databaseUrl: need('DATABASE_URL'),
    accessSecret: need('JWT_ACCESS_SECRET', 32),
    refreshSecret: need('JWT_REFRESH_SECRET', 32),
    smtpUrl: env.SMTP_URL || undefined,
    mailFrom: env.MAIL_FROM || 'no-reply@tams.localhost',
    mailConnections: Number(env.MAIL_CONNECTIONS || 10),
    appUrl: env.APP_URL || 'http://localhost:8081',
    webOrigins: (env.WEB_ORIGINS || '').split(',').filter(Boolean),
    port: Number(env.PORT || 3000),
    timeZone: env.ACADEMY_TIME_ZONE || 'Africa/Cairo',
    weekStart: WEEK_STARTS[env.ACADEMY_WEEK_START || 'saturday'] ?? -1,
    pushUrl: env.EXPO_PUSH_URL || 'https://exp.host/--/api/v2/push',
    pushToken: env.EXPO_ACCESS_TOKEN || undefined,
    courierSeconds: 5,
  };
  if (!Number.isInteger(config.mailConnections) || config.mailConnections < 1 || config.mailConnections > 50) throw new Error('MAIL_CONNECTIONS must be 1 to 50');
  if (config.weekStart < 0) throw new Error('ACADEMY_WEEK_START must be saturday, sunday or monday');
  try { new Intl.DateTimeFormat('en', { timeZone: config.timeZone }); } catch { throw new Error('ACADEMY_TIME_ZONE must be a zone such as Africa/Cairo'); }
  if (config.accessSecret === config.refreshSecret) {
    throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must differ');
  }
  return config;
}
