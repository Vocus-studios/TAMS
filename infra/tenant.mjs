#!/usr/bin/env node
// Creates and runs isolated academies. Usage: pnpm tenant <build|create|up|stop|list|demo|sample> ...
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const infra = dirname(fileURLToPath(import.meta.url));
const tenants = join(infra, 'tenants');
const [command, slug, ...rest] = process.argv.slice(2);

const fail = (message) => { console.error(message); process.exit(1); };
const run = (args, options = {}) => {
  const { status } = spawnSync('docker', args, { stdio: 'inherit', ...options });
  if (status !== 0) fail(`docker ${args[0]} failed`);
};
const dirOf = (s) => join(tenants, s);
const compose = (s, ...args) => ['compose', '-p', `tams-${s}`, '-f', join(infra, 'academy.compose.yml'), '--profile', 'dev', ...args];
const envOf = (s) => ({ env: { ...process.env, SLUG: s, TENANT_DIR: dirOf(s) } });
const needTenant = () => { if (!slug || !existsSync(dirOf(slug))) fail(`No academy "${slug ?? ''}". Run: pnpm tenant create <slug> "<name>"`); };
const writePrivate = (file, text) => { writeFileSync(file, text, { mode: 0o600 }); chmodSync(file, 0o600); };

function up(s) {
  run(['compose', '-f', join(infra, 'gateway.compose.yml'), 'up', '-d', '--quiet-pull']);
  run(compose(s, 'up', '-d', '--wait', '--quiet-pull'), envOf(s));
  const attached = JSON.parse(execFileSync('docker', ['inspect', 'tams-gateway', '-f', '{{json .NetworkSettings.Networks}}'], { encoding: 'utf8' }));
  // Compose does not know these connections, so a recreated gateway has lost all of them, not just this academy's.
  const networks = execFileSync('docker', ['network', 'ls', '--format', '{{.Name}}'], { encoding: 'utf8' }).split('\n');
  for (const edge of readdirSync(tenants).map((t) => `tams_${t}_edge`)) {
    if (networks.includes(edge) && !attached[edge]) run(['network', 'connect', edge, 'tams-gateway']);
  }
  const mail = execFileSync('docker', compose(s, 'port', 'mail', '8025'), { encoding: 'utf8', ...envOf(s) }).trim();
  console.log(`\n${s}\n  API   http://${s}.tams.localhost:8100\n  Mail  http://${mail}`);
}

switch (command) {
  case 'build':
    run(['build', '-t', 'tams-api:local', '-f', join(infra, '../apps/api/Dockerfile'), join(infra, '..')]);
    break;
  case 'create': {
    const [name, timeZone = 'Africa/Cairo'] = rest;
    if (rest.length > 2) fail('Put the academy name in quotes: pnpm tenant create <slug> "<academy name>" [Africa/Cairo]');
    try { new Intl.DateTimeFormat('en', { timeZone }); } catch { fail(`Unknown time zone "${timeZone}". Use one like Africa/Cairo or Asia/Riyadh.`); }
    if (!/^[a-z][a-z0-9-]{1,29}$/.test(slug ?? '')) fail('The slug needs 2 to 30 lowercase letters, digits or dashes, starting with a letter.');
    if (!name || /[\r\n]/.test(name)) fail('Usage: pnpm tenant create <slug> "<academy name>" [Africa/Cairo]');
    if (existsSync(dirOf(slug))) fail(`Academy "${slug}" already exists.`);
    const key = () => randomBytes(32).toString('hex');
    const appPassword = key();
    mkdirSync(dirOf(slug), { recursive: true, mode: 0o700 });
    writePrivate(join(dirOf(slug), 'db.env'), `POSTGRES_PASSWORD=${key()}\nAPP_DB_PASSWORD=${appPassword}\n`);
    writePrivate(join(dirOf(slug), 'api.env'), [
      `ACADEMY_SLUG=${slug}`, `ACADEMY_NAME=${name}`, `ACADEMY_TIME_ZONE=${timeZone}`, 'ACADEMY_WEEK_START=saturday', `DATABASE_URL=postgres://tams:${appPassword}@db:5432/tams`,
      `JWT_ACCESS_SECRET=${key()}`, `JWT_REFRESH_SECRET=${key()}`, 'SMTP_URL=smtp://mail:1025',
      'APP_URL=http://localhost:8081', 'WEB_ORIGINS=http://localhost:8081', ''].join('\n'));
    up(slug);
    console.log(`  Clock ${timeZone}, weeks start on Saturday. Change both in ${join(dirOf(slug), 'api.env')}, before the first session is added.`);
    break;
  }
  case 'up': needTenant(); up(slug); break;
  case 'stop': needTenant(); run(compose(slug, 'stop'), envOf(slug)); break;
  case 'list':
    for (const s of existsSync(tenants) ? readdirSync(tenants) : []) console.log(s);
    break;
  case 'demo': {
    // One test account per role. Passwords are random and stay in the git-ignored tenant folder.
    needTenant();
    const file = join(dirOf(slug), 'demo-accounts.json');
    if (!existsSync(file)) {
      const people = [['Salma Farid', 'admin'], ['Karim Nabil', 'coach'], ['Mona Adel', 'parent'], ['Youssef Adel', 'player']];
      writePrivate(file, JSON.stringify(people.map(([fullName, role]) => ({
        academyCode: slug, fullName, role, email: `${role}@${slug}.test`, password: randomBytes(9).toString('base64url') })), null, 2));
    }
    run(compose(slug, 'exec', '-T', 'api', 'node', 'dist/seed.js'), { ...envOf(slug), input: readFileSync(file), stdio: ['pipe', 'inherit', 'inherit'] });
    console.log(`Passwords: ${file}`);
    break;
  }
  case 'sample': {
    // Invented people, teams, sessions and attendance, for looking around. Only goes into an empty academy.
    needTenant();
    const file = join(dirOf(slug), 'demo-accounts.json');
    if (existsSync(file)) fail(`Academy "${slug}" already has accounts: ${file}`);
    const { status, stdout } = spawnSync('docker', compose(slug, 'exec', '-T', 'api', 'node', 'dist/sample.js'), { ...envOf(slug), encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
    if (status !== 0) fail('No sample data was added.');
    writePrivate(file, stdout);
    console.log(`${JSON.parse(stdout).length} accounts. Passwords: ${file}`);
    break;
  }
  default:
    fail('Usage: pnpm tenant build | create <slug> "<name>" [Africa/Cairo] | up <slug> | stop <slug> | demo <slug> | sample <slug> | list');
}
