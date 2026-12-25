// Starts a throwaway in-memory Postgres, runs jest against it, then removes it.
import { execFileSync, spawnSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const id = docker('run', '-d', '--rm', '--tmpfs', '/var/lib/postgresql/data', '-e', 'POSTGRES_PASSWORD=test',
  '-p', '127.0.0.1::5432', 'postgres:16-alpine', '-c', 'fsync=off', '-c', 'full_page_writes=off');
let status = 1;
try {
  const port = docker('port', id, '5432').split(':').pop();
  // Over TCP: the image's first-boot server listens on a socket only and then restarts.
  const ready = () => spawnSync('docker', ['exec', id, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']).status === 0;
  for (let i = 0; i < 100 && !ready(); i++) await wait(200);
  if (!ready()) throw new Error('The test database did not start. The machine may be too busy.');
  const jest = spawnSync('npx', ['jest', ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...process.env, TEST_PG: `postgres://postgres:test@127.0.0.1:${port}` },
  });
  if (jest.error || jest.signal) console.error(`jest did not finish: ${jest.error?.message ?? jest.signal}`);
  status = jest.status ?? 1;
} finally {
  docker('rm', '-f', id);
}
process.exit(status);
